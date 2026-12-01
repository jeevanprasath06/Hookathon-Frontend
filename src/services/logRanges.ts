/** Fetch a complete block range, trying alternate RPCs and smaller ranges when needed. */
export async function getLogsWithFallback<T>(
  readers: Array<(fromBlock: number, toBlock: number) => Promise<T[]>>,
  fromBlock: number,
  toBlock: number,
): Promise<T[]> {
  if (readers.length === 0 || fromBlock > toBlock) throw new Error('Invalid log query.');

  // Remember which reader succeeded so subsequent chunks do not re-fail on capped/rate-limited RPCs.
  let preferred = 0;
  const readRange = async (from: number, to: number): Promise<T[]> => {
    let lastError: unknown;
    for (let offset = 0; offset < readers.length; offset++) {
      const idx = (preferred + offset) % readers.length;
      try {
        const res = await readers[idx](from, to);
        preferred = idx;
        return res;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError;
  };

  const tryChunked = async (step: number): Promise<T[]> => {
    const logs: T[] = [];
    for (let from = fromBlock; from <= toBlock; from += step) {
      logs.push(...await readRange(from, Math.min(from + step - 1, toBlock)));
    }
    return logs;
  };

  try {
    return await readRange(fromBlock, toBlock);
  } catch (error) {
    const span = toBlock - fromBlock;
    if (span < 10) throw error;
    // Step down cleanly through public RPC limits (10k -> 1k) before falling back to 10-block chunks.
    for (const step of [10_000, 1_000]) {
      if (span >= step) {
        try {
          return await tryChunked(step);
        } catch {
          // Try the next smaller chunk size.
        }
      }
    }
    return tryChunked(10);
  }
}
