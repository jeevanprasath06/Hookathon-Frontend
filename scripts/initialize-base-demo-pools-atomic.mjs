import fs from 'node:fs';
import { ethers } from 'ethers';

const root = new URL('../../', import.meta.url);
const stack = JSON.parse(fs.readFileSync(new URL('deployments/base-sepolia-stack-2026-12-01.json', root)));
const oldStack = JSON.parse(fs.readFileSync(new URL('deployments/base-sepolia-stack-2026-11-30.json', root)));
const env = Object.fromEntries(fs.readFileSync(new URL('contracts/.env', root), 'utf8')
  .split(/\r?\n/).filter((line) => /^[A-Za-z_][A-Za-z_0-9]*=/.test(line))
  .map((line) => { const i = line.indexOf('='); return [line.slice(0, i), line.slice(i + 1).trim().replace(/^['"]|['"]$/g, '')]; }));
const provider = new ethers.JsonRpcProvider(env.BASE_SEPOLIA_RPC, 84532, { staticNetwork: true });
const wallet = new ethers.Wallet(env.PRIVATE_KEY, provider);
const broadcast = process.argv.includes('--broadcast');
const Q96 = 1n << 96n;
const Q192 = 1n << 192n;
const LOWER = -887220;
const UPPER = 887220;
const RATE_WAD = 10n ** 16n;
const keyType = 'tuple(address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks)';
const hook = new ethers.Interface([
  'function owner() view returns(address)',
  `function authorizePool(${keyType},address,int24,uint32)`,
  'function poolConfigs(bytes32) view returns(bool authorized,address curator,int24 targetTick,uint48 lastRebalanceTime,uint8 pricingTier,uint8 baseTokenIndex,uint128 minQualifyingSwap,uint32 lastVerifiedBlock,uint32 lockBlocks,bytes32 benchmarkPoolId)',
]);
const manager = new ethers.Interface([`function initialize(${keyType},uint160) returns(int24)`]);
const ledger = new ethers.Interface(['function owner() view returns(address)', 'function setRate(bytes32,uint128)', 'function poolSettings(bytes32) view returns(uint128,uint64,bool)']);
const custody = new ethers.Interface([`function openPosition(${keyType},int24,int24,uint128,uint128,uint128,uint256) returns(uint256)`]);
const token = new ethers.Interface(['function balanceOf(address) view returns(uint256)', 'function mint(address,uint256)', 'function approve(address,uint256) returns(bool)']);
const state = new ethers.Interface(['function getSlot0(bytes32) view returns(uint160,int24,uint24,uint24)', 'function getLiquidity(bytes32) view returns(uint128)']);
const executor = new ethers.Interface(['function execute(bytes32,bytes) payable']);

function integerSqrt(n) {
  if (n < 2n) return n;
  let x = 1n << BigInt(Math.ceil(n.toString(2).length / 2));
  for (;;) { const y = (x + n / x) >> 1n; if (y >= x) return x; x = y; }
}

function sqrtAtTick(tick) {
  return BigInt(Math.floor(Math.sqrt(1.0001 ** tick) * Number(Q96)));
}

function makePool(symbol, asset, rawUsdcPerAsset, assetAmount, usdcAmount) {
  const assetFirst = BigInt(asset) < BigInt(stack.tokens.usdc);
  const key = assetFirst
    ? [asset, stack.tokens.usdc, 0x800000, 60, stack.contracts.hook]
    : [stack.tokens.usdc, asset, 0x800000, 60, stack.contracts.hook];
  const numerator = assetFirst ? rawUsdcPerAsset : 10n ** 18n;
  const denominator = assetFirst ? 10n ** 18n : rawUsdcPerAsset;
  const sqrtPriceX96 = integerSqrt(numerator * Q192 / denominator);
  const poolId = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(
    ['address', 'address', 'uint24', 'int24', 'address'], key,
  ));
  const amount0 = assetFirst ? assetAmount : usdcAmount;
  const amount1 = assetFirst ? usdcAmount : assetAmount;
  const lower = sqrtAtTick(LOWER);
  const upper = sqrtAtTick(UPPER);
  const l0 = amount0 * sqrtPriceX96 * upper / ((upper - sqrtPriceX96) * Q96);
  const l1 = amount1 * Q96 / (sqrtPriceX96 - lower);
  const liquidity = (l0 < l1 ? l0 : l1) * 999_999n / 1_000_000n;
  const targetTick = Math.floor(2 * Math.log(Number(sqrtPriceX96) / 2 ** 96) / Math.log(1.0001));
  return { symbol, key, poolId, sqrtPriceX96, targetTick, amount0, amount1, liquidity };
}

const pools = [
  makePool('WETH/USDC', stack.tokens.weth, 3_000_000n, 30_000n * 10n ** 18n, 100_000n * 10n ** 6n),
  makePool('USDC/PEPE', stack.tokens.pepe, 1_000n, 100_000_000n * 10n ** 18n, 100_000n * 10n ** 6n),
  makePool('USDC/DOGE', stack.tokens.doge, 100_000n, 1_000_000n * 10n ** 18n, 100_000n * 10n ** 6n),
];

async function read(address, iface, method, args = []) {
  const result = await provider.call({ to: address, data: iface.encodeFunctionData(method, args) });
  return iface.decodeFunctionResult(method, result);
}

async function main() {
  if ((await provider.getNetwork()).chainId !== 84532n) throw Error('Wrong chain');
  if (wallet.address.toLowerCase() !== stack.deployer.toLowerCase()) throw Error('Unexpected owner key');
  const delegation = await provider.getCode(wallet.address);
  if (delegation.toLowerCase() !== '0xef010063c0c19a282a1b52b07dd5a65b58948a07dae32b') {
    throw Error('Expected owner-controlled EIP-7702 batch executor is unavailable');
  }
  const [hookOwner] = await read(stack.contracts.hook, hook, 'owner');
  const [ledgerOwner] = await read(stack.contracts.ledger, ledger, 'owner');
  if (hookOwner.toLowerCase() !== wallet.address.toLowerCase() || ledgerOwner.toLowerCase() !== wallet.address.toLowerCase()) {
    throw Error('Owner mismatch');
  }
  const executions = [];
  const need = new Map();
  for (const pool of pools) {
    const [configured] = await read(stack.contracts.hook, hook, 'poolConfigs', [pool.poolId]);
    const [sqrtPrice] = await read(stack.dependencies.stateView, state, 'getSlot0', [pool.poolId]);
    const [liquidity] = await read(stack.dependencies.stateView, state, 'getLiquidity', [pool.poolId]);
    if (configured || sqrtPrice !== 0n || liquidity !== 0n) throw Error(`${pool.symbol} is not pristine`);
    for (const [address, amount] of [[pool.key[0], pool.amount0], [pool.key[1], pool.amount1]]) {
      need.set(address, (need.get(address) || 0n) + amount);
    }
  }
  for (const [address, amount] of need) {
    const [balance] = await read(address, token, 'balanceOf', [wallet.address]);
    if (balance < amount) executions.push([address, 0n, token.encodeFunctionData('mint', [wallet.address, amount - balance])]);
    executions.push([address, 0n, token.encodeFunctionData('approve', [stack.contracts.custody, amount])]);
  }
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
  for (const pool of pools) {
    executions.push([stack.contracts.hook, 0n, hook.encodeFunctionData('authorizePool', [pool.key, wallet.address, pool.targetTick, 1])]);
    executions.push([stack.dependencies.poolManager, 0n, manager.encodeFunctionData('initialize', [pool.key, pool.sqrtPriceX96])]);
    executions.push([stack.contracts.ledger, 0n, ledger.encodeFunctionData('setRate', [pool.poolId, RATE_WAD])]);
    executions.push([stack.contracts.custody, 0n, custody.encodeFunctionData('openPosition', [pool.key, LOWER, UPPER, pool.liquidity, pool.amount0, pool.amount1, deadline])]);
  }
  const mode = `0x01${'00'.repeat(31)}`;
  const calls = ethers.AbiCoder.defaultAbiCoder().encode(['tuple(address target,uint256 value,bytes callData)[]'], [executions]);
  const txRequest = { to: wallet.address, data: executor.encodeFunctionData('execute', [mode, calls]), value: 0n };
  const gas = await provider.estimateGas({ ...txRequest, from: wallet.address });
  console.log(JSON.stringify({ chainId: 84532, owner: wallet.address, calls: executions.length, gasEstimate: String(gas),
    pools: pools.map(({symbol,poolId,targetTick,liquidity}) => ({ symbol, poolId, targetTick, liquidity: String(liquidity) })), broadcast }, null, 2));
  if (!broadcast) return;
  const tx = await wallet.sendTransaction({ ...txRequest, gasLimit: gas * 125n / 100n });
  console.log(`poolBatchHash=${tx.hash}`);
  const receipt = await tx.wait();
  if (receipt.status !== 1) throw Error(`Pool batch reverted: ${tx.hash}`);
  const results = [];
  for (const pool of pools) {
    const [configured] = await read(stack.contracts.hook, hook, 'poolConfigs', [pool.poolId]);
    const [sqrtPriceX96, tick] = await read(stack.dependencies.stateView, state, 'getSlot0', [pool.poolId]);
    const [liquidity] = await read(stack.dependencies.stateView, state, 'getLiquidity', [pool.poolId]);
    const [rateWad,,paused] = await read(stack.contracts.ledger, ledger, 'poolSettings', [pool.poolId]);
    if (!configured || sqrtPriceX96 === 0n || liquidity === 0n || rateWad !== RATE_WAD || paused) {
      throw Error(`${pool.symbol} post-batch validation failed`);
    }
    results.push({ symbol: pool.symbol, poolId: pool.poolId, tick: Number(tick), liquidity: String(liquidity),
      initializedPrice: String(sqrtPriceX96), rateWad: String(rateWad), key: pool.key });
  }
  const journal = { chainId: 84532, date: '2026-12-01', kind: 'mock-token-demo',
    note: 'Testnet mock assets have no independent market price; user explicitly approved demo pool initialization.',
    sourceStack: 'deployments/base-sepolia-stack-2026-12-01.json', previousStack: oldStack.contracts.hook,
    owner: wallet.address, txHash: receipt.hash, blockNumber: receipt.blockNumber,
    gasUsed: String(receipt.gasUsed), pools: results };
  fs.writeFileSync(new URL('deployments/base-sepolia-pools-2026-12-01.json', root), `${JSON.stringify(journal, null, 2)}\n`);
  console.log(JSON.stringify({ transaction: receipt.hash, block: receipt.blockNumber, gasUsed: String(receipt.gasUsed), pools: results }, null, 2));
}

main().catch((error) => { console.error(error.shortMessage || error.message); process.exitCode = 1; });
