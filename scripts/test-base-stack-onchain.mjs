import fs from 'node:fs';
import { ethers } from 'ethers';

const root = new URL('../../', import.meta.url);
const stack = JSON.parse(fs.readFileSync(new URL('deployments/base-sepolia-stack-2026-12-01.json', root)));
const env = Object.fromEntries(fs.readFileSync(new URL('contracts/.env', root), 'utf8')
  .split(/\r?\n/).filter((line) => /^[A-Za-z_][A-Za-z_0-9]*=/.test(line))
  .map((line) => { const i = line.indexOf('='); return [line.slice(0, i), line.slice(i + 1).trim().replace(/^['"]|['"]$/g, '')]; }));
const provider = new ethers.JsonRpcProvider(env.BASE_SEPOLIA_RPC, 84532, { staticNetwork: true });
const wallet = new ethers.Wallet(env.PRIVATE_KEY, provider);
const routerAddress = '0x8702463e73f74d0b6765aBceb314Ef07aCb92650';
const erc20Abi = [
  'function balanceOf(address) view returns(uint256)',
  'function allowance(address,address) view returns(uint256)',
  'function approve(address,uint256) returns(bool)',
];
const permit2Abi = [
  'function approve(address,address,uint160,uint48)',
  'function allowance(address,address,address) view returns(uint160,uint48,uint48)',
];
const quoterAbi = [
  'function quoteExactInputSingle(((address,address,uint24,int24,address),bool,uint128,bytes)) returns(uint256,uint256)',
];
const routerAbi = ['function execute(bytes,bytes[],uint256) payable'];
const hookAbi = [
  'function nextCommitmentId() view returns(uint256)',
  'function rollCommitments(uint256) view returns(address,uint96,uint48,uint16,uint64,bool,bool,uint128,bytes32)',
  'function claimRoll(uint256)',
  'function userStreaks(address) view returns(uint64,uint32,uint16,uint16)',
  'function lootVaultUsdc() view returns(uint256)',
  'function curatedLpReserveUsdc() view returns(uint256)',
  'function totalUsdcReceived() view returns(uint256)',
  'function hasTwapWindow(bytes32) view returns(bool)',
  'function setTargetTick(bytes32,int24)',
  'function poolConfigs(bytes32) view returns(bool,address,int24,uint48,uint8,uint8,uint128,uint32,uint32,bytes32)',
  'event GachaCommitted(uint256 indexed commitmentId,address indexed user,bytes32 indexed poolId,uint16 epicThreshold,uint256 surchargeUsdc)',
  'event GachaClaimed(uint256 indexed commitmentId,address indexed user,uint16 roll,uint8 tier,uint256 payoutUsdc)',
  'event SurchargeTaken(bytes32 indexed poolId,address indexed currency,uint256 amount,uint24 pips,uint256 notionalUsdc,uint256 surchargeUsdc)',
];
const stateAbi = [
  'function getSlot0(bytes32) view returns(uint160,int24,uint24,uint24)',
  'function getLiquidity(bytes32) view returns(uint128)',
];
const custodyAbi = [
  'function openPosition((address,address,uint24,int24,address),int24,int24,uint128,uint128,uint128,uint256) returns(uint256)',
  'function close(uint256,uint128,uint128,uint256)',
  'function position(uint256) view returns(tuple(address owner,tuple(address,address,uint24,int24,address) key,int24 tickLower,int24 tickUpper))',
  'event PositionOpened(uint256 indexed tokenId,address indexed owner,bytes32 indexed poolId)',
];
const probeAbi = ['function run((address,address,uint24,int24,address),int24,int24,uint128,uint128,uint128)'];
const releaserAbi = [
  'function threshold() view returns(uint256)',
  'function nonce() view returns(uint256)',
  'function release(uint256,address[],address,uint256)',
];
const hook = new ethers.Contract(stack.contracts.hook, hookAbi, wallet);
const state = new ethers.Contract(stack.dependencies.stateView, stateAbi, provider);
const custody = new ethers.Contract(stack.contracts.custody, custodyAbi, wallet);
const permit2 = new ethers.Contract(stack.dependencies.permit2, permit2Abi, wallet);
const router = new ethers.Contract(routerAddress, routerAbi, wallet);
const quoter = new ethers.Contract(stack.dependencies.quoter, quoterAbi, provider);
const coder = ethers.AbiCoder.defaultAbiCoder();
const Q96 = 1n << 96n;
const maxUint160 = (1n << 160n) - 1n;
const antiJitSelector = ethers.id('AntiJIT_HardRevertSameBlock()').slice(0, 10).toLowerCase();

async function approveToken(tokenAddress, spender, amount) {
  const token = new ethers.Contract(tokenAddress, erc20Abi, wallet);
  if (await token.allowance(wallet.address, spender) < amount) {
    const tx = await token.approve(spender, ethers.MaxUint256);
    await tx.wait();
    return tx.hash;
  }
  return null;
}

async function nextBlock(after) {
  let current = await provider.getBlockNumber();
  while (current <= after) {
    await new Promise((resolve) => setTimeout(resolve, 800));
    current = await provider.getBlockNumber();
  }
}

function parseHookLogs(receipt) {
  return receipt.logs.flatMap((log) => {
    try { const parsed = hook.interface.parseLog(log); return parsed ? [parsed] : []; }
    catch { return []; }
  });
}

async function swap(label, key, tokenIn, amountIn) {
  const zeroForOne = tokenIn.toLowerCase() === key[0].toLowerCase();
  const hookData = coder.encode(['address'], [wallet.address]);
  const [quoted] = await quoter.quoteExactInputSingle.staticCall([key, zeroForOne, amountIn, hookData]);
  if (quoted <= 0n) throw Error(`${label}: zero quote`);
  await approveToken(tokenIn, stack.dependencies.permit2, amountIn);
  const deadline = Math.floor(Date.now() / 1000) + 1800;
  const permitAllowance = await permit2.allowance(wallet.address, tokenIn, routerAddress);
  if (permitAllowance[0] < amountIn || Number(permitAllowance[1]) < deadline) {
    await (await permit2.approve(tokenIn, routerAddress, maxUint160, deadline)).wait();
  }
  const minOut = quoted * 99n / 100n;
  const tokenOut = tokenIn.toLowerCase() === key[0].toLowerCase() ? key[1] : key[0];
  const params = coder.encode(
    ['tuple(tuple(address,address,uint24,int24,address),bool,uint128,uint128,uint256,bytes)'],
    [[key, zeroForOne, amountIn, minOut, 0, hookData]],
  );
  const actions = coder.encode(['bytes', 'bytes[]'], [
    '0x060c0f',
    [params, coder.encode(['address', 'uint256'], [tokenIn, amountIn]), coder.encode(['address', 'uint256'], [tokenOut, minOut])],
  ]);
  const gas = await router.execute.estimateGas('0x10', [actions], deadline);
  const tx = await router.execute('0x10', [actions], deadline, { gasLimit: gas * 125n / 100n });
  const receipt = await tx.wait();
  if (receipt.status !== 1) throw Error(`${label}: swap reverted`);
  const logs = parseHookLogs(receipt);
  const committed = logs.find((event) => event.name === 'GachaCommitted');
  const surcharge = logs.find((event) => event.name === 'SurchargeTaken');
  return {
    label, hash: receipt.hash, block: receipt.blockNumber, amountIn: String(amountIn), quotedOut: String(quoted),
    commitmentId: committed ? String(committed.args.commitmentId) : null,
    surchargePips: surcharge ? Number(surcharge.args.pips) : null,
    surchargeAmount: surcharge ? String(surcharge.args.amount) : null,
  };
}

function sqrtAtTick(tick) {
  return BigInt(Math.floor(Math.sqrt(1.0001 ** tick) * Number(Q96)));
}

async function custodyRoundTrip(key, poolId) {
  const [sqrtPrice, tick] = await state.getSlot0(poolId);
  const lower = Math.floor((Number(tick) - 600) / 60) * 60;
  const upper = Math.ceil((Number(tick) + 600) / 60) * 60;
  const a = sqrtAtTick(lower), b = sqrtAtTick(upper);
  const liquidity = 1_000_000_000_000n;
  const amount0 = liquidity * Q96 * (b - sqrtPrice) / (b * sqrtPrice) + 2n;
  const amount1 = liquidity * (sqrtPrice - a) / Q96 + 2n;
  await approveToken(key[0], stack.contracts.custody, amount0);
  await approveToken(key[1], stack.contracts.custody, amount1);
  const deadline = Math.floor(Date.now() / 1000) + 1800;
  const gas = await custody.openPosition.estimateGas(key, lower, upper, liquidity, amount0, amount1, deadline);
  const openTx = await custody.openPosition(key, lower, upper, liquidity, amount0, amount1, deadline, { gasLimit: gas * 125n / 100n });
  const openReceipt = await openTx.wait();
  const opened = openReceipt.logs.flatMap((log) => { try { const p = custody.interface.parseLog(log); return p?.name === 'PositionOpened' ? [p] : []; } catch { return []; } })[0];
  if (!opened) throw Error('Custody PositionOpened missing');
  const tokenId = opened.args.tokenId;
  const recorded = await custody.position(tokenId);
  if (recorded.owner.toLowerCase() !== wallet.address.toLowerCase()) throw Error('Custody owner mismatch');
  await nextBlock(openReceipt.blockNumber);
  const closeGas = await custody.close.estimateGas(tokenId, 0, 0, deadline);
  const closeTx = await custody.close(tokenId, 0, 0, deadline, { gasLimit: closeGas * 125n / 100n });
  const closeReceipt = await closeTx.wait();
  return { tokenId: String(tokenId), openHash: openReceipt.hash, closeHash: closeReceipt.hash, lower, upper };
}

async function antiJitCheck(key) {
  const amount0 = 10n ** 15n;
  const amount1 = 10n ** 6n;
  await approveToken(key[0], stack.contracts.judgeJitProbe, amount0);
  await approveToken(key[1], stack.contracts.judgeJitProbe, amount1);
  const probe = new ethers.Contract(stack.contracts.judgeJitProbe, probeAbi, wallet);
  try {
    await probe.run.estimateGas(key, -265440, -265260, 10_000_000n, amount0, amount1);
    throw Error('Anti-JIT probe unexpectedly succeeded');
  } catch (error) {
    if (error.message === 'Anti-JIT probe unexpectedly succeeded') throw error;
    const payload = [error.data, error.info?.error?.data, error.error?.data]
      .find((value) => typeof value === 'string' && value.toLowerCase().includes(antiJitSelector.slice(2)));
    if (!payload) {
      const diagnostic = JSON.stringify({ data: error.data, infoData: error.info?.error?.data, errorData: error.error?.data });
      throw Error(`Anti-JIT probe reverted before the lock: ${error.shortMessage || error.message}; ${diagnostic}`);
    }
    return { rejected: true, selector: antiJitSelector, reason: 'AntiJIT_HardRevertSameBlock' };
  }
}

async function releaseCheck() {
  const releaser = new ethers.Contract(stack.contracts.exchangeReleaser, releaserAbi, wallet);
  const threshold = await releaser.threshold();
  await approveToken(stack.tokens.usdc, stack.contracts.exchangeReleaser, threshold);
  const before = await Promise.all([hook.lootVaultUsdc(), hook.curatedLpReserveUsdc(), hook.totalUsdcReceived()]);
  const nonce = await releaser.nonce();
  const assets = [stack.tokens.weth, stack.tokens.pepe, stack.tokens.doge];
  const gas = await releaser.release.estimateGas(nonce, assets, wallet.address, threshold);
  const tx = await releaser.release(nonce, assets, wallet.address, threshold, { gasLimit: gas * 125n / 100n });
  const receipt = await tx.wait();
  const after = await Promise.all([hook.lootVaultUsdc(), hook.curatedLpReserveUsdc(), hook.totalUsdcReceived()]);
  if (after[2] <= before[2] || after[0] <= before[0] || after[1] <= before[1]) throw Error('Release accounting did not advance');
  return { hash: receipt.hash, threshold: String(threshold), vaultDelta: String(after[0] - before[0]),
    lpReserveDelta: String(after[1] - before[1]), receivedDelta: String(after[2] - before[2]) };
}

async function main() {
  if (wallet.address.toLowerCase() !== stack.deployer.toLowerCase()) throw Error('Signer mismatch');
  if (await provider.getCode(routerAddress) === '0x') throw Error('Universal Router missing');
  const wethPool = stack.pools['WETH/USDC'];
  const pepePool = stack.pools['USDC/PEPE'];
  const dogePool = stack.pools['USDC/DOGE'];
  if (process.argv.includes('--anti-jit-only')) {
    console.log(JSON.stringify({ chainId: 84532, stack: stack.contracts.hook, antiJit: await antiJitCheck(wethPool.key) }, null, 2));
    return;
  }
  const swaps = [];
  swaps.push(await swap('USDC->WETH', wethPool.key, stack.tokens.usdc, 30n * 10n ** 6n));
  swaps.push(await swap('WETH->USDC', wethPool.key, stack.tokens.weth, 10n ** 16n));
  swaps.push(await swap('USDC->PEPE', pepePool.key, stack.tokens.usdc, 30n * 10n ** 6n));
  swaps.push(await swap('PEPE->USDC', pepePool.key, stack.tokens.pepe, 30_000n * 10n ** 18n));
  swaps.push(await swap('USDC->DOGE', dogePool.key, stack.tokens.usdc, 30n * 10n ** 6n));
  swaps.push(await swap('DOGE->USDC', dogePool.key, stack.tokens.doge, 300n * 10n ** 18n));
  const claims = [];
  for (const entry of swaps.filter((item) => item.commitmentId !== null)) {
    const commitment = await hook.rollCommitments(entry.commitmentId);
    await nextBlock(Number(commitment[2]));
    const tx = await hook.claimRoll(entry.commitmentId);
    const receipt = await tx.wait();
    const claimed = parseHookLogs(receipt).find((event) => event.name === 'GachaClaimed');
    if (!claimed) throw Error(`Commitment ${entry.commitmentId} did not claim`);
    claims.push({ commitmentId: entry.commitmentId, hash: receipt.hash, roll: Number(claimed.args.roll),
      tier: Number(claimed.args.tier), payoutUsdc: String(claimed.args.payoutUsdc) });
  }
  const custodyTest = await custodyRoundTrip(wethPool.key, wethPool.id);
  const antiJit = await antiJitCheck(wethPool.key);
  const release = await releaseCheck();
  const streak = await hook.userStreaks(wallet.address);
  const output = { chainId: 84532, stack: stack.contracts.hook, owner: wallet.address, swaps, claims, custody: custodyTest,
    antiJit, release, userState: { streak: Number(streak[1]), pity: Number(streak[2]), totalRolls: Number(streak[3]) } };
  console.log(JSON.stringify(output, null, 2));
}

main().catch((error) => { console.error(error.shortMessage || error.message); process.exitCode = 1; });
