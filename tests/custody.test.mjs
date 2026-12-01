import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import { ethers } from 'ethers';

let server;
let custody;
let abi;
let fingerprints;

before(async () => {
  server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  custody = await server.ssrLoadModule('/src/services/custody.ts');
  abi = await server.ssrLoadModule('/src/abi/index.ts');
  fingerprints = await server.ssrLoadModule('/src/services/custodyFingerprint.ts');
});

test('bytecode fingerprints match compiled custody dependencies and ignore only immutables', async () => {
  for (const [name, contract] of [['custody', 'LootPositionCustody'], ['ledger', 'LpPityLedger'], ['valuator', 'LpPityValuator']]) {
    const artifact = JSON.parse(await readFile(`../contracts/out/${contract}.sol/${contract}.json`, 'utf8'));
    const bytecode = artifact.deployedBytecode.object;
    const offsets = Object.values(artifact.deployedBytecode.immutableReferences).flat().map((x) => x.start).sort((a, b) => a - b);
    assert.deepEqual([...fingerprints.CUSTODY_FINGERPRINTS[name].offsets], offsets);
    assert.equal(fingerprints.matchesCustodyBytecode(bytecode, name), true);
    const immutableChanged = ethers.getBytes(bytecode);
    immutableChanged[offsets[0]] ^= 1;
    assert.equal(fingerprints.matchesCustodyBytecode(ethers.hexlify(immutableChanged), name), true);
    const codeChanged = ethers.getBytes(bytecode);
    codeChanged[0] ^= 1;
    assert.equal(fingerprints.matchesCustodyBytecode(ethers.hexlify(codeChanged), name), false);
  }
});
after(async () => { await server?.close(); });

test('frontend custody ABI matches the compiled contract operations and events', async () => {
  const artifact = JSON.parse(await readFile('../contracts/out/LootPositionCustody.sol/LootPositionCustody.json', 'utf8'));
  const compiled = new ethers.Interface(artifact.abi);
  const frontend = new ethers.Interface(abi.CUSTODY_ABI);
  for (const name of ['openPosition', 'close', 'position', 'positionManager', 'permit2', 'ledger', 'valuator', 'hook']) {
    assert.equal(frontend.getFunction(name).selector, compiled.getFunction(name).selector);
  }
  assert.equal(frontend.getEvent('PositionOpened').topicHash, compiled.getEvent('PositionOpened').topicHash);
  const key = ['0x0000000000000000000000000000000000000001', '0x0000000000000000000000000000000000000002', 8388608, 60, '0x0000000000000000000000000000000000000003'];
  const value = ['0x0000000000000000000000000000000000000004', key, -600, 600];
  const output = compiled.encodeFunctionResult('position', [value]);
  const decoded = frontend.decodeFunctionResult('position', output)[0];
  assert.equal(decoded.owner.toLowerCase(), value[0]);
  assert.equal(decoded.key.tickSpacing, 60n);
  assert.equal(decoded.tickLower, -600n);
});

test('withdrawal minimums follow the selected range and slippage', () => {
  const range = { tickLower: -600, tickUpper: 600 };
  const q96 = 1n << 96n;
  const liquidity = 1_000_000_000_000n;
  const full = custody.custodyWithdrawalMinimums(liquidity, q96, range, 0);
  const protectedAmounts = custody.custodyWithdrawalMinimums(liquidity, q96, range, 100);
  assert(full[0] > 0n && full[1] > 0n);
  assert.deepEqual(protectedAmounts, full.map((amount) => amount * 99n / 100n));
  const above = BigInt(Math.floor(Math.sqrt(1.0001 ** 660) * Number(q96)));
  const oneSided = custody.custodyWithdrawalMinimums(liquidity, above, range, 100);
  assert.equal(oneSided[0], 0n);
  assert(oneSided[1] > 0n);
  assert.throws(() => custody.custodyWithdrawalMinimums(liquidity, q96, { tickLower: 1, tickUpper: 600 }, 100), /Invalid withdrawal quote/);
});
