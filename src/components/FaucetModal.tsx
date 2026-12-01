import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Coins, Loader2, Network, X } from 'lucide-react';
import { NETWORK_PROFILES, type SupportedNetwork } from '../config/contracts';
import { fetchFaucetTokens, type FaucetToken } from '../services/web3';

interface FaucetModalProps {
  address: string | null;
  isConnecting: boolean;
  isMinting: boolean;
  activeNetwork: SupportedNetwork;
  onConnect: () => Promise<void>;
  onMint: (address: string, symbol: string) => Promise<boolean>;
  onNetworkChange: (network: SupportedNetwork) => Promise<void>;
  onClose: () => void;
}

interface SelectedToken {
  network: SupportedNetwork;
  address: string;
  symbol: string;
}

const faucetNetworks = (['ethereum-sepolia', 'base-sepolia'] as const).map((network) => {
  const profile = NETWORK_PROFILES[network];
  return {
    network,
    name: network === 'ethereum-sepolia' ? 'Ethereum Sepolia' : profile.chainName,
    shortName: network === 'ethereum-sepolia' ? 'ETH' : 'BASE',
    chainId: profile.chainId,
    tokens: [
      { symbol: 'USDC', address: profile.contracts.usdc },
      { symbol: 'PEPE', address: profile.contracts.pepe },
      { symbol: 'DOGE', address: profile.contracts.doge },
    ],
  };
});

export function FaucetModal({ address, isConnecting, isMinting, activeNetwork, onConnect, onMint, onNetworkChange, onClose }: FaucetModalProps) {
  const [tokens, setTokens] = useState<FaucetToken[]>([]);
  const [selected, setSelected] = useState<SelectedToken | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    fetchFaucetTokens().then((available) => {
      if (!active) return;
      setTokens(available);
      setSelected(null);
      setError('');
      setLoading(false);
    }).catch(() => {
      if (!active) return;
      setError('Could not load pool tokens. Check your connection and try again.');
      setLoading(false);
    });
    return () => { active = false; };
  }, [attempt]);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isMinting) onClose();
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [isMinting, onClose]);

  const token = selected?.network === activeNetwork
    ? tokens.find((item) => item.address.toLowerCase() === selected.address.toLowerCase())
    : undefined;
  const selectedNetwork = selected ? NETWORK_PROFILES[selected.network] : null;
  const retry = () => {
    setLoading(true);
    setError('');
    setAttempt((current) => current + 1);
  };

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4" onClick={() => { if (!isMinting) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="faucet-title" className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-3xl border border-[rgba(226,232,240,0.2)] bg-[#12141c] p-6 shadow-2xl" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-[rgba(229,195,120,0.3)] bg-[rgba(229,195,120,0.1)] text-[#e5c378]"><Coins size={19} /></div>
            <div><h2 id="faucet-title" className="font-heading text-base font-medium text-white">Test Token Faucet</h2><p className="mt-1 text-xs text-[#a2a7b5]">Choose a network and token to mint 1,000 to your wallet.</p></div>
          </div>
          <button type="button" onClick={onClose} disabled={isMinting} aria-label="Close faucet" className="rounded-lg p-1 text-[#a2a7b5] hover:text-white disabled:opacity-40"><X size={18} /></button>
        </div>

        <div className="mt-5 space-y-4" role="radiogroup" aria-label="Network and pool token">
          {loading && <div className="flex items-center gap-2 py-4 text-xs text-[#a2a7b5]"><Loader2 size={15} className="animate-spin" /> Reading pool tokens…</div>}
          {error && <div className="rounded-xl border border-[rgba(229,195,120,0.25)] p-3 text-xs text-[#e5c378]">{error} <button type="button" onClick={retry} className="underline">Retry</button></div>}
          {!loading && !error && tokens.length === 0 && <p className="py-4 text-xs text-[#a2a7b5]">No initialized, authorized pool tokens are available.</p>}
          {faucetNetworks.map((group) => {
            const isActive = group.network === activeNetwork;
            return (
              <div key={group.network} className={`rounded-2xl border p-3 ${isActive ? 'border-[#e5c378]/35 bg-[#e5c378]/[0.04]' : 'border-white/10 bg-black/15'}`}>
                <div className="mb-3 flex items-center justify-between gap-3 px-1">
                  <div className="flex items-center gap-2">
                    <Network size={14} className={isActive ? 'text-[#e5c378]' : 'text-[#a2a7b5]'} />
                    <div>
                      <p className="text-xs font-medium text-white">{group.name}</p>
                      <p className="font-mono text-[9px] text-[#737b8c]">Chain ID {group.chainId}</p>
                    </div>
                  </div>
                  <span className={`rounded-full border px-2 py-1 font-mono text-[9px] ${isActive ? 'border-[#e5c378]/40 bg-[#e5c378]/10 text-[#e5c378]' : 'border-white/10 text-[#8d95a5]'}`}>
                    {isActive ? 'ACTIVE' : group.shortName}
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {group.tokens.map((item) => {
                    const selectionKey = `${group.network}:${item.address.toLowerCase()}`;
                    const isSelected = selected ? `${selected.network}:${selected.address.toLowerCase()}` === selectionKey : false;
                    const isAvailable = !isActive || tokens.some((available) => available.address.toLowerCase() === item.address.toLowerCase());
                    return (
                      <button key={selectionKey} type="button" role="radio" aria-checked={isSelected} onClick={() => setSelected({ network: group.network, address: item.address, symbol: item.symbol })} disabled={isMinting || (isActive && !loading && !isAvailable)} className={`flex min-w-0 items-center justify-between rounded-xl border px-3 py-3 text-left transition-colors disabled:opacity-35 ${isSelected ? 'border-[#e5c378]/60 bg-[#e5c378]/10' : 'border-white/10 bg-black/20 hover:border-white/25'}`}>
                        <span className="min-w-0"><span className="block text-sm font-medium text-[#f3f5f8]">{item.symbol}</span><span className="block truncate font-mono text-[9px] text-[#a2a7b5]">{item.address.slice(0, 7)}…{item.address.slice(-5)}</span></span>
                        {isSelected && <Check size={15} className="shrink-0 text-[#e5c378]" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        <button type="button" disabled={isMinting || isConnecting || (Boolean(address) && !selected) || (Boolean(address) && selected?.network === activeNetwork && !token)} onClick={() => {
          if (!address) { void onConnect(); return; }
          if (selected && selected.network !== activeNetwork) { void onNetworkChange(selected.network); return; }
          if (token) void onMint(token.address, token.symbol).then((success) => { if (success) onClose(); });
        }} className="btn-gold-primary mt-5 flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm disabled:cursor-not-allowed disabled:opacity-40">
          {isMinting ? <><Loader2 size={15} className="animate-spin" /> Minting…</> : isConnecting ? 'Switching network…' : !address ? 'Connect Wallet' : selected?.network !== activeNetwork && selectedNetwork ? `Switch to ${selectedNetwork.chainName}` : token ? `Mint 1,000 ${token.symbol}` : 'Select a token'}
        </button>
      </section>
    </div>, document.body
  );
}
