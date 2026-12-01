import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { ethers } from 'ethers';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

let server, web3, config, LiquidityView, CuratorView;
before(async () => {
  server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  web3 = await server.ssrLoadModule('/src/services/web3.ts');
  config = await server.ssrLoadModule('/src/config/contracts.ts');
  ({ LiquidityView } = await server.ssrLoadModule('/src/views/LiquidityView.tsx'));
  ({ CuratorView } = await server.ssrLoadModule('/src/views/CuratorView.tsx'));
});
after(async () => { await server?.close(); });

const sqrtAtTick = (tick) => BigInt(Math.floor(Math.sqrt(1.0001 ** tick) * 2 ** 96));
const noop = () => {};
const stats = {
  poolLiquidity: 1000000000000000000n, sqrtPriceX96: sqrtAtTick(16095), poolTick: 16095,
  poolPriceUsdcPerWeth: 5, targetTick: 16095, twapTick: 16090, hasTwap: true,
  lockBlocks: 1, baseLpFeePips: 3000, curatedLpReserveUsdc: 0, curator: ethers.ZeroAddress,
};

test('USDC/token preview respects both token orders and deposit maximums', () => {
  const weth = ethers.parseEther('1');
  const pepe = ethers.parseEther('5');
  const range = { tickLower: 15480, tickUpper: 16680 };
  const oppositeRange = { tickLower: -16680, tickUpper: -15480 };
  const first = web3.previewAddLiquidity(weth, pepe, sqrtAtTick(16080), range, true);
  const second = web3.previewAddLiquidity(weth, pepe, sqrtAtTick(-16080), oppositeRange, false);
  for (const quote of [first, second]) {
    assert(quote.safeLiquidity > 0n);
    assert(quote.actualWeth > 0n && quote.actualWeth <= weth);
    assert(quote.actualUsdc > 0n && quote.actualUsdc <= pepe);
  }
  assert(first.actualWeth > second.actualWeth * 9999n / 10000n && first.actualWeth < second.actualWeth * 10001n / 10000n);
  assert(first.actualUsdc > second.actualUsdc * 9999n / 10000n && first.actualUsdc < second.actualUsdc * 10001n / 10000n);
});

test('PEPE and DOGE liquidity and curator pages use selected-pool units and ticks', () => {
  const liquidity = renderToStaticMarkup(React.createElement(LiquidityView, {
    pool: 'PEPE', quoteBalance: 0n, protocolStats: stats, userStats: null,
    onConnect: noop, onAddLiquidity: noop, onRemoveLiquidity: noop, onCloseCustody: noop,
    lastLiquidityTx: null, isAdding: false, isRemoving: false, onJitTestingChange: noop,
  }));
  assert.match(liquidity, /Maximum PEPE Deposit/);
  assert.match(liquidity, /Maximum USDC Deposit/);
  assert.match(liquidity, /USDC\/PEPE/);
  assert.match(liquidity, /Curated LP Reserve/);
  const curator = renderToStaticMarkup(React.createElement(CuratorView, {
    pool: 'PEPE', protocolStats: stats, userStats: null, onRefresh: noop, onGoSwap: noop, onUpdatingChange: noop,
  }));
  assert.match(curator, /5\.00 USDC\/PEPE/);
  assert.match(curator, /Allowed: \[15595, 16595\]/);

  const dogeLiquidity = renderToStaticMarkup(React.createElement(LiquidityView, {
    pool: 'DOGE', quoteBalance: 0n, protocolStats: stats, userStats: null,
    onConnect: noop, onAddLiquidity: noop, onRemoveLiquidity: noop, onCloseCustody: noop,
    lastLiquidityTx: null, isAdding: false, isRemoving: false, onJitTestingChange: noop,
  }));
  assert.match(dogeLiquidity, /Maximum USDC Deposit/);
  assert.match(dogeLiquidity, /Maximum DOGE Deposit/);
  assert.match(dogeLiquidity, /USDC\/DOGE/);
  const dogeCurator = renderToStaticMarkup(React.createElement(CuratorView, {
    pool: 'DOGE', protocolStats: stats, userStats: null, onRefresh: noop, onGoSwap: noop, onUpdatingChange: noop,
  }));
  assert.match(dogeCurator, /5\.00 USDC\/DOGE/);
});

test('curator relayer requests carry the selected pool ID', async () => {
  const originalFetch = globalThis.fetch;
  let sent;
  globalThis.fetch = async (_url, options) => {
    sent = JSON.parse(options.body);
    return { ok: true, json: async () => ({ txHash: '0x' + 'ab'.repeat(32) }) };
  };
  try {
    await web3.setTargetTickCurator(16100, false, 'PEPE');
    assert.deepEqual(sent, { targetTick: 16100, poolId: config.USDC_PEPE_POOL_ID });
    await web3.setTargetTickCurator(-580, false, 'DOGE');
    assert.deepEqual(sent, { targetTick: -580, poolId: config.USDC_DOGE_POOL_ID });
    await web3.setTargetTickCurator(-265300, false, 'USDC');
    assert.deepEqual(sent, { targetTick: -265300, poolId: config.POOL_ID });
  } finally { globalThis.fetch = originalFetch; }
});

test('pool snapshots use the selected pool for tick, price, liquidity, and wallet balance', async () => {
  const provider = web3.readProvider;
  const originalCall = provider.call;
  const abi = await server.ssrLoadModule('/src/abi/index.ts');
  const hook = new ethers.Interface(abi.HOOK_ABI);
  const state = new ethers.Interface(abi.STATE_VIEW_ABI);
  const erc20 = new ethers.Interface(abi.ERC20_ABI);
  const user = '0x0000000000000000000000000000000000001234';
  const sqrtFor = (symbol) => {
    const { key, quote } = config.poolForQuote(symbol);
    const scale = 10 ** (config.TOKENS[symbol === 'USDC' ? 'WETH' : symbol].decimals - quote.decimals);
    const price = symbol === 'PEPE' ? 5 : 3;
    const base = config.TOKENS[symbol === 'USDC' ? 'WETH' : symbol];
    const baseFirst = key.currency0.toLowerCase() === base.address.toLowerCase();
    const ratio = baseFirst ? price / scale : scale / price;
    return BigInt(Math.floor(Math.sqrt(ratio) * 2 ** 96));
  };
  provider.call = async ({ to, data }) => {
    const address = to.toLowerCase();
    if (address === config.CONTRACT_ADDRESSES.hook.toLowerCase()) {
      const { name, args } = hook.parseTransaction({ data });
      const pepe = args[0] === config.USDC_PEPE_POOL_ID;
      const values = {
        poolConfigs: [true, user, pepe ? 16095 : -265338, 0, pepe ? 3 : 1, 0, 10000000, 0, 1, ethers.ZeroHash],
        twapTick: [pepe ? 16090 : -265340], hasTwapWindow: [true],
      };
      return hook.encodeFunctionResult(name, values[name]);
    }
    if (address === config.CONTRACT_ADDRESSES.stateView.toLowerCase()) {
      const { name, args } = state.parseTransaction({ data });
      const pepe = args[0] === config.USDC_PEPE_POOL_ID;
      return state.encodeFunctionResult(name, name === 'getSlot0' ? [sqrtFor(pepe ? 'PEPE' : 'USDC'), pepe ? 16095 : -265338, 0, 3000] : [pepe ? 222n : 111n]);
    }
    const { name, args } = erc20.parseTransaction({ data });
    assert.equal(name, 'balanceOf');
    assert.equal(args[0].toLowerCase(), user.toLowerCase());
    return erc20.encodeFunctionResult(name, [address === config.TOKENS.PEPE.address.toLowerCase() ? 500n : 300n]);
  };
  try {
    const pepe = await web3.fetchPoolSnapshot('PEPE', user);
    const usdc = await web3.fetchPoolSnapshot('USDC', user);
    assert.equal(pepe.poolTick, 16095);
    assert.equal(pepe.targetTick, 16095);
    assert.equal(pepe.poolLiquidity, 222n);
    assert.equal(pepe.quoteBalance, 300n);
    assert(Math.abs(pepe.poolPriceUsdcPerWeth - 5) < 1e-9);
    assert.equal(usdc.poolTick, -265338);
    assert.equal(usdc.poolLiquidity, 111n);
    assert.equal(usdc.quoteBalance, 300n);
    assert(Math.abs(usdc.poolPriceUsdcPerWeth - 3) < 1e-9);
  } finally { provider.call = originalCall; }
});
