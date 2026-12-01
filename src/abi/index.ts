// Contract ABIs used by the LootJar frontend.
// Keep these fragments aligned with the deployed contracts in contracts/src.

export const ERC20_ABI = [
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function balanceOf(address owner) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function transfer(address to, uint256 amount) returns (bool)',
  'function mint(address to, uint256 amount)',
] as const;

export const CUSTODY_ABI = [
  'function hook() view returns (address)',
  'function positionManager() view returns (address)',
  'function permit2() view returns (address)',
  'function ledger() view returns (address)',
  'function valuator() view returns (address)',
  'function accountingDisabled() view returns (bool)',
  'function position(uint256 tokenId) view returns (tuple(address owner, tuple(address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) key, int24 tickLower,int24 tickUpper))',
  'function openPosition((address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) key,int24 lower,int24 upper,uint128 liquidity,uint128 amount0Max,uint128 amount1Max,uint256 deadline) returns (uint256 tokenId)',
  'function close(uint256 tokenId,uint128 amount0Min,uint128 amount1Min,uint256 deadline)',
  'event PositionOpened(uint256 indexed tokenId,address indexed owner,bytes32 indexed poolId)',
] as const;

export const POSITION_MANAGER_ABI = [
  'function poolManager() view returns (address)',
  'function permit2() view returns (address)',
  'function ownerOf(uint256 tokenId) view returns (address)',
  'function getPositionLiquidity(uint256 tokenId) view returns (uint128)',
] as const;

export const LP_LEDGER_ABI = [
  'function custody() view returns (address)',
  'function owner() view returns (address)',
  'function poolSettings(bytes32 poolId) view returns (uint128 rateWad,uint64 epoch,bool paused)',
] as const;

export const LP_VALUATOR_ABI = [
  'function hook() view returns (address)',
  'function manager() view returns (address)',
] as const;

export const HOOK_ABI = [
  'function owner() view returns (address)',
  'function usdc() view returns (address)',
  'function tokenJar() view returns (address)',
  'function defaultMinSwapUsd() view returns (uint128)',
  'function BASE_LP_FEE() view returns (uint24)',
  'function MAX_SURCHARGE_BPS() view returns (uint16)',
  'function lootVaultUsdc() view returns (uint256)',
  'function curatedLpReserveUsdc() view returns (uint256)',
  'function surchargeAccounting() view returns (address)',
  'function donateTrackedLpReserve((address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) key,uint256 amount,uint256 saleId,address[] tokens)',
  'function totalUsdcReceived() view returns (uint256)',
  'function totalUsdcPaidOut() view returns (uint256)',
  'function totalUsdcDonated() view returns (uint256)',
  'function reservedForClaims() view returns (uint256)',
  'function nextCommitmentId() view returns (uint256)',
  'function claimableUsdc(address user) view returns (uint256)',
  'function userStreaks(address user) view returns (uint64 lastActiveTimestamp, uint32 currentStreak, uint16 pityPoints, uint16 totalRolls)',
  'function userProfiles(address user) view returns (uint16 pityPoints, uint32 currentStreak, uint64 lastActiveTimestamp, uint64 nonce, uint128 accumulatedXP)',
  'function getCommitment(uint256 commitmentId) view returns (tuple(address user, uint96 surchargeUsdc, uint32 commitBlock, uint16 epicThreshold, uint64 nonce, bool claimed, bool questActive, uint128 notionalUsdc, bytes32 poolId))',
  'function rollCommitments(uint256 commitmentId) view returns (address user, uint96 surchargeUsdc, uint32 commitBlock, uint16 epicThreshold, uint64 nonce, bool claimed, bool questActive, uint128 notionalUsdc, bytes32 poolId)',
  'function poolConfigs(bytes32 poolId) view returns (bool authorized, address curator, int24 targetTick, uint48 lastRebalanceTime, uint8 pricingTier, uint8 baseTokenIndex, uint128 minQualifyingSwap, uint32 lastVerifiedBlock, uint32 lockBlocks, bytes32 benchmarkPoolId)',
  'function poolDecayState(bytes32 poolId) view returns (uint64 lastBlockNumber, uint128 blockVolume, uint64 lastTimestamp)',
  'function twapTick(bytes32 poolId) view returns (int24)',
  'function hasTwapWindow(bytes32 poolId) view returns (bool)',
  'function claimUsdc()',
  'function claimRewards()',
  'function claimRoll(uint256 commitmentId)',
  'function syncUsdc()',
  'function setTargetTick(bytes32 poolId, int24 newTargetTick)',
  'event TargetTickUpdated(bytes32 indexed poolId, int24 oldTick, int24 newTick)',
  'event GachaCommitted(uint256 indexed commitmentId, address indexed user, bytes32 indexed poolId, uint16 epicThreshold, uint256 surchargeUsdc)',
  'event GachaClaimed(uint256 indexed commitmentId, address indexed user, uint16 roll, uint8 tier, uint256 payoutUsdc)',
  'event GachaRolled(address indexed user, bytes32 indexed poolId, uint8 indexed tier, uint16 roll, uint256 payoutUsdc, uint256 surchargeUsdc, uint32 streak, uint16 pity)',
  'event SurchargeTaken(bytes32 indexed poolId, address indexed currency, uint256 amount, uint24 pips, uint256 notionalUsdc, uint256 surchargeUsdc)',
  'event SurchargeSkipped(bytes32 indexed poolId, address indexed currency, uint256 requestedAmount)',
  'event RewardsClaimed(address indexed user, uint256 amount)',
  'event UsdcSynced(uint256 incoming, uint256 toLootVault, uint256 toLpReserve, uint256 totalReceived)',
] as const;

export const SURCHARGE_ACCOUNTING_ABI = [
  'function generation(address token) view returns (uint256)',
  'function contribution(address token,uint256 epoch,bytes32 poolId) view returns (uint256)',
  'function saleEpoch(uint256 saleId,address token) view returns (uint256)',
  'function saleBudget(uint256 saleId) view returns (uint256)',
  'function saleClosed(uint256 saleId) view returns (bool)',
  'function nextSaleId() view returns (uint256)',
  'function outstandingBudget() view returns (uint256)',
] as const;

export const TOKEN_JAR_ABI = [
  'function owner() view returns (address)',
  'function releaser() view returns (address)',
  'function release(address[] assets, address recipient)',
  'event JarReleased(address[] assets, address indexed recipient)',
] as const;

export const RELEASER_ABI = [
  'function TOKEN_JAR() view returns (address)',
  'function resource() view returns (address)',
  'function resourceRecipient() view returns (address)',
  'function threshold() view returns (uint256)',
  'function nonce() view returns (uint256)',
  'function atomicSyncEnabled() pure returns (bool)',
  'function release(uint256 nonce, address[] assets, address recipient, uint256 maxFee)',
] as const;

export const PERMIT2_ABI = [
  'function approve(address token, address spender, uint160 amount, uint48 expiration)',
  'function allowance(address user, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)',
] as const;

export const UNIVERSAL_ROUTER_ABI = [
  'function execute(bytes commands, bytes[] inputs, uint256 deadline) payable',
] as const;

export const POOL_SWAP_TEST_ABI = [
  'function swap((address,address,uint24,int24,address) key, (bool,int256,uint160) params, (bool,bool) settings, bytes hookData) payable returns (int256)',
] as const;

export const STATE_VIEW_ABI = [
  'function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)',
  'function getLiquidity(bytes32 poolId) view returns (uint128 liquidity)',
  'function getPositionInfo(bytes32 poolId, address owner, int24 tickLower, int24 tickUpper, bytes32 salt) view returns (uint128 liquidity, uint256 feeGrowthInside0LastX128, uint256 feeGrowthInside1LastX128)',
] as const;

export const QUOTER_ABI = [
  'function quoteExactInputSingle(((address,address,uint24,int24,address),bool,uint128,bytes)) returns (uint256 amountOut, uint256 gasEstimate)',
  'function quoteExactOutputSingle(((address,address,uint24,int24,address),bool,uint128,bytes)) returns (uint256 amountIn, uint256 gasEstimate)',
] as const;

export const MODIFY_LIQUIDITY_ABI = [
  'function modifyLiquidity((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) key, (int24 tickLower, int24 tickUpper, int256 liquidityDelta, bytes32 salt) params, bytes hookData) payable returns (int256 delta)',
] as const;
