import { ethers } from 'ethers';
import { ERC20_ABI } from '../abi';
import { CONTRACT_ADDRESSES, NETWORK_CONFIG, poolForQuote, TOKENS, type PoolQuote } from '../config/contracts';
import { fetchCustodyStatus } from './custody';
import { getSigner, isValidTickRange, previewAddLiquidity, readProvider, type TickRange } from './web3';

const ABI = ['function custody() view returns(address)', 'function hook() view returns(address)',
  'function run((address,address,uint24,int24,address),int24,int24,uint128,uint128,uint128)'];
const rejection = ethers.id('AntiJIT_HardRevertSameBlock()').slice(2, 10);

export function isAntiJitRevert(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { data?: unknown; error?: unknown; info?: { error?: unknown } };
  if (typeof e.data === 'string' && /^0x[0-9a-f]*$/i.test(e.data) && e.data.toLowerCase().includes(rejection)) return true;
  return isAntiJitRevert(e.error) || isAntiJitRevert(e.info?.error);
}

export async function runJitProbe(weth: bigint, usdc: bigint, range: TickRange, sqrtPrice: bigint,
  submitted: (hash: string) => void, pool: PoolQuote = 'USDC'): Promise<{ hash: string; status: string }> {
  const selected = poolForQuote(pool);
  const address = CONTRACT_ADDRESSES.jitProbe;
  // These hashes pin the deployed probes to the same custody and hook stack
  // used by this frontend. A stale deployment variable cannot bypass the check.
  const expectedHash = NETWORK_CONFIG.id === 'base-sepolia'
    ? '0xb22ce02cdf7032d3da6c2180efb8c6c6cf170a65f9e05a0b76f20569e2dbd25c'
    : '0xf0c604e16d96ff7de642253c7d4f592e4fceb0103fbe8684c4479f16393439e7';
  if (!address || !ethers.isAddress(address) || !expectedHash) throw new Error('Judge probe is not configured.');
  if (!isValidTickRange(range) || sqrtPrice === 0n || weth < 0n || usdc < 0n) throw new Error('Choose valid deposit amounts and ticks.');
  const status = await fetchCustodyStatus(pool);
  if (!status) throw new Error('Custody is not configured.');
  const probe = new ethers.Contract(address, ABI, readProvider);
  const [code, custody, hook] = await Promise.all([readProvider.getCode(address), probe.custody(), probe.hook()]);
  if (ethers.keccak256(code) !== expectedHash || custody.toLowerCase() !== status.address.toLowerCase() || hook.toLowerCase() !== selected.key.hooks.toLowerCase()) throw new Error('Judge probe deployment mismatch.');
  const wethFirst = selected.key.currency0.toLowerCase() === TOKENS.WETH.address.toLowerCase();
  const preview = previewAddLiquidity(weth, usdc, sqrtPrice, range, wethFirst);
  if (preview.safeLiquidity <= 0n || [weth, usdc, preview.safeLiquidity].some(x => x >= 1n << 128n)) throw new Error('Invalid test deposit size.');
  const signer = await getSigner();
  const user = await signer.getAddress();
  const approvals = await Promise.all(([[TOKENS.WETH.address, weth], [selected.quote.address, usdc]] as const).map(async ([token, amount]) => {
    const erc = new ethers.Contract(token, ERC20_ABI, signer);
    if (BigInt(await erc.balanceOf(user)) < amount) throw new Error('Insufficient token balance for the test maximums.');
    return { erc, amount, allowance: BigInt(await erc.allowance(user, address)) };
  }));
  for (const { erc, amount, allowance } of approvals) {
    if (allowance < amount) {
      if (allowance > 0n) await (await erc.approve(address, 0)).wait();
      await (await erc.approve(address, amount)).wait();
    }
  }
  const data = probe.interface.encodeFunctionData('run', [Object.values(selected.key), range.tickLower, range.tickUpper,
    preview.safeLiquidity, wethFirst ? weth : usdc, wethFirst ? usdc : weth]);
  const request = { to: address, data, gasLimit: 3_000_000n };
  try { await readProvider.call({ ...request, from: user }); throw new Error('Simulation succeeded: the hook did not reject this test.'); }
  catch (error) { if (!isAntiJitRevert(error)) throw error; }
  const tx = await signer.sendTransaction(request);
  submitted(tx.hash);
  let receipt;
  try { receipt = await tx.wait(); }
  catch (error) {
    receipt = (error as { receipt?: ethers.TransactionReceipt }).receipt;
    if (!receipt) throw error;
  }
  if (!receipt) throw new Error('Transaction is still pending.');
  if (receipt.status === 1) return { hash: receipt.hash, status: 'Unexpected success — the hook did not block removal.' };
  let confirmed = false;
  try { await readProvider.call({ ...request, from: user, blockTag: receipt.blockNumber }); }
  catch (error) { confirmed = isAntiJitRevert(error); }
  return { hash: receipt.hash, status: confirmed ? 'Failed as expected — anti-JIT rejection verified.' : 'Transaction failed; the anti-JIT reason could not be verified.' };
}
