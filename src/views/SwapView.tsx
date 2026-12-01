import React, { useEffect, useRef, useState } from 'react';
import { ethers } from 'ethers';
import {
  ArrowDownUp,
  Sparkles,
  Flame,
  Trophy,
  Compass,
  ShieldCheck,
  AlertCircle,
  Loader2,
  ExternalLink,
  Zap,
  Gift,
} from 'lucide-react';
import type {
  ProtocolStats,
  SwapDirection,
  SwapQuote,
  UserStats,
} from '../services/web3';
import {
  fetchPairSwapState,
  fetchPoolSnapshot,
  formatTokenAmount,
  parseTokenAmount,
  quoteSwap,
  quoteSwapExactOutput,
  readProvider,
} from '../services/web3';
import { CONTRACT_ADDRESSES, NETWORK_CONFIG, poolForQuote, TOKENS, UI_CONFIG, type TokenSymbol, type PoolQuote } from '../config/contracts';
import { MIN_USDC_REWARD_DEPTH, virtualUsdcDepth } from '../services/rewardEligibility';
import {
  fetchCustodyPositions,
  fetchCustodyStatus,
  fetchUserLpBonus,
  getCachedCustodyPositions,
  type CustodyPosition,
} from '../services/custody';

interface SwapViewProps {
  userStats: UserStats | null;
  protocolStats: ProtocolStats | null;
  onConnect: () => void;
  onSwap: (direction: SwapDirection, amountIn: bigint, quote: SwapQuote, topOfBlockAttempt?: boolean) => Promise<void>;
  completedSwapCount: number;
  isSwapping: boolean;
  onClaimUsdc: () => Promise<void>;
  isClaiming: boolean;
  onClaimRoll: (id: number) => Promise<void>;
  claimingRollId: number | null;
  onGoLiquidity: () => void;
}

const directionToken = (direction: SwapDirection): TokenSymbol =>
  direction.split('_TO_')[0] as TokenSymbol;

const outputToken = (direction: SwapDirection): TokenSymbol =>
  direction.split('_TO_')[1] as TokenSymbol;

export const SwapView: React.FC<SwapViewProps> = ({
  userStats,
  protocolStats,
  onConnect,
  onSwap,
  completedSwapCount,
  isSwapping,
  onClaimUsdc,
  isClaiming,
  onClaimRoll,
  claimingRollId,
  onGoLiquidity,
}) => {
  const [direction, setDirection] = useState<SwapDirection>('USDC_TO_WETH');
  const [payAmount, setPayAmount] = useState('');
  const [receiveAmount, setReceiveAmount] = useState('');
  const [exactOutput, setExactOutput] = useState(false);
  const [slippageBps, setSlippageBps] = useState(UI_CONFIG.defaultSlippageBps);
  const [quote, setQuote] = useState<SwapQuote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [isQuoting, setIsQuoting] = useState(false);
  const [pairState, setPairState] = useState<(
    Awaited<ReturnType<typeof fetchPoolSnapshot>> & { baseBalance: bigint; quoteBalance: bigint }
  ) | null>(null);
  const [pairStateError, setPairStateError] = useState(false);
  const [lpBonus, setLpBonus] = useState<number>(0);
  const [isCustodyAccountingDisabled, setIsCustodyAccountingDisabled] = useState<boolean>(false);

  const tokenIn = directionToken(direction);
  const tokenOut = outputToken(direction);
  const activePair =
    direction === 'USDC_TO_DOGE' || direction === 'DOGE_TO_USDC'
      ? 'USDC_DOGE'
      : direction === 'USDC_TO_PEPE' || direction === 'PEPE_TO_USDC'
        ? 'USDC_PEPE'
        : 'WETH_USDC';
  const isAltPair = activePair !== 'WETH_USDC';
  const activePoolQuote: PoolQuote = activePair === 'USDC_DOGE' ? 'DOGE' : activePair === 'USDC_PEPE' ? 'PEPE' : 'USDC';
  const activePool = poolForQuote(activePoolQuote);
  const activeStats = isAltPair ? pairState : protocolStats;
  const desiredOut = parseTokenAmount(receiveAmount, tokenOut);
  const inputAmount = parseTokenAmount(payAmount, tokenIn);
  const amountIn = exactOutput
    ? quote?.exactOutput && quote.direction === direction && quote.amountOut === desiredOut && quote.slippageBps === slippageBps
      ? quote.amountIn : 0n
    : inputAmount;

  const [hasActiveLp, setHasActiveLp] = useState<boolean>(() => {
    if (!userStats?.address || activePoolQuote !== 'USDC') return false;
    const cached = getCachedCustodyPositions(userStats.address, activePoolQuote);
    if (!cached || !protocolStats) return false;
    return cached.some(
      (p) => protocolStats.poolTick >= p.tickLower && protocolStats.poolTick < p.tickUpper && p.liquidity > 0n
    );
  });

  const poolLiquidity = activeStats?.poolLiquidity;

  const getTokenBalance = (token: TokenSymbol): bigint => {
    if (!userStats) return 0n;
    if (token === 'WETH') return userStats.wethBalanceRaw;
    if (token === 'USDC') return userStats.usdcBalanceRaw;
    if (token === 'PEPE') return userStats.pepeBalanceRaw ?? 0n;
    if (token === 'DOGE') return userStats.dogeBalanceRaw ?? 0n;
    return 0n;
  };

  useEffect(() => {
    if (!isAltPair) return;
    let cancelled = false;
    const refresh = async () => {
      try {
        const [state, snapshot] = await Promise.all([
          fetchPairSwapState(activePoolQuote as Exclude<PoolQuote, 'USDC'>, userStats?.address),
          fetchPoolSnapshot(activePoolQuote, userStats?.address),
        ]);
        if (!cancelled) { setPairState({ ...snapshot, ...state }); setPairStateError(false); }
      } catch {
        if (!cancelled) { setPairState(null); setPairStateError(true); }
      }
    };
    void refresh();
    const interval = window.setInterval(() => { if (!document.hidden) void refresh(); }, 30_000);
    return () => { cancelled = true; window.clearInterval(interval); };
  }, [activePair, activePoolQuote, isAltPair, userStats?.address, isSwapping]);

  useEffect(() => {
    if (!userStats?.address) {
      // oxlint-disable-next-line react/set-state-in-effect
      setLpBonus(0);
      setHasActiveLp(false);
      return;
    }
    let cancelled = false;
    const poolQuote = activePoolQuote;

    // Synchronously check cache on activePair change
    const cached = getCachedCustodyPositions(userStats.address, poolQuote);
    if (cached && activeStats) {
      const inRange = cached.some(
        (p) => activeStats.poolTick >= p.tickLower && activeStats.poolTick < p.tickUpper && p.liquidity > 0n
      );
      // oxlint-disable-next-line react/set-state-in-effect
      setHasActiveLp(inRange);
    }

    const loadBonus = async () => {
      try {
        let currentTick = poolQuote === 'USDC' ? protocolStats?.poolTick : pairState?.poolTick;
        if (poolQuote !== 'USDC' && currentTick === undefined) {
          try {
            const selected = poolForQuote(poolQuote);
            const state = new ethers.Contract(
              CONTRACT_ADDRESSES.stateView,
              ['function getSlot0(bytes32) view returns (uint160 sqrtPriceX96,int24 tick,uint24 protocolFee,uint24 lpFee)'],
              readProvider
            );
            const slot = await state.getSlot0(selected.id);
            currentTick = Number(slot.tick);
          } catch {
            // fallback to protocolStats tick
          }
        }

        const [bonus, status] = await Promise.all([
          fetchUserLpBonus(userStats.address, poolQuote),
          fetchCustodyStatus(poolQuote).catch(() => null),
        ]);
        if (cancelled) return;
        setIsCustodyAccountingDisabled(Boolean(status?.accountingDisabled));
        setLpBonus(bonus);

        let positions: CustodyPosition[] = cached ?? [];
        if (!cached && status) {
          positions = await fetchCustodyPositions(status, userStats.address, poolQuote).catch(() => []);
        }
        if (cancelled) return;
        const inRange = currentTick !== undefined && positions.some(
          (p) => currentTick >= p.tickLower && currentTick < p.tickUpper && p.liquidity > 0n
        );
        const accountingActive = !status?.accountingDisabled;
        setHasActiveLp(accountingActive && (bonus > 0 || inRange));
      } catch {
        if (!cancelled) {
          setIsCustodyAccountingDisabled(false);
          setLpBonus(0);
          setHasActiveLp(false);
        }
      }
    };
    void loadBonus();
    const interval = window.setInterval(() => { if (!document.hidden) void loadBonus(); }, 30_000);
    return () => { cancelled = true; window.clearInterval(interval); };
  }, [userStats?.address, activePair, activePoolQuote, completedSwapCount, protocolStats?.poolTick, pairState?.poolTick]);

  useEffect(() => {
    if ((exactOutput ? desiredOut <= 0n : inputAmount <= 0n) || poolLiquidity === undefined) {
      // oxlint-disable-next-line react/set-state-in-effect -- invalidate a quote when its inputs become unusable
      setQuote(null);
      setQuoteError(null);
      setIsQuoting(false);
      return;
    }
    if (poolLiquidity === 0n) {
      setQuote(null);
      setQuoteError('Pool has no active liquidity yet.');
      setIsQuoting(false);
      return;
    }

    const quoteUser = userStats?.address ?? '0x0000000000000000000000000000000000000000';
    let cancelled = false;
    setQuote(null);
    setQuoteError(null);
    setIsQuoting(true);
    const timer = window.setTimeout(async () => {
      try {
        const nextQuote = exactOutput
          ? await quoteSwapExactOutput(direction, desiredOut, quoteUser, slippageBps)
          : await quoteSwap(direction, inputAmount, quoteUser, slippageBps);
        if (!cancelled) {
          setQuote(nextQuote);
          setQuoteError(null);
        }
      } catch (error) {
        if (!cancelled) {
          setQuote(null);
          setQuoteError(error instanceof Error ? error.message : 'Unable to quote this trade.');
        }
      } finally {
        if (!cancelled) setIsQuoting(false);
      }
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [inputAmount, desiredOut, exactOutput, direction, poolLiquidity, activeStats?.sqrtPriceX96, slippageBps, userStats?.address]);

  const notionalUsd = (() => {
    if (amountIn <= 0n || !activeStats) return 0;
    if (tokenIn === 'USDC') return Number(formatTokenAmount(amountIn, 'USDC', 6));
    return Number(formatTokenAmount(amountIn, tokenIn, TOKENS[tokenIn].decimals)) * activeStats.poolPriceUsdcPerWeth;
  })();

  const tokenInAddress = TOKENS[tokenIn].address;
  const zeroForOne = tokenInAddress.toLowerCase() === activePool.key.currency0.toLowerCase();

  const questZeroForOne = (activeStats?.twapTick ?? 0) > (activeStats?.targetTick ?? 0);
  const questInput = questZeroForOne ? activePool.key.currency0 : activePool.key.currency1;
  const questInputSymbol = questInput.toLowerCase() === activePool.base.address.toLowerCase()
    ? activePool.base.symbol
    : activePool.quote.symbol;
  const questOutputSymbol = questInputSymbol === activePool.base.symbol ? activePool.quote.symbol : activePool.base.symbol;
  const targetQuestDirection = `${questInputSymbol}_TO_${questOutputSymbol}` as SwapDirection;
  const questAvailable = Boolean(activeStats?.hasTwap && activeStats.twapTick !== activeStats.targetTick);

  const questActive = Boolean(
    activeStats?.hasTwap &&
      (zeroForOne
        ? activeStats.twapTick > activeStats.targetTick
        : activeStats.twapTick < activeStats.targetTick)
  );

  const pity = userStats?.pity ?? 0;
  const pityCap = userStats?.pityCap ?? 20;
  const effectivePity = Math.min(pityCap, pity + lpBonus);
  const pointsToPrize = Math.max(0, pityCap - effectivePity);
  const streakDays = userStats?.streakDays ?? 0;
  const claimable = userStats?.claimableUsdc ?? '0.00';
  const pendingRollsRef = useRef<HTMLDivElement>(null);
  const pendingNoticeRef = useRef<HTMLDivElement>(null);
  const lastCompletedSwap = useRef(completedSwapCount);
  useEffect(() => {
    if (completedSwapCount === lastCompletedSwap.current) return;
    lastCompletedSwap.current = completedSwapCount;
    const notice = pendingNoticeRef.current;
    const card = notice ?? pendingRollsRef.current;
    if (card && (card.getBoundingClientRect().top < 0 || card.getBoundingClientRect().bottom > window.innerHeight)) {
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      card.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' });
    }
  }, [completedSwapCount]);

  const pendingCommitments = (userStats?.commitments ?? []).filter((c) => !c.claimed);
  const activeCommitments = pendingCommitments.filter((c) => c.status === 'pending' || c.status === 'ready');
  const readyRollCount = activeCommitments.filter((c) => c.status === 'ready').length;
  const minSwap = activeStats?.minQualifyingSwap ?? 0;
  const usdcIsCurrency0 = activePool.key.currency0.toLowerCase() === TOKENS.USDC.address.toLowerCase();
  const poolVirtualDepth = virtualUsdcDepth(
    activeStats?.poolLiquidity ?? 0n,
    activeStats?.sqrtPriceX96 ?? 0n,
    usdcIsCurrency0
  );
  const meetsLiquidityFloor =
    (activeStats?.poolLiquidity ?? 0n) >= UI_CONFIG.minRewardLiquidity &&
    poolVirtualDepth >= MIN_USDC_REWARD_DEPTH;
  const isQualified = notionalUsd >= minSwap && meetsLiquidityFloor;
  const hasPoolLiquidity = (poolLiquidity ?? 0n) > 0n;

  const handleInvert = () => {
    const next: SwapDirection = direction === 'WETH_TO_USDC' ? 'USDC_TO_WETH'
      : direction === 'USDC_TO_WETH' ? 'WETH_TO_USDC'
      : direction === 'USDC_TO_PEPE' ? 'PEPE_TO_USDC'
      : direction === 'PEPE_TO_USDC' ? 'USDC_TO_PEPE'
      : direction === 'USDC_TO_DOGE' ? 'DOGE_TO_USDC' : 'USDC_TO_DOGE';
    setDirection(next);
    setPayAmount('');
    setReceiveAmount('');
  };

  const handleSwitchToQuest = () => {
    setDirection(targetQuestDirection);
    setPayAmount('');
    setReceiveAmount('');
  };

  const handlePreset = (percent: number) => {
    if (!userStats) return;
    setExactOutput(false);
    const balance = getTokenBalance(tokenIn);
    setPayAmount(formatTokenAmount(balance * BigInt(percent) / 100n, tokenIn, TOKENS[tokenIn].decimals));
  };

  const handleMax = () => {
    if (!userStats) return;
    setExactOutput(false);
    const balance = getTokenBalance(tokenIn);
    setPayAmount(formatTokenAmount(balance, tokenIn, TOKENS[tokenIn].decimals));
  };

  const handleSwap = async (topOfBlockAttempt = false) => {
    if (!userStats) {
      onConnect();
      return;
    }
    if (!quote || quote.user.toLowerCase() !== userStats.address.toLowerCase() || quote.direction !== direction || quote.amountIn !== amountIn || quote.slippageBps !== slippageBps || quote.exactOutput !== exactOutput) return;
    await onSwap(direction, amountIn, quote, topOfBlockAttempt);
  };

  if (!protocolStats) {
    return (
      <div className="w-full max-w-[1040px] mx-auto px-4">
        <div className="rounded-3xl border border-[rgba(226,232,240,0.20)] bg-[#12141c]/60 p-12 text-center">
          <Loader2 className="mx-auto animate-spin text-[#94a3b8]" size={24} />
          <p className="mt-3 font-mono text-xs text-[#cbd5e1]">Reading on-chain state…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-[1600px] mx-auto px-4 flex flex-col gap-6">
      {activeCommitments.length > 0 && (
        <div
          ref={pendingNoticeRef}
          role="status"
          aria-live="polite"
          className="rounded-2xl border border-[rgba(229,195,120,0.5)] bg-[rgba(229,195,120,0.12)] px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shadow-md"
        >
          <div className="flex items-start gap-3 min-w-0">
            <Gift size={19} className="text-[#e5c378] shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-[#f6e8c3]">
                {readyRollCount > 0
                  ? `${readyRollCount} ${readyRollCount === 1 ? 'roll is' : 'rolls are'} ready to reveal`
                  : `${activeCommitments.length} ${activeCommitments.length === 1 ? 'roll is' : 'rolls are'} pending`}
              </p>
              <p className="text-xs text-[#cbd5e1] mt-0.5">
                {readyRollCount > 0
                  ? 'Reveal your roll before its 256-block claim window closes.'
                  : 'Your swap created a roll. It can be revealed after the next block.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => pendingRollsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
            className="shrink-0 rounded-full btn-gold-primary px-4 py-2 text-xs font-semibold cursor-pointer"
          >
            {readyRollCount > 0 ? 'View & roll' : 'View pending rolls'}
          </button>
        </div>
      )}
      {/* Directional Pity Quest Card (60-30-10 Matte Black & Champagne Gold) */}
      <div
        className={`glass-panel p-5 rounded-3xl transition-all duration-300 flex flex-col md:flex-row md:items-center justify-between gap-4 ${
          questActive
            ? 'border-[rgba(229,195,120,0.3)] bg-gradient-to-r from-[#14151b] via-[#1a1713] to-[#14151b]'
            : 'border-[rgba(220,225,235,0.08)]'
        }`}
      >
        <div className="flex items-start gap-4">
          <div
            className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 border transition-colors ${
              questActive
                ? 'bg-[rgba(229,195,120,0.12)] border-[rgba(229,195,120,0.35)] text-[#e5c378]'
                : 'bg-[rgba(220,225,235,0.04)] border-[rgba(220,225,235,0.08)] text-[#a2a7b5]'
            }`}
          >
            <Compass size={20} />
          </div>
          <div className="flex flex-col">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-heading font-medium text-sm text-[#f3f5f8]">
                Directional Quest
              </span>
              <span
                className={`font-mono text-[10px] px-2.5 py-0.5 rounded-full font-medium flex items-center gap-1.5 ${
                  questActive
                    ? 'bg-[rgba(229,195,120,0.15)] text-[#e5c378] border border-[rgba(229,195,120,0.35)]'
                    : 'bg-[rgba(220,225,235,0.05)] text-[#a2a7b5] border border-[rgba(220,225,235,0.08)]'
                }`}
              >
                {!activeStats?.hasTwap ? 'TWAP warming up' : questActive ? (
                  <>
                    <Zap size={10} className="text-[#e5c378]" /> 2x Pity Active
                  </>
                ) : (
                  '1x Standard'
                )}
              </span>
            </div>
            <p className="text-xs text-[#a2a7b5] mt-1 leading-relaxed">
              {!activeStats?.hasTwap ? (
                <span>Directional quests become available after the pool has a full TWAP window.</span>
              ) : !questAvailable ? (
                <span>The TWAP is at the target tick, so neither direction currently earns a quest bonus.</span>
              ) : questActive ? (
                <span>
                  Trading <span className="font-mono text-[#f3f5f8] font-medium">{tokenIn} → {tokenOut}</span>{' '}
                  guides the pool toward the target tick ({activeStats.targetTick}), activating{' '}
                  <span className="text-[#e5c378] font-medium">2x Pity Points</span>.
                </span>
              ) : (
                <span>
                  Trade{' '}
                  <span className="text-[#f3f5f8] font-medium">
                    {directionToken(targetQuestDirection)} → {outputToken(targetQuestDirection)}
                  </span>{' '}
                  to activate double pity progression on your roll.
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {questAvailable && !questActive && (
            <button
              onClick={handleSwitchToQuest}
              className="rounded-full bg-[rgba(229,195,120,0.1)] hover:bg-[rgba(229,195,120,0.16)] border border-[rgba(229,195,120,0.25)] px-3.5 py-1.5 font-sans text-xs font-medium text-[#e5c378] flex items-center gap-1.5 transition-all active:scale-[0.98]"
            >
              <Zap size={13} className="text-[#e5c378]" />
              <span>Align with Quest</span>
            </button>
          )}
        </div>
      </div>

      {!hasPoolLiquidity && (
        <div className="rounded-2xl border border-[rgba(229,195,120,0.25)] bg-[rgba(229,195,120,0.04)] p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertCircle size={16} className="text-[#e5c378] shrink-0 mt-0.5" />
            <div>
              <p className="font-sans text-xs font-medium text-[#e5c378]">No active liquidity at the current price</p>
              <p className="font-sans text-xs text-[#a2a7b5] mt-0.5">
                Swaps require liquidity in a range containing the current price.
              </p>
            </div>
          </div>

          <button
            onClick={onGoLiquidity}
            className="rounded-full btn-gold-primary px-4 py-1.5 text-xs font-medium transition-all cursor-pointer shadow-sm"
          >
            Add Liquidity
          </button>
        </div>
      )}

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-12 xl:col-span-3 flex flex-col gap-4">
          {/* Qualification Pill (10% Light Champagne Gold) */}
          <div
            className={`p-3 rounded-2xl border flex items-start justify-between gap-3 text-xs transition-colors ${
              isQualified
                ? 'bg-[rgba(229,195,120,0.12)] border-[rgba(229,195,120,0.35)] text-[#f6e8c3]'
                : 'bg-[rgba(240,244,250,0.03)] border-[rgba(240,244,250,0.10)] text-[#94a3b8]'
            }`}
          >
            <div className="flex items-start gap-2 font-medium min-w-0">
              <Sparkles size={14} className={`shrink-0 mt-0.5 ${isQualified ? 'text-[#e5c378]' : 'text-[#94a3b8]'}`} />
              <span>
                {!meetsLiquidityFloor
                  ? `Rewards are locked: current virtual depth is ${formatTokenAmount(poolVirtualDepth, 'USDC', 6)} USDC; the required floor is ${formatTokenAmount(MIN_USDC_REWARD_DEPTH, 'USDC', 6)} USDC and ${UI_CONFIG.minRewardLiquidity.toLocaleString('en-US')} active liquidity.`
                  : isQualified
                    ? 'Swap $30+ for at least 1 pity point on a Common roll. Rare leaves pity unchanged; Epic or Legendary resets it. Eligibility uses executed volume.'
                    : `Swap $${minSwap.toFixed(0)}+ to qualify for a roll. Swap $30+ for at least 1 pity point on a Common roll.`}
              </span>
            </div>
            <span
              className={`font-mono text-[10px] px-2.5 py-0.5 rounded-full font-medium shrink-0 ${
                isQualified
                  ? 'bg-[rgba(229,195,120,0.22)] text-[#e5c378] border border-[rgba(229,195,120,0.4)]'
                  : 'bg-white/[0.06] text-[#94a3b8] border border-white/[0.12]'
              }`}
            >
              {!meetsLiquidityFloor ? 'LOCKED' : isQualified ? 'ESTIMATED' : `MIN $${minSwap}`}
            </span>
          </div>

          {/* Pending Commitments Tile */}
          <div ref={pendingRollsRef} className="glass-panel rounded-3xl p-5 flex flex-col gap-3 shadow-md">
            <div className="flex items-center justify-between">
              <span className="text-xs font-mono text-[#cbd5e1] uppercase tracking-wider">
                Pending Rolls
              </span>
              <span className="text-xs font-mono text-white/70">
                {pendingCommitments.length} unresolved
              </span>
            </div>
            <p className="text-xs text-[#94a3b8] leading-relaxed">
              Showing your rolls from the last 256 blocks.
            </p>
            {pendingCommitments.length === 0 ? (
              <p className="text-xs text-[#94a3b8] leading-relaxed">
                No unresolved rolls.
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {pendingCommitments.map((commitment) => (
                  <div
                    key={commitment.id}
                    className={`relative rounded-xl border p-2.5 flex items-center justify-between gap-2 text-xs ${commitment.status === 'pending' ? 'border-[#cbd5e1]/70 bg-[#cbd5e1]/15 shadow-[0_0_14px_rgba(203,213,225,0.12)]' : 'border-[rgba(226,232,240,0.16)] bg-black/25'}`}
                  >
                    <div className="flex flex-col">
                      <span className="font-mono text-white/90 font-medium">
                        Roll #{commitment.id}
                      </span>
                      <span className={`font-mono text-[10px] ${commitment.status === 'pending' ? 'text-[#e5c378]' : 'text-[#94a3b8]'}`}>
                        Block {commitment.commitBlock} · {commitment.status}
                      </span>
                    </div>
                    {commitment.status === 'ready' ? (
                      <div className="flex items-center gap-2 shrink-0">
                      <span aria-hidden="true" className="roll-hand pointer-events-none absolute -right-8 top-1/2">
                        <svg width="26" height="34" viewBox="0 0 26 34" fill="none">
                          <path d="M8.8 15.6V4.1a2.1 2.1 0 0 1 4.2 0v8.3a2 2 0 0 1 3.7 1 2 2 0 0 1 3.7.8 2 2 0 0 1 3.3 1.6v5.7c0 3.8-1.5 5.7-3.5 8.2v1.8H9.1v-1.8L3 22.4a2.5 2.5 0 0 1 3.5-3.5l2.3 2.2v-5.5Z" fill="#c8cdd6" stroke="#f2f4f7" strokeWidth="1.2" strokeLinejoin="round" />
                          <path d="M13 12.4v5m3.7-4v4.1m3.7-3.3v3.5M9.1 29h11.1" stroke="#888f9b" strokeWidth="1" strokeLinecap="round" />
                        </svg>
                      </span>
                      <button
                        onClick={() => onClaimRoll(commitment.id)}
                        disabled={claimingRollId === commitment.id}
                        className="roll-button relative inline-flex min-w-[56px] h-7 items-center justify-center rounded-lg btn-gold-primary px-3 font-sans text-xs font-semibold leading-none transition-all disabled:opacity-50"
                      >
                        {claimingRollId === commitment.id ? 'Rolling…' : 'Roll'}
                      </button>
                      </div>
                    ) : commitment.status === 'pending' ? (
                      <span className="inline-flex items-center gap-2 rounded-full border border-[#e5c378]/80 bg-[#e5c378]/15 px-2.5 py-1.5 font-mono text-[11px] font-semibold text-[#fff0c5] shrink-0" aria-label="Pending roll; wait one block">
                        <span aria-hidden="true" className="h-5 w-5 rounded-full border-[3px] border-[#e5c378]/30 border-t-[#ffd978] motion-safe:animate-spin" />
                        Wait 1 block
                      </span>
                    ) : (
                      <span className="font-mono text-[10px] text-white/50">{commitment.status}</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

            {/* Claimable Winnings (10% Gold Accent) */}
            <div className="rounded-2xl border border-[rgba(229,195,120,0.25)] bg-[rgba(229,195,120,0.05)] p-4 flex items-center justify-between">
              <div className="flex flex-col">
                <span className="text-[11px] font-mono text-[#a2a7b5] uppercase tracking-wider">
                  Claimable Winnings
                </span>
                <span className="font-heading font-medium text-xl text-[#f3f5f8] mt-0.5">
                  ${claimable} <span className="text-xs text-[#e5c378] font-mono font-normal">USDC</span>
                </span>
              </div>
              <button
                onClick={onClaimUsdc}
                disabled={isClaiming || !userStats || (userStats?.claimableUsdcRaw ?? 0n) === 0n}
                className="py-2 px-4 rounded-xl btn-gold-primary text-xs transition-all disabled:opacity-30 disabled:cursor-not-allowed"
              >
                {isClaiming ? 'Claiming…' : 'Claim'}
              </button>
            </div>


        </div>
        {/* Swap Card */}
        <div className="lg:col-span-7 xl:col-span-5 glass-panel rounded-3xl p-6 flex flex-col gap-4 shadow-xl min-w-0">
          <div className="flex items-center justify-between">
            <h2 className="font-heading font-semibold text-base text-white tracking-tight">
              Swap
            </h2>
            <div className="flex items-center gap-1.5 font-mono text-[11px] text-[#cbd5e1] bg-white/[0.03] border border-[rgba(226,232,240,0.16)] px-2.5 py-1 rounded-full">
              <ShieldCheck size={13} className="text-[#e5c378]" />
              <span>v4 Hook</span>
            </div>
          </div>

          {hasActiveLp && (
            <p className="text-xs text-[#34d399] flex items-center gap-1.5">
              <Sparkles size={13} className="text-[#e5c378] shrink-0" />
              Your in-range liquidity is actively boosting your pity points when you swap!
            </p>
          )}

          <div className="flex gap-2" role="group" aria-label="Select swap pair">
            {[
              { id: 'WETH_USDC' as const, label: 'WETH / USDC', defaultDir: 'USDC_TO_WETH' as const },
              { id: 'USDC_PEPE' as const, label: 'USDC / PEPE', defaultDir: 'USDC_TO_PEPE' as const },
              { id: 'USDC_DOGE' as const, label: 'USDC / DOGE', defaultDir: 'USDC_TO_DOGE' as const },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                disabled={isSwapping}
                aria-pressed={activePair === p.id}
                onClick={() => {
                  if (activePair !== p.id) {
                    setDirection(p.defaultDir);
                    setPayAmount('');
                    setReceiveAmount('');
                  }
                }}
                className={`rounded-full border px-4 py-2 text-xs transition-colors ${
                  activePair === p.id
                    ? 'border-[#e5c378] text-[#e5c378] bg-[rgba(229,195,120,0.1)]'
                    : 'border-white/15 text-white/70 hover:text-white'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {/* Pay Input Box */}
          <div className="bg-black/25 border border-[rgba(226,232,240,0.16)] hover:border-[rgba(226,232,240,0.24)] focus-within:border-white/[0.16] p-4 rounded-2xl flex flex-col gap-2 transition-all">
            <div className="flex justify-between items-center text-[#cbd5e1] text-xs">
              <span className="font-medium text-[11px] uppercase tracking-wider">You Pay Up To</span>
              <span className="font-mono text-[11px]">
                Balance:{' '}
                <span className="text-white/80 font-medium">
                  {`${formatTokenAmount(getTokenBalance(tokenIn), tokenIn, tokenIn === 'USDC' ? 2 : 4)} ${tokenIn}`}
                </span>
              </span>
            </div>

            <div className="flex items-center justify-between gap-3 mt-0.5">
              <input
                type="text"
                inputMode="decimal"
                value={exactOutput
                  ? quote?.exactOutput && quote.direction === direction && quote.amountOut === desiredOut && quote.slippageBps === slippageBps
                    ? formatTokenAmount(quote.amountIn, tokenIn, TOKENS[tokenIn].decimals) : ''
                  : payAmount}
                onChange={(event) => { setExactOutput(false); setPayAmount(event.target.value.replace(/[^0-9.]/g, '')); }}
                className="bg-transparent font-mono text-3xl text-white font-medium w-full focus:outline-none tracking-tight placeholder:text-white/20"
                placeholder="0"
              />
              <div className="flex items-center gap-2 bg-white/[0.05] border border-[rgba(226,232,240,0.20)] px-3 py-1.5 rounded-full shrink-0">
                <span className="w-4 h-4 rounded-full bg-white/10 text-white flex items-center justify-center font-mono text-[10px] font-medium">
                  {tokenIn === 'WETH' ? 'Ξ' : tokenIn === 'USDC' ? '$' : tokenIn === 'PEPE' ? 'P' : 'Ð'}
                </span>
                <span className="font-sans text-xs font-medium text-white">{tokenIn}</span>
              </div>
            </div>

            {/* Quick Chips & Notional */}
            <div className="flex items-center justify-between pt-1 border-t border-[rgba(226,232,240,0.12)] text-[11px] font-mono text-[#94a3b8]">
              <span>
                {`≈ $${notionalUsd.toLocaleString('en-US', { maximumFractionDigits: 2 })} USD`}
              </span>
              <div className="flex items-center gap-1">
                {[25, 50, 75].map((chip) => (
                    <button
                      key={chip}
                      onClick={() => handlePreset(chip)}
                      disabled={!userStats}
                      className="px-2 py-0.5 rounded-md hover:bg-white/[0.06] hover:text-white/80 transition-colors"
                    >
                      {chip}%
                    </button>
                  ))}
                <button
                  onClick={handleMax}
                  className="px-2 py-0.5 rounded-md text-white/70 hover:text-white hover:bg-white/[0.06] font-medium transition-colors"
                  disabled={!userStats}
                >
                  Max
                </button>
              </div>
            </div>
          </div>

          {/* Invert Arrow */}
          <div className="flex justify-center -my-2 relative z-10">
            <button
              onClick={handleInvert}
              className="w-8 h-8 rounded-full bg-[#181a24] hover:bg-[#202330] border border-[rgba(226,232,240,0.24)] text-white/70 hover:text-white flex items-center justify-center shadow-md transition-transform duration-150 active:scale-95"
              title="Flip direction"
            >
              <ArrowDownUp size={14} />
            </button>
          </div>

          {/* Receive Output Box */}
          <div className="bg-black/25 border border-[rgba(226,232,240,0.16)] p-4 rounded-2xl flex flex-col gap-2">
            <div className="flex justify-between items-center text-[#cbd5e1] text-xs">
              <span className="font-medium text-[11px] uppercase tracking-wider">
                Expected Output
              </span>
              <span className="font-mono text-[11px]">
                Balance:{' '}
                <span className="text-white/80 font-medium">
                  {`${formatTokenAmount(getTokenBalance(tokenOut), tokenOut, tokenOut === 'USDC' ? 2 : 4)} ${tokenOut}`}
                </span>
              </span>
            </div>

            <div className="flex items-center justify-between gap-3 mt-0.5">
              <input
                type="text"
                inputMode="decimal"
                value={exactOutput ? receiveAmount :
                  quote && !quote.exactOutput && quote.direction === direction && quote.amountIn === amountIn
                    ? formatTokenAmount(quote.amountOut, tokenOut, TOKENS[tokenOut].decimals)
                    : ''
                }
                onChange={(event) => { setExactOutput(true); setReceiveAmount(event.target.value.replace(/[^0-9.]/g, '')); }}
                className="bg-transparent font-mono text-3xl text-white font-medium w-full focus:outline-none tracking-tight opacity-90"
                placeholder="0"
              />
              <div className="flex items-center gap-2 bg-white/[0.05] border border-[rgba(226,232,240,0.20)] px-3 py-1.5 rounded-full shrink-0">
                <span className="w-4 h-4 rounded-full bg-white/10 text-white flex items-center justify-center font-mono text-[10px] font-medium">
                  {tokenOut === 'WETH' ? 'Ξ' : tokenOut === 'USDC' ? '$' : tokenOut === 'PEPE' ? 'P' : 'Ð'}
                </span>
                <span className="font-sans text-xs font-medium text-white">{tokenOut}</span>
              </div>
            </div>

            <div className="flex justify-between items-center text-[#94a3b8] font-mono text-[11px] pt-1 border-t border-[rgba(226,232,240,0.16)]">
              <span>Base LP fee {protocolStats.baseLpFeePips / 10_000}%</span>
              <span className={quoteError ? 'text-[#f6e8c3]' : 'text-[#e5c378]'}>
                {isQuoting
                  ? 'Quoting…'
                  : quoteError
                    ? quoteError
                    : quote
                      && quote.direction === direction && quote.amountIn === amountIn && quote.exactOutput === exactOutput
                      ? exactOutput ? `Max input: ${formatTokenAmount(quote.amountIn, tokenIn, TOKENS[tokenIn].decimals)} ${tokenIn}` : `Min: ${formatTokenAmount(quote.minOut, tokenOut, TOKENS[tokenOut].decimals)}`
                      : 'Dynamic v4 fee settlement'}
              </span>
            </div>
          </div>

          {/* Slippage Selector */}
          <div className="flex items-center justify-between text-xs px-1">
            <span className="text-[#cbd5e1] font-sans">Slippage Tolerance</span>
            <div className="flex gap-1">
              {[50, 100, 200].map((bps) => (
                <button
                  key={bps}
                  onClick={() => setSlippageBps(bps)}
                  className={`rounded-lg px-2.5 py-1 font-mono text-xs transition-colors ${
                    slippageBps === bps
                      ? 'bg-white/[0.12] text-white border border-white/[0.15] font-medium'
                      : 'text-[#cbd5e1] hover:text-white/80 hover:bg-white/[0.04]'
                  }`}
                >
                  {(bps / 100).toFixed(1)}%
                </button>
              ))}
            </div>
          </div>

          
          {/* Main Action Button (10% Champagne Gold Primary CTA) */}
          <button
            onClick={() => handleSwap()}
            disabled={
              isSwapping ||
              isQuoting ||
              !hasPoolLiquidity ||
              (Boolean(userStats) && (!quote || quote.user.toLowerCase() !== userStats?.address.toLowerCase() || quote.direction !== direction || quote.amountIn !== amountIn || quote.slippageBps !== slippageBps || quote.exactOutput !== exactOutput || amountIn <= 0n))
            }
            className="w-full py-3.5 px-6 rounded-2xl btn-gold-primary font-sans font-medium text-sm tracking-tight flex items-center justify-center gap-2 transition-all active:scale-[0.99] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer shadow-md"
          >
            {!userStats ? (
              'Connect Wallet to Swap'
            ) : isAltPair && pairStateError ? (
              `Unable to read ${activePair === 'USDC_DOGE' ? 'USDC/DOGE' : 'USDC/PEPE'} pool`
            ) : isAltPair && poolLiquidity === undefined ? (
              'Reading pool…'
            ) : !hasPoolLiquidity ? (
              'Add Liquidity to Enable Swaps'
            ) : isSwapping ? (
              <>
                <Loader2 size={16} className="animate-spin text-[#0a0b0e]" /> Confirming Swap…
              </>
            ) : (
              <>
                <Sparkles size={15} /> Swap
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => handleSwap(true)}
            disabled={isSwapping || isQuoting || !hasPoolLiquidity || (Boolean(userStats) && (!quote || quote.user.toLowerCase() !== userStats?.address.toLowerCase() || quote.direction !== direction || quote.amountIn !== amountIn || quote.slippageBps !== slippageBps || quote.exactOutput !== exactOutput || amountIn <= 0n))}
            className="w-full py-3.5 px-6 rounded-2xl btn-silver-secondary font-sans font-medium text-sm tracking-tight flex items-center justify-center gap-2 transition-all active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shadow-md"
          >
            Attempt top-of-block swap
          </button>
          <p className="text-xs text-[#94a3b8] leading-relaxed">
            Sends a regular swap. Block ordering is controlled by the block builder and is not guaranteed; the confirmed transaction index will be reported.
          </p>
        </div>

        {/* Right Column: Rewards & Progression Bento (30% Silver / 10% Gold) */}
        <div className="lg:col-span-5 xl:col-span-4 flex flex-col gap-4 min-w-0">
          {/* Rewards Bento Tile */}
          <div className="glass-panel rounded-3xl p-6 flex flex-col gap-4 shadow-lg">
            <div className="flex items-center justify-between border-b border-[rgba(220,225,235,0.08)] pb-3.5">
              <div className="flex items-center gap-2">
                <Trophy size={16} className="text-[#e5c378]" />
                <span className="font-heading font-medium text-sm text-[#f3f5f8]">
                  Rewards & Streak
                </span>
              </div>
              <div className="flex items-center gap-1.5 font-mono text-xs text-[#e5c378] bg-[rgba(229,195,120,0.12)] border border-[rgba(229,195,120,0.25)] px-2.5 py-1 rounded-full font-medium">
                <Flame size={13} className="text-[#e5c378]" />
                <span>{userStats ? `${streakDays}-day streak` : 'Connect wallet'}</span>
              </div>
            </div>

            {/* Pity Progress */}
            <div className="flex flex-col gap-2.5">
              <p className="text-xs text-[#a2a7b5] leading-relaxed">
                A qualifying swap updates your streak and creates a pending roll. Resolve it to settle pity: Common can add points, Rare leaves them unchanged, and Epic or Legendary resets them.
              </p>
              <div className="flex justify-between items-baseline text-xs font-mono">
                <div className="flex items-center gap-1.5">
                  <span className="text-[#6d7281] text-[11px] uppercase tracking-wider">
                    Pity Progress
                  </span>
                  {(hasActiveLp || lpBonus > 0) && (
                    <span className="px-2 py-0.5 rounded-full bg-[#34d399]/15 border border-[#34d399]/30 text-[#34d399] text-[10px] font-sans font-medium flex items-center gap-1">
                      <Sparkles size={10} /> {lpBonus > 0 ? `+${lpBonus} LP Boost Active` : 'LP Boost Active'}
                    </span>
                  )}
                </div>
                <span className="text-[#f3f5f8] font-medium">
                  {userStats ? `${effectivePity} / ${pityCap} pts` : '—'}
                  {lpBonus > 0 && (
                    <span className="text-[#a2a7b5] text-[10px] ml-1 font-normal">({pity} swap + {lpBonus} LP)</span>
                  )}
                </span>
              </div>

              {/* Progress Bar (Champagne Gold Fill) */}
              <div className="w-full bg-[#07080a] h-2 rounded-full overflow-hidden border border-[rgba(220,225,235,0.08)]">
                <div
                  className="h-full bg-gradient-to-r from-[#e5c378] via-[#f5e6be] to-[#cca454] rounded-full transition-all duration-500 shadow-sm"
                  style={{ width: `${Math.min(100, (effectivePity / Math.max(1, pityCap)) * 100)}%` }}
                />
              </div>

              <div className="rounded-xl border border-[rgba(220,225,235,0.08)] bg-[#07080a] p-2.5 flex items-center justify-between text-xs">
                <span className="text-[#a2a7b5]">Points to pity cap:</span>
                <span className="font-mono text-[#e5c378] font-medium">
                  {!userStats ? '—' : pointsToPrize === 0 ? 'Cap reached' : `${pointsToPrize} pts remaining`}
                </span>
              </div>

              {/* LP Pity Callout */}
              {isCustodyAccountingDisabled ? (
                <div className="rounded-xl border border-[rgba(229,195,120,0.2)] bg-[rgba(229,195,120,0.05)] p-2.5 flex items-center gap-2 text-xs">
                  <ShieldCheck size={14} className="text-[#e5c378] shrink-0" />
                  <p className="text-[11px] text-[#e5c378] leading-snug">
                    LP bonus accounting is disabled for this deployment; LP boosts are currently unavailable.
                  </p>
                </div>
              ) : !hasActiveLp && lpBonus === 0 ? (
                <div className="rounded-xl border border-[rgba(229,195,120,0.2)] bg-[rgba(229,195,120,0.05)] p-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 text-[#e5c378] text-[11px]">
                    <Sparkles size={13} className="shrink-0 text-[#e5c378]" />
                    <span>Add liquidity in current price range to boost pitty points when you swap</span>
                  </div>
                  <button
                    type="button"
                    onClick={onGoLiquidity}
                    className="shrink-0 px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/15 text-white text-[10px] font-medium transition-colors cursor-pointer"
                  >
                    Add LP
                  </button>
                </div>
              ) : null}

              {/* Prize Tiers */}
              <div className="rounded-xl border border-[rgba(220,225,235,0.06)] bg-[#07080a] p-3 flex flex-col gap-1.5 text-[11px] text-[#a2a7b5]">
                <div className="flex items-center gap-1.5 text-[#f3f5f8] font-medium">
                  <Gift size={12} className="text-[#e5c378]" />
                  <span>Prize Tiers</span>
                </div>
                <div className="flex justify-between items-center text-[#6d7281]">
                  <span>Epic Jackpot</span>
                  <span className="text-[#e5c378] font-mono">Direct USDC from Vault</span>
                </div>
                <div className="flex justify-between items-center text-[#6d7281]">
                  <span>Rare Boost</span>
                  <span className="text-[#f3f5f8] font-mono">Fee Rebate</span>
                </div>
                <div className="flex justify-between items-center text-[#6d7281]">
                  <span>Common</span>
                  <span className="text-[#6d7281] font-mono">Pity based on executed volume</span>
                </div>
              </div>
            </div>

          </div>

          {/* Community LootVault Tile */}
          <div className="glass-panel rounded-3xl p-5 flex flex-col gap-2 shadow-md">
            <span className="text-xs font-mono text-[#cbd5e1] uppercase tracking-wider">
              Community LootVault
            </span>
            <div className="flex items-baseline justify-between">
              <span className="font-heading font-medium text-2xl text-white">
                ${protocolStats.lootVaultUsdc.toLocaleString('en-US', { maximumFractionDigits: 2 })}{' '}
                <span className="text-xs text-[#94a3b8] font-mono font-normal">USDC</span>
              </span>
            </div>
            <p className="text-xs text-[#cbd5e1] leading-relaxed mt-0.5">
              Available funds for eligible LootVault payouts.
            </p>
            <a
              href={`${NETWORK_CONFIG.blockExplorer}/address/${protocolStats.hookOwner}`}
              target="_blank"
              rel="noreferrer"
              className="font-mono text-[10px] text-[#94a3b8] hover:text-white/70 flex items-center gap-1 self-start mt-1 transition-colors"
            >
              Hook owner <ExternalLink size={10} />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
