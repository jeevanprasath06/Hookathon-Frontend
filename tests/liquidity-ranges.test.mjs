import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { parseUnits } from 'ethers';

let server;
let web3;
let config;

before(async () => {
  server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  web3 = await server.ssrLoadModule('/src/services/web3.ts');
  config = await server.ssrLoadModule('/src/config/contracts.ts');
});

after(async () => { await server?.close(); });

const sqrtAtTick = (tick) => BigInt(Math.floor(Math.sqrt(1.0001 ** tick) * 2 ** 96));

test('accepts only ordered, spaced, bounded ticks', () => {
  assert.equal(web3.isValidTickRange({ tickLower: -600, tickUpper: 600 }), true);
  assert.equal(web3.isValidTickRange({ tickLower: -599, tickUpper: 600 }), false);
  assert.equal(web3.isValidTickRange({ tickLower: 600, tickUpper: -600 }), false);
  assert.equal(web3.isValidTickRange({ tickLower: -887280, tickUpper: 600 }), false);
  assert.equal(web3.isValidTickRange({ tickLower: NaN, tickUpper: 600 }), false);
});

test('selected range determines the deposit and never exceeds input maximums', () => {
  const center = Math.floor(-265320 / config.POOL_KEY.tickSpacing) * config.POOL_KEY.tickSpacing;
  const range = { tickLower: center - 600, tickUpper: center + 600 };
  const weth = parseUnits('1000', 18);
  const usdc = parseUnits('50000', 6);
  const inside = web3.previewAddLiquidity(weth, usdc, sqrtAtTick(center), range);
  const above = web3.previewAddLiquidity(weth, usdc, sqrtAtTick(range.tickUpper + 60), range);
  assert(inside.actualWeth > 0n && inside.actualUsdc > 0n);
  assert(inside.actualWeth <= weth && inside.actualUsdc <= usdc);
  assert((above.actualWeth === 0n) !== (above.actualUsdc === 0n));
  assert.throws(() => web3.previewAddLiquidity(weth, usdc, sqrtAtTick(center), { tickLower: 0, tickUpper: 0 }), /Invalid tick range/);
});

test('known unsafe router cannot create a new deposit', async () => {
  if (!web3.UNSAFE_LIQUIDITY_ROUTER) return;
  await assert.rejects(
    () => web3.addLiquidity({}, 1n, 1n, { tickLower: -600, tickUpper: 600 }),
    /Deposits are disabled/
  );
});
