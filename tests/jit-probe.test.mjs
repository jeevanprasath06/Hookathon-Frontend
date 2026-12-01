import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { ethers } from 'ethers';

test('only recognizes the anti-JIT selector in actual revert data', async () => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { isAntiJitRevert } = await server.ssrLoadModule('/src/services/jitProbe.ts');
    const selector = ethers.id('AntiJIT_HardRevertSameBlock()').slice(0, 10);
    assert.equal(isAntiJitRevert({ data: selector }), true);
    assert.equal(isAntiJitRevert({ info: { error: { data: '0x12345678' + selector.slice(2) } } }), true);
    assert.equal(isAntiJitRevert({ data: '0x12345678' }), false);
    assert.equal(isAntiJitRevert(new Error('out of gas')), false);
    assert.equal(isAntiJitRevert({ message: selector }), false);
  } finally { await server.close(); }
});
