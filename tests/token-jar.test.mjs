import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { ethers } from 'ethers';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

test('jar reads all configured balances and renders only funded tokens without rounding dust to zero', async () => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  let provider, originals;
  try {
    const service = await server.ssrLoadModule('/src/services/web3.ts');
    const { TokenJarView } = await server.ssrLoadModule('/src/views/TokenJarView.tsx');
    const { CONTRACT_ADDRESSES: addresses } = await server.ssrLoadModule('/src/config/contracts.ts');
    const abi = await server.ssrLoadModule('/src/abi/index.ts');
    const tokenInterface = new ethers.Interface(abi.ERC20_ABI);
    const hookInterface = new ethers.Interface(abi.HOOK_ABI);
    const jarInterface = new ethers.Interface(abi.TOKEN_JAR_ABI);
    const releaserInterface = new ethers.Interface(abi.RELEASER_ABI);
    const stateInterface = new ethers.Interface(abi.STATE_VIEW_ABI);
    const balances = new Map([
      [addresses.usdc.toLowerCase(), 0n],
      [addresses.weth.toLowerCase(), 1n],
      [addresses.pepe.toLowerCase(), 1234567890123456789n],
    ]);
    provider = service.readProvider;
    originals = { call: provider.call, getBlockNumber: provider.getBlockNumber, getFeeData: provider.getFeeData };
    provider.getBlockNumber = async () => 100;
    provider.getFeeData = async () => ({ gasPrice: 1n });
    provider.call = async ({ to, data }) => {
      const address = to.toLowerCase();
      if (balances.has(address)) {
        const parsed = tokenInterface.parseTransaction({ data });
        assert.equal(parsed.name, 'balanceOf');
        assert.equal(parsed.args[0].toLowerCase(), addresses.tokenJar.toLowerCase());
        return tokenInterface.encodeFunctionResult('balanceOf', [balances.get(address)]);
      }
      const iface = address === addresses.hook.toLowerCase() ? hookInterface
        : address === addresses.tokenJar.toLowerCase() ? jarInterface
        : address === addresses.exchangeReleaser.toLowerCase() ? releaserInterface
        : stateInterface;
      const { name } = iface.parseTransaction({ data });
      const values = {
        poolConfigs: [true, ethers.ZeroAddress, 0, 0, 1, 0, 10000000n, 0, 1, ethers.ZeroHash],
        getSlot0: [1n << 96n, 0, 0, 3000], hasTwapWindow: [false],
        owner: [ethers.ZeroAddress], releaser: [addresses.exchangeReleaser], threshold: [750000000n],
      };
      return iface.encodeFunctionResult(name, values[name] ?? [0n]);
    };
    const stats = await service.fetchProtocolStats();
    assert.deepEqual(stats.jar.tokens.map(t => [t.symbol, t.balance]), [
      ['USDC', '0.0'], ['WETH', '0.000000000000000001'], ['PEPE', '1.234567890123456789'],
    ]);
    const props = { protocolStats: stats, userStats: null, onConnect() {}, onRelease: async () => {}, isReleasing: false, onSync: async () => {}, isSyncing: false };
    const funded = renderToStaticMarkup(React.createElement(TokenJarView, props));
    assert.match(funded, /0\.000000000000000001 WETH/);
    assert.match(funded, /1\.234567890123456789 PEPE/);
    assert.doesNotMatch(funded, /350\.00|12\.50|>UNI<|>DAI<|>USDT<|Arbitrage Margin/);
    assert.match(funded, /750/);
    assert.equal((funded.match(/jar-token-bounce/g) ?? []).length, 2);
    for (const token of stats.jar.tokens) { token.balanceRaw = 0n; token.balance = '0.0'; }
    const empty = renderToStaticMarkup(React.createElement(TokenJarView, props));
    assert.match(empty, /Jar Empty/);
    assert.match(empty, /No token balances/);
    assert.doesNotMatch(empty, /jar-token-bounce/);
  } finally {
    if (provider && originals) Object.assign(provider, originals);
    await server.close();
  }
});
