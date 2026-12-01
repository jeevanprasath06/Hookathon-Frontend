import { POOL_KEY, TOKENS, UI_CONFIG } from '../config/contracts';

// LootJarConstants.MIN_POOL_USD_DEPTH, in raw six-decimal USDC units.
export const MIN_USDC_REWARD_DEPTH = 50_000_000_000n;
const Q96 = 1n << 96n;
const USDC_IS_CURRENCY0 = POOL_KEY.currency0.toLowerCase() === TOKENS.USDC.address.toLowerCase();

// Mirrors the hook's virtual USDC depth, not the actual token balance of the position.
export function virtualUsdcDepth(
  liquidity: bigint,
  sqrtPriceX96: bigint,
  usdcIsCurrency0 = USDC_IS_CURRENCY0
): bigint {
  if (sqrtPriceX96 === 0n) return 0n;
  return usdcIsCurrency0
    ? liquidity * Q96 / sqrtPriceX96
    : liquidity * sqrtPriceX96 / Q96;
}

// Both the virtual USD-depth gate and the separate raw-liquidity gate must pass.
export function requiredRewardLiquidity(
  sqrtPriceX96: bigint,
  usdcIsCurrency0 = USDC_IS_CURRENCY0
): bigint | null {
  if (sqrtPriceX96 === 0n) return null;
  const numerator = usdcIsCurrency0
    ? MIN_USDC_REWARD_DEPTH * sqrtPriceX96
    : MIN_USDC_REWARD_DEPTH * Q96;
  const denominator = usdcIsCurrency0 ? Q96 : sqrtPriceX96;
  const requiredForDepth = (numerator + denominator - 1n) / denominator;
  return requiredForDepth > UI_CONFIG.minRewardLiquidity ? requiredForDepth : UI_CONFIG.minRewardLiquidity;
}
