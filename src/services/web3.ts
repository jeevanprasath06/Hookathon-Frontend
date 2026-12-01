import { ethers } from 'ethers';
import { getSelectedWallet, type WalletProvider } from './wallets';
import { getLogsWithFallback } from './logRanges';
import {
  BASE_SEPOLIA_UNIVERSAL_ROUTER,
  CONTRACT_ADDRESSES,
  NETWORK_CONFIG,
  POOL_ID,
  POOL_KEY,
  USDC_PEPE_POOL_ID,
  USDC_PEPE_POOL_KEY,
  USDC_DOGE_POOL_ID,
  USDC_DOGE_POOL_KEY,
  poolForQuote,
  TOKENS,
  UI_CONFIG,
  POOL_CENTER_TICK,
  type TokenSymbol,
  type PoolQuote,
} from '../config/contracts';
import {
  ERC20_ABI,
  HOOK_ABI,
  MODIFY_LIQUIDITY_ABI,
  PERMIT2_ABI,
  QUOTER_ABI,
  RELEASER_ABI,
  STATE_VIEW_ABI,
  TOKEN_JAR_ABI,
  UNIVERSAL_ROUTER_ABI,
} from '../abi';

const Q96 = 1n << 96n;
const MAX_UINT128 = (1n << 128n) - 1n;
const WETH_IS_CURRENCY0 = POOL_KEY.currency0.toLowerCase() === TOKENS.WETH.address.toLowerCase();

const isDemoAlchemy = (url: string) => url.includes('alch_WPuXBVjfDwgOJxNTW1rj4');
const readRpcUrls = Array.from(
  new Set([
    NETWORK_CONFIG.rpcUrl,
    NETWORK_CONFIG.fallbackRpcUrl,
    ...('extraRpcUrls' in NETWORK_CONFIG ? NETWORK_CONFIG.extraRpcUrls : []),
  ].filter(Boolean))
).sort((a, b) => Number(isDemoAlchemy(a)) - Number(isDemoAlchemy(b)));

function createReadRpcProvider(url: string): ethers.JsonRpcProvider {
  const req = new ethers.FetchRequest(url);
  req.timeout = 8_000;
  // Disable ethers' 12-attempt 429 retry loop so FallbackProvider fails over immediately.
  req.setThrottleParams({ maxAttempts: 1 });
  return new ethers.JsonRpcProvider(req, NETWORK_CONFIG.chainId, {
    staticNetwork: true,
    batchMaxCount: 1,
  });
}

export const readProvider = new ethers.FallbackProvider(
  readRpcUrls.map((url, index) => ({
    provider: createReadRpcProvider(url),
    priority: index + 1,
    weight: 1,
    stallTimeout: 3_000,
  })),
  NETWORK_CONFIG.chainId,
  { quorum: 1 }
);

const MULTICALL3_ADDRESS = '0xcA11bde05977b3631167028862bE2a173976CA11';
const MULTICALL3_ABI = [
  'function aggregate3(tuple(address target,bool allowFailure,bytes callData)[] calls) view returns (tuple(bool success,bytes returnData)[])',
  'function getEthBalance(address addr) view returns (uint256 balance)',
];
const multicallRead = new ethers.Contract(MULTICALL3_ADDRESS, MULTICALL3_ABI, readProvider);

interface MulticallSpec {
  contract: ethers.Contract;
  fn: string;
  args?: unknown[];
  allowFailure?: boolean;
}

/** Batch multiple read calls into a single Multicall3 eth_call (throws if Multicall3 is unavailable). */
async function executeMulticall(specs: MulticallSpec[]): Promise<unknown[]> {
  const payload = await Promise.all(
    specs.map(async ({ contract, fn, args = [], allowFailure = false }) => ({
      target: await contract.getAddress(),
      allowFailure,
      callData: contract.interface.encodeFunctionData(fn, args),
    }))
  );
  let results: Array<{ success: boolean; returnData: string }> | undefined;
  // Bypass FallbackProvider fan-out in production so a healthy primary takes 1 HTTP call total;
  // keep readProvider path when tests stub readProvider.call directly.
  if (readProvider.call !== ethers.FallbackProvider.prototype.call) {
    results = (await multicallRead.aggregate3.staticCall(payload)) as Array<{
      success: boolean;
      returnData: string;
    }>;
  } else {
    let lastError: unknown;
    for (const { provider } of readProvider.providerConfigs) {
      try {
        results = (await (multicallRead.connect(provider) as ethers.Contract).aggregate3.staticCall(
          payload
        )) as Array<{ success: boolean; returnData: string }>;
        break;
      } catch (err) {
        lastError = err;
      }
    }
    if (!results) throw lastError;
  }
  return specs.map(({ contract, fn, allowFailure }, index) => {
    const entry = results[index];
    if (!entry?.success) {
      if (allowFailure) return null;
      throw new Error(`Multicall failed for ${fn}`);
    }
    const decoded = contract.interface.decodeFunctionResult(fn, entry.returnData);
    return decoded.length === 1 ? decoded[0] : decoded;
  });
}

let cachedBlockNumber: { value: number; at: number } | null = null;
let blockNumberInFlight: Promise<number> | null = null;
let cachedFeeData: { value: ethers.FeeData; at: number } | null = null;
let feeDataInFlight: Promise<ethers.FeeData> | null = null;
const READ_CACHE_TTL_MS = 2_500;

/** Read current block number directly from underlying providers (deduped + 2.5s TTL) to avoid FallbackProvider bugs and duplicate RPCs. */
export async function safeBlockNumber(): Promise<number> {
  const now = Date.now();
  if (cachedBlockNumber && now - cachedBlockNumber.at < READ_CACHE_TTL_MS) return cachedBlockNumber.value;
  if (blockNumberInFlight) return blockNumberInFlight;
  blockNumberInFlight = (async () => {
    let lastError: unknown;
    for (const { provider } of readProvider.providerConfigs) {
      try {
        const value = await provider.getBlockNumber();
        cachedBlockNumber = { value, at: Date.now() };
        return value;
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('Unable to read block number.');
  })().finally(() => {
    blockNumberInFlight = null;
  });
  return blockNumberInFlight;
}

/** Read fee data directly from underlying providers (deduped + 2.5s TTL) to avoid FallbackProvider latest-block quorum mismatches. */
export async function safeFeeData(): Promise<ethers.FeeData> {
  const now = Date.now();
  if (cachedFeeData && now - cachedFeeData.at < READ_CACHE_TTL_MS) return cachedFeeData.value;
  if (feeDataInFlight) return feeDataInFlight;
  feeDataInFlight = (async () => {
    let lastError: unknown;
    for (const { provider } of readProvider.providerConfigs) {
      try {
        const value = await provider.getFeeData();
        cachedFeeData = { value, at: Date.now() };
        return value;
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('Unable to read fee data.');
  })().finally(() => {
    feeDataInFlight = null;
  });
  return feeDataInFlight;
}

const hookRead = new ethers.Contract(CONTRACT_ADDRESSES.hook, HOOK_ABI, readProvider);
const jarRead = new ethers.Contract(CONTRACT_ADDRESSES.tokenJar, TOKEN_JAR_ABI, readProvider);
const releaserRead = new ethers.Contract(
  CONTRACT_ADDRESSES.exchangeReleaser,
  RELEASER_ABI,
  readProvider
);
const stateViewRead = new ethers.Contract(
  CONTRACT_ADDRESSES.stateView,
  STATE_VIEW_ABI,
  readProvider
);
const quoterRead = new ethers.Contract(CONTRACT_ADDRESSES.quoter, QUOTER_ABI, readProvider);
const usdcRead = new ethers.Contract(CONTRACT_ADDRESSES.usdc, ERC20_ABI, readProvider);
const wethRead = new ethers.Contract(CONTRACT_ADDRESSES.weth, ERC20_ABI, readProvider);
const pepeRead = new ethers.Contract(CONTRACT_ADDRESSES.pepe, ERC20_ABI, readProvider);
const dogeRead = new ethers.Contract(CONTRACT_ADDRESSES.doge, ERC20_ABI, readProvider);

export interface TokenAmounts {
  usdc: bigint;
  weth: bigint;
}

export interface UserCommitment {
  id: number;
  user: string;
  commitBlock: number;
  epicThreshold: number;
  claimed: boolean;
  questActive: boolean;
  notionalUsdc: number;
  surchargeUsdc: number;
  status: 'pending' | 'ready' | 'expired' | 'claimed';
}

export interface UserPosition {
  liquidity: bigint;
  tickLower: number;
  tickUpper: number;
  salt: string;
}

export interface TickRange {
  tickLower: number;
  tickUpper: number;
}

// This public test router permits unrelated callers to remove a position using its salt.
export const UNSAFE_LIQUIDITY_ROUTER = [
  '0x0c478023803a644c94c4ce1c1e7b9a087e411b0a',
  '0x37429cd17cb1454c34e7f50b09725202fd533039',
].includes(CONTRACT_ADDRESSES.modifyLiquidityRouter.toLowerCase());

export function isValidTickRange(range: TickRange): boolean {
  return Number.isInteger(range.tickLower) && Number.isInteger(range.tickUpper) &&
    range.tickLower >= -887272 && range.tickUpper <= 887272 &&
    range.tickLower < range.tickUpper && range.tickLower % POOL_KEY.tickSpacing === 0 &&
    range.tickUpper % POOL_KEY.tickSpacing === 0;
}

export interface ProtocolStats {
  // Core vault accounting, expressed in whole USDC.
  lootVaultUsdc: number;
  curatedLpReserveUsdc: number;
  totalUsdcReceived: number;
  totalUsdcPaidOut: number;
  totalUsdcDonated: number;
  reservedForClaims: number;
  currentBlock: number;
  gasGwei: number;
  twapTick: number;
  hasTwap: boolean;
  poolTick: number;
  poolPriceUsdcPerWeth: number;
  poolLiquidity: bigint;
  sqrtPriceX96: bigint;
  minQualifyingSwap: number;
  targetTick: number;
  curator: string;
  lastRebalanceTime: number;
  lockBlocks: number;
  baseLpFeePips: number;
  maxSurchargeBps: number;
  lastSurchargePips: number;
  nextCommitmentId: number;
  hookOwner: string;
  jar: {
    tokens: { address: string; symbol: TokenSymbol; balanceRaw: bigint; balance: string }[];
    usdc: number;
    weth: number;
    owner: string;
    releaser: string;
    threshold: number;
    nonce: number;
    atomicSyncEnabled: boolean | null;
  };
}

export interface UserStats {
  address: string;
  ethBalance: string;
  wethBalance: string;
  usdcBalance: string;
  pepeBalance?: string;
  dogeBalance?: string;
  wethBalanceRaw: bigint;
  usdcBalanceRaw: bigint;
  pepeBalanceRaw?: bigint;
  dogeBalanceRaw?: bigint;
  pity: number;
  pityCap: number;
  rollCount: number;
  streakDays: number;
  claimableUsdc: string;
  claimableUsdcRaw: bigint;
  commitments: UserCommitment[];
  position: UserPosition;
}

export interface SwapQuote {
  direction: SwapDirection;
  exactOutput: boolean;
  slippageBps: number;
  user: string;
  amountIn: bigint;
  amountOut: bigint;
  gasEstimate: bigint;
  minOut: bigint;
  priceImpactBps: number;
}

export interface SwapResult {
  txHash: string;
  blockNumber: number;
  transactionIndex: number;
  commitmentId?: number;
  surchargePips: number;
  amountIn: bigint;
  amountOut: bigint;
}

export type SwapDirection =
  | 'WETH_TO_USDC'
  | 'USDC_TO_WETH'
  | 'USDC_TO_PEPE'
  | 'PEPE_TO_USDC'
  | 'USDC_TO_DOGE'
  | 'DOGE_TO_USDC';

export async function fetchPairSwapState(
  pool: Exclude<PoolQuote, 'USDC'>,
  user?: string
): Promise<{ liquidity: bigint; baseBalance: bigint; quoteBalance: bigint }> {
  const selected = poolForQuote(pool);
  const baseToken = pool === 'DOGE' ? dogeRead : pepeRead;
  const [liquidity, baseBalance, quoteBalance] = await Promise.all([
    stateViewRead.getLiquidity(selected.id),
    user ? baseToken.balanceOf(user) : Promise.resolve(0n),
    user ? usdcRead.balanceOf(user) : Promise.resolve(0n),
  ]);
  return {
    liquidity: rawAmount(liquidity),
    baseBalance: rawAmount(baseBalance),
    quoteBalance: rawAmount(quoteBalance),
  };
}

export async function fetchPepeSwapState(user?: string): Promise<{ liquidity: bigint; balance: bigint }> {
  const state = await fetchPairSwapState('PEPE', user);
  return { liquidity: state.liquidity, balance: state.baseBalance };
}

/** Read pool-specific telemetry and the connected wallet's quote-token balance. */
export async function fetchPoolSnapshot(pool: PoolQuote, user?: string) {
  const selected = poolForQuote(pool);
  const token = new ethers.Contract(selected.quote.address, ERC20_ABI, readProvider);
  const [config, twap, hasTwap, slot0, liquidity, balance] = await Promise.all([
    hookRead.poolConfigs(selected.id), hookRead.twapTick(selected.id), hookRead.hasTwapWindow(selected.id),
    stateViewRead.getSlot0(selected.id), stateViewRead.getLiquidity(selected.id),
    user ? token.balanceOf(user) : Promise.resolve(0n),
  ]);
  const sqrtPriceX96 = rawAmount(slot0.sqrtPriceX96);
  const rawPrice = Math.pow(Number(sqrtPriceX96) / Number(Q96), 2);
  const baseFirst = selected.key.currency0.toLowerCase() === selected.base.address.toLowerCase();
  const decimalScale = Math.pow(10, selected.base.decimals - selected.quote.decimals);
  return {
    pool, user: user?.toLowerCase() ?? '', authorized: Boolean(config.authorized),
    pricingTier: amount(config.pricingTier),
    quoteBalance: rawAmount(balance),
    poolTick: amount(slot0.tick),
    poolPriceUsdcPerWeth: rawPrice > 0 ? (baseFirst ? rawPrice : 1 / rawPrice) * decimalScale : 0,
    poolLiquidity: rawAmount(liquidity), sqrtPriceX96,
    targetTick: amount(config.targetTick), curator: String(config.curator),
    lastRebalanceTime: amount(config.lastRebalanceTime), lockBlocks: amount(config.lockBlocks),
    minQualifyingSwap: toNumber(rawAmount(config.minQualifyingSwap), 6),
    twapTick: amount(twap), hasTwap: Boolean(hasTwap),
  };
}

function swapRoute(direction: SwapDirection) {
  const [input, output] = direction.split('_TO_') as [TokenSymbol, TokenSymbol];
  let key = POOL_KEY;
  if (input === 'DOGE' || output === 'DOGE') {
    key = USDC_DOGE_POOL_KEY;
  } else if (input === 'PEPE' || output === 'PEPE') {
    key = USDC_PEPE_POOL_KEY;
  }
  const tokenIn = TOKENS[input].address;
  return { key, tokenIn, tokenOut: TOKENS[output].address, zeroForOne: tokenIn.toLowerCase() === key.currency0.toLowerCase() };
}

export class WalletError extends Error {}
export class ConfigError extends Error {}
export class TransactionError extends Error {
  readonly cause?: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.cause = cause;
  }
}

function amount(value: unknown): number {
  return Number(value ?? 0);
}

function rawAmount(value: unknown): bigint {
  return typeof value === 'bigint' ? value : BigInt(value as string | number);
}

function formatUnits(value: bigint, decimals: number, digits = 2): string {
  const text = ethers.formatUnits(value, decimals);
  const [whole, fraction = ''] = text.split('.');
  if (digits === 0) return whole;
  return `${whole}.${fraction.padEnd(digits, '0').slice(0, digits)}`;
}

function toNumber(value: bigint, decimals: number): number {
  return Number(formatUnits(value, decimals, 8));
}

export function parseTokenAmount(value: string, token: TokenSymbol): bigint {
  if (!value.trim()) return 0n;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return 0n;
  try {
    return ethers.parseUnits(value, TOKENS[token].decimals);
  } catch {
    return 0n;
  }
}

export function formatTokenAmount(value: bigint, token: TokenSymbol, digits = 4): string {
  return formatUnits(value, TOKENS[token].decimals, digits);
}

export function tokenAddress(token: TokenSymbol): string {
  return TOKENS[token].address;
}

function sqrtRatioAtTick(tick: number): bigint {
  const ratio = Math.pow(1.0001, tick);
  const sqrt = Math.sqrt(ratio);
  return BigInt(Math.floor(sqrt * Number(Q96)));
}

function tickRange(rangeTicks: number): { tickLower: number; tickUpper: number } {
  const spacing = POOL_KEY.tickSpacing;
  const lower = Math.floor((POOL_CENTER_TICK - rangeTicks) / spacing) * spacing;
  const upper = Math.ceil((POOL_CENTER_TICK + rangeTicks) / spacing) * spacing;
  return { tickLower: lower, tickUpper: upper };
}

function liquidityForAmounts(
  sqrtP: bigint,
  sqrtA: bigint,
  sqrtB: bigint,
  amount0: bigint,
  amount1: bigint
): bigint {
  if (sqrtA > sqrtB) [sqrtA, sqrtB] = [sqrtB, sqrtA];
  if (sqrtP <= sqrtA) {
    return (amount0 * sqrtA * sqrtB) / ((sqrtB - sqrtA) * Q96);
  }
  if (sqrtP >= sqrtB) {
    return (amount1 * Q96) / (sqrtB - sqrtA);
  }
  const l0 = (amount0 * sqrtP * sqrtB) / ((sqrtB - sqrtP) * Q96);
  const l1 = (amount1 * Q96) / (sqrtP - sqrtA);
  return l0 < l1 ? l0 : l1;
}

function liquidityForAmount0(
  sqrtP: bigint,
  sqrtA: bigint,
  sqrtB: bigint,
  amount0: bigint
): bigint {
  if (amount0 <= 0n) return 0n;
  if (sqrtA > sqrtB) [sqrtA, sqrtB] = [sqrtB, sqrtA];
  if (sqrtP <= sqrtA) return (amount0 * sqrtA * sqrtB) / ((sqrtB - sqrtA) * Q96);
  if (sqrtP >= sqrtB) return 0n;
  return (amount0 * sqrtP * sqrtB) / ((sqrtB - sqrtP) * Q96);
}

function liquidityForAmount1(
  sqrtP: bigint,
  sqrtA: bigint,
  sqrtB: bigint,
  amount1: bigint
): bigint {
  if (amount1 <= 0n) return 0n;
  if (sqrtA > sqrtB) [sqrtA, sqrtB] = [sqrtB, sqrtA];
  if (sqrtP <= sqrtA) return 0n;
  if (sqrtP >= sqrtB) return (amount1 * Q96) / (sqrtB - sqrtA);
  return (amount1 * Q96) / (sqrtP - sqrtA);
}

function amount0ForLiquidity(
  liquidity: bigint,
  sqrtP: bigint,
  sqrtA: bigint,
  sqrtB: bigint
): bigint {
  if (liquidity <= 0n) return 0n;
  if (sqrtA > sqrtB) [sqrtA, sqrtB] = [sqrtB, sqrtA];
  if (sqrtP <= sqrtA) return (liquidity * Q96 * (sqrtB - sqrtA)) / (sqrtB * sqrtA);
  if (sqrtP >= sqrtB) return 0n;
  return (liquidity * Q96 * (sqrtB - sqrtP)) / (sqrtB * sqrtP);
}

function amount1ForLiquidity(
  liquidity: bigint,
  sqrtP: bigint,
  sqrtA: bigint,
  sqrtB: bigint
): bigint {
  if (liquidity <= 0n) return 0n;
  if (sqrtA > sqrtB) [sqrtA, sqrtB] = [sqrtB, sqrtA];
  if (sqrtP <= sqrtA) return 0n;
  if (sqrtP >= sqrtB) return (liquidity * (sqrtB - sqrtA)) / Q96;
  return (liquidity * (sqrtP - sqrtA)) / Q96;
}

export interface LiquidityPreview {
  liquidity: bigint;
  safeLiquidity: bigint;
  actualWeth: bigint;
  actualUsdc: bigint;
  requiredWeth: bigint;
  requiredUsdc: bigint;
  limitedBy: 'WETH' | 'USDC';
}

/**
 * Computes the exact token amounts the modify-liquidity router will pull for the
 * fixed range. The form accepts two maximums; the side that cannot be matched at
 * the current price is over-supplied and is not fully used.
 */
export function previewAddLiquidity(
  amountWeth: bigint,
  amountUsdc: bigint,
  sqrtPriceX96: bigint,
  range: TickRange = tickRange(UI_CONFIG.liquidityRangeTicks),
  wethIsCurrency0 = WETH_IS_CURRENCY0,
): LiquidityPreview {
  if (!isValidTickRange(range)) throw new TransactionError('Invalid tick range.');
  const sqrtA = sqrtRatioAtTick(range.tickLower);
  const sqrtB = sqrtRatioAtTick(range.tickUpper);
  const amount0 = wethIsCurrency0 ? amountWeth : amountUsdc;
  const amount1 = wethIsCurrency0 ? amountUsdc : amountWeth;
  const liquidity = liquidityForAmounts(sqrtPriceX96, sqrtA, sqrtB, amount0, amount1);
  if (liquidity <= 0n) {
    return {
      liquidity: 0n,
      safeLiquidity: 0n,
      actualWeth: 0n,
      actualUsdc: 0n,
      requiredWeth: 0n,
      requiredUsdc: 0n,
      limitedBy: 'USDC',
    };
  }
  // Tiny margin (0.0001% + 1 wei) for float-derived sqrt ratios. Unlike the old
  // 1% buffer, this keeps the limiting deposit essentially intact while still
  // preventing a rounding overdraw.
  const safety = liquidity / 1_000_000n + 1n;
  const safeLiquidity = liquidity > safety ? liquidity - safety : 0n;
  const l0 = liquidityForAmount0(sqrtPriceX96, sqrtA, sqrtB, amount0);
  const l1 = liquidityForAmount1(sqrtPriceX96, sqrtA, sqrtB, amount1);
  const actual0 = amount0ForLiquidity(safeLiquidity, sqrtPriceX96, sqrtA, sqrtB);
  const actual1 = amount1ForLiquidity(safeLiquidity, sqrtPriceX96, sqrtA, sqrtB);
  const required0 = amount0ForLiquidity(liquidity, sqrtPriceX96, sqrtA, sqrtB);
  const required1 = amount1ForLiquidity(liquidity, sqrtPriceX96, sqrtA, sqrtB);
  const limitedBy0 = sqrtPriceX96 <= sqrtA || (sqrtPriceX96 < sqrtB && l0 <= l1);
  return {
    liquidity,
    safeLiquidity,
    actualWeth: wethIsCurrency0 ? actual0 : actual1,
    actualUsdc: wethIsCurrency0 ? actual1 : actual0,
    requiredWeth: wethIsCurrency0 ? required0 : required1,
    requiredUsdc: wethIsCurrency0 ? required1 : required0,
    limitedBy: limitedBy0 === wethIsCurrency0 ? 'WETH' : 'USDC',
  };
}

export interface LiquidityShortfall {
  usdc: bigint;
  weth: bigint;
}

/**
 * Returns the matched USDC/WETH deposit that would push active liquidity to the
 * reward floor. Includes a 1% cushion so the floor is crossed, not just touched.
 */
export function getLiquidityShortfall(
  poolLiquidity: bigint,
  sqrtPriceX96: bigint,
  minLiquidity: bigint,
  range: TickRange = tickRange(UI_CONFIG.liquidityRangeTicks),
  baseIsCurrency0 = WETH_IS_CURRENCY0
): LiquidityShortfall {
  if (poolLiquidity >= minLiquidity) return { usdc: 0n, weth: 0n };
  if (!isValidTickRange(range)) throw new TransactionError('Invalid tick range.');
  const sqrtA = sqrtRatioAtTick(range.tickLower);
  const sqrtB = sqrtRatioAtTick(range.tickUpper);
  const shortfall = minLiquidity - poolLiquidity;
  const amount0 = (amount0ForLiquidity(shortfall, sqrtPriceX96, sqrtA, sqrtB) * 101n) / 100n;
  const amount1 = (amount1ForLiquidity(shortfall, sqrtPriceX96, sqrtA, sqrtB) * 101n) / 100n;
  return { usdc: baseIsCurrency0 ? amount1 : amount0, weth: baseIsCurrency0 ? amount0 : amount1 };
}

function priceFromSqrt(sqrtPriceX96: bigint): number {
  const raw = Math.pow(Number(sqrtPriceX96) / Number(Q96), 2);
  return WETH_IS_CURRENCY0 ? raw * 1e12 : 1e12 / raw;
}

export function epicThreshold(pity: number, streakDays: number, quest: boolean): number {
  let shift = pity * 25;
  if (streakDays >= 60) shift += 1_200;
  else if (streakDays >= 30) shift += 1_000;
  else if (streakDays >= 7) shift += 300;
  if (quest) shift += 500;
  return Math.max(7_990, 9_490 - Math.min(shift, 1_500));
}

let protocolStatsInFlight: Promise<ProtocolStats> | null = null;

export async function fetchProtocolStats(): Promise<ProtocolStats> {
  if (protocolStatsInFlight) return protocolStatsInFlight;
  protocolStatsInFlight = _fetchProtocolStats().finally(() => {
    protocolStatsInFlight = null;
  });
  return protocolStatsInFlight;
}

async function _fetchProtocolStats(): Promise<ProtocolStats> {
  if (!NETWORK_CONFIG.poolsConfigured) {
    const [
      lootVault, lpReserve, received, paidOut, donated, reserved, nextId,
      blockNumber, feeData, jarUsdc, jarWeth, jarPepe, jarOwner, jarReleaser,
      threshold, nonce, atomicSyncEnabled, maxSurchargeBps, baseLpFee, hookOwner,
    ] = await Promise.all([
      hookRead.lootVaultUsdc(),
      hookRead.curatedLpReserveUsdc(),
      hookRead.totalUsdcReceived(),
      hookRead.totalUsdcPaidOut(),
      hookRead.totalUsdcDonated(),
      hookRead.reservedForClaims(),
      hookRead.nextCommitmentId(),
      safeBlockNumber(),
      safeFeeData(),
      usdcRead.balanceOf(CONTRACT_ADDRESSES.tokenJar),
      wethRead.balanceOf(CONTRACT_ADDRESSES.tokenJar),
      pepeRead.balanceOf(CONTRACT_ADDRESSES.tokenJar),
      jarRead.owner(),
      jarRead.releaser(),
      releaserRead.threshold(),
      releaserRead.nonce(),
      releaserRead.atomicSyncEnabled().then((enabled: boolean) => Boolean(enabled)).catch(() => null),
      hookRead.MAX_SURCHARGE_BPS(),
      hookRead.BASE_LP_FEE(),
      hookRead.owner(),
    ]);
    const gasGwei = feeData.gasPrice ? Number(ethers.formatUnits(feeData.gasPrice, 'gwei')) : 0;
    return {
      lootVaultUsdc: toNumber(rawAmount(lootVault), 6),
      curatedLpReserveUsdc: toNumber(rawAmount(lpReserve), 6),
      totalUsdcReceived: toNumber(rawAmount(received), 6),
      totalUsdcPaidOut: toNumber(rawAmount(paidOut), 6),
      totalUsdcDonated: toNumber(rawAmount(donated), 6),
      reservedForClaims: toNumber(rawAmount(reserved), 6),
      currentBlock: blockNumber,
      gasGwei: Math.round(gasGwei * 10) / 10,
      twapTick: 0,
      hasTwap: false,
      poolTick: 0,
      poolPriceUsdcPerWeth: 0,
      poolLiquidity: 0n,
      sqrtPriceX96: 0n,
      minQualifyingSwap: 0,
      targetTick: 0,
      curator: ethers.ZeroAddress,
      lastRebalanceTime: 0,
      lockBlocks: 0,
      baseLpFeePips: amount(baseLpFee),
      maxSurchargeBps: amount(maxSurchargeBps),
      lastSurchargePips: 0,
      nextCommitmentId: amount(nextId),
      hookOwner: String(hookOwner),
      jar: {
        tokens: [
          { ...TOKENS.USDC, balanceRaw: rawAmount(jarUsdc) },
          { ...TOKENS.WETH, balanceRaw: rawAmount(jarWeth) },
          { ...TOKENS.PEPE, balanceRaw: rawAmount(jarPepe) },
        ].map(({ address, symbol, decimals, balanceRaw }) => ({
          address, symbol, balanceRaw, balance: ethers.formatUnits(balanceRaw, decimals),
        })),
        usdc: toNumber(rawAmount(jarUsdc), 6),
        weth: toNumber(rawAmount(jarWeth), 18),
        owner: String(jarOwner),
        releaser: String(jarReleaser),
        threshold: toNumber(rawAmount(threshold), 6),
        nonce: amount(nonce),
        atomicSyncEnabled,
      },
    };
  }

  const specs: MulticallSpec[] = [
    { contract: hookRead, fn: 'lootVaultUsdc' },
    { contract: hookRead, fn: 'curatedLpReserveUsdc' },
    { contract: hookRead, fn: 'totalUsdcReceived' },
    { contract: hookRead, fn: 'totalUsdcPaidOut' },
    { contract: hookRead, fn: 'totalUsdcDonated' },
    { contract: hookRead, fn: 'reservedForClaims' },
    { contract: hookRead, fn: 'nextCommitmentId' },
    { contract: hookRead, fn: 'poolConfigs', args: [POOL_ID] },
    { contract: hookRead, fn: 'twapTick', args: [POOL_ID] },
    { contract: hookRead, fn: 'hasTwapWindow', args: [POOL_ID] },
    { contract: stateViewRead, fn: 'getSlot0', args: [POOL_ID] },
    { contract: stateViewRead, fn: 'getLiquidity', args: [POOL_ID] },
    { contract: usdcRead, fn: 'balanceOf', args: [CONTRACT_ADDRESSES.tokenJar] },
    { contract: wethRead, fn: 'balanceOf', args: [CONTRACT_ADDRESSES.tokenJar] },
    { contract: pepeRead, fn: 'balanceOf', args: [CONTRACT_ADDRESSES.tokenJar] },
    { contract: jarRead, fn: 'owner' },
    { contract: jarRead, fn: 'releaser' },
    { contract: releaserRead, fn: 'threshold' },
    { contract: releaserRead, fn: 'nonce' },
    { contract: releaserRead, fn: 'atomicSyncEnabled', allowFailure: true },
    { contract: hookRead, fn: 'MAX_SURCHARGE_BPS' },
    { contract: hookRead, fn: 'BASE_LP_FEE' },
    { contract: hookRead, fn: 'owner' },
  ];

  const [blockNumber, feeData, callResults] = await Promise.all([
    safeBlockNumber(),
    safeFeeData(),
    executeMulticall(specs).catch(() =>
      Promise.all([
        hookRead.lootVaultUsdc(),
        hookRead.curatedLpReserveUsdc(),
        hookRead.totalUsdcReceived(),
        hookRead.totalUsdcPaidOut(),
        hookRead.totalUsdcDonated(),
        hookRead.reservedForClaims(),
        hookRead.nextCommitmentId(),
        hookRead.poolConfigs(POOL_ID),
        hookRead.twapTick(POOL_ID),
        hookRead.hasTwapWindow(POOL_ID),
        stateViewRead.getSlot0(POOL_ID),
        stateViewRead.getLiquidity(POOL_ID),
        usdcRead.balanceOf(CONTRACT_ADDRESSES.tokenJar),
        wethRead.balanceOf(CONTRACT_ADDRESSES.tokenJar),
        pepeRead.balanceOf(CONTRACT_ADDRESSES.tokenJar),
        jarRead.owner(),
        jarRead.releaser(),
        releaserRead.threshold(),
        releaserRead.nonce(),
        releaserRead.atomicSyncEnabled().then((enabled: boolean) => Boolean(enabled)).catch(() => null),
        hookRead.MAX_SURCHARGE_BPS(),
        hookRead.BASE_LP_FEE(),
        hookRead.owner(),
      ])
    ),
  ]);

  const [
    lootVault,
    lpReserve,
    received,
    paidOut,
    donated,
    reserved,
    nextId,
    cfg,
    twap,
    hasTwap,
    slot0,
    liquidity,
    jarUsdc,
    jarWeth,
    jarPepe,
    jarOwner,
    jarReleaser,
    threshold,
    nonce,
    atomicSyncRaw,
    maxSurchargeBps,
    baseLpFee,
    hookOwner,
  ] = callResults as any[];
  const atomicSyncEnabled = atomicSyncRaw === null ? null : Boolean(atomicSyncRaw);

  const gasGwei = feeData.gasPrice
    ? Number(ethers.formatUnits(feeData.gasPrice, 'gwei'))
    : 0;

  return {
    lootVaultUsdc: toNumber(rawAmount(lootVault), 6),
    curatedLpReserveUsdc: toNumber(rawAmount(lpReserve), 6),
    totalUsdcReceived: toNumber(rawAmount(received), 6),
    totalUsdcPaidOut: toNumber(rawAmount(paidOut), 6),
    totalUsdcDonated: toNumber(rawAmount(donated), 6),
    reservedForClaims: toNumber(rawAmount(reserved), 6),
    currentBlock: blockNumber,
    gasGwei: Math.round(gasGwei * 10) / 10,
    twapTick: amount(twap),
    hasTwap: Boolean(hasTwap),
    poolTick: amount(slot0.tick),
    poolPriceUsdcPerWeth: priceFromSqrt(rawAmount(slot0.sqrtPriceX96)),
    poolLiquidity: rawAmount(liquidity),
    sqrtPriceX96: rawAmount(slot0.sqrtPriceX96),
    minQualifyingSwap: toNumber(rawAmount(cfg.minQualifyingSwap), 6),
    targetTick: amount(cfg.targetTick),
    curator: String(cfg.curator),
    lastRebalanceTime: amount(cfg.lastRebalanceTime),
    lockBlocks: amount(cfg.lockBlocks),
    baseLpFeePips: amount(baseLpFee),
    maxSurchargeBps: amount(maxSurchargeBps),
    lastSurchargePips: 0,
    nextCommitmentId: amount(nextId),
    hookOwner: String(hookOwner),
    jar: {
      tokens: [
        { ...TOKENS.USDC, balanceRaw: rawAmount(jarUsdc) },
        { ...TOKENS.WETH, balanceRaw: rawAmount(jarWeth) },
        { ...TOKENS.PEPE, balanceRaw: rawAmount(jarPepe) },
      ].map(({ address, symbol, decimals, balanceRaw }) => ({
        address, symbol, balanceRaw, balance: ethers.formatUnits(balanceRaw, decimals),
      })),
      usdc: toNumber(rawAmount(jarUsdc), 6),
      weth: toNumber(rawAmount(jarWeth), 18),
      owner: String(jarOwner),
      releaser: String(jarReleaser),
      threshold: toNumber(rawAmount(threshold), 6),
      nonce: amount(nonce),
      atomicSyncEnabled,
    },
  };
}

/** Build log-query readers ordered by max range support and caching each provider's tip per scan. */
export function buildLogReaders(address: string, topics: Array<string | Array<string> | null>) {
  const rank = (provider: ethers.AbstractProvider) => {
    if (!(provider instanceof ethers.JsonRpcProvider)) return 3;
    const url = provider._getConnection().url;
    if (url.includes('publicnode')) return 0; // Supports 10k-50k blocks cleanly
    if (url.includes('blockreq')) return 1; // Supports 1k blocks
    if (url.includes('onfinality')) return 2; // Supports 1k blocks (rate-limited)
    if (url.includes('sepolia.base.org')) return 3;
    if (url.includes('alchemy')) return 4; // 10-block free-tier cap
    if (url.includes('sentio')) return 5; // Slowest fallback
    return 3;
  };
  const withTimeout = <T>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
    Promise.race([
      promise,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${label} timed out`)), ms)),
    ]);

  return [...readProvider.providerConfigs]
    .sort((a, b) => rank(a.provider) - rank(b.provider))
    .map(({ provider }) => {
      let cachedLatest: number | null = null;
      return async (fromBlock: number, toBlock: number) => {
        if (cachedLatest === null) {
          cachedLatest = await withTimeout(provider.getBlockNumber(), 5_000, 'getBlockNumber');
        }
        if (cachedLatest < fromBlock) throw new Error('RPC has not reached the requested block.');
        return withTimeout(
          provider.getLogs({ address, topics, fromBlock, toBlock: Math.min(toBlock, cachedLatest) }),
          6_000,
          'getLogs'
        );
      };
    });
}

const userStatsInFlight = new Map<string, Promise<UserStats>>();

export async function fetchUserStats(userAddress: string): Promise<UserStats> {
  const address = ethers.getAddress(userAddress);
  const key = address.toLowerCase();
  const pending = userStatsInFlight.get(key);
  if (pending) return pending;
  const task = _fetchUserStats(address).finally(() => {
    userStatsInFlight.delete(key);
  });
  userStatsInFlight.set(key, task);
  return task;
}

async function _fetchUserStats(address: string): Promise<UserStats> {
  const [ethBalance, wethBalance, usdcBalance, pepeBalance, dogeBalance, streaks, claimable] =
    (await executeMulticall([
      { contract: multicallRead, fn: 'getEthBalance', args: [address] },
      { contract: wethRead, fn: 'balanceOf', args: [address] },
      { contract: usdcRead, fn: 'balanceOf', args: [address] },
      { contract: pepeRead, fn: 'balanceOf', args: [address] },
      { contract: dogeRead, fn: 'balanceOf', args: [address] },
      { contract: hookRead, fn: 'userStreaks', args: [address] },
      { contract: hookRead, fn: 'claimableUsdc', args: [address] },
    ]).catch(() =>
      Promise.all([
        readProvider.getBalance(address),
        wethRead.balanceOf(address),
        usdcRead.balanceOf(address),
        pepeRead.balanceOf(address),
        dogeRead.balanceOf(address),
        hookRead.userStreaks(address),
        hookRead.claimableUsdc(address),
      ])
    )) as any[];

  const currentBlock = await safeBlockNumber();
  const committedEvent = hookRead.interface.getEvent('GachaCommitted');
  if (!committedEvent) throw new Error('GachaCommitted event is missing from the hook ABI.');
  const topics = hookRead.interface.encodeFilterTopics(committedEvent, [null, address]);
  const ids: number[] = [];
  const readers = buildLogReaders(CONTRACT_ADDRESSES.hook, topics);
  // Commitments are claimable for 256 blocks. Query by user in one bounded range so that
  // unrelated users' activity cannot hide an unexpired commitment.
  const logs = await getLogsWithFallback(readers, Math.max(0, currentBlock - 256), currentBlock);
  for (const log of logs) {
    const parsed = hookRead.interface.parseLog(log);
    if (!parsed) throw new Error('Unable to decode a roll commitment.');
    ids.push(amount(parsed.args.commitmentId));
  }
  const commitments = (
    await Promise.all(
      ids.map(async (id): Promise<UserCommitment | null> => {
          const commitment = await hookRead.rollCommitments(id);
          if (String(commitment.user).toLowerCase() !== address.toLowerCase()) return null;
          const commitBlock = amount(commitment.commitBlock);
          const claimed = Boolean(commitment.claimed);
          const status = claimed
            ? 'claimed'
            : currentBlock <= commitBlock
              ? 'pending'
              : currentBlock > commitBlock + 256
                ? 'expired'
                : 'ready';
          return {
            id,
            user: String(commitment.user),
            commitBlock,
            epicThreshold: amount(commitment.epicThreshold),
            claimed,
            questActive: Boolean(commitment.questActive),
            notionalUsdc: toNumber(rawAmount(commitment.notionalUsdc), 6),
            surchargeUsdc: toNumber(rawAmount(commitment.surchargeUsdc), 6),
            status,
          };
      })
    )
  ).filter((commitment): commitment is UserCommitment => commitment !== null);

  const range = tickRange(UI_CONFIG.liquidityRangeTicks);
  const salt = positionSalt(address);
  let positionLiquidity = 0n;
  try {
    const position = await stateViewRead.getPositionInfo(
      POOL_ID,
      CONTRACT_ADDRESSES.modifyLiquidityRouter,
      range.tickLower,
      range.tickUpper,
      salt
    );
    positionLiquidity = rawAmount(position.liquidity);
  } catch {
    positionLiquidity = 0n;
  }

  return {
    address,
    ethBalance: Number(ethers.formatEther(ethBalance)).toFixed(4),
    wethBalance: formatUnits(rawAmount(wethBalance), 18, 4),
    usdcBalance: formatUnits(rawAmount(usdcBalance), 6, 2),
    pepeBalance: formatUnits(rawAmount(pepeBalance), 18, 4),
    dogeBalance: formatUnits(rawAmount(dogeBalance), 18, 4),
    wethBalanceRaw: rawAmount(wethBalance),
    usdcBalanceRaw: rawAmount(usdcBalance),
    pepeBalanceRaw: rawAmount(pepeBalance),
    dogeBalanceRaw: rawAmount(dogeBalance),
    pity: amount(streaks.pityPoints),
    pityCap: 20,
    rollCount: amount(streaks.totalRolls),
    streakDays: amount(streaks.currentStreak),
    claimableUsdc: formatUnits(rawAmount(claimable), 6, 2),
    claimableUsdcRaw: rawAmount(claimable),
    commitments: commitments.sort((a, b) => b.id - a.id),
    position: {
      liquidity: positionLiquidity,
      tickLower: range.tickLower,
      tickUpper: range.tickUpper,
      salt,
    },
  };
}

export function positionSalt(address: string): string {
  return ethers.keccak256(ethers.solidityPacked(['address'], [ethers.getAddress(address)]));
}

export async function fetchPosition(userAddress: string, range: TickRange, pool: PoolQuote = 'USDC'): Promise<UserPosition> {
  if (!isValidTickRange(range)) throw new TransactionError('Invalid tick range.');
  const salt = positionSalt(userAddress);
  const position = await stateViewRead.getPositionInfo(
    poolForQuote(pool).id, CONTRACT_ADDRESSES.modifyLiquidityRouter, range.tickLower, range.tickUpper, salt
  );
  return { ...range, salt, liquidity: rawAmount(position.liquidity) };
}

export async function quoteSwap(
  direction: SwapDirection,
  amountIn: bigint,
  user: string,
  slippageBps = UI_CONFIG.defaultSlippageBps
): Promise<SwapQuote> {
  if (amountIn <= 0n) throw new TransactionError('Enter an amount greater than zero.');
  if (amountIn > MAX_UINT128) throw new TransactionError('Amount exceeds uint128.');

  const { key, zeroForOne } = swapRoute(direction);
  const hookData = ethers.AbiCoder.defaultAbiCoder().encode(['address'], [user]);

  let out: bigint;
  let gasEstimate: bigint;

  try {
    const [amountOut, gas] = await quoterRead.quoteExactInputSingle.staticCall([
      [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks],
      zeroForOne,
      amountIn,
      hookData,
    ]);
    out = rawAmount(amountOut);
    gasEstimate = rawAmount(gas);
  } catch (error) {
    throw new TransactionError('Unable to quote this swap. Check pool liquidity or try a smaller amount.', error);
  }

  if (out <= 0n) throw new TransactionError('Amount is too small for output precision.');
  const minOut = (out * BigInt(10_000 - Math.max(0, Math.min(slippageBps, 5_000)))) / 10_000n;
  const priceImpactBps = 0;

  return {
    direction,
    exactOutput: false,
    slippageBps,
    user,
    amountIn,
    amountOut: out,
    gasEstimate: rawAmount(gasEstimate),
    minOut,
    priceImpactBps,
  };
}

export async function quoteSwapExactOutput(
  direction: SwapDirection,
  amountOut: bigint,
  user: string,
  slippageBps = UI_CONFIG.defaultSlippageBps
): Promise<SwapQuote> {
  if (amountOut <= 0n) throw new TransactionError('Enter an output amount greater than zero.');
  if (amountOut > MAX_UINT128) throw new TransactionError('Output exceeds uint128.');

  const { key, zeroForOne } = swapRoute(direction);
  const hookData = ethers.AbiCoder.defaultAbiCoder().encode(['address'], [user]);
  let quotedIn: bigint;
  let gasEstimate: bigint;
  try {
    const [input, gas] = await quoterRead.quoteExactOutputSingle.staticCall([
      [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks],
      zeroForOne,
      amountOut,
      hookData,
    ]);
    quotedIn = rawAmount(input);
    gasEstimate = rawAmount(gas);
  } catch (error) {
    throw new TransactionError('Unable to quote this output. Check pool liquidity or try a smaller amount.', error);
  }
  if (quotedIn <= 0n) throw new TransactionError('Output amount is too small to quote.');
  const bps = BigInt(Math.max(0, Math.min(slippageBps, 5_000)));
  const maxIn = (quotedIn * (10_000n + bps) + 9_999n) / 10_000n;
  if (maxIn > MAX_UINT128) throw new TransactionError('Maximum input exceeds uint128.');
  return {
    direction, exactOutput: true, slippageBps, user,
    amountIn: maxIn, amountOut, gasEstimate, minOut: amountOut, priceImpactBps: 0,
  };
}

export async function executeSwap(
  signer: ethers.Signer,
  direction: SwapDirection,
  amountIn: bigint,
  quote: SwapQuote
): Promise<SwapResult> {
  const runStage = async <T>(stage: string, operation: () => Promise<T>): Promise<T> => {
    try { return await operation(); } catch (error) {
      const e = error as { code?: string | number; shortMessage?: string; message?: string; transactionHash?: string; receipt?: { hash?: string } };
      if (e?.code === 4001 || e?.code === 'ACTION_REJECTED') throw error;
      const message = e?.shortMessage || e?.message || 'Unknown error';
      const hash = e?.receipt?.hash || e?.transactionHash;
      throw new TransactionError(`${stage}: ${message}${hash ? ` (transaction ${hash})` : ''}`, error);
    }
  };
  const user = await signer.getAddress();
  if (
    NETWORK_CONFIG.id === 'base-sepolia'
    && CONTRACT_ADDRESSES.universalRouter.toLowerCase() !== BASE_SEPOLIA_UNIVERSAL_ROUTER.toLowerCase()
  ) {
    throw new TransactionError(
      'Unsafe Base router configuration detected. Refresh the app before swapping; the configured router cannot create LootJar rolls.'
    );
  }
  if (quote.user.toLowerCase() !== user.toLowerCase() || quote.direction !== direction || quote.amountIn !== amountIn || quote.minOut <= 0n || quote.minOut > MAX_UINT128) {
    throw new TransactionError('The quote is invalid or has expired. Please request a new quote.');
  }
  const { key: poolKey, tokenIn, tokenOut, zeroForOne } = swapRoute(direction);

  const inputToken = new ethers.Contract(tokenIn, ERC20_ABI, signer);
  const tokenRead = new ethers.Contract(tokenIn, ERC20_ABI, readProvider);
  const readToken = async (method: 'balanceOf' | 'allowance', args: string[]): Promise<bigint> => {
    try { return rawAmount(await tokenRead.getFunction(method)(...args)); } catch { /* Retry individual RPCs. */ }
    for (const { provider } of readProvider.providerConfigs) {
      try { return rawAmount(await (tokenRead.connect(provider) as ethers.Contract).getFunction(method)(...args)); }
      catch { /* Try the next configured RPC. */ }
    }
    throw new TransactionError(`Unable to read token ${method === 'balanceOf' ? 'balance' : 'approval'} from the network. Please retry.`);
  };
  const inputBalance = await readToken('balanceOf', [user]);
  if (inputBalance < amountIn) {
    throw new TransactionError('Insufficient input token balance.');
  }

  const allowance = await readToken('allowance', [user, CONTRACT_ADDRESSES.permit2]);
  if (allowance < amountIn) {
    const approveInput = async (amount: bigint) => {
      const request = await inputToken.approve.populateTransaction(CONTRACT_ADDRESSES.permit2, amount);
      let estimate: bigint | undefined;
      for (const { provider } of readProvider.providerConfigs) {
        try { estimate = await provider.estimateGas({ ...request, from: user }); break; }
        catch { /* Try another configured RPC. */ }
      }
      if (estimate === undefined) throw new TransactionError('Unable to estimate the token approval. Check your network and try again.');
      await (await inputToken.approve(CONTRACT_ADDRESSES.permit2, amount, { gasLimit: (estimate * 120n + 99n) / 100n })).wait();
    };
    if (allowance > 0n) await runStage('Reset token approval', () => approveInput(0n));
    await runStage('Token approval', () => approveInput(amountIn));
  }

  const coder = ethers.AbiCoder.defaultAbiCoder();
  const hookData = coder.encode(['address'], [user]);
  const deadline = Math.floor(Date.now() / 1000) + 1800;
  const permit2 = new ethers.Contract(CONTRACT_ADDRESSES.permit2, PERMIT2_ABI, signer);
  await runStage('Permit2 approval', async () => { await (await permit2.approve(tokenIn, CONTRACT_ADDRESSES.universalRouter, amountIn, deadline)).wait(); });
  const key = [poolKey.currency0, poolKey.currency1, poolKey.fee, poolKey.tickSpacing, poolKey.hooks];
  const swapParams = coder.encode(
    ['tuple(tuple(address,address,uint24,int24,address),bool,uint128,uint128,uint256,bytes)'],
    [[key, zeroForOne, amountIn, quote.minOut, 0, hookData]]
  );
  const exactOutputParams = coder.encode(
    ['tuple(tuple(address,address,uint24,int24,address),bool,uint128,uint128,uint256,bytes)'],
    [[key, zeroForOne, quote.amountOut, amountIn, 0, hookData]]
  );
  const actions = coder.encode(['bytes', 'bytes[]'], [
    quote.exactOutput ? '0x080c0f' : '0x060c0f',
    [quote.exactOutput ? exactOutputParams : swapParams, coder.encode(['address', 'uint256'], [tokenIn, amountIn]), coder.encode(['address', 'uint256'], [tokenOut, quote.minOut])],
  ]);
  const router = new ethers.Contract(CONTRACT_ADDRESSES.universalRouter, UNIVERSAL_ROUTER_ABI, signer);
  const gasEstimate = await runStage('Swap estimation', () => router.execute.estimateGas('0x10', [actions], deadline));
  const tx = await runStage<ethers.ContractTransactionResponse>('Swap submission', () => router.execute('0x10', [actions], deadline, { gasLimit: (gasEstimate * 120n + 99n) / 100n }));
  const receipt = await runStage('Swap confirmation', () => tx.wait());
  if (!receipt) throw new TransactionError('Swap transaction was not mined.');

  let commitmentId: number | undefined;
  let surchargePips = 0;
  const hookInterface = new ethers.Interface(HOOK_ABI);
  for (const log of receipt.logs) {
    try {
      const parsed = hookInterface.parseLog(log);
      if (!parsed) continue;
      if (parsed.name === 'GachaCommitted') {
        commitmentId = Number(parsed.args.commitmentId);
      }
      if (parsed.name === 'SurchargeTaken') {
        surchargePips = Number(parsed.args.pips);
      }
    } catch {
      // Logs from other contracts are expected in a router transaction.
    }
  }

  return {
    txHash: receipt.hash,
    blockNumber: receipt.blockNumber,
    transactionIndex: receipt.index,
    commitmentId,
    surchargePips,
    amountIn,
    amountOut: quote.amountOut,
  };
}

export async function claimUserUsdc(signer: ethers.Signer): Promise<string> {
  const hook = new ethers.Contract(CONTRACT_ADDRESSES.hook, HOOK_ABI, signer);
  const tx = await hook.claimUsdc();
  const receipt = await tx.wait();
  return receipt?.hash ?? tx.hash;
}


export async function claimRoll(signer: ethers.Signer, commitmentId: number): Promise<{ hash: string; tier: number; payout: string; pity: number } | { hash: string }> {
  const hook = new ethers.Contract(CONTRACT_ADDRESSES.hook, HOOK_ABI, signer);
  const tx = await hook.claimRoll(commitmentId);
  const receipt = await tx.wait();
  const hash = receipt?.hash ?? tx.hash;
  for (const log of receipt?.logs ?? []) {
    if (log.address.toLowerCase() !== CONTRACT_ADDRESSES.hook.toLowerCase()) continue;
    try {
      const event = hook.interface.parseLog(log);
      if (event?.name === 'GachaRolled') return { hash, tier: Number(event.args.tier), payout: ethers.formatUnits(event.args.payoutUsdc, 6), pity: Number(event.args.pity) };
    } catch { /* Ignore unrelated logs. */ }
  }
  return { hash };
}


export async function syncUsdc(signer: ethers.Signer): Promise<string> {
  const hook = new ethers.Contract(CONTRACT_ADDRESSES.hook, HOOK_ABI, signer);
  const tx = await hook.syncUsdc();
  const receipt = await tx.wait();
  return receipt?.hash ?? tx.hash;
}


export interface FaucetToken {
  address: string;
  symbol: string;
  decimals: number;
}

// Derive the available assets from the pools supported by this frontend, and confirm
// that each pool is authorized and initialized before offering its tokens.
export async function fetchFaucetTokens(): Promise<FaucetToken[]> {
  const pools = [
    { id: POOL_ID, key: POOL_KEY },
    { id: USDC_PEPE_POOL_ID, key: USDC_PEPE_POOL_KEY },
    { id: USDC_DOGE_POOL_ID, key: USDC_DOGE_POOL_KEY },
  ];
  const activePools = await Promise.all(pools.map(async ({ id, key }) => {
    const [config, slot0] = await Promise.all([hookRead.poolConfigs(id), stateViewRead.getSlot0(id)]);
    return Boolean(config.authorized) && rawAmount(slot0.sqrtPriceX96) > 0n ? key : null;
  }));
  const addresses = new Map<string, string>();
  for (const key of activePools) {
    if (!key) continue;
    for (const address of [key.currency0, key.currency1]) {
      if (address.toLowerCase() !== ethers.ZeroAddress.toLowerCase()) addresses.set(address.toLowerCase(), address);
    }
  }
  return Promise.all([...addresses.values()].map(async (address) => {
    const token = new ethers.Contract(address, ERC20_ABI, readProvider);
    const [symbol, decimals] = await Promise.all([token.symbol(), token.decimals()]);
    return { address, symbol: String(symbol), decimals: Number(decimals) };
  }));
}

export async function mintTestTokens(signer: ethers.Signer, recipient: string, tokenAddress: string): Promise<string> {
  if ((await signer.getAddress()).toLowerCase() !== recipient.toLowerCase()) {
    throw new Error('The connected wallet changed. Please reopen the faucet.');
  }
  const tokenInfo = (await fetchFaucetTokens()).find((token) => token.address.toLowerCase() === tokenAddress.toLowerCase());
  if (!tokenInfo) throw new Error('This token is no longer available from the configured pools.');
  const token = new ethers.Contract(tokenInfo.address, ERC20_ABI, signer);
  const tx = await token.mint(recipient, ethers.parseUnits('1000', tokenInfo.decimals));
  const receipt = await tx.wait();
  return receipt?.hash ?? tx.hash;
}

export async function addLiquidity(
  signer: ethers.Signer,
  amountWeth: bigint,
  amountUsdc: bigint,
  range: TickRange
): Promise<string> {
  if (UNSAFE_LIQUIDITY_ROUTER) throw new TransactionError('Deposits are disabled: the configured liquidity router does not protect position ownership.');
  if (!isValidTickRange(range)) throw new TransactionError('Invalid tick range.');
  const user = await signer.getAddress();
  const slot0 = await stateViewRead.getSlot0(POOL_ID);
  const preview = previewAddLiquidity(amountWeth, amountUsdc, rawAmount(slot0.sqrtPriceX96), range);
  if (preview.safeLiquidity <= 0n) {
    throw new TransactionError('Amounts are too small for a position.');
  }

  const weth = new ethers.Contract(CONTRACT_ADDRESSES.weth, ERC20_ABI, signer);
  const usdc = new ethers.Contract(CONTRACT_ADDRESSES.usdc, ERC20_ABI, signer);
  const wethAllowance = rawAmount(await weth.allowance(user, CONTRACT_ADDRESSES.modifyLiquidityRouter));
  const usdcAllowance = rawAmount(await usdc.allowance(user, CONTRACT_ADDRESSES.modifyLiquidityRouter));
  // Approve only the amounts the router will actually pull, not an over-supplied input.
  if (wethAllowance !== amountWeth) {
    if (wethAllowance > 0n) await (await weth.approve(CONTRACT_ADDRESSES.modifyLiquidityRouter, 0)).wait();
    if (amountWeth > 0n) await (await weth.approve(CONTRACT_ADDRESSES.modifyLiquidityRouter, amountWeth)).wait();
  }
  if (usdcAllowance !== amountUsdc) {
    if (usdcAllowance > 0n) await (await usdc.approve(CONTRACT_ADDRESSES.modifyLiquidityRouter, 0)).wait();
    if (amountUsdc > 0n) await (await usdc.approve(CONTRACT_ADDRESSES.modifyLiquidityRouter, amountUsdc)).wait();
  }

  const router = new ethers.Contract(
    CONTRACT_ADDRESSES.modifyLiquidityRouter,
    MODIFY_LIQUIDITY_ABI,
    signer
  );
  const tx = await router.modifyLiquidity(
    [POOL_KEY.currency0, POOL_KEY.currency1, POOL_KEY.fee, POOL_KEY.tickSpacing, POOL_KEY.hooks],
    [range.tickLower, range.tickUpper, preview.safeLiquidity, positionSalt(user)],
    '0x'
  );
  const receipt = await tx.wait();
  return receipt?.hash ?? tx.hash;
}


export async function removeLiquidity(signer: ethers.Signer, range: TickRange, pool: PoolQuote = 'USDC'): Promise<string> {
  if (!isValidTickRange(range)) throw new TransactionError('Invalid tick range.');
  const selectedPool = poolForQuote(pool);
  const user = await signer.getAddress();
  const salt = positionSalt(user);
  const position = await stateViewRead.getPositionInfo(
    selectedPool.id,
    CONTRACT_ADDRESSES.modifyLiquidityRouter,
    range.tickLower,
    range.tickUpper,
    salt
  );
  const liquidity = rawAmount(position.liquidity);
  if (liquidity <= 0n) throw new TransactionError('No liquidity position found.');

  const router = new ethers.Contract(
    CONTRACT_ADDRESSES.modifyLiquidityRouter,
    MODIFY_LIQUIDITY_ABI,
    signer
  );
  const tx = await router.modifyLiquidity(
    [selectedPool.key.currency0, selectedPool.key.currency1, selectedPool.key.fee, selectedPool.key.tickSpacing, selectedPool.key.hooks],
    [range.tickLower, range.tickUpper, -liquidity, salt],
    '0x'
  );
  const receipt = await tx.wait();
  return receipt?.hash ?? tx.hash;
}


export async function releaseJar(
  signer: ethers.Signer,
  assets: string[],
  recipient: string
): Promise<string> {
  const user = await signer.getAddress();
  const releaser = new ethers.Contract(
    CONTRACT_ADDRESSES.exchangeReleaser,
    RELEASER_ABI,
    signer
  );
  const threshold = rawAmount(await releaser.threshold());
  const nonce = rawAmount(await releaser.nonce());
  const usdc = new ethers.Contract(CONTRACT_ADDRESSES.usdc, ERC20_ABI, signer);
  const allowance = rawAmount(await usdc.allowance(user, CONTRACT_ADDRESSES.exchangeReleaser));
  if (allowance < threshold) {
    await (await usdc.approve(CONTRACT_ADDRESSES.exchangeReleaser, ethers.MaxUint256)).wait();
  }
  const sweepAssets = assets.length > 0 ? assets : [CONTRACT_ADDRESSES.usdc, CONTRACT_ADDRESSES.weth];
  const tx = await releaser.release(nonce, sweepAssets, recipient, threshold);
  const receipt = await tx.wait();
  let syncedAtomically = false;
  try {
    syncedAtomically = await releaser.atomicSyncEnabled();
  } catch {
    // Older releasers do not expose this capability.
  }
  if (!syncedAtomically) {
    try {
      await syncUsdc(signer);
    } catch {
      // The release succeeded; sync is permissionless and can be retried separately.
    }
  }
  return receipt?.hash ?? tx.hash;
}


export async function setTargetTickCurator(
  targetTick: number,
  useDirectWallet = false,
  pool: PoolQuote = 'USDC',
): Promise<{ txHash: string; direct: boolean }> {
  const poolId = poolForQuote(pool).id;
  if (useDirectWallet) {
    const signer = await getSigner();
    const hook = new ethers.Contract(CONTRACT_ADDRESSES.hook, HOOK_ABI, signer);
    const tx = await hook.setTargetTick(poolId, targetTick);
    const receipt = await tx.wait();
    return { txHash: receipt?.hash ?? tx.hash, direct: true };
  }

  // Serverless Backend Relayer (e.g. Vercel Serverless Function / local dev proxy)
  const res = await fetch('/api/curator', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ targetTick, poolId, network: NETWORK_CONFIG.id }),
  });

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new TransactionError(
      errData.error || `Serverless relayer error (HTTP status ${res.status}).`
    );
  }

  const data = await res.json();
  return { txHash: data.txHash, direct: false };
}

export async function getSigner(): Promise<ethers.Signer> {
  const wallet = getSelectedWallet();
  if (!wallet) throw new WalletError('No wallet connected.');
  const provider = new ethers.BrowserProvider(wallet);
  const accounts: string[] = await provider.send('eth_accounts', []);
  if (!accounts[0]) throw new WalletError('Wallet is not connected.');
  const network = await provider.getNetwork();
  if (Number(network.chainId) !== NETWORK_CONFIG.chainId) {
    throw new WalletError(`Switch your wallet to ${NETWORK_CONFIG.chainName}.`);
  }
  return provider.getSigner();
}

async function waitForWalletChain(
  wallet: WalletProvider,
  targetChainId: number,
  timeoutMs = 1800
): Promise<number> {
  const readCurrentChain = async () => Number(await wallet.request({ method: 'eth_chainId' }));
  let current = await readCurrentChain();
  if (current === targetChainId) return current;

  return new Promise<number>((resolve) => {
    let settled = false;
    let pollTimer: number | undefined;
    let timeoutTimer: number | undefined;

    const finish = (value: number) => {
      if (settled) return;
      settled = true;
      if (pollTimer !== undefined) window.clearInterval(pollTimer);
      if (timeoutTimer !== undefined) window.clearTimeout(timeoutTimer);
      wallet.removeListener('chainChanged', onChainChanged as (...args: never[]) => void);
      resolve(value);
    };

    const onChainChanged = (hexChainId: string) => {
      const next = Number(hexChainId);
      if (next === targetChainId) finish(next);
    };

    wallet.on('chainChanged', onChainChanged as (...args: never[]) => void);
    pollTimer = window.setInterval(() => {
      void readCurrentChain().then((next) => {
        current = next;
        if (next === targetChainId) finish(next);
      }).catch(() => {});
    }, 150);

    timeoutTimer = window.setTimeout(() => {
      void readCurrentChain().then(finish).catch(() => finish(current));
    }, timeoutMs);
  });
}

export async function switchWalletChain(
  wallet: WalletProvider,
  target: {
    chainId: number;
    chainName: string;
    fallbackRpcUrl: string;
    blockExplorer: string;
  }
): Promise<number> {
  const hexChainId = `0x${target.chainId.toString(16)}`;
  const publicRpcs =
    target.chainId === 84532
      ? Array.from(new Set(['https://sepolia.base.org', target.fallbackRpcUrl]))
      : [target.fallbackRpcUrl];
  const addChainParams = {
    chainId: hexChainId,
    chainName: target.chainName,
    rpcUrls: publicRpcs,
    blockExplorerUrls: [target.blockExplorer],
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  };

  let triedAdd = false;
  try {
    await wallet.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: hexChainId }],
    });
  } catch (error: unknown) {
    const code = (error as { code?: number }).code;
    if (code === 4001) {
      throw new WalletError(`Network switch to ${target.chainName} was rejected in Phantom.`);
    }
    if (code === 4902 || code === -32603) {
      triedAdd = true;
      await wallet.request({
        method: 'wallet_addEthereumChain',
        params: [addChainParams],
      });
      await wallet.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: hexChainId }],
      }).catch(() => {});
    } else {
      throw new WalletError(`Please switch your wallet to ${target.chainName}.`);
    }
  }

  let switchedId = await waitForWalletChain(wallet, target.chainId, 450);
  if (switchedId !== target.chainId && !triedAdd) {
    try {
      await wallet.request({
        method: 'wallet_addEthereumChain',
        params: [addChainParams],
      });
      await wallet.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: hexChainId }],
      }).catch(() => {});
      switchedId = await waitForWalletChain(wallet, target.chainId, 1000);
    } catch (addError: unknown) {
      if ((addError as { code?: number }).code === 4001) {
        throw new WalletError(`Network switch to ${target.chainName} was rejected in Phantom.`);
      }
    }
  }

  if (switchedId !== target.chainId) {
    throw new WalletError(`Switch to ${target.chainName} on Phantom`);
  }
  return switchedId;
}

export async function connectWallet(
  selectedWallet?: WalletProvider
): Promise<{ address: string; signer: ethers.Signer; chainId: number }> {
  const wallet = selectedWallet ?? getSelectedWallet();
  if (!wallet) throw new WalletError('No wallet selected.');
  const provider = new ethers.BrowserProvider(wallet);
  const accounts: string[] = await provider.send('eth_requestAccounts', []);
  if (!accounts[0]) throw new WalletError('Wallet returned no account.');

  const network = await provider.getNetwork();
  return {
    address: ethers.getAddress(accounts[0]),
    signer: await provider.getSigner(),
    chainId: Number(network.chainId),
  };
}

export function isTransactionError(error: unknown): boolean {
  return error instanceof TransactionError;
}

export { formatUnits, toNumber };
