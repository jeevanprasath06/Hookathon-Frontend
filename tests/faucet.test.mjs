import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { ethers } from 'ethers';

test('faucet lists active pool assets and mints exactly 1,000 of the selected token', async () => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  let provider, originalCall;
  try {
    const service = await server.ssrLoadModule('/src/services/web3.ts');
    const config = await server.ssrLoadModule('/src/config/contracts.ts');
    const abi = await server.ssrLoadModule('/src/abi/index.ts');
    const hook = new ethers.Interface(abi.HOOK_ABI);
    const state = new ethers.Interface(abi.STATE_VIEW_ABI);
    const erc20 = new ethers.Interface(abi.ERC20_ABI);
    const metadata = new Map(Object.values(config.TOKENS).map((token) => [token.address.toLowerCase(), token]));
    let pepePoolInitialized = false;
    provider = service.readProvider;
    originalCall = provider.call;
    provider.call = async ({ to, data }) => {
      const address = to.toLowerCase();
      if (address === config.CONTRACT_ADDRESSES.hook.toLowerCase()) {
        const { name } = hook.parseTransaction({ data });
        assert.equal(name, 'poolConfigs');
        return hook.encodeFunctionResult(name, [true, ethers.ZeroAddress, 0, 0, 1, 0, 0, 0, 1, ethers.ZeroHash]);
      }
      if (address === config.CONTRACT_ADDRESSES.stateView.toLowerCase()) {
        const { name, args } = state.parseTransaction({ data });
        assert.equal(name, 'getSlot0');
        return state.encodeFunctionResult(name, [(args[0] === config.USDC_PEPE_POOL_ID || args[0] === config.USDC_DOGE_POOL_ID) && !pepePoolInitialized ? 0n : 1n, 0, 0, 0]);
      }
      const token = metadata.get(address);
      assert.ok(token, 'unexpected token read');
      const { name } = erc20.parseTransaction({ data });
      return erc20.encodeFunctionResult(name, [name === 'symbol' ? token.symbol : token.decimals]);
    };
    let tokens = await service.fetchFaucetTokens();
    assert.deepEqual(new Set(tokens.map((t) => t.symbol)), new Set(['WETH', 'USDC']));
    pepePoolInitialized = true;
    tokens = await service.fetchFaucetTokens();
    assert.deepEqual(new Set(tokens.map((t) => t.symbol)), new Set(['WETH', 'USDC', 'PEPE', 'DOGE']));
    assert.equal(tokens.length, 4, 'shared tokens appear only once');

    const recipient = '0x0000000000000000000000000000000000001234';
    const hash = '0x' + 'ab'.repeat(32);
    const submitted = [];
    const signer = {
      provider: { getTransactionReceipt: async () => ({ hash, status: 1, blockNumber: 1, logs: [], confirmations: async () => 1 }) },
      getAddress: async () => recipient,
      sendTransaction: async (tx) => { submitted.push(tx); return { hash, wait: async () => ({ hash }) }; },
    };
    assert.equal(await service.mintTestTokens(signer, recipient, config.TOKENS.USDC.address), hash);
    assert.equal(submitted.length, 1);
    assert.equal(submitted[0].to.toLowerCase(), config.TOKENS.USDC.address.toLowerCase());
    const mint = erc20.parseTransaction({ data: submitted[0].data });
    assert.equal(mint.name, 'mint');
    assert.equal(mint.args[0].toLowerCase(), recipient.toLowerCase());
    assert.equal(mint.args[1], 1000n * 10n ** 6n);
    await service.mintTestTokens(signer, recipient, config.TOKENS.WETH.address);
    assert.equal(erc20.parseTransaction({ data: submitted[1].data }).args[1], 1000n * 10n ** 18n);
    await assert.rejects(service.mintTestTokens(signer, recipient, '0x0000000000000000000000000000000000009999'), /no longer available/);
    await assert.rejects(service.mintTestTokens(signer, ethers.ZeroAddress, config.TOKENS.USDC.address), /wallet changed/);
    assert.equal(submitted.length, 2);
  } finally {
    if (provider && originalCall) provider.call = originalCall;
    await server.close();
  }
});
