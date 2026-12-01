import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import { ethers } from 'ethers';

let server, service, config, web3, abi, provider, originals, children;
const addresses = {
  custody: '0x0000000000000000000000000000000000000011',
  positionManager: '0x0000000000000000000000000000000000000012',
  ledger: '0x0000000000000000000000000000000000000013',
  valuator: '0x0000000000000000000000000000000000000014',
  owner: '0x0000000000000000000000000000000000000015',
  attacker: '0x0000000000000000000000000000000000000016',
};
let linked = true;
let accountingDisabled = false;

before(async () => {
  server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  service = await server.ssrLoadModule('/src/services/custody.ts');
  config = await server.ssrLoadModule('/src/config/contracts.ts');
  web3 = await server.ssrLoadModule('/src/services/web3.ts');
  abi = await server.ssrLoadModule('/src/abi/index.ts');
  config.CUSTODY_CONFIG.address = addresses.custody;
  config.CUSTODY_CONFIG.deploymentBlock = '1100';
  config.CUSTODY_CONFIG.positionManager = addresses.positionManager;
  provider = web3.readProvider;
  originals = { getCode: provider.getCode, getBlockNumber: provider.getBlockNumber, call: provider.call };
  const code = new Map();
  const deployedRuntime = Object.fromEntries(await Promise.all(
    ['LootPositionCustody', 'LpPityLedger', 'LpPityValuator'].map(async (contract) => {
      const artifact = JSON.parse(await readFile(`../contracts/out/${contract}.sol/${contract}.json`, 'utf8'));
      return [contract, artifact.deployedBytecode.object];
    }),
  ));
  for (const [address, contract] of [[addresses.custody, 'LootPositionCustody'], [addresses.ledger, 'LpPityLedger'], [addresses.valuator, 'LpPityValuator']]) {
    code.set(address.toLowerCase(), deployedRuntime[contract]);
  }
  provider.getCode = async (address) => code.get(address.toLowerCase()) ?? '0x';
  provider.getBlockNumber = async () => 1200;

  const custodyInterface = new ethers.Interface(abi.CUSTODY_ABI);
  const pmInterface = new ethers.Interface(abi.POSITION_MANAGER_ABI);
  const ledgerInterface = new ethers.Interface(abi.LP_LEDGER_ABI);
  const valuatorInterface = new ethers.Interface(abi.LP_VALUATOR_ABI);
  const hookInterface = new ethers.Interface(['function owner() view returns(address)', 'function pityCustody() view returns(address)']);
  const poolKey = [config.POOL_KEY.currency0, config.POOL_KEY.currency1, config.POOL_KEY.fee, config.POOL_KEY.tickSpacing, config.POOL_KEY.hooks];
  const cases = new Map([
    [addresses.custody.toLowerCase(), [custodyInterface, {
      hook: () => [config.CONTRACT_ADDRESSES.hook], positionManager: () => [addresses.positionManager],
      permit2: () => [config.CONTRACT_ADDRESSES.permit2], ledger: () => [addresses.ledger], valuator: () => [addresses.valuator],
      accountingDisabled: () => [accountingDisabled], position: () => [[addresses.owner, poolKey, -600, 600]],
    }]],
    [addresses.positionManager.toLowerCase(), [pmInterface, {
      poolManager: () => [config.CONTRACT_ADDRESSES.poolManager], permit2: () => [config.CONTRACT_ADDRESSES.permit2],
      ownerOf: () => [addresses.custody], getPositionLiquidity: () => [1000000000n],
    }]],
    [addresses.ledger.toLowerCase(), [ledgerInterface, { custody: () => [addresses.custody], owner: () => [addresses.owner], poolSettings: () => [0n, 0n, false] }]],
    [addresses.valuator.toLowerCase(), [valuatorInterface, { hook: () => [config.CONTRACT_ADDRESSES.hook], manager: () => [config.CONTRACT_ADDRESSES.poolManager] }]],
    [config.CONTRACT_ADDRESSES.hook.toLowerCase(), [hookInterface, { owner: () => [addresses.owner], pityCustody: () => [linked ? addresses.custody : ethers.ZeroAddress] }]],
    [config.CONTRACT_ADDRESSES.stateView.toLowerCase(), [new ethers.Interface(abi.STATE_VIEW_ABI), { getSlot0: () => [0n, 0, 0, 0] }]],
  ]);
  provider.call = async ({ to, data }) => {
    const entry = cases.get(to.toLowerCase());
    if (!entry) throw new Error('Unexpected contract call');
    const [iface, handlers] = entry;
    const parsed = iface.parseTransaction({ data });
    if (!parsed || !handlers[parsed.name]) throw new Error('Unexpected selector');
    return iface.encodeFunctionResult(parsed.name, handlers[parsed.name]());
  };
  const event = custodyInterface.encodeEventLog(custodyInterface.getEvent('PositionOpened'), [7n, addresses.owner, config.POOL_ID]);
  children = provider.providerConfigs.map(({ provider: child }) => {
    const original = { child, getBlockNumber: child.getBlockNumber, getLogs: child.getLogs };
    child.getBlockNumber = async () => 1200;
    child.getLogs = async () => [event];
    return original;
  });
});

after(async () => {
  if (provider && originals) Object.assign(provider, originals);
  for (const entry of children ?? []) Object.assign(entry.child, { getBlockNumber: entry.getBlockNumber, getLogs: entry.getLogs });
  await server?.close();
});

test('checks custody links and discovers the connected wallet position', async () => {
  const status = await service.fetchCustodyStatus();
  assert.equal(status.bonusConnected, true);
  assert.equal(status.poolRateWad, 0n);
  const positions = await service.fetchCustodyPositions(status, addresses.owner);
  assert.deepEqual(positions, [{ tokenId: 7n, liquidity: 1000000000n, tickLower: -600, tickUpper: 600 }]);
});

test('rejects a non-owner before submitting a withdrawal', async () => {
  const signer = { getAddress: async () => addresses.attacker };
  await assert.rejects(() => service.closeCustodyPosition(signer, 7n), /not owned/);
});

test('does not approve or deposit when the hook is not linked to custody', async () => {
  linked = false;
  const signer = { getAddress: async () => addresses.owner };
  await assert.rejects(() => service.openCustodyPosition(signer, 100n, 100n, { tickLower: -600, tickUpper: 600 }), /must be configured/);
  linked = true;
});

test('disabled bonus accounting does not block normal deposit validation', async () => {
  accountingDisabled = true;
  try {
    assert.equal((await service.fetchCustodyStatus()).accountingDisabled, true);
    // The deposit reaches the pool-initialization check rather than rejecting bonus status.
    await assert.rejects(() => service.openCustodyPosition({}, 100n, 100n, { tickLower: -600, tickUpper: 600 }), /not been initialized/);
  } finally { accountingDisabled = false; }
});
