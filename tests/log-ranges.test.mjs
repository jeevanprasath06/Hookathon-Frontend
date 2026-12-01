import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

let server;
let getLogsWithFallback;
before(async () => {
  server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  ({ getLogsWithFallback } = await server.ssrLoadModule('/src/services/logRanges.ts'));
});
after(async () => { await server?.close(); });

test('uses another provider when the primary rejects the range', async () => {
  const queries = [];
  const logs = await getLogsWithFallback([
    async () => { throw new Error('primary unavailable'); },
    async (from, to) => { queries.push([from, to]); return ['event']; },
  ], 10, 137);
  assert.deepEqual(logs, ['event']);
  assert.deepEqual(queries, [[10, 137]]);
});

test('splits into complete ten-block ranges when providers limit log queries', async () => {
  const queries = [];
  const logs = await getLogsWithFallback([async (from, to) => {
    queries.push([from, to]);
    if (to - from >= 10) throw new Error('block range too large');
    return Array.from({ length: to - from + 1 }, (_, index) => from + index);
  }], 100, 128);
  assert.deepEqual(logs, Array.from({ length: 29 }, (_, index) => index + 100));
  assert.deepEqual(queries, [[100, 128], [100, 109], [110, 119], [120, 128]]);
});

test('reports an RPC error rather than returning incomplete results', async () => {
  await assert.rejects(() => getLogsWithFallback([async (from, to) => {
    if (to - from >= 10 || from === 10) throw new Error('RPC failure');
    return ['event'];
  }], 0, 25), /RPC failure/);
});
