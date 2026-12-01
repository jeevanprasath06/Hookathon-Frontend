import fs from 'node:fs';
import { ethers } from 'ethers';

const root = new URL('../../', import.meta.url);
const env = {};
for (const line of fs.readFileSync(new URL('contracts/.env', root), 'utf8').split(/\r?\n/)) {
  const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (match) env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
}

const owner = '0x61C2897ceF370fba33D8aA7270861f949D7fA5dc';
const networks = [
  {
    name: 'Ethereum Sepolia', rpc: env.SEPOLIA_RPC,
    hook: '0x7474184b898c01B2338Eba08Dd08EA8C160e6aC4',
    quoter: '0x61b3f2011a92d183c7dbadbda940a7555ccf9227',
    usdc: '0xfa4ACe8BeEEAade73Cf68a1005F5f7a8fF04340C',
    pepe: '0x95350dbD5768a19BC1EB06dead2b7f65cEa1Aa94',
    doge: '0xbE596A0CCE621e13aC744Ea16CB3939679D7F936',
  },
  {
    name: 'Base Sepolia', rpc: env.BASE_SEPOLIA_RPC,
    hook: '0x7463adE02d5f4a534191b9101054e783ed7f6AC4',
    quoter: '0x5e6B8B8AFA7e5CEF6C09dd2A67aBA9FB12C75623',
    usdc: '0x481a56821788F25ADD24Ed73cB6172dC259Da98d',
    pepe: '0x0b3586a7d2e5e8c4df650cCa58a88717D58Cb1a9',
    doge: '0x78500B7fCfbA48D09d51dB0060f3AFC8F14b2e10',
  },
];

const abi = ['function quoteExactInputSingle(((address,address,uint24,int24,address),bool,uint128,bytes)) returns (uint256 amountOut,uint256 gasEstimate)'];
const hookData = ethers.AbiCoder.defaultAbiCoder().encode(['address'], [owner]);
const hookAbi = ['function poolConfigs(bytes32) view returns(bool authorized,address curator,int24 targetTick,uint32 lastRebalanceTime,uint8 pricingTier,uint8 baseTokenIndex,uint128 minQualifyingSwap,uint32 lastVerifiedBlock,uint32 lockBlocks,bytes32 benchmarkPoolId)'];
const ledgerAbi = ['function poolSettings(bytes32) view returns(uint128 rateWad,uint64 epoch,bool paused)'];

for (const network of networks) {
  const provider = new ethers.JsonRpcProvider(network.rpc);
  const quoter = new ethers.Contract(network.quoter, abi, provider);
  const hook = new ethers.Contract(network.hook, hookAbi, provider);
  const ledgerAddress = network.name === 'Ethereum Sepolia'
    ? '0x564E2fA86E1A7435321958074B936eD6Eb79402b'
    : '0x9297a5DbbEde12f61cd20a89bca7ADf26930D064';
  const ledger = new ethers.Contract(ledgerAddress, ledgerAbi, provider);
  for (const symbol of ['PEPE', 'DOGE']) {
    const token = network[symbol.toLowerCase()];
    const tokenFirst = BigInt(token) < BigInt(network.usdc);
    const key = tokenFirst
      ? [token, network.usdc, 0x800000, 60, network.hook]
      : [network.usdc, token, 0x800000, 60, network.hook];
    const poolId = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(
      ['address', 'address', 'uint24', 'int24', 'address'], key,
    ));
    const [poolConfig, poolSettings] = await Promise.all([
      hook.poolConfigs(poolId),
      ledger.poolSettings(poolId),
    ]);
    if (!poolConfig.authorized || poolConfig.pricingTier !== 1n || poolConfig.lockBlocks !== 1n) {
      throw new Error(`${network.name} ${symbol} configuration mismatch`);
    }
    if (poolSettings.rateWad !== 10n ** 16n || poolSettings.paused) {
      throw new Error(`${network.name} ${symbol} LP-pity configuration mismatch`);
    }
    console.log(`${network.name} ${symbol}: poolId=${poolId} tier=${poolConfig.pricingTier} lock=${poolConfig.lockBlocks} rate=${poolSettings.rateWad}`);
    const routes = [
      { label: `USDC->${symbol}`, amountIn: 10n * 10n ** 6n, zeroForOne: !tokenFirst, inDecimals: 6, outDecimals: 18 },
      { label: `${symbol}->USDC`, amountIn: (symbol === 'PEPE' ? 10_000n : 100n) * 10n ** 18n, zeroForOne: tokenFirst, inDecimals: 18, outDecimals: 6 },
    ];
    for (const route of routes) {
      const [amountOut, gasEstimate] = await quoter.quoteExactInputSingle.staticCall([
        key, route.zeroForOne, route.amountIn, hookData,
      ]);
      if (amountOut <= 0n) throw new Error(`${network.name} ${route.label} returned zero`);
      console.log(`${network.name} ${route.label}: ${ethers.formatUnits(route.amountIn, route.inDecimals)} -> ${ethers.formatUnits(amountOut, route.outDecimals)} (gas ${gasEstimate})`);
    }
  }
}
