import React, { useEffect, useState } from 'react';
import {
  Compass,
  Zap,
  Sliders,
  Server,
  Loader2,
  ExternalLink,
  CheckCircle2,
  AlertCircle,
  Clock,
  ArrowRight,
} from 'lucide-react';
import type { ProtocolStats, UserStats } from '../services/web3';
import { setTargetTickCurator } from '../services/web3';
import { NETWORK_CONFIG, poolForQuote, type PoolQuote } from '../config/contracts';

interface CuratorViewProps {
  pool: PoolQuote;
  protocolStats: ProtocolStats | null;
  userStats: UserStats | null;
  onRefresh: () => Promise<void>;
  onGoSwap: () => void;
  onUpdatingChange: (updating: boolean) => void;
}

export const CuratorView: React.FC<CuratorViewProps> = ({
  pool,
  protocolStats,
  userStats,
  onRefresh,
  onGoSwap,
  onUpdatingChange,
}) => {
  const currentTargetTick = protocolStats?.targetTick ?? 0;
  const currentTwapTick = protocolStats?.twapTick ?? 0;
  const [newTick, setNewTick] = useState<string>(String(currentTargetTick));
  const [useDirectWallet, setUseDirectWallet] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [txResult, setTxResult] = useState<{
    txHash: string;
    direct: boolean;
    tick: number;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  // Curator permissions are pool-specific. Refresh on entry so a network or
  // deployment change cannot leave this control panel showing stale authority.
  useEffect(() => {
    void onRefresh().catch(() => {});
  }, [onRefresh]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);

  if (!protocolStats) {
    return (
      <div className="w-full max-w-[1040px] mx-auto px-4">
        <div className="rounded-3xl border border-[rgba(226,232,240,0.20)] bg-[#12141c]/60 p-12 text-center">
          <Loader2 className="mx-auto animate-spin text-[#94a3b8]" size={24} />
          <p className="mt-3 font-mono text-xs text-[#cbd5e1]">Reading curator parameters…</p>
        </div>
      </div>
    );
  }

  const parsedTick = Number(newTick);
  const isValidInteger = Number.isInteger(parsedTick);
  const delta = Math.abs(parsedTick - currentTargetTick);
  const MAX_SLEW = 500;
  const isWithinSlew = isValidInteger && delta <= MAX_SLEW;
  const cooldownRemaining = Math.max(0, protocolStats.lastRebalanceTime + 1800 - now);
  const cooldownLabel = `${Math.floor(cooldownRemaining / 60)}:${String(cooldownRemaining % 60).padStart(2, '0')}`;

  const selectedPool = poolForQuote(pool);
  const key = selectedPool.key;
  const baseToken = selectedPool.base;
  const quoteToken = selectedPool.quote;
  const inputAddress = currentTwapTick > parsedTick ? key.currency0 : key.currency1;
  const inputIsBase = inputAddress.toLowerCase() === baseToken.address.toLowerCase();
  const predictedQuestDirection = !protocolStats.hasTwap || currentTwapTick === parsedTick
    ? 'No active direction'
    : inputIsBase ? `${baseToken.symbol} → ${quoteToken.symbol}` : `${quoteToken.symbol} → ${baseToken.symbol}`;

  const isCuratorConnected =
    userStats?.address &&
    protocolStats.curator &&
    userStats.address.toLowerCase() === protocolStats.curator.toLowerCase();

  const handleUpdate = async () => {
    if (!isWithinSlew) return;
    setIsUpdating(true);
    onUpdatingChange(true);
    setErrorMsg(null);
    setTxResult(null);

    try {
      const res = await setTargetTickCurator(parsedTick, useDirectWallet, pool);
      setTxResult({
        txHash: res.txHash,
        direct: res.direct,
        tick: parsedTick,
      });
      await onRefresh();
    } catch (err: any) {
      console.error('Curator setTargetTick failed:', err);
      setErrorMsg(
        err?.message ||
          'Failed to update target tick. Please verify cooldown and private key configuration.'
      );
    } finally {
      setIsUpdating(false);
      onUpdatingChange(false);
    }
  };

  const setPreset = (tickVal: number) => {
    setNewTick(String(tickVal));
    setErrorMsg(null);
  };

  return (
    <div className="w-full max-w-[1040px] mx-auto px-4 flex flex-col gap-6">
      {/* Top Banner (Apple Style) */}
      <div className="glass-panel p-5 rounded-3xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4 shadow-lg">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-2xl bg-white/[0.06] border border-[rgba(226,232,240,0.20)] flex items-center justify-center shrink-0">
            <Sliders size={20} className="text-white/80" />
          </div>
          <div className="flex flex-col">
            <div className="flex items-center gap-2">
              <h2 className="font-heading font-medium text-sm text-white">
                Curator Control Studio
              </h2>
              <span className="font-mono text-[10px] bg-white/[0.06] text-white/70 border border-[rgba(226,232,240,0.20)] px-2 py-0.5 rounded-full font-medium">
                Protocol Steering
              </span>
            </div>
            <p className="text-xs text-[#e2e8f0] mt-0.5 leading-relaxed">
              Curators adjust the pool target tick to shift trader incentives. Updating this parameter
              reorients the 2x Pity Quest direction on the Swap page.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 bg-white/[0.04] border border-[rgba(226,232,240,0.20)] px-3.5 py-1.5 rounded-full shrink-0 font-mono text-xs">
          <Server size={13} className="text-[#e5c378]" />
          <span className="text-[#cbd5e1]">Serverless Relayer:</span>
          <span className="text-[#e5c378] font-medium">Ready</span>
        </div>
      </div>

      {/* 4 Status KPI Bento Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="glass-panel p-4 rounded-2xl flex flex-col gap-1">
          <span className="text-[11px] font-mono text-[#94a3b8] uppercase tracking-wider">
            Current Target
          </span>
          <span className="font-heading font-medium text-2xl text-white mt-0.5">
            {currentTargetTick}
          </span>
          <span className="text-[10px] text-[#94a3b8] font-mono">Anchor tick on hook</span>
        </div>

        <div className="glass-panel p-4 rounded-2xl flex flex-col gap-1">
          <span className="text-[11px] font-mono text-[#94a3b8] uppercase tracking-wider">
            30-Min TWAP
          </span>
          <span className="font-heading font-medium text-2xl text-white mt-0.5">
            {protocolStats.hasTwap ? currentTwapTick : '—'}
          </span>
        </div>

        <div className="glass-panel p-4 rounded-2xl flex flex-col gap-1">
          <span className="text-[11px] font-mono text-[#94a3b8] uppercase tracking-wider">
            Spot Tick
          </span>
          <span className="font-heading font-medium text-2xl text-white mt-0.5">
            {protocolStats.poolTick}
          </span>
          <span className="text-[10px] text-[#94a3b8] font-mono">
            {protocolStats.poolPriceUsdcPerWeth.toFixed(2)} {quoteToken.symbol}/{baseToken.symbol}
          </span>
        </div>

        <div className="glass-panel p-4 rounded-2xl flex flex-col gap-1">
          <span className="text-[11px] font-mono text-[#94a3b8] uppercase tracking-wider">
            Max Tick Slew
          </span>
          <span className="font-heading font-medium text-2xl text-white mt-0.5">±500</span>
          <span className="text-[10px] text-[#94a3b8] font-mono">Guarded by contract</span>
        </div>
      </div>

      {/* Main Section */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Interactive Rebalance Control */}
        <div className="lg:col-span-12 glass-panel rounded-3xl p-6 flex flex-col gap-4 shadow-xl">
          <div className="flex items-center justify-between border-b border-[rgba(226,232,240,0.16)] pb-3">
            <div className="flex items-center gap-2">
              <Compass size={16} className="text-white/80" />
              <h3 className="font-heading font-medium text-sm text-white">
                Rebalance Target Tick
              </h3>
            </div>
            <span className="font-mono text-xs px-2.5 py-0.5 rounded-full bg-[rgba(229,195,120,0.14)] text-[#e5c378] border border-[rgba(229,195,120,0.36)] font-medium flex items-center gap-1.5 shadow-sm">
              <Clock size={12} /> {cooldownRemaining > 0 ? `Cooldown ${cooldownLabel}` : 'Cooldown Ready'}
            </span>
          </div>

          {/* Quick Presets */}
          <div className="flex flex-col gap-2">
            <span className="text-xs font-mono text-[#cbd5e1] uppercase tracking-wider">
              Quick Presets:
            </span>
            <div className="grid grid-cols-3 gap-2">
              <button
                onClick={() => setPreset(currentTargetTick + 120)}
                className={`py-2 px-3 rounded-xl border text-xs font-mono transition-all ${
                  parsedTick === currentTargetTick + 120
                    ? 'bg-white/[0.12] border-white/[0.2] text-white font-medium'
                    : 'bg-black/20 border-[rgba(226,232,240,0.16)] text-[#e2e8f0] hover:text-white'
                }`}
              >
                Target +120
              </button>
              <button
                onClick={() => setPreset(currentTargetTick - 120)}
                className={`py-2 px-3 rounded-xl border text-xs font-mono transition-all ${
                  parsedTick === currentTargetTick - 120
                    ? 'bg-white/[0.12] border-white/[0.2] text-white font-medium'
                    : 'bg-black/20 border-[rgba(226,232,240,0.16)] text-[#e2e8f0] hover:text-white'
                }`}
              >
                Target -120
              </button>
              <button
                onClick={() => setPreset(currentTargetTick)}
                className={`py-2 px-3 rounded-xl border text-xs font-mono transition-all ${
                  parsedTick === currentTargetTick
                    ? 'bg-white/[0.12] border-white/[0.2] text-white font-medium'
                    : 'bg-black/20 border-[rgba(226,232,240,0.16)] text-[#e2e8f0] hover:text-white'
                }`}
              >
                Current target
              </button>
            </div>
          </div>

          {/* Desired Target Input */}
          <div className="bg-black/25 border border-[rgba(226,232,240,0.16)] p-4 rounded-2xl flex flex-col gap-2">
            <div className="flex justify-between items-center text-[#cbd5e1] text-xs">
              <span className="font-medium text-[11px] uppercase tracking-wider">
                Desired Target Tick
              </span>
              <span className="font-mono text-[11px]">
                Allowed: [{currentTargetTick - MAX_SLEW}, {currentTargetTick + MAX_SLEW}]
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 mt-0.5">
              <input
                type="number"
                value={newTick}
                onChange={(e) => {
                  setNewTick(e.target.value);
                  setErrorMsg(null);
                }}
                className="bg-transparent font-mono text-3xl text-white font-medium w-full focus:outline-none tracking-tight"
                placeholder="0"
              />
              <span className="font-mono text-xs text-[#94a3b8] bg-white/[0.04] px-3 py-1.5 rounded-full">
                Delta: {isValidInteger ? (parsedTick >= currentTargetTick ? `+${delta}` : `-${delta}`) : '—'}
              </span>
            </div>
            {!isWithinSlew && (
              <span className="font-mono text-xs text-[#e5c378]">
                Tick change must be within ±{MAX_SLEW} of current target ({currentTargetTick}).
              </span>
            )}
          </div>

          {/* Cause & Effect Preview (60-30-10 Pale Gold Highlight) */}
          <div className="bg-[rgba(229,195,120,0.03)] border border-[rgba(229,195,120,0.25)] p-4 rounded-2xl flex flex-col gap-2 text-xs">
            <div className="flex items-center gap-1.5 text-[#e5c378] font-medium">
              <Zap size={14} className="text-[#e5c378]" />
              <span>Cause & Effect on Trader Quest:</span>
            </div>
            <p className="text-[#a2a7b5] leading-relaxed text-[11px]">
              Setting the target tick to <span className="font-mono text-[#f3f5f8] font-medium">{newTick}</span> will
              set the prospective quest direction to <span className="font-mono text-[#f3f5f8] font-medium">{predictedQuestDirection}</span>.
              Rewards still depend on the selected pool&apos;s eligibility conditions.
            </p>
          </div>

          {/* Execution Mode */}
          <div className="bg-[#07080a] border border-[rgba(220,225,235,0.08)] p-3.5 rounded-2xl flex flex-col gap-2 text-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[#a2a7b5] font-mono text-[11px]">
                <Server size={13} className="text-[#e5c378]" />
                <span>Execution Method:</span>
              </div>
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-1.5 cursor-pointer text-[#f3f5f8]">
                  <input
                    type="radio"
                    name="executionMode"
                    checked={!useDirectWallet}
                    onChange={() => setUseDirectWallet(false)}
                    className="accent-[#e5c378]"
                  />
                  <span>Serverless Relayer</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer text-[#a2a7b5]">
                  <input
                    type="radio"
                    name="executionMode"
                    checked={useDirectWallet}
                    onChange={() => setUseDirectWallet(true)}
                    className="accent-[#e5c378]"
                  />
                  <span>Direct Wallet</span>
                </label>
              </div>
            </div>

            <p className="text-[#6d7281] text-[11px] leading-tight">
              {!useDirectWallet
                ? 'Serverless Relayer signs the transaction using the curator private key stored in Vercel backend environment. No wallet connection or Sepolia ETH required from judges.'
                : isCuratorConnected
                  ? 'Your connected wallet matches the on-chain curator address. Signed directly via MetaMask.'
                  : `Notice: Your connected wallet (${userStats?.address?.slice(0, 6)}…) is not the on-chain curator (${protocolStats.curator.slice(0, 6)}…). Use Serverless Relayer.`}
            </p>
          </div>

          {errorMsg && (
            <div className="rounded-2xl border border-[rgba(229,195,120,0.35)] bg-[rgba(229,195,120,0.06)] p-3.5 flex items-start gap-2.5 text-xs text-[#f6e8c3]">
              <AlertCircle size={15} className="text-[#e5c378] shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {txResult && (
            <div className="rounded-2xl border border-[rgba(229,195,120,0.3)] bg-[rgba(229,195,120,0.05)] p-4 flex flex-col gap-2.5 text-xs">
              <div className="flex items-center gap-2 text-[#e5c378] font-medium">
                <CheckCircle2 size={15} />
                <span>Target Tick Successfully Updated to {txResult.tick}!</span>
              </div>
              <a
                href={`${NETWORK_CONFIG.blockExplorer}/tx/${txResult.txHash}`}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-[#a2a7b5] hover:text-white flex items-center gap-1 break-all"
              >
                View Transaction on Etherscan: {txResult.txHash} <ExternalLink size={11} />
              </a>
              <button
                onClick={onGoSwap}
                className="self-start mt-1 px-3 py-1.5 rounded-full btn-gold-primary text-xs flex items-center gap-1.5 transition-all"
              >
                <span>Go to Swap</span>
                <ArrowRight size={13} />
              </button>
            </div>
          )}

          {/* Action Button (10% Champagne Gold Primary CTA) */}
          <button
            onClick={handleUpdate}
            disabled={isUpdating || !isWithinSlew || cooldownRemaining > 0}
            className="w-full py-3.5 px-6 rounded-2xl btn-gold-primary font-sans font-medium text-sm tracking-tight transition-all active:scale-[0.99] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center gap-2 shadow-md"
          >
            {isUpdating ? (
              <>
                <Loader2 size={16} className="animate-spin text-[#0a0b0e]" /> Submitting Rebalance to Sepolia…
              </>
            ) : (
              <>
                <Sliders size={15} /> Execute Curator Rebalance ({newTick})
              </>
            )}
          </button>
        </div>

      </div>
    </div>
  );
};
