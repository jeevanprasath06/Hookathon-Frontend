import React from 'react';
import {
  Coins,
  Loader2,
  ExternalLink,
  AlertCircle,
  Sparkles,
  ShieldCheck,
  Layers,
} from 'lucide-react';
import type { ProtocolStats, UserStats } from '../services/web3';
import { NETWORK_CONFIG, CONTRACT_ADDRESSES } from '../config/contracts';

interface TokenJarViewProps {
  protocolStats: ProtocolStats | null;
  userStats: UserStats | null;
  onConnect: () => void;
  onRelease: () => Promise<void>;
  isReleasing: boolean;
}

export const TokenJarView: React.FC<TokenJarViewProps> = ({
  protocolStats,
  userStats,
  onConnect,
  onRelease,
  isReleasing,
}) => {
  if (!protocolStats) {
    return (
      <div className="w-full max-w-[1040px] mx-auto px-4">
        <div className="rounded-3xl border border-[rgba(226,232,240,0.20)] bg-[#12141c]/60 p-12 text-center">
          <Loader2 className="mx-auto animate-spin text-[#94a3b8]" size={24} />
          <p className="mt-3 font-mono text-xs text-[#cbd5e1]">Reading TokenJar reserves…</p>
        </div>
      </div>
    );
  }

  const jar = protocolStats.jar;
  const buyoutThreshold = jar.threshold;
  const heldTokens = jar.tokens.filter((token) => token.balanceRaw > 0n);
  const userUsdc = Number(userStats?.usdcBalance ?? 0);
  const canPay = (userStats?.usdcBalanceRaw ?? 0n) >= BigInt(Math.round(buyoutThreshold * 1e6));
  const missingUsdc = Math.max(0, buyoutThreshold - userUsdc);


  return (
    <div className="detail-page-zoom w-full max-w-[1600px] mx-auto px-4 flex flex-col gap-6">
      {/* Top Banner (Apple Quiet Luxury) */}
      <div className="glass-panel p-5 rounded-3xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4 shadow-lg">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-2xl bg-white/[0.06] border border-[rgba(226,232,240,0.20)] flex items-center justify-center shrink-0">
            <Coins size={20} className="text-white/80" />
          </div>
          <div className="flex flex-col">
            <div className="flex items-center gap-2">
              <h2 className="font-heading font-medium text-sm text-white">
                TJAR: Token Jar & Searcher Buyout
              </h2>
              <span className="font-mono text-[10px] bg-white/[0.06] text-white/70 border border-[rgba(226,232,240,0.20)] px-2 py-0.5 rounded-full font-medium">
                70/30 Protocol Routing
              </span>
            </div>
            <p className="text-xs text-[#e2e8f0] mt-0.5 leading-relaxed">
              Multi-asset trade surcharges accumulate in the jar. External searchers pay{' '}
              {buyoutThreshold.toFixed(0)} USDC to release the listed tokens. The payment is split
              between the LootVault and the curated LP reserve.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 bg-white/[0.03] border border-[rgba(226,232,240,0.16)] px-3.5 py-1.5 rounded-full shrink-0 font-mono text-xs">
          <span className="text-[#94a3b8]">Jar Nonce</span>
          <span className="text-white/90 font-medium">#{jar.nonce}</span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-12 xl:col-span-3 flex flex-col gap-4 min-w-0">
          {/* Architecture Verification */}
          <div className="glass-panel rounded-3xl p-5 flex flex-col gap-2.5 shadow-md text-xs">
            <span className="font-mono text-[11px] text-[#94a3b8] uppercase tracking-wider">
              On-Chain Architecture
            </span>
            <div className="flex flex-col gap-2">
              <a
                href={`${NETWORK_CONFIG.blockExplorer}/address/${CONTRACT_ADDRESSES.tokenJar}`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between rounded-xl border border-[rgba(226,232,240,0.12)] bg-black/20 p-2.5 font-mono text-[11px] text-[#e2e8f0] hover:text-white transition-colors"
              >
                <span>TokenJar Contract</span>
                <span className="flex items-center gap-1 text-white/80">
                  {CONTRACT_ADDRESSES.tokenJar.slice(0, 8)}… <ExternalLink size={10} />
                </span>
              </a>
              <a
                href={`${NETWORK_CONFIG.blockExplorer}/address/${CONTRACT_ADDRESSES.exchangeReleaser}`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between rounded-xl border border-[rgba(226,232,240,0.12)] bg-black/20 p-2.5 font-mono text-[11px] text-[#e2e8f0] hover:text-white transition-colors"
              >
                <span>ExchangeReleaser Contract</span>
                <span className="flex items-center gap-1 text-white/80">
                  {CONTRACT_ADDRESSES.exchangeReleaser.slice(0, 8)}… <ExternalLink size={10} />
                </span>
              </a>
            </div>
            <div className="flex items-center gap-1.5 text-[#a2a7b5] text-[11px] pt-1">
              <ShieldCheck size={12} className="text-[#e5c378]" />
              <span>Permissionless redemption via ExchangeReleaser.release()</span>
            </div>
          </div>
          <div className="glass-panel h-[300px] rounded-3xl p-5 flex flex-col gap-3 shadow-md min-h-0">
            <div className="flex items-center justify-between gap-3">
              <div>
                <span className="font-heading font-medium text-sm text-white">Vault tokens</span>
                <p className="mt-1 text-[11px] text-[#a2a7b5]">Live balances held by TokenJar.</p>
              </div>
              <span className="font-mono text-[10px] rounded-full border border-[rgba(229,195,120,0.32)] bg-[rgba(229,195,120,0.10)] px-2 py-1 text-[#e5c378]">
                {heldTokens.length} funded
              </span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(229,195,120,0.45)_transparent]">
              <div className="flex flex-col gap-2">
                {jar.tokens.map((token) => (
                  <a
                    key={token.address}
                    href={`${NETWORK_CONFIG.blockExplorer}/token/${token.address}?a=${CONTRACT_ADDRESSES.tokenJar}`}
                    target="_blank"
                    rel="noreferrer"
                    className="group flex items-center justify-between gap-3 rounded-xl border border-[rgba(226,232,240,0.12)] bg-black/20 p-3 transition-colors hover:border-[rgba(229,195,120,0.34)]"
                  >
                    <div className="min-w-0">
                      <p className="font-mono text-xs font-medium text-white">{token.symbol}</p>
                      <p className="mt-0.5 truncate font-mono text-[10px] text-[#6d7281]">{token.address}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="max-w-28 break-all font-mono text-xs text-[#f3f5f8] group-hover:text-[#f6e8c3]">{token.balance}</p>
                      <p className="mt-0.5 font-mono text-[10px] text-[#a2a7b5]">{token.symbol}</p>
                    </div>
                  </a>
                ))}
                {jar.tokens.length === 0 && (
                  <p className="rounded-xl border border-dashed border-white/10 px-3 py-4 text-center text-xs text-[#a2a7b5]">No configured vault tokens.</p>
                )}
              </div>
            </div>
          </div>
        </div>
        {/* Left Column: Apple-Caliber Sculptural Specimen Canister */}
        <div className="lg:col-span-7 xl:col-span-5 glass-panel rounded-3xl p-6 flex flex-col items-center gap-5 shadow-xl relative overflow-hidden min-w-0">
          {/* Subtle Ambient Backlight */}
          <div className="absolute top-1/3 left-1/2 -translate-x-1/2 w-64 h-64 bg-white/[0.02] rounded-full blur-[80px] pointer-events-none" />

          {/* Header */}
          <div className="w-full flex items-center justify-between relative z-10">
            <div className="flex items-center gap-2">
              <span className="font-heading font-medium text-sm text-white">
                Specimen Canister
              </span>
              <span className="font-mono text-[10px] bg-white/[0.04] text-[#cbd5e1] border border-[rgba(226,232,240,0.16)] px-2 py-0.5 rounded-full">
                Fee Accumulator
              </span>
            </div>
            <span className="font-mono text-xs px-2.5 py-0.5 rounded-full font-medium bg-[rgba(229,195,120,0.14)] text-[#e5c378] border border-[rgba(229,195,120,0.36)] shadow-sm">
              {heldTokens.length > 0 ? 'Basket Funded' : 'Jar Empty'}
            </span>
          </div>

          {/* THE CANISTER STAGE */}
          <div className="relative w-full h-[420px] flex items-center justify-center rounded-2xl border border-[rgba(226,232,240,0.16)] bg-black/30 overflow-hidden select-none">
            {/* Subtle Coordinate Grid Texture */}
            <div className="absolute inset-0 opacity-[0.03] bg-[radial-gradient(white_1px,transparent_1px)] [background-size:24px_24px]" />

            {/* Left Flow Vector: INFLOW */}
            <div className="absolute top-8 left-4 z-20 flex flex-col items-start gap-1">
              <div className="flex items-center gap-1.5 bg-[#12141c]/90 border border-[rgba(226,232,240,0.24)] px-2.5 py-1 rounded-full shadow-sm">
                <span className="w-1.5 h-1.5 rounded-full bg-white/70" />
                <span className="font-mono text-[10px] text-white/70 font-medium">
                  Inflow · Surcharges
                </span>
              </div>
              <svg className="w-16 h-12 text-white/20" viewBox="0 0 60 40" fill="none">
                <path
                  d="M 5 5 Q 35 5 50 35"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeDasharray="3 3"
                />
              </svg>
            </div>

            {/* Right Flow Vector: OUTFLOW */}
            <div className="absolute bottom-8 right-4 z-20 flex flex-col items-end gap-1">
              <svg className="w-16 h-12 text-white/20" viewBox="0 0 60 40" fill="none">
                <path
                  d="M 10 5 Q 25 35 55 35"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeDasharray="3 3"
                />
              </svg>
              <div className="flex items-center gap-1.5 bg-[#12141c]/90 border border-[rgba(226,232,240,0.24)] px-2.5 py-1 rounded-full shadow-sm">
                <span className="w-1.5 h-1.5 rounded-full bg-[#e5c378]" />
                <span className="font-mono text-[10px] text-[#e5c378] font-medium">
                  Outflow · Buyout
                </span>
              </div>
            </div>

            {/* THE FROSTED CYLINDER FLASK BODY (Haute Horlogerie Specimen Vault) */}
            <div className="relative w-60 h-[340px] rounded-[36px] border border-[rgba(220,225,235,0.18)] bg-gradient-to-b from-[rgba(220,225,235,0.08)] via-[rgba(220,225,235,0.02)] to-black/60 shadow-[0_12px_40px_rgba(0,0,0,0.7)] flex flex-col items-center justify-between p-4 backdrop-blur-xl">
              {/* Brushed Platinum Specular Highlight */}
              <div className="absolute top-0 left-0 right-0 h-24 bg-gradient-to-b from-[rgba(220,225,235,0.12)] to-transparent rounded-t-[36px] pointer-events-none" />

              {/* Brushed Silver Lid Labeled TJAR */}
              <div className="w-36 h-8 rounded-full bg-[rgba(220,225,235,0.10)] border border-[rgba(220,225,235,0.25)] shadow-inner flex items-center justify-between px-3.5 z-20 backdrop-blur-md">
                <span className="w-1.5 h-1.5 rounded-full bg-[#e5c378]" />
                <span className="font-mono text-[11px] font-semibold tracking-wider text-[#f3f5f8]">
                  TJAR
                </span>
                <span className="w-1.5 h-1.5 rounded-full bg-[#e5c378]" />
              </div>

              {/* Rotating Concentric Core with Pale Gold Accents */}
              <div className="relative my-auto flex items-center justify-center">
                <div className="absolute w-32 h-32 rounded-full border border-dashed border-[rgba(229,195,120,0.22)] animate-spin-gentle pointer-events-none" />
                <div className="w-24 h-24 rounded-full bg-[rgba(220,225,235,0.04)] border border-[rgba(220,225,235,0.15)] shadow-md flex flex-col items-center justify-center text-center p-2 backdrop-blur-md z-10">
                  <Layers size={14} className="text-[#e5c378] mb-1" />
                  <span className="font-sans font-medium text-[9px] tracking-tight text-[#f3f5f8] leading-tight">
                    Open Conversion
                  </span>
                  <span className="font-mono text-[8px] text-[#a2a7b5] mt-0.5">v4 Hook</span>
                </div>
              </div>

              {/* Funded tokens travel across the jar. */}
              {heldTokens.map((token, index) => (
                <div key={token.address} className="absolute inset-x-3 top-14 bottom-4 z-20 pointer-events-none">
                  <div className="jar-token-track absolute top-0 bottom-0 w-10" style={{ animationDelay: `${index * -3.1}s`, animationDuration: `${8 + index * 1.7}s` }}>
                    <div aria-label={token.symbol} title={token.symbol} className="jar-token-bounce absolute flex h-10 w-10 items-center justify-center rounded-full border border-[#e5c378]/50 bg-[#17141a] text-[9px] font-semibold text-[#f6e8c3] shadow-lg" style={{ animationDelay: `${index * -2.3}s`, animationDuration: `${11 + index * 1.3}s` }}>{token.symbol}</div>
                  </div>
                </div>
              ))}
              {heldTokens.length === 0 && (
                <p className="absolute bottom-8 text-[11px] text-[#a2a7b5]">No token balances</p>
              )}
            </div>
          </div>

        </div>

        {/* Right Column: Searcher Buyout Bento Card */}
        <div className="lg:col-span-5 xl:col-span-4 flex flex-col gap-4 min-w-0">
          <div className="glass-panel rounded-3xl p-6 flex flex-col gap-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-[rgba(226,232,240,0.16)] pb-3">
              <div className="flex items-center gap-2">
                <Coins size={16} className="text-white/80" />
                <h3 className="font-heading font-medium text-sm text-white">Searcher Buyout</h3>
              </div>
              <span className="font-mono text-xs px-2.5 py-0.5 rounded-full bg-white/[0.06] text-white/80 border border-[rgba(226,232,240,0.20)] font-medium">
                {buyoutThreshold.toFixed(0)} USDC
              </span>
            </div>

            <div className="bg-black/25 border border-[rgba(226,232,240,0.16)] rounded-2xl p-4 flex flex-col gap-2.5">
              <span className="text-xs text-[#cbd5e1]">Current Jar Holdings</span>
              {heldTokens.map((token) => (
                <div key={token.address} className="flex justify-between gap-3 text-xs">
                  <span className="text-[#cbd5e1]">{token.symbol}{jar.atomicSyncEnabled && token.symbol === 'USDC' ? ' (to protocol)' : ''}</span>
                  <span className="font-mono text-white text-right break-all">{token.balance}</span>
                </div>
              ))}
              {heldTokens.length === 0 && <span className="text-xs text-[#a2a7b5]">No token balances</span>}
              <p className="text-[10px] text-[#a2a7b5]">Live balances of configured pool tokens. Market valuation is unavailable.</p>
              <p className="text-[10px] text-[#a2a7b5]">
                {jar.atomicSyncEnabled
                  ? 'Jar USDC goes to the protocol; the buyer receives the selected non-USDC tokens.'
                  : 'Check the releaser contract for how jar USDC is handled.'}
              </p>
              <div className="pt-2 border-t border-[rgba(220,225,235,0.08)] flex justify-between items-center text-xs">
                <span className="text-[#cbd5e1]">Fixed Redemption Cost</span>
                <span className="font-mono text-white/80 font-medium">{buyoutThreshold.toFixed(2)} USDC</span>
              </div>
            </div>

            {/* Protocol 70/30 Distribution */}
            <div className="rounded-2xl border border-[rgba(220,225,235,0.08)] bg-[#07080a] p-3.5 flex flex-col gap-2 text-xs">
              <span className="text-[#f3f5f8] font-medium text-[11px] uppercase tracking-wider">
                Protocol Routing on Buyout:
              </span>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-[#a2a7b5]">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#e5c378]" />
                  <span>70% to Community LootVault</span>
                </div>
                <span className="font-mono text-[#f3f5f8] font-medium">
                  ${(buyoutThreshold * 0.7).toFixed(2)} USDC
                </span>
              </div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-[#a2a7b5]">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#f3f5f8]" />
                  <span>30% to Curated LP Reserve</span>
                </div>
                <span className="font-mono text-[#f3f5f8] font-medium">
                  ${(buyoutThreshold * 0.3).toFixed(2)} USDC
                </span>
              </div>
            </div>

            {/* User Balance */}
            <div className="bg-[#07080a] border border-[rgba(220,225,235,0.08)] p-3 rounded-2xl flex justify-between items-center text-xs">
              <span className="text-[#a2a7b5]">Your USDC Balance:</span>
              <span className="font-mono text-[#f3f5f8] font-medium">
                {userStats?.usdcBalance ?? '0.00'} USDC
              </span>
            </div>

            {!canPay && userStats && (
              <div className="rounded-2xl border border-[rgba(229,195,120,0.25)] bg-[rgba(229,195,120,0.05)] p-3 flex items-start gap-2 text-xs">
                <AlertCircle size={15} className="text-[#e5c378] shrink-0 mt-0.5" />
                <p className="text-[#a2a7b5] text-[11px]">
                  Requires {missingUsdc.toFixed(2)} more USDC. Click &quot;Faucet&quot; in the header to mint test
                  tokens.
                </p>
              </div>
            )}

            {/* Main Action Button (10% Champagne Gold Primary CTA) */}
            <button
              onClick={userStats ? onRelease : onConnect}
              disabled={isReleasing || (Boolean(userStats) && !canPay)}
              className="w-full py-3.5 px-6 rounded-2xl btn-gold-primary font-sans font-medium text-sm tracking-tight transition-all active:scale-[0.99] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center gap-2 shadow-md"
            >
              {!userStats ? (
                'Connect Wallet'
              ) : isReleasing ? (
                <>
                  <Loader2 size={16} className="animate-spin text-[#0a0b0e]" /> Sweeping Token Basket…
                </>
              ) : !canPay ? (
                `Need ${buyoutThreshold.toFixed(0)} USDC to Redeem`
              ) : (
                <>
                  <Sparkles size={15} /> Pay {buyoutThreshold.toFixed(2)} USDC & Release Tokens
                </>
              )}
            </button>

          </div>

        </div>
      </div>
    </div>
  );
};
