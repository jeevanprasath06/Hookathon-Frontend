import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  Lock,
  Unlock,
  Info,
  Loader2,
  AlertCircle,
  Sparkles,
} from 'lucide-react';
import type { ProtocolStats, TickRange, UserPosition, UserStats } from '../services/web3';
import { fetchCustodyPositions, fetchCustodyStatus, getCachedCustodyPositions, type CustodyPosition, type CustodyStatus } from '../services/custody';
import {
  fetchPosition,
  formatTokenAmount,
  getLiquidityShortfall,
  isValidTickRange,
  parseTokenAmount,
  previewAddLiquidity,
} from '../services/web3';
import { NETWORK_CONFIG, POOL_CENTER_TICK, POOL_KEY, poolForQuote, TOKENS, UI_CONFIG, type PoolQuote } from '../config/contracts';
import { MIN_USDC_REWARD_DEPTH, requiredRewardLiquidity, virtualUsdcDepth } from '../services/rewardEligibility';
import { runJitProbe } from '../services/jitProbe';

const trimAmount = (value: string): string => {
  if (!value.includes('.')) return value;
  return value.replace(/0+$/, '').replace(/\.$/, '');
};

const formatUsdc = (value: bigint): string => trimAmount(formatTokenAmount(value, 'USDC', 6));

interface LiquidityViewProps {
  pool: PoolQuote;
  quoteBalance: bigint;
  userStats: UserStats | null;
  protocolStats: ProtocolStats | null;
  onConnect: () => void;
  onAddLiquidity: (amountWeth: bigint, amountUsdc: bigint, range: TickRange) => Promise<void>;
  onRemoveLiquidity: (range: TickRange) => Promise<void>;
  onCloseCustody: (tokenId: bigint) => Promise<void>;
  lastLiquidityTx: string | null;
  isAdding: boolean;
  isRemoving: boolean;
  onJitTestingChange: (testing: boolean) => void;
}

export const LiquidityView: React.FC<LiquidityViewProps> = ({
  pool,
  quoteBalance,
  userStats,
  protocolStats,
  onConnect,
  onAddLiquidity,
  onRemoveLiquidity,
  onCloseCustody,
  lastLiquidityTx,
  isAdding,
  isRemoving,
  onJitTestingChange,
}) => {
  const [activeTab, setActiveTab] = useState<'add' | 'remove'>('add');
  const [depositWeth, setDepositWeth] = useState('');
  const [depositUsdc, setDepositUsdc] = useState('');
  const [editedSide, setEditedSide] = useState<'base' | 'quote'>('quote');
  const [testingJit, setTestingJit] = useState(false);
  const [jitHash, setJitHash] = useState('');
  const [jitStatus, setJitStatus] = useState('');
  const selectedPool = poolForQuote(pool);
  const baseToken = selectedPool.base;
  const quoteToken = selectedPool.quote;
  const baseFirst = selectedPool.key.currency0.toLowerCase() === baseToken.address.toLowerCase();
  const formatQuote = (value: bigint) => trimAmount(formatTokenAmount(value, quoteToken.symbol, quoteToken.decimals));
  const formatBase = (value: bigint) => trimAmount(formatTokenAmount(value, baseToken.symbol, baseToken.decimals));
  const defaultCenter = pool === 'USDC' ? POOL_CENTER_TICK : protocolStats?.poolTick ?? 0;
  const legacyLower = Math.floor((defaultCenter - UI_CONFIG.liquidityRangeTicks) / POOL_KEY.tickSpacing) * POOL_KEY.tickSpacing;
  const legacyUpper = Math.ceil((defaultCenter + UI_CONFIG.liquidityRangeTicks) / POOL_KEY.tickSpacing) * POOL_KEY.tickSpacing;
  const [lowerInput, setLowerInput] = useState(String(legacyLower));
  const [upperInput, setUpperInput] = useState(String(legacyUpper));
  const [positionResult, setPositionResult] = useState<{address: string; position: UserPosition} | null>(null);
  const [positionError, setPositionError] = useState('');
  const [custodyStatus, setCustodyStatus] = useState<CustodyStatus | null | undefined>(undefined);
  const [custodyError, setCustodyError] = useState('');
  const [custodyRetry, setCustodyRetry] = useState(0);
  const [custodyPositionsError, setCustodyPositionsError] = useState('');
  const [manualTokenId, setManualTokenId] = useState('');
  const [custodyResult, setCustodyResult] = useState<{ address: string; positions: CustodyPosition[] } | null>(() => {
    if (!userStats?.address) return null;
    const cached = getCachedCustodyPositions(userStats.address, pool);
    return cached ? { address: userStats.address, positions: cached } : null;
  });
  const custodyPositions = custodyResult?.address.toLowerCase() === userStats?.address.toLowerCase() ? custodyResult?.positions ?? [] : [];
  const hasActiveLpInCurrentTick = custodyPositions.some(
    (p) => protocolStats && protocolStats.poolTick >= p.tickLower && protocolStats.poolTick < p.tickUpper && p.liquidity > 0n
  );
  const isCustodyLoading = Boolean(userStats && custodyResult === null && !custodyError && !custodyPositionsError);
  const custodyReady = Boolean(custodyStatus?.bonusConnected);

  const lower = /^-?\d+$/.test(lowerInput) ? Number(lowerInput) : NaN;
  const upper = /^-?\d+$/.test(upperInput) ? Number(upperInput) : NaN;
  const selectedRange = { tickLower: lower, tickUpper: upper };
  const validRange = isValidTickRange(selectedRange);
  const position = validRange && positionResult && userStats && positionResult.address.toLowerCase() === userStats.address.toLowerCase() &&
    positionResult.position.tickLower === lower && positionResult.position.tickUpper === upper ? positionResult.position : null;
  const hasPosition = (position?.liquidity ?? 0n) > 0n;
  const poolLiquidity = protocolStats?.poolLiquidity ?? 0n;
  const range = { lower, upper };
  const rangeActive = Boolean(protocolStats && protocolStats.poolTick >= range.lower && protocolStats.poolTick < range.upper);
  const sourceInput = editedSide === 'base' ? depositWeth : depositUsdc;
  const sourceAmount = parseTokenAmount(sourceInput, editedSide === 'base' ? baseToken.symbol : quoteToken.symbol);
  const maxAmount = (1n << 128n) - 1n;
  const matching = protocolStats && protocolStats.sqrtPriceX96 > 0n && validRange && sourceAmount > 0n && sourceAmount <= maxAmount
    ? previewAddLiquidity(editedSide === 'base' ? sourceAmount : maxAmount, editedSide === 'quote' ? sourceAmount : maxAmount, protocolStats.sqrtPriceX96, selectedRange, baseFirst)
    : null;
  const matchingAmount = matching && matching.liquidity > 0n
    ? (editedSide === 'base' ? matching.requiredUsdc : matching.requiredWeth)
    : 0n;
  const pairedAmount = matchingAmount > 0n ? matchingAmount + 1n : 0n;
  const amountWeth = editedSide === 'base' ? sourceAmount : pairedAmount;
  const amountUsdc = editedSide === 'quote' ? sourceAmount : pairedAmount;
  const displayedBase = editedSide === 'base' ? depositWeth : sourceInput && matching ? formatBase(pairedAmount) : '';
  const displayedQuote = editedSide === 'quote' ? depositUsdc : sourceInput && matching ? formatQuote(pairedAmount) : '';
  const baseBalance = baseToken.symbol === 'WETH' ? (userStats?.wethBalanceRaw ?? 0n)
    : baseToken.symbol === 'PEPE' ? (userStats?.pepeBalanceRaw ?? 0n)
    : baseToken.symbol === 'DOGE' ? (userStats?.dogeBalanceRaw ?? 0n) : 0n;
  const exceedsWallet = Boolean(userStats && (amountWeth > baseBalance || amountUsdc > quoteBalance));
  const preview = protocolStats && protocolStats.sqrtPriceX96 > 0n && validRange
    ? previewAddLiquidity(amountWeth, amountUsdc, protocolStats.sqrtPriceX96, selectedRange, baseFirst)
    : null;
  const resultingLiquidity = preview && rangeActive ? poolLiquidity + preview.safeLiquidity : poolLiquidity;
  const usdcIsCurrency0 = selectedPool.key.currency0.toLowerCase() === TOKENS.USDC.address.toLowerCase();
  const requiredLiquidity = requiredRewardLiquidity(protocolStats?.sqrtPriceX96 ?? 0n, usdcIsCurrency0);
  const meetsLiquidityFloor = requiredLiquidity !== null && poolLiquidity >= requiredLiquidity;
  const crossesFloor = requiredLiquidity !== null && resultingLiquidity >= requiredLiquidity;
  const shortfall =
    protocolStats && validRange && rangeActive && requiredLiquidity !== null && !meetsLiquidityFloor
      ? getLiquidityShortfall(
          poolLiquidity,
          protocolStats.sqrtPriceX96,
          requiredLiquidity,
          selectedRange,
          baseFirst
        )
      : { usdc: 0n, weth: 0n };
  const virtualDepth = virtualUsdcDepth(poolLiquidity, protocolStats?.sqrtPriceX96 ?? 0n, usdcIsCurrency0);

  useEffect(() => {
    if (!userStats?.address || !isValidTickRange({ tickLower: lower, tickUpper: upper })) return;
    let cancelled = false;
    void fetchPosition(userStats.address, { tickLower: lower, tickUpper: upper }, pool).then((next) => {
      if (!cancelled) { setPositionResult({ address: userStats.address, position: next }); setPositionError(''); }
    }).catch(() => { if (!cancelled) { setPositionResult(null); setPositionError('Unable to read the selected position.'); } });
    return () => { cancelled = true; };
  }, [userStats?.address, lower, upper, isAdding, isRemoving, pool]);

  useEffect(() => {
    if (isAdding || isRemoving) return;
    let cancelled = false;
    if (userStats?.address) {
      const cached = getCachedCustodyPositions(userStats.address, pool);
      if (cached) {
        // oxlint-disable-next-line react/set-state-in-effect
        setCustodyResult({ address: userStats.address, positions: cached });
        setCustodyPositionsError('');
      }
    }
    void (async () => {
      try {
        const status = await fetchCustodyStatus(pool);
        if (cancelled) return;
        setCustodyStatus(status);
        setCustodyError('');
        if (status && userStats?.address) {
          try {
            const positions = await fetchCustodyPositions(status, userStats.address, pool);
            if (!cancelled) { setCustodyResult({ address: userStats.address, positions }); setCustodyPositionsError(''); }
          } catch {
            if (!cancelled) { setCustodyResult(null); setCustodyPositionsError('Unable to load custody positions. You can enter a position ID below.'); }
          }
        } else {
          setCustodyResult(null);
          setCustodyPositionsError('');
        }
      } catch (error) {
        if (!cancelled) {
          setCustodyStatus(null);
          setCustodyResult(null);
          setCustodyError(error instanceof Error ? error.message : 'Unable to read custody.');
        }
      }
    })();
    return () => { cancelled = true; };
  }, [userStats?.address, isAdding, isRemoving, pool, custodyRetry]);

  const handlePercentageUsdc = (pct: number) => {
    if (!userStats) return;
    setEditedSide('quote');
    setDepositUsdc(formatQuote(quoteBalance * BigInt(pct) / 100n));
  };

  const handlePercentageWeth = (pct: number) => {
    if (!userStats) return;
    setEditedSide('base');
    const amount = (baseBalance * BigInt(pct)) / 100n;
    setDepositWeth(formatBase(amount));
  };

  const handleAdd = async () => {
    if (!userStats) {
      onConnect();
      return;
    }
    if (!validRange || !custodyReady || (amountWeth <= 0n && amountUsdc <= 0n)) return;
    await onAddLiquidity(amountWeth, amountUsdc, selectedRange);
  };

  if (!protocolStats) {
    return (
      <div className="w-full max-w-[1040px] mx-auto px-4">
        <div className="rounded-3xl border border-[rgba(226,232,240,0.20)] bg-[#12141c]/60 p-12 text-center">
          <Loader2 className="mx-auto animate-spin text-[#94a3b8]" size={24} />
          <p className="mt-3 font-mono text-xs text-[#cbd5e1]">Reading liquidity positions…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="detail-page-zoom w-full max-w-[1200px] mx-auto px-4 flex flex-col gap-6">
      {poolLiquidity === 0n && (
        <div className="rounded-2xl border border-[rgba(229,195,120,0.25)] bg-[rgba(229,195,120,0.04)] p-4 flex items-start gap-2.5">
          <Info size={16} className="text-[#e5c378] shrink-0 mt-0.5" />
          <div>
              <p className="font-sans text-xs font-medium text-[#e5c378]">No active liquidity at the current price</p>
            <p className="font-sans text-xs text-[#a2a7b5] mt-0.5">
              Add liquidity in a range containing the current tick to enable swaps at this price.
            </p>
          </div>
        </div>
      )}

      {!meetsLiquidityFloor && (
        <div className="rounded-2xl border border-[rgba(229,195,120,0.25)] bg-[rgba(229,195,120,0.04)] p-4 flex flex-col gap-3">
          <div className="flex items-start gap-2.5">
            <Info size={16} className="text-[#e5c378] shrink-0 mt-0.5" />
            <div>
              <p className="font-sans text-xs font-medium text-[#e5c378]">
                Rewards locked below the liquidity floor
              </p>
              <p className="font-sans text-xs text-[#a2a7b5] mt-0.5 leading-relaxed">
                Rewards require at least {formatUsdc(MIN_USDC_REWARD_DEPTH)} USDC of virtual depth
                and {Number(UI_CONFIG.minRewardLiquidity).toLocaleString('en-US')} raw active liquidity.
                Current virtual depth: {formatUsdc(virtualDepth)} USDC.
                {rangeActive ? ` At the current price, approximately ${formatQuote(shortfall.usdc)} ${quoteToken.symbol} + ${formatBase(shortfall.weth)} ${baseToken.symbol} in this range would cross both floors.`
                  : ' The configured deposit range is currently outside the pool price, so a new position in this range would not add active liquidity.'}
              </p>
            </div>
          </div>
          {rangeActive && <button
            onClick={() => {
              setDepositUsdc(formatQuote(shortfall.usdc));
              setDepositWeth(formatBase(shortfall.weth));
              setEditedSide('quote');
            }}
            className="self-start px-3 py-1.5 rounded-full bg-[rgba(229,195,120,0.18)] text-[#e5c378] border border-[rgba(229,195,120,0.4)] text-[11px] font-medium hover:bg-[rgba(229,195,120,0.28)] transition-colors"
          >
            Prefill floor-crossing deposit
          </button>}
        </div>
      )}

      {/* Main Liquidity Management Area */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Form */}
        <div className="lg:col-span-7 glass-panel rounded-3xl p-6 flex flex-col gap-4 shadow-xl">
          {custodyStatus === undefined ? (
            <p className="text-xs text-[#94a3b8]">Checking custody configuration…</p>
          ) : !custodyReady && (
            <div role="alert" className="rounded-2xl border border-red-400/40 bg-red-500/10 p-4 text-xs text-red-200 leading-relaxed">
              {custodyError || (!custodyStatus ? 'Custody is not configured for this deployment.' : 'The hook is not connected to this custody contract.')}
              {' '}New deposits are unavailable until custody can be verified.
              {custodyError && <button type="button" onClick={() => { setCustodyStatus(undefined); setCustodyError(''); setCustodyRetry((value) => value + 1); }} className="ml-2 underline hover:text-white">Retry</button>}
            </div>
          )}
          {custodyStatus?.accountingDisabled && <p className="text-xs text-[#e5c378]">LP bonus accounting is disabled for this custody deployment. Adding and removing liquidity remains available; LP bonuses are unavailable.</p>}
          {!custodyStatus?.accountingDisabled && (
            isCustodyLoading ? (
              <p className="text-xs text-[#94a3b8] flex items-center gap-1.5">
                <Loader2 size={13} className="animate-spin text-[#e5c378] shrink-0" />
                Checking LP status…
              </p>
            ) : hasActiveLpInCurrentTick ? (
              <p className="text-xs text-[#34d399] flex items-center gap-1.5">
                <Sparkles size={13} className="text-[#e5c378] shrink-0" />
                Your in-range liquidity is actively boosting your pity points when you swap!
              </p>
            ) : (
              <p className="text-xs text-[#e5c378] flex items-center gap-1.5">
                <Sparkles size={13} className="text-[#e5c378] shrink-0" />
                Add liquidity in current price range to boost pitty points when you swap
              </p>
            )
          )}
          {protocolStats.sqrtPriceX96 === 0n && <p className="text-xs text-[#e5c378]">This pool is not initialized. Liquidity deposits will be available after reviewed pool initialization and seeding.</p>}
          {custodyStatus?.bonusConnected && (custodyStatus.poolPaused || custodyStatus.poolRateWad === 0n) && <p className="text-xs text-[#e5c378]">{custodyStatus.poolPaused ? 'LP pity is paused for this pool.' : 'The LP-pity rate is zero; new deposits will not earn LP pity at the current rate.'}</p>}
          {/* Segmented Control */}
          <div className="flex bg-white/[0.03] p-1 rounded-full border border-[rgba(226,232,240,0.16)]">
            <button
              onClick={() => setActiveTab('add')}
              className={`flex-1 py-1.5 rounded-full text-xs font-medium transition-all ${
                activeTab === 'add'
                  ? 'bg-white/[0.12] text-white shadow-sm border border-[rgba(226,232,240,0.24)]'
                  : 'text-[#cbd5e1] hover:text-white'
              }`}
            >
              Add Liquidity
            </button>
            <button
              onClick={() => setActiveTab('remove')}
              className={`flex-1 py-1.5 rounded-full text-xs font-medium transition-all ${
                activeTab === 'remove'
                  ? 'bg-white/[0.12] text-white shadow-sm border border-[rgba(226,232,240,0.24)]'
                  : 'text-[#cbd5e1] hover:text-white'
              }`}
            >
              Remove Liquidity
            </button>
          </div>

          {activeTab === 'add' ? (
            <div className="flex flex-col gap-3.5">
              {/* Quote token deposit */}
              <div className="bg-black/25 border border-[rgba(226,232,240,0.16)] p-4 rounded-2xl flex flex-col gap-1.5">
                <div className="flex justify-between text-[#cbd5e1] text-xs">
                  <span className="font-medium text-[11px] uppercase tracking-wider">
                    Maximum {quoteToken.symbol} Deposit
                  </span>
                  <span className="font-mono text-[11px]">
                    Balance: <span className="text-white/80 font-medium">{userStats ? formatQuote(quoteBalance) : '0'}</span>
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 mt-0.5">
                  <input
                    value={displayedQuote}
                    onChange={(event) => { setEditedSide('quote'); setDepositUsdc(event.target.value.replace(/[^0-9.]/g, '')); }}
                    className="bg-transparent font-mono text-2xl text-white font-medium w-full focus:outline-none tracking-tight"
                    inputMode="decimal"
                    placeholder="0"
                  />
                  <div className="flex items-center gap-1.5 bg-white/[0.05] border border-[rgba(226,232,240,0.20)] px-3 py-1.5 rounded-full">
                    <span className="w-4 h-4 rounded-full bg-white/10 text-white flex items-center justify-center font-bold text-[10px]">
                      {quoteToken.symbol === 'USDC' ? '$' : quoteToken.symbol === 'PEPE' ? 'P' : 'Ð'}
                    </span>
                    <span className="font-sans text-xs font-medium text-white">{quoteToken.symbol}</span>
                  </div>
                </div>
                <div className="flex items-center justify-end gap-1 pt-1 border-t border-[rgba(226,232,240,0.12)] text-[11px] font-mono text-[#94a3b8]">
                  {[25, 50, 75, 100].map((pct) => (
                    <button
                      key={pct}
                      onClick={() => handlePercentageUsdc(pct)}
                      className="px-2 py-0.5 rounded-md hover:bg-white/[0.06] hover:text-white/80 transition-colors"
                      disabled={!userStats}
                    >
                      {pct === 100 ? 'Max' : `${pct}%`}
                    </button>
                  ))}
                </div>
              </div>

              {/* Base Deposit */}
              <div className="bg-black/25 border border-[rgba(226,232,240,0.16)] p-4 rounded-2xl flex flex-col gap-1.5">
                <div className="flex justify-between text-[#cbd5e1] text-xs">
                  <span className="font-medium text-[11px] uppercase tracking-wider">
                    Maximum {baseToken.symbol} Deposit
                  </span>
                  <span className="font-mono text-[11px]">
                    Balance: <span className="text-white/80 font-medium">{formatBase(baseBalance)}</span>
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 mt-0.5">
                  <input
                    value={displayedBase}
                    onChange={(event) => { setEditedSide('base'); setDepositWeth(event.target.value.replace(/[^0-9.]/g, '')); }}
                    className="bg-transparent font-mono text-2xl text-white font-medium w-full focus:outline-none tracking-tight"
                    inputMode="decimal"
                    placeholder="0"
                  />
                  <div className="flex items-center gap-1.5 bg-white/[0.05] border border-[rgba(226,232,240,0.20)] px-3 py-1.5 rounded-full">
                    <span className="w-4 h-4 rounded-full bg-white/10 text-white flex items-center justify-center font-bold text-[10px]">
                      {baseToken.symbol === 'WETH' ? 'Ξ' : baseToken.symbol === 'PEPE' ? 'P' : 'Ð'}
                    </span>
                    <span className="font-sans text-xs font-medium text-white">{baseToken.symbol}</span>
                  </div>
                </div>
                <div className="flex items-center justify-end gap-1 pt-1 border-t border-[rgba(226,232,240,0.12)] text-[11px] font-mono text-[#94a3b8]">
                  {[25, 50, 75, 100].map((pct) => (
                    <button
                      key={pct}
                      onClick={() => handlePercentageWeth(pct)}
                      className="px-2 py-0.5 rounded-md hover:bg-white/[0.06] hover:text-white/80 transition-colors"
                      disabled={!userStats}
                    >
                      {pct === 100 ? 'Max' : `${pct}%`}
                    </button>
                  ))}
                </div>
              </div>

              {sourceAmount > 0n && matching && matching.liquidity === 0n && !rangeActive && (
                <p className="text-xs text-[#e5c378]">This range requires only {protocolStats && protocolStats.poolTick < lower ? (baseFirst ? baseToken.symbol : quoteToken.symbol) : (baseFirst ? quoteToken.symbol : baseToken.symbol)} at the current price. Enter an amount in that token.</p>
              )}
              {preview && preview.safeLiquidity > 0n && (
                <div className="bg-black/20 border border-[rgba(226,232,240,0.16)] p-3 rounded-2xl flex flex-col gap-2 text-[11px]">
                  <div className="flex justify-between gap-3 font-mono">
                    <span className="text-[#94a3b8]">Estimated deposit at current pool price</span>
                    <span className="text-white/90 text-right">
                      {formatQuote(preview.actualUsdc)} {quoteToken.symbol} + {formatBase(preview.actualWeth)} {baseToken.symbol}
                    </span>
                  </div>
                  <p className="text-[#a2a7b5] leading-relaxed">The other amount updates using the current pool price and selected range. These are maximums; unused tokens are returned by custody.</p>
                  {!rangeActive && (
                    <p className="text-[#e5c378] leading-relaxed">
                      Current tick {protocolStats.poolTick} is outside the configured range [{range.lower}, {range.upper}].
                      This position is single-sided and will not add active liquidity at the current price.
                    </p>
                  )}
                  <div className="flex justify-between gap-3 font-mono">
                    <span className="text-[#94a3b8]">Pool after deposit</span>
                    <span className={crossesFloor ? 'text-[#f6e8c3] font-medium' : 'text-[#e5c378]'}>
                      {formatUsdc(virtualUsdcDepth(resultingLiquidity, protocolStats.sqrtPriceX96, usdcIsCurrency0))} /{' '}
                      {formatUsdc(MIN_USDC_REWARD_DEPTH)} USDC virtual depth
                    </span>
                  </div>
                  {!crossesFloor && (
                    <p className="text-[#a2a7b5] leading-relaxed">
                      Rewards remain locked until the pool crosses the liquidity floor.
                    </p>
                  )}
                </div>
              )}
              {exceedsWallet && <p className="text-xs text-[#e5c378]">Each deposit maximum must be covered by your wallet balance; custody returns unused tokens.</p>}

              {/* Anti-JIT Note */}
              <div className="bg-black/20 border border-[rgba(226,232,240,0.16)] p-3 rounded-2xl flex items-start gap-2.5 text-xs">
                <ShieldCheck size={15} className="text-[#cbd5e1] shrink-0 mt-0.5" />
                <p className="text-[#e2e8f0] leading-relaxed text-[11px]">
                  <strong className="text-white/80">{protocolStats.lockBlocks}-block anti-JIT lock:</strong>{' '}
                  Liquidity removal is subject to the pool&apos;s configured block lock after an addition.
                </p>
              </div>

              <button
                onClick={handleAdd}
                disabled={isAdding || (Boolean(userStats) && (!custodyReady || exceedsWallet || !preview || preview.safeLiquidity <= 0n))}
                className="w-full py-3.5 px-6 rounded-2xl btn-gold-primary font-sans font-medium text-sm tracking-tight transition-all active:scale-[0.99] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer shadow-md"
              >
                {!userStats
                  ? 'Connect Wallet'
                  : isAdding
                    ? 'Adding Liquidity…'
                    : 'Add Liquidity Position'}
              </button>
              <div className="rounded-2xl border border-white/15 p-3 flex flex-col gap-2 text-xs">
                <button type="button" disabled={testingJit || isAdding || isRemoving || !userStats || exceedsWallet || !preview || preview.safeLiquidity <= 0n}
                  className="w-full py-3.5 px-6 rounded-2xl btn-silver-secondary font-sans font-medium text-sm tracking-tight transition-all active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shadow-md"
                  onClick={async () => {
                    setTestingJit(true); onJitTestingChange(true); setJitHash(''); setJitStatus('Preparing JIT attack test…');
                    try {
                      const result = await runJitProbe(amountWeth, amountUsdc, selectedRange, protocolStats.sqrtPriceX96,
                        (hash) => { setJitHash(hash); setJitStatus('Submitted — waiting for the expected failure…'); }, pool);
                      setJitHash(result.hash); setJitStatus(result.status);
                    } catch (error) { setJitStatus(error instanceof Error ? error.message : 'JIT attack test failed to submit.'); }
                    finally { setTestingJit(false); onJitTestingChange(false); }
                  }}>
                  {testingJit ? 'Testing JIT attack…' : 'Try JIT Attack'}
                </button>
                <p className="text-[#e5c378]">This transaction tries to add and remove liquidity in the same block. The anti-JIT lock should reject it.</p>
                {jitStatus && <p role="status" className="text-[#e5c378]">{jitStatus}</p>}
                {jitHash && <a className="break-all font-mono text-[#e5c378] underline" href={`${NETWORK_CONFIG.blockExplorer}/tx/${jitHash}`} target="_blank" rel="noreferrer">Transaction hash: {jitHash}</a>}
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="bg-[#07080a] border border-white/10 p-4 rounded-2xl flex flex-col gap-3 text-xs">
                <span className="text-white font-medium">Custody positions</span>
                <p className="text-[#94a3b8]">Closing applies a {UI_CONFIG.defaultSlippageBps / 100}% price-movement tolerance to the estimated principal.</p>
                {!userStats ? <span className="text-[#94a3b8]">Connect a wallet to view your custody positions.</span>
                  : !custodyStatus ? <span className="text-[#94a3b8]">Custody is not available.</span>
                  : custodyPositionsError ? <span className="text-[#e5c378]">{custodyPositionsError}</span>
                  : !custodyResult || custodyResult.address.toLowerCase() !== userStats.address.toLowerCase() ? <span className="text-[#94a3b8]">Reading custody positions…</span>
                  : custodyPositions.length === 0 ? <span className="text-[#94a3b8]">No open custody positions found since the configured deployment block.</span>
                  : custodyPositions.map((p) => (
                    <div key={p.tokenId.toString()} className="border border-white/10 rounded-xl p-3 flex items-center justify-between gap-2">
                      <span className="font-mono text-[#cbd5e1]">#{p.tokenId.toString()} · [{p.tickLower}, {p.tickUpper}] · {p.liquidity.toString()} liquidity</span>
                      <button type="button" disabled={isRemoving} onClick={() => onCloseCustody(p.tokenId)} className="shrink-0 rounded-full bg-white/10 px-3 py-1 text-white disabled:opacity-40">Close</button>
                    </div>
                  ))}
                {custodyStatus && userStats && <div className="flex gap-2 items-center">
                  <input aria-label="Custody position ID" inputMode="numeric" value={manualTokenId} onChange={(event) => setManualTokenId(event.target.value.replace(/[^0-9]/g, ''))} placeholder="Position ID" className="min-w-0 grow rounded-lg bg-black/30 border border-white/15 p-2 font-mono text-white" />
                  <button type="button" disabled={isRemoving || !/^\d+$/.test(manualTokenId)} onClick={() => onCloseCustody(BigInt(manualTokenId))} className="shrink-0 rounded-full bg-white/10 px-3 py-2 text-white disabled:opacity-40">Close by ID</button>
                </div>}
              </div>
              <div className="bg-[#07080a] border border-[rgba(220,225,235,0.08)] p-4 rounded-2xl flex flex-col gap-1.5">
                <span className="text-[#6d7281] text-[11px] font-mono uppercase tracking-wider">
                  Legacy Test-Router Position
                </span>
                <span className="font-heading font-medium text-2xl text-[#f3f5f8]">
                  {hasPosition ? position?.liquidity.toString() : '0'}
                </span>
                <span className="text-[#a2a7b5] font-mono text-xs">
                  Range: [{position?.tickLower ?? range.lower}, {position?.tickUpper ?? range.upper}]
                </span>
              </div>

              <div className="bg-[#07080a] border border-[rgba(220,225,235,0.06)] p-3 rounded-2xl flex items-center gap-2.5 text-xs">
                {hasPosition ? (
                  <Unlock size={15} className="text-[#e5c378]" />
                ) : (
                  <Lock size={15} className="text-[#6d7281]" />
                )}
                <span className="text-[#a2a7b5] text-[11px]">
                  {hasPosition
                    ? `Removal is subject to the current ${protocolStats.lockBlocks}-block lock after the latest addition.`
                    : positionError || (!userStats ? 'Connect a wallet to find a position.' : !validRange ? 'Select a valid tick range.' : !position ? 'Reading the selected position…' : 'No liquidity position detected in the selected range.')}
                </span>
              </div>

              {hasPosition && poolLiquidity > 0n && (position?.liquidity ?? 0n) >= poolLiquidity && (
                <div className="rounded-2xl border border-[rgba(229,195,120,0.25)] bg-[rgba(229,195,120,0.05)] p-3 flex items-start gap-2 text-xs">
                  <AlertCircle size={15} className="text-[#e5c378] shrink-0 mt-0.5" />
                  <p className="text-[#a2a7b5] text-[11px]">
                  This position accounts for the currently active liquidity. Removing it may leave
                  no active liquidity at the current price.
                  </p>
                </div>
              )}

              <button
                onClick={() => onRemoveLiquidity(selectedRange)}
                disabled={isRemoving || !hasPosition}
                className="w-full py-3.5 px-6 rounded-2xl btn-silver-secondary font-sans font-medium text-sm tracking-tight transition-all active:scale-[0.99] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
              >
                {isRemoving ? 'Removing…' : 'Remove Full Position'}
              </button>
              <p className="text-xs text-[#94a3b8] leading-relaxed">
                Adding and removing the same position in one block is rejected by the pool’s anti-JIT lock. A mined reverted transaction still has a hash, but it does not remove liquidity.
              </p>
            </div>
          )}
          {lastLiquidityTx && <a href={`${NETWORK_CONFIG.blockExplorer}/tx/${lastLiquidityTx}`} target="_blank" rel="noreferrer" className="break-all text-xs font-mono text-[#e5c378]">Last liquidity transaction: {lastLiquidityTx}</a>}
        </div>

        {/* Right Column: Pool Telemetry Bento */}
        <div className="lg:col-span-5 flex flex-col gap-4">
          <div className="glass-panel rounded-3xl p-5 flex flex-col gap-3 shadow-md">
            <div className="flex justify-between items-center gap-2">
              <span className="font-heading font-medium text-sm text-white">Position tick range</span>
              <button
                type="button"
                disabled={isAdding || isRemoving}
                onClick={() => {
                  const center = Math.floor(protocolStats.poolTick / POOL_KEY.tickSpacing) * POOL_KEY.tickSpacing;
                  const minTick = Math.ceil(-887272 / POOL_KEY.tickSpacing) * POOL_KEY.tickSpacing;
                  const maxTick = Math.floor(887272 / POOL_KEY.tickSpacing) * POOL_KEY.tickSpacing;
                  const halfWidth = Math.max(POOL_KEY.tickSpacing, Math.ceil(UI_CONFIG.liquidityRangeTicks / POOL_KEY.tickSpacing) * POOL_KEY.tickSpacing);
                  setLowerInput(String(Math.max(minTick, center - halfWidth)));
                  setUpperInput(String(Math.min(maxTick, center + halfWidth + POOL_KEY.tickSpacing)));
                }}
                className="text-xs text-[#e5c378] hover:text-white transition-colors"
              >
                Center on current tick
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="text-[#94a3b8]">Lower tick
                <input
                  aria-label="Lower tick"
                  type="number"
                  step={POOL_KEY.tickSpacing}
                  value={lowerInput}
                  onChange={(event) => setLowerInput(event.target.value)}
                  disabled={isAdding || isRemoving}
                  className="block w-full mt-1 rounded-lg bg-black/30 border border-white/15 p-2 font-mono text-white"
                />
              </label>
              <label className="text-[#94a3b8]">Upper tick
                <input
                  aria-label="Upper tick"
                  type="number"
                  step={POOL_KEY.tickSpacing}
                  value={upperInput}
                  onChange={(event) => setUpperInput(event.target.value)}
                  disabled={isAdding || isRemoving}
                  className="block w-full mt-1 rounded-lg bg-black/30 border border-white/15 p-2 font-mono text-white"
                />
              </label>
            </div>
            <div className="flex justify-between gap-2 text-xs text-[#94a3b8]">
              <span>{validRange ? `Current tick ${protocolStats.poolTick} · ${rangeActive ? 'In range' : 'Out of range'}` : `Choose ordered ticks within ±887272, in multiples of ${POOL_KEY.tickSpacing}.`}</span>
              <button
                type="button"
                disabled={isAdding || isRemoving}
                onClick={() => { setLowerInput(String(legacyLower)); setUpperInput(String(legacyUpper)); }}
                className="shrink-0 text-[#e5c378] hover:text-white transition-colors"
              >
                Original range
              </button>
            </div>
            <p className="text-xs text-[#94a3b8]">Use the same range to find and remove a position. Record your chosen ticks.</p>
          </div>

          <div className="glass-panel rounded-3xl p-5 flex flex-col gap-3 shadow-md">
            <div className="flex items-center justify-between border-b border-[rgba(226,232,240,0.16)] pb-2.5">
              <span className="font-heading font-medium text-sm text-white">Pool State</span>
              <span className="font-mono text-xs text-[#cbd5e1]">Tick {protocolStats.poolTick}</span>
            </div>
            <div className="flex justify-between items-baseline">
              <span className="text-xs text-[#cbd5e1] font-mono uppercase tracking-wider">Price</span>
              <span className="font-heading font-medium text-lg text-white">
                {protocolStats.poolPriceUsdcPerWeth.toLocaleString('en-US', {
                  maximumFractionDigits: 2,
                })}{' '}
                <span className="text-xs text-[#94a3b8] font-mono font-normal">{quoteToken.symbol}/{baseToken.symbol}</span>
              </span>
            </div>

            <div className="bg-black/20 p-3 rounded-2xl border border-[rgba(226,232,240,0.12)] flex flex-col gap-2 font-mono text-xs text-[#e2e8f0]">
              <div className="flex justify-between">
                <span>Active Liquidity</span>
                <span className="text-white/90 font-medium">{poolLiquidity.toString()}</span>
              </div>
              <div className="flex justify-between">
                <span>Base Swap Fee</span>
                <span className="text-white/90 font-medium">{(protocolStats.baseLpFeePips / 10_000).toLocaleString('en-US', { maximumFractionDigits: 4 })}%</span>
              </div>
              <div className="flex justify-between">
                <span>Curated LP Reserve</span>
                <span className="text-[#e5c378] font-medium">{protocolStats.curatedLpReserveUsdc.toLocaleString('en-US', { maximumFractionDigits: 6 })} USDC</span>
              </div>
              <div className="flex justify-between">
                <span>Target Tick</span>
                <span className="text-white/90 font-medium">{protocolStats.targetTick}</span>
              </div>
              <div className="flex justify-between">
                <span>TWAP Tick</span>
                <span className="text-white/90 font-medium">{protocolStats.hasTwap ? protocolStats.twapTick : 'Warming up'}</span>
              </div>
              <div className="flex justify-between">
                <span>Lock Duration</span>
                <span className="text-white/90 font-medium">{protocolStats.lockBlocks} block(s)</span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 text-[#94a3b8] text-[11px] pt-1">
              <Info size={12} className="shrink-0" />
              <span>{validRange ? `Selected range: [${range.lower}, ${range.upper}] · ${rangeActive ? 'In range' : 'Out of range'}` : 'Select a valid tick range.'}</span>
            </div>
          </div>

        </div>
      </div>
    </div>
  );
};
