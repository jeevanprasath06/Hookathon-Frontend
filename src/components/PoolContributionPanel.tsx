import { useCallback, useEffect, useState } from 'react';
import { ethers } from 'ethers';
import { HOOK_ABI, SURCHARGE_ACCOUNTING_ABI } from '../abi';
import { CONTRACT_ADDRESSES, NETWORK_CONFIG, POOL_ID, TOKENS } from '../config/contracts';
import { readProvider } from '../services/web3';

type TokenRecord = { symbol: string; current: string; released: string | null };
type AccountingState = {
  address: string;
  sale: string;
  closed: boolean;
  budget: string;
  tokens: TokenRecord[];
};

/** Displays the configured USDC pool's live contributions and an independently selectable release. */
export function PoolContributionPanel() {
  const [saleInput, setSaleInput] = useState('');
  const [state, setState] = useState<AccountingState | null>(null);
  const [status, setStatus] = useState('Loading pool contributions…');
  const [refresh, setRefresh] = useState(0);

  const load = useCallback(async () => {
    const hook = new ethers.Contract(CONTRACT_ADDRESSES.hook, HOOK_ABI, readProvider);
    const address = String(await hook.surchargeAccounting());
    const ledger = new ethers.Contract(address, SURCHARGE_ACCOUNTING_ABI, readProvider);
    const nextSale = BigInt(await ledger.nextSaleId());
    if (saleInput && !/^[0-9]+$/.test(saleInput)) throw new Error('Enter a valid release number.');
    const sale = saleInput ? BigInt(saleInput) : nextSale - 1n;
    const [closed, budget, ...records] = await Promise.all([
      sale > 0n ? ledger.saleClosed(sale) : false,
      sale > 0n ? ledger.saleBudget(sale) : 0n,
      ...[TOKENS.USDC, TOKENS.WETH].map(async (token): Promise<TokenRecord> => {
        const [generation, epochPlusOne] = await Promise.all([
          ledger.generation(token.address),
          sale > 0n ? ledger.saleEpoch(sale, token.address) : 0n,
        ]);
        const [current, released] = await Promise.all([
          ledger.contribution(token.address, generation, POOL_ID),
          BigInt(epochPlusOne) > 0n
            ? ledger.contribution(token.address, BigInt(epochPlusOne) - 1n, POOL_ID)
            : null,
        ]);
        return {
          symbol: token.symbol,
          current: ethers.formatUnits(current, token.decimals),
          released: released === null ? null : ethers.formatUnits(released, token.decimals),
        };
      }),
    ]);
    return {
      address,
      sale: sale.toString(),
      closed: Boolean(closed),
      budget: ethers.formatUnits(budget, 6),
      tokens: records as TokenRecord[],
    };
  }, [saleInput]);

  useEffect(() => {
    let current = true;
    load().then((result) => {
      if (current) { setState(result); setStatus(''); }
    }).catch((error: unknown) => {
      if (current) {
        setState(null);
        setStatus(error instanceof Error && error.message === 'Enter a valid release number.'
          ? error.message : 'Contribution accounting is unavailable on this deployment.');
      }
    });
    return () => { current = false; };
  }, [load, refresh]);

  return (
    <div className="glass-panel rounded-3xl p-5 flex flex-col gap-3 text-xs">
      <div className="flex items-center justify-between gap-3">
        <span className="font-heading font-medium text-sm text-white">WETH / USDC contributions</span>
        <button onClick={() => { setState(null); setStatus('Loading pool contributions…'); setRefresh((value) => value + 1); }} className="text-[#e5c378] cursor-pointer">Refresh</button>
      </div>
      <p className="text-[#a2a7b5]">Current amounts are waiting in the jar. Released amounts are available for allocation until consumed.</p>
      <label className="flex items-center gap-2 text-[#cbd5e1]">
        Release number
        <input value={saleInput} onChange={(event) => { setState(null); setStatus('Loading pool contributions…'); setSaleInput(event.target.value); }} placeholder="Latest" inputMode="numeric"
          className="min-w-0 w-28 rounded-lg border border-white/15 bg-black/30 px-2 py-1 text-white" />
      </label>
      {status && <p className="text-[#a2a7b5]">{status}</p>}
      {state && <>
        <p className="text-[#cbd5e1]">Release #{state.sale}{state.closed ? '' : ' (not closed)'} · Remaining shared sale budget: {state.budget} USDC</p>
        <div className="grid grid-cols-3 gap-2 text-[#a2a7b5]">
          <span>Token</span><span>Current</span><span>Released</span>
          {state.tokens.map((token) => <div key={token.symbol} className="contents">
            <span className="text-white">{token.symbol}</span><span className="break-all">{token.current}</span>
            <span className="break-all">{token.released ?? 'Not included'}</span>
          </div>)}
        </div>
        <a href={`${NETWORK_CONFIG.blockExplorer}/address/${state.address}`} target="_blank" rel="noreferrer" className="text-[#e5c378]">
          View accounting contract
        </a>
      </>}
    </div>
  );
}
