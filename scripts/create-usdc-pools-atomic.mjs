import fs from 'node:fs';
import { ethers } from 'ethers';

const root = new URL('../../', import.meta.url);
const envPath = new URL('contracts/.env', root);
const env = {};
for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
  const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (match) env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
}

const networkName = process.argv[2];
const broadcast = process.argv.includes('--broadcast');
const DELEGATE = '0x63c0c19a282a1B52b07dD5a65b58948A07DAE32B';
const FEE = 0x800000;
const TICK_SPACING = 60;
const TICK_LOWER = -887220;
const TICK_UPPER = 887220;
const RATE_WAD = 10n ** 16n;
const Q96 = 1n << 96n;
const Q192 = 1n << 192n;
const keyType = 'tuple(address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks)';

const networks = {
  ethereum: {
    chainId: 11155111,
    rpc: env.SEPOLIA_RPC,
    fallbackRpc: 'https://ethereum-sepolia-rpc.publicnode.com',
    hook: '0x7474184b898c01B2338Eba08Dd08EA8C160e6aC4',
    manager: '0xE03A1074c86CFeDd5C142C4F04F1a1536e203543',
    state: '0xe1dd9c3fa50edb962e442f60dfbc432e24537e4c',
    custody: '0x69aEe4f6Ea04721197b7A44f9Ac15d997f8aD9dd',
    ledger: '0x564E2fA86E1A7435321958074B936eD6Eb79402b',
    usdc: '0xfa4ACe8BeEEAade73Cf68a1005F5f7a8fF04340C',
    pepe: '0x95350dbD5768a19BC1EB06dead2b7f65cEa1Aa94',
    doge: '0xbE596A0CCE621e13aC744Ea16CB3939679D7F936',
  },
  base: {
    chainId: 84532,
    rpc: env.BASE_SEPOLIA_RPC,
    fallbackRpc: 'https://sepolia.base.org',
    hook: '0x7463adE02d5f4a534191b9101054e783ed7f6AC4',
    manager: '0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408',
    state: '0x571291b572ed32ce6751a2cb2486ebee8defb9b4',
    custody: '0x63B8813609b0e236a159436d10bbE385E95D2AA6',
    ledger: '0x9297a5DbbEde12f61cd20a89bca7ADf26930D064',
    usdc: '0x481a56821788F25ADD24Ed73cB6172dC259Da98d',
    pepe: '0x0b3586a7d2e5e8c4df650cCa58a88717D58Cb1a9',
    doge: '0x78500B7fCfbA48D09d51dB0060f3AFC8F14b2e10',
  },
};

if (!networks[networkName]) throw new Error('Usage: node create-usdc-pools-atomic.mjs <ethereum|base> [--broadcast]');
const config = networks[networkName];
if (!config.rpc || !env.PRIVATE_KEY) throw new Error(`Missing ${networkName === 'base' ? 'BASE_SEPOLIA_RPC' : 'SEPOLIA_RPC'} or PRIVATE_KEY`);

function integerSqrt(value) {
  if (value < 0n) throw new Error('negative square root');
  if (value < 2n) return value;
  let x = 1n << BigInt(Math.ceil(value.toString(2).length / 2));
  let y = (x + value / x) >> 1n;
  while (y < x) {
    x = y;
    y = (x + value / x) >> 1n;
  }
  return x;
}

function sqrtAtTick(tick) {
  return BigInt(Math.floor(Math.sqrt(1.0001 ** tick) * 2 ** 96));
}

function initialTick(sqrtPriceX96) {
  const sqrtRatio = Number(sqrtPriceX96) / 2 ** 96;
  return Math.floor((2 * Math.log(sqrtRatio)) / Math.log(1.0001));
}

function makePool(symbol, token, usdcRawPerToken, tokenAmount) {
  const tokenFirst = BigInt(token) < BigInt(config.usdc);
  const currency0 = tokenFirst ? token : config.usdc;
  const currency1 = tokenFirst ? config.usdc : token;
  const ratioNumerator = tokenFirst ? usdcRawPerToken : 10n ** 18n;
  const ratioDenominator = tokenFirst ? 10n ** 18n : usdcRawPerToken;
  const sqrtPriceX96 = integerSqrt((ratioNumerator * Q192) / ratioDenominator);
  const key = [currency0, currency1, FEE, TICK_SPACING, config.hook];
  const poolId = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(
    ['address', 'address', 'uint24', 'int24', 'address'], key,
  ));
  const usdcAmount = 100_000n * 10n ** 6n;
  const amount0 = tokenFirst ? tokenAmount : usdcAmount;
  const amount1 = tokenFirst ? usdcAmount : tokenAmount;
  const lower = sqrtAtTick(TICK_LOWER);
  const upper = sqrtAtTick(TICK_UPPER);
  const liquidity0 = (amount0 * sqrtPriceX96 * upper) / ((upper - sqrtPriceX96) * Q96);
  const liquidity1 = (amount1 * Q96) / (sqrtPriceX96 - lower);
  const liquidity = (liquidity0 < liquidity1 ? liquidity0 : liquidity1) * 999_999n / 1_000_000n;
  return { symbol, token, key, poolId, sqrtPriceX96, targetTick: initialTick(sqrtPriceX96), amount0, amount1, liquidity };
}

const pools = [
  makePool('PEPE', config.pepe, 1_000n, 100_000_000n * 10n ** 18n),
  makePool('DOGE', config.doge, 100_000n, 1_000_000n * 10n ** 18n),
];

async function main() {
  const provider = new ethers.JsonRpcProvider(config.rpc);
  const privateKey = env.PRIVATE_KEY.startsWith('0x') ? env.PRIVATE_KEY : `0x${env.PRIVATE_KEY}`;
  const wallet = new ethers.Wallet(privateKey, provider);
  const network = await provider.getNetwork();
  if (network.chainId !== BigInt(config.chainId)) throw new Error(`Wrong chain ${network.chainId}; expected ${config.chainId}`);

  const hookInterface = new ethers.Interface([
    'function owner() view returns(address)',
    `function authorizePool(${keyType},address,int24,uint32)`,
    'function poolConfigs(bytes32) view returns(bool authorized,address curator,int24 targetTick,uint32 lastRebalanceTime,uint8 pricingTier,uint8 baseTokenIndex,uint128 minQualifyingSwap,uint32 lastVerifiedBlock,uint32 lockBlocks,bytes32 benchmarkPoolId)',
  ]);
  const managerInterface = new ethers.Interface([`function initialize(${keyType},uint160) returns(int24)`]);
  const ledgerInterface = new ethers.Interface(['function setRate(bytes32,uint128)', 'function owner() view returns(address)']);
  const custodyInterface = new ethers.Interface([`function openPosition(${keyType},int24,int24,uint128,uint128,uint128,uint256) returns(uint256)`]);
  const tokenInterface = new ethers.Interface([
    'function balanceOf(address) view returns(uint256)',
    'function approve(address,uint256) returns(bool)',
    'function mint(address,uint256)',
  ]);
  const stateInterface = new ethers.Interface([
    'function getSlot0(bytes32) view returns(uint160 sqrtPriceX96,int24 tick,uint24 protocolFee,uint24 lpFee)',
    'function getLiquidity(bytes32) view returns(uint128)',
  ]);
  const executorInterface = new ethers.Interface(['function execute(bytes32,bytes) payable']);

  const ownerResult = await provider.call({ to: config.hook, data: hookInterface.encodeFunctionData('owner') });
  const owner = hookInterface.decodeFunctionResult('owner', ownerResult)[0];
  const ledgerOwnerResult = await provider.call({ to: config.ledger, data: ledgerInterface.encodeFunctionData('owner') });
  const ledgerOwner = ledgerInterface.decodeFunctionResult('owner', ledgerOwnerResult)[0];
  if (owner.toLowerCase() !== wallet.address.toLowerCase() || ledgerOwner.toLowerCase() !== wallet.address.toLowerCase()) {
    throw new Error(`Signer ${wallet.address} is not both hook owner (${owner}) and ledger owner (${ledgerOwner})`);
  }
  const delegateCode = await provider.getCode(DELEGATE);
  if (delegateCode === '0x') throw new Error(`MetaMask delegate is not deployed on chain ${config.chainId}`);

  for (const pool of pools) {
    const cfgData = await provider.call({ to: config.hook, data: hookInterface.encodeFunctionData('poolConfigs', [pool.poolId]) });
    const poolConfig = hookInterface.decodeFunctionResult('poolConfigs', cfgData);
    const slotData = await provider.call({ to: config.state, data: stateInterface.encodeFunctionData('getSlot0', [pool.poolId]) });
    const slot = stateInterface.decodeFunctionResult('getSlot0', slotData);
    const liquidityData = await provider.call({ to: config.state, data: stateInterface.encodeFunctionData('getLiquidity', [pool.poolId]) });
    const activeLiquidity = stateInterface.decodeFunctionResult('getLiquidity', liquidityData)[0];
    if (poolConfig.authorized || slot.sqrtPriceX96 !== 0n || activeLiquidity !== 0n) {
      throw new Error(`${pool.symbol} pool is not pristine: authorized=${poolConfig.authorized}, sqrt=${slot.sqrtPriceX96}, liquidity=${activeLiquidity}`);
    }
  }

  const tokenRequirements = new Map([
    [config.usdc, 200_000n * 10n ** 6n],
    [config.pepe, 100_000_000n * 10n ** 18n],
    [config.doge, 1_000_000n * 10n ** 18n],
  ]);
  const executions = [];
  for (const [token, required] of tokenRequirements) {
    const balanceData = await provider.call({ to: token, data: tokenInterface.encodeFunctionData('balanceOf', [wallet.address]) });
    const balance = tokenInterface.decodeFunctionResult('balanceOf', balanceData)[0];
    if (balance < required) {
      executions.push([token, 0n, tokenInterface.encodeFunctionData('mint', [wallet.address, required - balance])]);
    }
    executions.push([token, 0n, tokenInterface.encodeFunctionData('approve', [config.custody, required])]);
  }

  const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
  for (const pool of pools) {
    executions.push([config.hook, 0n, hookInterface.encodeFunctionData('authorizePool', [pool.key, wallet.address, pool.targetTick, 1])]);
    executions.push([config.manager, 0n, managerInterface.encodeFunctionData('initialize', [pool.key, pool.sqrtPriceX96])]);
    executions.push([config.ledger, 0n, ledgerInterface.encodeFunctionData('setRate', [pool.poolId, RATE_WAD])]);
    executions.push([config.custody, 0n, custodyInterface.encodeFunctionData('openPosition', [
      pool.key, TICK_LOWER, TICK_UPPER, pool.liquidity, pool.amount0, pool.amount1, deadline,
    ])]);
  }

  const mode = `0x01${'00'.repeat(31)}`;
  const executionData = ethers.AbiCoder.defaultAbiCoder().encode(['tuple(address target,uint256 value,bytes callData)[]'], [executions]);
  const data = executorInterface.encodeFunctionData('execute(bytes32,bytes)', [mode, executionData]);
  const txRequest = { to: wallet.address, data, value: 0n };
  const currentCode = await provider.getCode(wallet.address);

  if (networkName === 'base') {
    if (currentCode !== '0x') throw new Error(`Base owner already has unexpected code ${currentCode}`);
    const nonce = await provider.getTransactionCount(wallet.address, 'pending');
    const authorization = await wallet.authorize({ address: DELEGATE, chainId: config.chainId, nonce: nonce + 1 });
    txRequest.type = 4;
    txRequest.authorizationList = [authorization];
  } else {
    const expectedCode = `0xef0100${DELEGATE.slice(2).toLowerCase()}`;
    if (currentCode.toLowerCase() !== expectedCode) throw new Error(`Ethereum owner delegation mismatch: ${currentCode}`);
  }

  const estimate = await wallet.estimateGas(txRequest);
  console.log(JSON.stringify({
    network: networkName,
    chainId: config.chainId,
    signer: wallet.address,
    executionCount: executions.length,
    estimatedGas: estimate.toString(),
    pools: pools.map((pool) => ({
      symbol: pool.symbol,
      poolId: pool.poolId,
      sqrtPriceX96: pool.sqrtPriceX96.toString(),
      targetTick: pool.targetTick,
      liquidity: pool.liquidity.toString(),
      amount0: pool.amount0.toString(),
      amount1: pool.amount1.toString(),
    })),
    broadcast,
  }, null, 2));

  if (!broadcast) return;
  txRequest.gasLimit = estimate * 125n / 100n;
  txRequest.nonce = await provider.getTransactionCount(wallet.address, 'pending');
  txRequest.chainId = config.chainId;
  if (txRequest.type === undefined) txRequest.type = 2;
  const feeData = await provider.getFeeData();
  txRequest.maxPriorityFeePerGas = feeData.maxPriorityFeePerGas ?? 1_000_000_000n;
  txRequest.maxFeePerGas = feeData.maxFeePerGas ?? ((feeData.gasPrice ?? 1_000_000_000n) * 2n);
  const signedTransaction = await wallet.signTransaction(txRequest);
  const transactionHash = ethers.keccak256(signedTransaction);
  console.log(`transactionHash=${transactionHash}`);

  const sendRaw = async (rpcProvider) => Promise.race([
    rpcProvider.send('eth_sendRawTransaction', [signedTransaction])
      .then((hash) => ({ hash }))
      .catch((error) => ({ error })),
    new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), 20_000)),
  ]);
  const primaryResult = await sendRaw(provider);
  if (!primaryResult.hash) {
    console.warn(primaryResult.timeout ? 'Primary RPC submission timed out; trying fallback RPC.' : `Primary RPC rejected submission: ${primaryResult.error?.shortMessage || primaryResult.error?.message}`);
    const fallbackProvider = new ethers.JsonRpcProvider(config.fallbackRpc);
    const fallbackResult = await sendRaw(fallbackProvider);
    if (!fallbackResult.hash) {
      const known = await provider.getTransaction(transactionHash);
      if (!known) throw fallbackResult.error || new Error('Both RPC submissions timed out and the transaction is not visible');
    }
  }

  const receipt = await provider.waitForTransaction(transactionHash, 1, 240_000);
  if (!receipt) throw new Error(`Timed out waiting for ${transactionHash}`);
  if (receipt.status !== 1) throw new Error(`Transaction reverted: ${transactionHash}`);
  console.log(`confirmedBlock=${receipt.blockNumber} gasUsed=${receipt.gasUsed}`);

  for (const pool of pools) {
    const slotData = await provider.call({ to: config.state, data: stateInterface.encodeFunctionData('getSlot0', [pool.poolId]) });
    const slot = stateInterface.decodeFunctionResult('getSlot0', slotData);
    const liquidityData = await provider.call({ to: config.state, data: stateInterface.encodeFunctionData('getLiquidity', [pool.poolId]) });
    const activeLiquidity = stateInterface.decodeFunctionResult('getLiquidity', liquidityData)[0];
    if (slot.sqrtPriceX96 === 0n || activeLiquidity === 0n) throw new Error(`${pool.symbol} post-deployment validation failed`);
    console.log(`${pool.symbol} poolId=${pool.poolId} tick=${slot.tick} liquidity=${activeLiquidity}`);
  }
}

main().catch((error) => {
  console.error(error.shortMessage || error.message || error);
  process.exitCode = 1;
});
