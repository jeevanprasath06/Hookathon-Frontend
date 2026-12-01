import { ethers } from 'ethers';

const env = import.meta.env;

/**
 * Canonical Universal Router for the tested Base Sepolia deployment.
 *
 * This remains fixed so an old environment file cannot route a swap through
 * the legacy test router, which settles the trade but cannot create a roll.
 */
export const BASE_SEPOLIA_UNIVERSAL_ROUTER = '0x8702463e73f74d0b6765aBceb314Ef07aCb92650';

export type SupportedNetwork = 'ethereum-sepolia' | 'base-sepolia';

const SELECTED_NETWORK_KEY = 'lootjar_network';
const selectedNetwork = typeof window !== 'undefined'
  ? window.localStorage.getItem(SELECTED_NETWORK_KEY)
  : null;

// Ethereum Sepolia is the canonical curator deployment. An explicit prior
// Base Sepolia selection remains respected until the user switches networks.
export const ACTIVE_NETWORK: SupportedNetwork = selectedNetwork === 'ethereum-sepolia'
  ? 'ethereum-sepolia'
  : selectedNetwork === 'base-sepolia'
    ? 'base-sepolia'
    : 'ethereum-sepolia';

const ethereumSepoliaContracts = {
  poolManager:
    env.VITE_POOL_MANAGER_ADDRESS || '0xE03A1074c86CFeDd5C142C4F04F1a1536e203543',
  usdc: env.VITE_USDC_ADDRESS || '0xfa4ACe8BeEEAade73Cf68a1005F5f7a8fF04340C',
  weth: env.VITE_WETH_ADDRESS || '0x2E031771A9925aE61DC2b32c39887Ed3CDa47d83',
  pepe: env.VITE_PEPE_ADDRESS || '0x95350dbD5768a19BC1EB06dead2b7f65cEa1Aa94',
  doge: env.VITE_DOGE_ADDRESS || '0xbE596A0CCE621e13aC744Ea16CB3939679D7F936',
  tokenJar:
    env.VITE_TOKEN_JAR_ADDRESS || '0x77eCC9Dcdc03b2165ED45065D8C34584ee5a0754',
  hook: env.VITE_HOOK_ADDRESS || '0x7474184b898c01B2338Eba08Dd08EA8C160e6aC4',
  surchargeAccounting:
    env.VITE_SURCHARGE_ACCOUNTING_ADDRESS || '0xBD34f7319749f28D65419820f280E79d11B8cAC6',
  exchangeReleaser:
    env.VITE_EXCHANGE_RELEASER_ADDRESS || '0x07F66243719dc61dA6B78ef757d5e2d12976C65A',
  decayMathHelper:
    env.VITE_DECAY_MATH_HELPER_ADDRESS || '0x41df521E1A0816e1d21058968d0ac935428A04bD',
  jitProbe:
    env.VITE_JIT_PROBE_ADDRESS || '0x91D43c7053a1C8eEFBD4D3e693f985c44003C246',
  custody:
    env.VITE_CUSTODY_ADDRESS || '0x69aEe4f6Ea04721197b7A44f9Ac15d997f8aD9dd',
  lpPityLedger:
    env.VITE_LP_PITY_LEDGER_ADDRESS || '0x564E2fA86E1A7435321958074B936eD6Eb79402b',
  lpPityValuator:
    env.VITE_LP_PITY_VALUATOR_ADDRESS || '0x2682e2AD45f4AAd73Aa141cE8D7ef5e8469B509E',
  // Official Uniswap v4 Sepolia periphery. Universal Router 2.1.2.
  universalRouter:
    env.VITE_UNIVERSAL_ROUTER_ADDRESS || '0x7E4f6c5e954Da5c61B3423D81E2277431Ac043f3',
  poolSwapTest:
    env.VITE_POOL_SWAP_TEST_ADDRESS || '0x5B74ecfB35730aC8b0a51629590D0C21DE0D2594',
  permit2:
    env.VITE_PERMIT2_ADDRESS || '0x000000000022D473030F116dDEE9F6B43aC78BA3',
  stateView:
    env.VITE_STATE_VIEW_ADDRESS || '0xe1dd9c3fa50edb962e442f60dfbc432e24537e4c',
  quoter:
    env.VITE_QUOTER_ADDRESS || '0x61b3f2011a92d183c7dbadbda940a7555ccf9227',
  modifyLiquidityRouter:
    env.VITE_MODIFY_LIQUIDITY_ADDRESS || '0x0c478023803a644c94c4ce1c1e7b9a087e411b0a',
};

const baseSepoliaContracts = {
  poolManager:
    env.VITE_BASE_POOL_MANAGER_ADDRESS || '0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408',
  usdc: env.VITE_BASE_USDC_ADDRESS || '0x481a56821788F25ADD24Ed73cB6172dC259Da98d',
  weth: env.VITE_BASE_WETH_ADDRESS || '0x16A278975F19E846B8E7ED3dEB8d3Fe07e212090',
  pepe: env.VITE_BASE_PEPE_ADDRESS || '0x0b3586a7d2e5e8c4df650cCa58a88717D58Cb1a9',
  doge: env.VITE_BASE_DOGE_ADDRESS || '0x78500B7fCfbA48D09d51dB0060f3AFC8F14b2e10',
  tokenJar:
    env.VITE_BASE_TOKEN_JAR_ADDRESS || '0x3faf6eE6305531bc9d598296f2592Dc7244c8275',
  hook: env.VITE_BASE_HOOK_ADDRESS || '0xc66ec1eb32cFff116C5CE1805ed870f66D89aAC4',
  surchargeAccounting:
    env.VITE_BASE_SURCHARGE_ACCOUNTING_ADDRESS || '0xdDe051e4d1cc3e9010d7715502BF890927950562',
  exchangeReleaser:
    env.VITE_BASE_EXCHANGE_RELEASER_ADDRESS || '0xE80C7238deFd2CAb674BA82ed399511d3088D901',
  decayMathHelper:
    env.VITE_BASE_DECAY_MATH_HELPER_ADDRESS || '0xf30f856a7592F0fbE7a3cac0A29dF651D0447164',
  jitProbe:
    env.VITE_BASE_JIT_PROBE_ADDRESS || '0x4173b88129015177773FEDbbd306d5cC5423054d',
  custody:
    env.VITE_BASE_CUSTODY_ADDRESS || '0x4c3A0412E07B8440dA35A9E3970287434E513aAd',
  lpPityLedger:
    env.VITE_BASE_LP_PITY_LEDGER_ADDRESS || '0x2AD6BF61A46517A94DA71B01F0b4042cF5cBeE76',
  lpPityValuator:
    env.VITE_BASE_LP_PITY_VALUATOR_ADDRESS || '0x9d5Ba771AB3256f14B43f5537d3c3516C545B26d',
  // This router is part of the tested Base Sepolia stack. Do not make it an
  // environment override: an older router can execute a swap but omit the
  // authenticated hook recipient, which charges the surcharge without a roll.
  universalRouter: BASE_SEPOLIA_UNIVERSAL_ROUTER,
  poolSwapTest:
    env.VITE_BASE_POOL_SWAP_TEST_ADDRESS || '0x8b5bcc363dde2614281ad875bad385e0a785d3b9',
  permit2:
    env.VITE_BASE_PERMIT2_ADDRESS || '0x000000000022D473030F116dDEE9F6B43aC78BA3',
  stateView:
    env.VITE_BASE_STATE_VIEW_ADDRESS || '0x571291b572ed32ce6751a2cb2486ebee8defb9b4',
  quoter:
    env.VITE_BASE_QUOTER_ADDRESS || '0x5e6B8B8AFA7e5CEF6C09dd2A67aBA9FB12C75623',
  modifyLiquidityRouter:
    env.VITE_BASE_MODIFY_LIQUIDITY_ADDRESS || '0x37429cd17cb1454c34e7f50b09725202fd533039',
};

export const NETWORK_PROFILES = {
  'ethereum-sepolia': {
    id: 'ethereum-sepolia' as const,
    chainId: Number(env.VITE_CHAIN_ID || 11155111),
    chainName:
      env.VITE_NETWORK_NAME && env.VITE_NETWORK_NAME.toLowerCase() !== 'sepolia'
        ? env.VITE_NETWORK_NAME
        : 'Ethereum Sepolia',
    rpcUrl: env.VITE_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com',
    fallbackRpcUrl: env.VITE_RPC_FALLBACK_URL || 'https://ethereum-sepolia-rpc.publicnode.com',
    blockExplorer: env.VITE_BLOCK_EXPLORER || 'https://sepolia.etherscan.io',
    poolsConfigured: true,
    contracts: ethereumSepoliaContracts,
    custodyDeploymentBlock: env.VITE_CUSTODY_DEPLOYMENT_BLOCK || '12240664',
    positionManager:
      env.VITE_POSITION_MANAGER_ADDRESS || '0x429ba70129df741B2Ca2a85BC3A2a3328e5c09b4',
  },
  'base-sepolia': {
    id: 'base-sepolia' as const,
    chainId: 84532,
    chainName: 'Base Sepolia',
    rpcUrl: env.VITE_BASE_SEPOLIA_RPC || 'https://base-sepolia-rpc.blockreq.com/v1/rpc/public',
    fallbackRpcUrl: env.VITE_BASE_SEPOLIA_FALLBACK_RPC || 'https://base-sepolia-rpc.publicnode.com',
    extraRpcUrls: [
      'https://base-sepolia-rpc.blockreq.com/v1/rpc/public',
      'https://base-sepolia-rpc.publicnode.com',
      'https://base-sepolia.api.onfinality.io/public',
      'https://base-sepolia.rpc.sentio.xyz',
      'https://sepolia.base.org',
    ] as readonly string[],
    blockExplorer: 'https://sepolia.basescan.org',
    poolsConfigured: true,
    contracts: baseSepoliaContracts,
    custodyDeploymentBlock: env.VITE_BASE_CUSTODY_DEPLOYMENT_BLOCK || '65968124',
    positionManager:
      env.VITE_BASE_POSITION_MANAGER_ADDRESS || '0x4b2c77d209d3405f41a037ec6c77f7f5b8e2ca80',
  },
} as const;

export function setSelectedNetwork(network: SupportedNetwork): void {
  window.localStorage.setItem(SELECTED_NETWORK_KEY, network);
}

export const NETWORK_CONFIG = NETWORK_PROFILES[ACTIVE_NETWORK];
export const CONTRACT_ADDRESSES = NETWORK_CONFIG.contracts;

// Custody deployments are configured explicitly; there is no implicit trusted address.
export const CUSTODY_CONFIG = {
  address: CONTRACT_ADDRESSES.custody,
  deploymentBlock: NETWORK_CONFIG.custodyDeploymentBlock,
  positionManager: NETWORK_CONFIG.positionManager,
};

export const TOKENS = {
  USDC: {
    address: CONTRACT_ADDRESSES.usdc,
    symbol: 'USDC',
    decimals: 6,
  },
  WETH: {
    address: CONTRACT_ADDRESSES.weth,
    symbol: 'WETH',
    decimals: 18,
  },
  PEPE: {
    address: CONTRACT_ADDRESSES.pepe,
    symbol: 'PEPE',
    decimals: 18,
  },
  DOGE: {
    address: CONTRACT_ADDRESSES.doge,
    symbol: 'DOGE',
    decimals: 18,
  },
} as const;

export type TokenSymbol = keyof typeof TOKENS;

// Sort numerically, as Uniswap v4 requires currency0 < currency1.
const [currency0, currency1] =
  BigInt(CONTRACT_ADDRESSES.weth) < BigInt(CONTRACT_ADDRESSES.usdc)
    ? [CONTRACT_ADDRESSES.weth, CONTRACT_ADDRESSES.usdc]
    : [CONTRACT_ADDRESSES.usdc, CONTRACT_ADDRESSES.weth];

export const POOL_KEY = {
  currency0,
  currency1,
  fee: 0x800000, // LPFeeLibrary.DYNAMIC_FEE_FLAG
  tickSpacing: 60,
  hooks: CONTRACT_ADDRESSES.hook,
} as const;

const [pepeCurrency0, pepeCurrency1] =
  BigInt(CONTRACT_ADDRESSES.usdc) < BigInt(CONTRACT_ADDRESSES.pepe)
    ? [CONTRACT_ADDRESSES.usdc, CONTRACT_ADDRESSES.pepe]
    : [CONTRACT_ADDRESSES.pepe, CONTRACT_ADDRESSES.usdc];

export const USDC_PEPE_POOL_KEY = {
  currency0: pepeCurrency0,
  currency1: pepeCurrency1,
  fee: POOL_KEY.fee,
  tickSpacing: POOL_KEY.tickSpacing,
  hooks: POOL_KEY.hooks,
} as const;

export const USDC_PEPE_POOL_ID = ethers.keccak256(
  ethers.AbiCoder.defaultAbiCoder().encode(
    ['address', 'address', 'uint24', 'int24', 'address'],
    [USDC_PEPE_POOL_KEY.currency0, USDC_PEPE_POOL_KEY.currency1, USDC_PEPE_POOL_KEY.fee, USDC_PEPE_POOL_KEY.tickSpacing, USDC_PEPE_POOL_KEY.hooks]
  )
);

const [dogeCurrency0, dogeCurrency1] =
  BigInt(CONTRACT_ADDRESSES.usdc) < BigInt(CONTRACT_ADDRESSES.doge)
    ? [CONTRACT_ADDRESSES.usdc, CONTRACT_ADDRESSES.doge]
    : [CONTRACT_ADDRESSES.doge, CONTRACT_ADDRESSES.usdc];

export const USDC_DOGE_POOL_KEY = {
  currency0: dogeCurrency0,
  currency1: dogeCurrency1,
  fee: POOL_KEY.fee,
  tickSpacing: POOL_KEY.tickSpacing,
  hooks: POOL_KEY.hooks,
} as const;

export const USDC_DOGE_POOL_ID = ethers.keccak256(
  ethers.AbiCoder.defaultAbiCoder().encode(
    ['address', 'address', 'uint24', 'int24', 'address'],
    [USDC_DOGE_POOL_KEY.currency0, USDC_DOGE_POOL_KEY.currency1, USDC_DOGE_POOL_KEY.fee, USDC_DOGE_POOL_KEY.tickSpacing, USDC_DOGE_POOL_KEY.hooks]
  )
);

export const COMPUTED_POOL_ID = ethers.keccak256(
  ethers.AbiCoder.defaultAbiCoder().encode(
    ['address', 'address', 'uint24', 'int24', 'address'],
    [POOL_KEY.currency0, POOL_KEY.currency1, POOL_KEY.fee, POOL_KEY.tickSpacing, POOL_KEY.hooks]
  )
);

const configuredPoolId = ACTIVE_NETWORK === 'base-sepolia'
  ? env.VITE_BASE_POOL_ID
  : env.VITE_POOL_ID;
export const POOL_ID = (configuredPoolId || COMPUTED_POOL_ID) as string;
export const POOL_ID_MATCHES =
  POOL_ID.toLowerCase() === COMPUTED_POOL_ID.toLowerCase();

export type PoolQuote = 'USDC' | 'PEPE' | 'DOGE';

export function poolForQuote(quote: PoolQuote) {
  if (quote === 'DOGE') {
    return {
      id: USDC_DOGE_POOL_ID,
      key: USDC_DOGE_POOL_KEY,
      pair: 'USDC/DOGE' as const,
      base: TOKENS.DOGE,
      quote: TOKENS.USDC,
    };
  }
  if (quote === 'PEPE') {
    return {
      id: USDC_PEPE_POOL_ID,
      key: USDC_PEPE_POOL_KEY,
      pair: 'USDC/PEPE' as const,
      base: TOKENS.PEPE,
      quote: TOKENS.USDC,
    };
  }
  return {
    id: POOL_ID,
    key: POOL_KEY,
    pair: 'WETH/USDC' as const,
    base: TOKENS.WETH,
    quote: TOKENS.USDC,
  };
}

export const POOL_CENTER_TICK = Number(
  ACTIVE_NETWORK === 'base-sepolia'
    ? env.VITE_BASE_POOL_CENTER_TICK || -265320
    : env.VITE_POOL_CENTER_TICK || -265320
);

export const UI_CONFIG = {
  enableFaucet: (env.VITE_ENABLE_FAUCET || 'true') !== 'false',
  defaultSlippageBps: Number(env.VITE_DEFAULT_SLIPPAGE_BPS || 100),
  liquidityRangeTicks: Number(env.VITE_LIQUIDITY_RANGE_TICKS || 600),
  maxCommitmentScan: Number(env.VITE_MAX_COMMITMENT_SCAN || 20),
  // LootJarConstants.MIN_BENCHMARK_LIQUIDITY. The hook awards zero notional below this
  // active-liquidity floor, so swaps cannot earn rolls until the pool clears it.
  minRewardLiquidity: BigInt(env.VITE_MIN_REWARD_LIQUIDITY || '100000000000'),
};

export const CONFIG_ERRORS: string[] = [];
if (!POOL_ID_MATCHES) {
  CONFIG_ERRORS.push(
    'VITE_POOL_ID does not match the configured pool key (WETH/USDC, dynamic fee, tickSpacing 60, hook).'
  );
}
if (CONTRACT_ADDRESSES.hook.toLowerCase() === ethers.ZeroAddress) {
  CONFIG_ERRORS.push('Hook address is not configured.');
}
