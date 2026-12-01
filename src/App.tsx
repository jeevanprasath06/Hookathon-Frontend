import { useCallback, useEffect, useRef, useState } from 'react';
import { Navbar, type AppTab } from './components/Navbar';
import { SwapView } from './views/SwapView';
import { LiquidityView } from './views/LiquidityView';
import { TokenJarView } from './views/TokenJarView';
import { CuratorView } from './views/CuratorView';
import { FaucetModal } from './components/FaucetModal';
import { ToastStack, type ToastKind, type ToastMessage } from './components/Toast';
import { discoverWallets, getPhantomInjectedWallet, isPhantomWallet, selectWallet, type WalletOption, type WalletProvider } from './services/wallets';
import { closeCustodyPosition, openCustodyPosition, prefetchCustodyPositions } from './services/custody';
import {
  claimRoll,
  claimUserUsdc,
  connectWallet,
  executeSwap,
  fetchPoolSnapshot,
  fetchProtocolStats,
  fetchUserStats,
  getSigner,
  mintTestTokens,
  releaseJar,
  removeLiquidity,
  switchToConfiguredNetwork,
  type ProtocolStats,
  type SwapDirection,
  type SwapQuote,
  type TickRange,
  type UserStats,
} from './services/web3';
import {
  ACTIVE_NETWORK,
  CONFIG_ERRORS,
  NETWORK_CONFIG,
  NETWORK_PROFILES,
  poolForQuote,
  setSelectedNetwork,
  UI_CONFIG,
  type PoolQuote,
  type SupportedNetwork,
} from './config/contracts';

function errorMessage(error: unknown): string {
  if (error && typeof error === 'object') {
    const e = error as {
      shortMessage?: string;
      message?: string;
      code?: string | number;
      receipt?: { hash?: string };
      transactionHash?: string;
    };
    if (e.code === 4001 || e.code === 'ACTION_REJECTED') {
      return 'Transaction rejected in wallet.';
    }
    const base = e.shortMessage || e.message || 'Unexpected error.';
    const hash = e.receipt?.hash || e.transactionHash;
    return hash ? `${base} (tx ${hash.slice(0, 10)}…${hash.slice(-8)})` : base;
  }
  return 'Unexpected error.';
}

const tabFromHash = (): AppTab => {
  const hash = window.location.hash.replace('#/', '');
  return hash === 'liquidity' || hash === 'tokenjar' || hash === 'curator' ? hash : 'swap';
};

export function App() {
  const [activeTab, setActiveTab] = useState<AppTab>(tabFromHash);
  const [selectedPool, setSelectedPool] = useState<PoolQuote>('USDC');
  const [pepeSnapshot, setPepeSnapshot] = useState<Awaited<ReturnType<typeof fetchPoolSnapshot>> | null>(null);
  const [poolReadError, setPoolReadError] = useState('');
  const [poolRefreshKey, setPoolRefreshKey] = useState(0);
  const [isCuratorUpdating, setIsCuratorUpdating] = useState(false);
  const [isTestingJit, setIsTestingJit] = useState(false);
  const [completedSwapCount, setCompletedSwapCount] = useState(0);
  const [protocolStats, setProtocolStats] = useState<ProtocolStats | null>(null);
  const [userStats, setUserStats] = useState<UserStats | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [wallets, setWallets] = useState<WalletOption[]>([]);
  const [walletPickerOpen, setWalletPickerOpen] = useState(false);
  const [networkSwitchPrompt, setNetworkSwitchPrompt] = useState<{ wallet: WalletOption; address: string; chainId: number } | null>(null);
  const [activeWallet, setActiveWallet] = useState<WalletProvider | null>(null);
  const [isMinting, setIsMinting] = useState(false);
  const [isFaucetOpen, setIsFaucetOpen] = useState(false);
  const [isSwapping, setIsSwapping] = useState(false);
  const [isClaiming, setIsClaiming] = useState(false);
  const [claimingRollId, setClaimingRollId] = useState<number | null>(null);
  const [rollResult, setRollResult] = useState<{ tier: number; payout: string; pity: number } | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [lastLiquidityTx, setLastLiquidityTx] = useState<string | null>(null);
  const [isReleasing, setIsReleasing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastId = useRef(0);
  const walletVersion = useRef(0);

  const pushToast = useCallback((kind: ToastKind, title: string, detail?: string) => {
    const id = ++toastId.current;
    setToasts((current) => [...current, { id, kind, title, detail }]);
    window.setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id));
    }, 8_000);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const load = useCallback(async () => {
    const version = walletVersion.current;
    try {
      const [protocolResult, userResult] = await Promise.allSettled([
        fetchProtocolStats(),
        address ? fetchUserStats(address) : Promise.resolve(null),
      ]);
      if (protocolResult.status === 'fulfilled') {
        setProtocolStats(protocolResult.value);
        setError(null);
      } else {
        setError(errorMessage(protocolResult.reason));
      }
      // A bounded roll-event scan can be rejected by an RPC independently of
      // protocol reads. Never let that leave curator/pool permissions stale.
      if (version === walletVersion.current) {
        setUserStats(userResult.status === 'fulfilled' ? userResult.value : null);
      }
    } catch (loadError) {
      setError(errorMessage(loadError));
    } finally {
      setIsLoading(false);
    }
  }, [address]);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- initial + polling chain sync
    void load();
    const interval = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 30_000);
    return () => window.clearInterval(interval);
  }, [load]);

  useEffect(() => {
    if (!address) return;
    // Prefetch only the active pool to avoid a 3-pool getLogs storm on connect.
    void prefetchCustodyPositions(address, selectedPool);
  }, [address, selectedPool]);

  useEffect(() => {
    if (selectedPool === 'USDC') return;
    let cancelled = false;
    const refresh = async () => {
      try {
        const snapshot = await fetchPoolSnapshot(selectedPool, address ?? undefined);
        if (!cancelled) { setPepeSnapshot(snapshot); setPoolReadError(''); }
      } catch {
        if (!cancelled) {
          setPepeSnapshot(null);
          setPoolReadError(`Unable to read the ${poolForQuote(selectedPool).pair} pool.`);
        }
      }
    };
    void refresh();
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 30_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [selectedPool, address, isAdding, isRemoving, isMinting, poolRefreshKey]);

  useEffect(() => {
    const addPhantom = (wallet: WalletOption) => {
      if (!isPhantomWallet(wallet)) return;
      setWallets((current) => current.some((item) => item.id === wallet.id || item.provider === wallet.provider) ? current : [...current, wallet]);
    };
    const fallback = getPhantomInjectedWallet();
    if (fallback) addPhantom(fallback);
    return discoverWallets(addPhantom);
  }, []);

  useEffect(() => {
    const saved = sessionStorage.getItem('lootjar_wallet');
    if (!saved || activeWallet) return;
    const option = wallets.find((wallet) => wallet.rdns === saved);
    if (!option) return;
    let cancelled = false;
    const version = walletVersion.current;
    void Promise.all([
      option.provider.request({ method: 'eth_accounts' }),
      option.provider.request({ method: 'eth_chainId' }),
    ]).then(([accounts, chain]) => {
      if (cancelled || version !== walletVersion.current || !Array.isArray(accounts) || typeof accounts[0] !== 'string') return;
      selectWallet(option.provider);
      setActiveWallet(option.provider);
      setAddress(accounts[0]);
      setChainId(Number(chain));
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [wallets, activeWallet]);

  useEffect(() => {
    if (isLoading) return;
    const overlay = document.getElementById('network-transition');
    overlay?.classList.remove('visible');
    sessionStorage.removeItem('lootjar_network_transition');
  }, [isLoading]);

  useEffect(() => {
    const onHashChange = () => setActiveTab(tabFromHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    if (!activeWallet) return;
    const onAccounts = (accounts: string[]) => {
      walletVersion.current++;
      setAddress(accounts[0] ? accounts[0] : null);
      setUserStats(null);
    };
    const onChain = (hexChainId: string) => {
      setChainId(Number(hexChainId));
    };
    activeWallet.on('accountsChanged', onAccounts as (...args: never[]) => void);
    activeWallet.on('chainChanged', onChain as (...args: never[]) => void);
    return () => {
      activeWallet.removeListener('accountsChanged', onAccounts as (...args: never[]) => void);
      activeWallet.removeListener('chainChanged', onChain as (...args: never[]) => void);
    };
  }, [activeWallet]);

  const handleConnectWallet = async () => {
    setWalletPickerOpen(true);
    window.dispatchEvent(new Event('eip6963:requestProvider'));
  };

  const handleWalletSelection = async (wallet: WalletOption) => {
    walletVersion.current++;
    setIsConnecting(true);
    try {
      const { address: nextAddress, chainId: walletChainId } = await connectWallet(wallet.provider);
      if (walletChainId !== NETWORK_CONFIG.chainId) {
        setWalletPickerOpen(false);
        setNetworkSwitchPrompt({ wallet, address: nextAddress, chainId: walletChainId });
        return;
      }
      selectWallet(wallet.provider);
      setUserStats(null);
      setActiveWallet(wallet.provider);
      setAddress(nextAddress);
      setChainId(walletChainId);
      sessionStorage.setItem('lootjar_wallet', wallet.rdns || 'app.phantom');
      setWalletPickerOpen(false);
      pushToast('success', 'Wallet connected', nextAddress);
    } catch (connectError) {
      pushToast('error', 'Connection failed', errorMessage(connectError));
    } finally {
      setIsConnecting(false);
    }
  };

  const handleConfirmNetworkSwitch = async () => {
    if (!networkSwitchPrompt) return;
    setIsConnecting(true);
    try {
      await switchToConfiguredNetwork(networkSwitchPrompt.wallet.provider);
      selectWallet(networkSwitchPrompt.wallet.provider);
      setUserStats(null);
      setActiveWallet(networkSwitchPrompt.wallet.provider);
      setAddress(networkSwitchPrompt.address);
      setChainId(NETWORK_CONFIG.chainId);
      sessionStorage.setItem('lootjar_wallet', networkSwitchPrompt.wallet.rdns || 'app.phantom');
      setNetworkSwitchPrompt(null);
      pushToast('success', `Connected to ${NETWORK_CONFIG.chainName}`, networkSwitchPrompt.address);
    } catch (switchError) {
      pushToast('error', 'Network switch failed', errorMessage(switchError));
    } finally {
      setIsConnecting(false);
    }
  };

  const handleDisconnect = () => {
    walletVersion.current++;
    selectWallet(undefined);
    sessionStorage.removeItem('lootjar_wallet');
    setActiveWallet(null);
    setAddress(null);
    setChainId(null);
    setUserStats(null);
    setNetworkSwitchPrompt(null);
    setWalletPickerOpen(false);
    pushToast('success', 'Wallet disconnected');
  };

  const handleNetworkChange = async (network: SupportedNetwork) => {
    if (network === ACTIVE_NETWORK) return;
    const target = NETWORK_PROFILES[network];
    setIsConnecting(true);
    try {
      if (activeWallet) {
        try {
          await activeWallet.request({
            method: 'wallet_switchEthereumChain',
            params: [{ chainId: `0x${target.chainId.toString(16)}` }],
          });
        } catch (switchError: unknown) {
          if ((switchError as { code?: number }).code !== 4902) throw switchError;
          await activeWallet.request({
            method: 'wallet_addEthereumChain',
            params: [{
              chainId: `0x${target.chainId.toString(16)}`,
              chainName: target.chainName,
              rpcUrls: [target.fallbackRpcUrl],
              blockExplorerUrls: [target.blockExplorer],
              nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
            }],
          });
        }
      }
      setSelectedNetwork(network);
      sessionStorage.setItem('lootjar_network_transition', '1');
      document.getElementById('network-transition')?.classList.add('visible');
      window.setTimeout(() => window.location.reload(), 180);
    } catch (switchError) {
      pushToast('error', 'Network switch failed', errorMessage(switchError));
      setIsConnecting(false);
    }
  };

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await load();
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleMint = async (tokenAddress: string, symbol: string): Promise<boolean> => {
    if (!address) {
      await handleConnectWallet();
      return false;
    }
    setIsMinting(true);
    try {
      const signer = await getSigner();
      const tx = await mintTestTokens(signer, address, tokenAddress);
      pushToast('success', `Minted 1,000 ${symbol}`, tx);
      await load();
      return true;
    } catch (mintError) {
      pushToast('error', 'Faucet failed', errorMessage(mintError));
      return false;
    } finally {
      setIsMinting(false);
    }
  };

  const handleSwap = async (direction: SwapDirection, amountIn: bigint, quote: SwapQuote, topOfBlockAttempt = false) => {
    if (!address) {
      await handleConnectWallet();
      return;
    }
    setIsSwapping(true);
    try {
      const signer = await getSigner();
      const result = await executeSwap(signer, direction, amountIn, quote);
      pushToast(
        result.relayedExecution || result.commitmentId === undefined ? 'warning' : 'success',
        result.relayedExecution
          ? 'Swap confirmed without a reward roll'
          : result.commitmentId === undefined
          ? 'Swap confirmed — no roll emitted'
          : 'Swap confirmed — roll committed',
        topOfBlockAttempt
          ? `Block ${result.blockNumber}, transaction index ${result.transactionIndex}${result.transactionIndex === 0 ? ' (first transaction)' : ' (not first)'}. Transaction: ${result.txHash}`
          : result.relayedExecution
          ? `This wallet used relayed execution (${result.transactionSender}). LootJar rewards require a direct wallet transaction from ${address}. Switch off smart-wallet, sponsored, or relayer mode and retry. Transaction: ${result.txHash}`
          : result.commitmentId !== undefined
          ? `Commitment #${result.commitmentId} created. Resolve it in the next 256 blocks.`
          : `The hook emitted no GachaCommitted event for this direct swap. Check the selected pool and transaction receipt. Transaction: ${result.txHash}`
      );
      await load();
      setCompletedSwapCount((count) => count + 1);
    } catch (swapError) {
      pushToast('error', 'Swap failed', errorMessage(swapError));
    } finally {
      setIsSwapping(false);
    }
  };

  const handleClaimUsdc = async () => {
    if (!address) return;
    setIsClaiming(true);
    try {
      const signer = await getSigner();
      const tx = await claimUserUsdc(signer);
      pushToast('success', 'Rewards claimed', tx);
      await load();
    } catch (claimError) {
      pushToast('error', 'Claim failed', errorMessage(claimError));
    } finally {
      setIsClaiming(false);
    }
  };

  const handleClaimRoll = async (id: number) => {
    if (!address) return;
    setClaimingRollId(id);
    try {
      const signer = await getSigner();
      const result = await claimRoll(signer, id);
      if ('tier' in result) setRollResult(result);
      else pushToast('success', `Roll #${id} resolved`, `Result event unavailable. Transaction: ${result.hash}`);
      setClaimingRollId(null);
      await load();
    } catch (rollError) {
      pushToast('error', 'Roll resolution failed', errorMessage(rollError));
    } finally {
      setClaimingRollId(null);
    }
  };

  const handleAddLiquidity = async (amountWeth: bigint, amountUsdc: bigint, range: TickRange) => {
    if (!address) {
      await handleConnectWallet();
      return;
    }
    setIsAdding(true);
    try {
      const signer = await getSigner();
      const tx = await openCustodyPosition(signer, amountWeth, amountUsdc, range, selectedPool);
      setLastLiquidityTx(tx);
      pushToast('success', 'Liquidity added', tx);
      await load();
    } catch (liquidityError) {
      pushToast('error', 'Add liquidity failed', errorMessage(liquidityError));
    } finally {
      setIsAdding(false);
    }
  };

  const handleRemoveLiquidity = async (range: TickRange) => {
    if (!address) return;
    setIsRemoving(true);
    try {
      const signer = await getSigner();
      const tx = await removeLiquidity(signer, range, selectedPool);
      setLastLiquidityTx(tx);
      pushToast('success', 'Liquidity removed', tx);
      await load();
    } catch (liquidityError) {
      pushToast('error', 'Remove liquidity failed', errorMessage(liquidityError));
    } finally {
      setIsRemoving(false);
    }
  };

  const handleCloseCustody = async (tokenId: bigint) => {
    if (!address) return;
    setIsRemoving(true);
    try {
      const signer = await getSigner();
      const tx = await closeCustodyPosition(signer, tokenId, selectedPool);
      setLastLiquidityTx(tx);
      pushToast('success', 'Custody position closed', tx);
      await load();
    } catch (liquidityError) {
      pushToast('error', 'Close position failed', errorMessage(liquidityError));
    } finally {
      setIsRemoving(false);
    }
  };

  const handleReleaseJar = async () => {
    if (!address || !protocolStats) return;
    setIsReleasing(true);
    try {
      const assets = protocolStats.jar.tokens
        .filter((token) => token.balanceRaw > 0n)
        .map((token) => token.address);
      const signer = await getSigner();
      const tx = await releaseJar(signer, assets, address);
      pushToast('success', 'Jar released', tx);
      await load();
    } catch (releaseError) {
      pushToast('error', 'Release failed', errorMessage(releaseError));
    } finally {
      setIsReleasing(false);
    }
  };

  const changeTab = (tab: AppTab) => {
    window.location.hash = `#/${tab}`;
    setActiveTab(tab);
  };

  const isWrongNetwork = chainId !== null && chainId !== NETWORK_CONFIG.chainId;
  const currentPepeSnapshot = pepeSnapshot?.user === (address?.toLowerCase() ?? '') ? pepeSnapshot : null;
  const selectedStats = selectedPool === 'USDC' ? protocolStats
    : protocolStats && currentPepeSnapshot?.authorized ? { ...protocolStats, ...currentPepeSnapshot } : null;
  const quoteBalance = selectedPool === 'USDC' ? userStats?.usdcBalanceRaw ?? 0n : currentPepeSnapshot?.quoteBalance ?? 0n;
  const phantomWallets = wallets.filter(isPhantomWallet);

  if (CONFIG_ERRORS.length > 0) {
    return (
      <div className="min-h-screen bg-[#0a0b0e] text-[#f3f5f8] flex items-center justify-center p-6">
        <div className="max-w-xl rounded-3xl border border-[rgba(229,195,120,0.35)] bg-[#101117] p-6 shadow-xl">
          <h1 className="font-heading text-lg font-semibold text-[#f6e8c3]">Configuration Error</h1>
          <ul className="mt-3 flex list-disc flex-col gap-2 pl-5 font-mono text-xs text-white/70">
            {CONFIG_ERRORS.map((configError) => (
              <li key={configError}>{configError}</li>
            ))}
          </ul>
        </div>
      </div>
    );
  }

  if (!protocolStats && isLoading) {
    return (
      <div className="min-h-screen bg-[#090a0f] text-slate-100 flex items-center justify-center p-6">
        <div className="glass-panel rounded-3xl p-10 text-center">
          <div className="mx-auto h-7 w-7 animate-spin rounded-full border-2 border-white/10 border-t-white" />
          <p className="mt-4 font-mono text-xs text-white/50">Connecting to {NETWORK_CONFIG.chainName} contracts…</p>
        </div>
      </div>
    );
  }

  if (!protocolStats && error) {
    return (
      <div className="min-h-screen bg-[#090a0f] text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-lg glass-panel rounded-3xl p-6 text-center shadow-xl">
          <h1 className="font-heading text-base font-semibold text-white">Chain Read Failed</h1>
          <p className="mt-2 break-words font-mono text-xs text-white/50">{error}</p>
          <button
            onClick={handleRefresh}
            disabled={isRefreshing}
            className="mt-4 rounded-full bg-white text-[#090a0f] hover:bg-white/90 px-4 py-2 font-sans text-xs font-medium transition-all disabled:opacity-40"
          >
            {isRefreshing ? 'Retrying…' : 'Retry'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="dapp-shell min-h-screen bg-[#0a0b0e] text-[#f3f5f8] flex flex-col font-sans selection:bg-[#e5c378]/25 selection:text-[#f6e8c3] relative">
      {/* 60-30-10 Subtle Metallic & Pale Gold Ambient Vignette */}
      <div className="fixed inset-0 pointer-events-none [background:radial-gradient(ellipse_60%_35%_at_50%_-10%,rgba(229,195,120,0.035),transparent_65%),radial-gradient(ellipse_50%_35%_at_50%_100%,rgba(220,225,235,0.02),transparent_60%)]" />

      <Navbar
        activeTab={activeTab}
        onTabChange={changeTab}
        userStats={userStats}
        networkName={NETWORK_CONFIG.chainName}
        activeNetwork={ACTIVE_NETWORK}
        onNetworkChange={(network) => void handleNetworkChange(network)}
        isWrongNetwork={isWrongNetwork}
        isConnecting={isConnecting}
        onConnectWallet={handleConnectWallet}
        onMintTokens={() => setIsFaucetOpen(true)}
        isMinting={isMinting}
        showFaucet={UI_CONFIG.enableFaucet}
        onRefresh={handleRefresh}
        isRefreshing={isRefreshing}
      />

      <main className="flex-1 pt-28 xl:pt-24 pb-32 flex flex-col items-center justify-start w-full relative z-10">
        {!NETWORK_CONFIG.poolsConfigured && (
          <div className="mb-4 w-full max-w-[1040px] px-4">
            <div className="rounded-2xl border border-[rgba(229,195,120,0.35)] bg-[rgba(229,195,120,0.07)] px-4 py-3 text-xs text-[#f6e8c3]">
              <strong>Base Sepolia contracts are connected.</strong>{' '}
              Pool admission and liquidity seeding are still pending, so swaps, liquidity, and curator pool actions remain unavailable on this network.
            </div>
          </div>
        )}
        {error && (
          <div className="mb-4 w-full max-w-[1040px] px-4">
            <div className="rounded-2xl border border-[rgba(229,195,120,0.3)] bg-[rgba(229,195,120,0.06)] px-4 py-3 flex items-center justify-between gap-3 text-xs">
              <span className="font-mono text-[#f6e8c3]">{error}</span>
              <button
                onClick={handleRefresh}
                disabled={isRefreshing}
                className="font-mono text-white/60 hover:text-white underline disabled:opacity-40"
              >
                Retry
              </button>
            </div>
          </div>
        )}

        {NETWORK_CONFIG.poolsConfigured && (activeTab === 'liquidity' || activeTab === 'curator') && (
          <div className="w-full max-w-[1040px] px-4 mb-4">
            <div role="group" aria-label="Select pool" className="inline-flex gap-1 rounded-full border border-white/15 bg-white/[0.04] p-1">
              {[
                { quote: 'USDC' as const, label: 'WETH / USDC' },
                { quote: 'PEPE' as const, label: 'USDC / PEPE' },
                { quote: 'DOGE' as const, label: 'USDC / DOGE' },
              ].map(({ quote, label }) => (
                <button key={quote} type="button" aria-pressed={selectedPool === quote}
                  disabled={isAdding || isRemoving || isCuratorUpdating || isTestingJit}
                  onClick={() => { if (quote !== selectedPool) { setSelectedPool(quote); setPepeSnapshot(null); setPoolReadError(''); setLastLiquidityTx(null); } }}
                  className={`rounded-full px-4 py-2 text-xs transition-colors disabled:opacity-50 ${selectedPool === quote ? 'bg-white/15 text-white' : 'text-[#a2a7b5] hover:text-white'}`}>
                  {label}
                </button>
              ))}
            </div>
            {selectedPool !== 'USDC' && (poolReadError || (currentPepeSnapshot && !currentPepeSnapshot.authorized)) && (
              <p role="alert" className="mt-2 text-xs text-[#e5c378]">{poolReadError || `The ${poolForQuote(selectedPool).pair} pool is not authorized.`}</p>
            )}
          </div>
        )}

        {NETWORK_CONFIG.poolsConfigured && activeTab === 'swap' && (
          <SwapView
            userStats={userStats}
            protocolStats={protocolStats}
            onConnect={handleConnectWallet}
            onSwap={handleSwap}
            completedSwapCount={completedSwapCount}
            isSwapping={isSwapping}
            onClaimUsdc={handleClaimUsdc}
            isClaiming={isClaiming}
            onClaimRoll={handleClaimRoll}
            claimingRollId={claimingRollId}
            onGoLiquidity={() => changeTab('liquidity')}
          />
        )}

        {!NETWORK_CONFIG.poolsConfigured && activeTab !== 'tokenjar' && (
          <section className="glass-panel mx-4 w-full max-w-xl rounded-3xl p-8 text-center">
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#e5c378]">Base Sepolia</p>
            <h1 className="mt-3 font-heading text-xl font-semibold text-white">Pool launch pending</h1>
            <p className="mt-3 text-sm leading-6 text-[#a2a7b5]">
              The verified LootJar contracts and test tokens are integrated. This action will unlock after the admin reviews, authorizes, initializes, and seeds the Base pools.
            </p>
            <button type="button" onClick={() => changeTab('tokenjar')} className="btn-gold-primary mt-6 rounded-full px-5 py-2.5 text-xs font-medium">
              View Base Token Jar
            </button>
          </section>
        )}

        {NETWORK_CONFIG.poolsConfigured && (activeTab === 'liquidity' || activeTab === 'curator') && !selectedStats && !poolReadError && (
          <p className="text-xs text-[#a2a7b5]">Reading selected pool…</p>
        )}

        {NETWORK_CONFIG.poolsConfigured && activeTab === 'liquidity' && selectedStats && (
          <LiquidityView
            key={selectedPool}
            pool={selectedPool}
            quoteBalance={quoteBalance}
            userStats={userStats}
            protocolStats={selectedStats}
            onConnect={handleConnectWallet}
            onAddLiquidity={handleAddLiquidity}
            onRemoveLiquidity={handleRemoveLiquidity}
            onCloseCustody={handleCloseCustody}
            lastLiquidityTx={lastLiquidityTx}
            isAdding={isAdding}
            isRemoving={isRemoving}
            onJitTestingChange={setIsTestingJit}
          />
        )}

        {activeTab === 'tokenjar' && (
          <TokenJarView
            protocolStats={protocolStats}
            userStats={userStats}
            onConnect={handleConnectWallet}
            onRelease={handleReleaseJar}
            isReleasing={isReleasing}
          />
        )}

        {NETWORK_CONFIG.poolsConfigured && activeTab === 'curator' && selectedStats && (
          <CuratorView
            key={selectedPool}
            pool={selectedPool}
            protocolStats={selectedStats}
            userStats={userStats}
            onRefresh={async () => { await handleRefresh(); setPoolRefreshKey((value) => value + 1); }}
            onGoSwap={() => changeTab('swap')}
            onUpdatingChange={setIsCuratorUpdating}
          />
        )}
      </main>

      {walletPickerOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-4" onClick={() => !isConnecting && setWalletPickerOpen(false)}>
          <div role="dialog" aria-modal="true" aria-labelledby="wallet-picker-title" className="glass-panel w-full max-w-sm rounded-3xl p-6 shadow-xl" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center justify-between gap-4"><h2 id="wallet-picker-title" className="text-lg font-semibold text-white">Connect a wallet</h2><button type="button" disabled={isConnecting} onClick={() => setWalletPickerOpen(false)} className="text-[#cbd5e1]" aria-label="Close">✕</button></div>
            <p className="mt-2 text-xs text-[#a2a7b5]">Connect with Phantom to trade and collect LootJar rewards.</p>
            {activeWallet && <button type="button" disabled={isConnecting} onClick={handleDisconnect} className="mt-4 w-full rounded-xl border border-white/15 px-4 py-3 text-left text-sm text-[#f3f5f8] hover:bg-white/10">Disconnect wallet</button>}
            <div className="mt-4 flex flex-col gap-2">
              {phantomWallets.map((wallet) => (
                <button key={wallet.id} disabled={isConnecting} onClick={() => void handleWalletSelection(wallet)} className="flex items-center gap-3 rounded-xl border border-white/15 bg-white/[0.04] px-4 py-3 text-left text-sm text-white hover:bg-white/10 disabled:opacity-50">
                  {wallet.icon ? <img src={wallet.icon} alt="Phantom" className="h-7 w-7 rounded-full" /> : <span aria-hidden="true" className="flex h-7 w-7 items-center justify-center rounded-full bg-[#ab9ff2] font-semibold text-[#15111f]">P</span>}
                  <span>Phantom</span>
                </button>
              ))}
              {phantomWallets.length === 0 && <p className="text-sm leading-6 text-[#cbd5e1]">Phantom was not detected. Install Phantom or open LootJar in the Phantom wallet browser.</p>}
            </div>
          </div>
        </div>
      )}
      {networkSwitchPrompt && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/75 p-4" onClick={() => !isConnecting && setNetworkSwitchPrompt(null)}>
          <div role="dialog" aria-modal="true" aria-labelledby="network-switch-title" className="glass-panel w-full max-w-sm rounded-3xl p-6 shadow-xl" onClick={(event) => event.stopPropagation()}>
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-[#e5c378]/30 bg-[#e5c378]/10 text-lg text-[#f6e8c3]">↗</div>
            <h2 id="network-switch-title" className="mt-4 text-lg font-semibold text-white">Switch to {NETWORK_CONFIG.chainName}</h2>
            <p className="mt-2 text-sm leading-6 text-[#cbd5e1]">Your Phantom wallet is on chain {networkSwitchPrompt.chainId}. LootJar is currently connected to {NETWORK_CONFIG.chainName}.</p>
            <div className="mt-6 flex gap-3">
              <button type="button" disabled={isConnecting} onClick={() => setNetworkSwitchPrompt(null)} className="flex-1 rounded-xl border border-white/15 px-4 py-3 text-sm text-white hover:bg-white/10 disabled:opacity-50">Cancel</button>
              <button type="button" autoFocus disabled={isConnecting} onClick={() => void handleConfirmNetworkSwitch()} className="btn-gold-primary flex-1 rounded-xl px-4 py-3 text-sm font-semibold disabled:opacity-50">{isConnecting ? 'Switching…' : 'Switch network'}</button>
            </div>
          </div>
        </div>
      )}
      {isFaucetOpen && (
        <FaucetModal
          address={address}
          isConnecting={isConnecting}
          isMinting={isMinting}
          activeNetwork={ACTIVE_NETWORK}
          onConnect={handleConnectWallet}
          onMint={handleMint}
          onNetworkChange={handleNetworkChange}
          onClose={() => setIsFaucetOpen(false)}
        />
      )}
      {(rollResult || claimingRollId !== null) && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-4" onClick={() => { if (rollResult) setRollResult(null); }}>
          <div role="dialog" aria-modal="true" aria-labelledby="roll-result-title" onClick={(event) => event.stopPropagation()} className="glass-panel w-full max-w-sm rounded-3xl p-7 text-center shadow-xl">
            {rollResult ? <>
            <div role="img" aria-label={`${['Common', 'Rare', 'Epic', 'Legendary'][rollResult.tier] ?? 'LootJar'} mascot`} className="mx-auto mb-4 h-32 w-32 rounded-3xl border border-[#e5c378]/30 bg-[#0a0b0e] bg-no-repeat" style={{ backgroundImage: 'url(/roll-tiers.png)', backgroundSize: '400% 100%', backgroundPosition: `${Math.min(3, Math.max(0, rollResult.tier)) * 100 / 3}% center` }} />
            <p className="text-xs uppercase tracking-widest text-[#e5c378]">Roll result</p>
            <h2 id="roll-result-title" className="mt-2 text-2xl font-semibold text-white">{['Common', 'Rare', 'Epic', 'Legendary'][rollResult.tier] ?? 'Unknown'}</h2>
            <p className="mt-3 text-sm text-[#cbd5e1]">Reward allocated: <strong className="text-white">{rollResult.payout} USDC</strong></p>
            <p className="mt-2 text-sm text-[#cbd5e1]">Pity points: <strong className="text-white">{rollResult.pity}</strong></p>
            <button autoFocus onClick={() => setRollResult(null)} className="btn-gold-primary mt-6 w-full rounded-xl px-4 py-3 text-sm font-semibold">Close</button>
            </> : <div aria-live="polite">
              <div className="mx-auto mb-4 h-32 w-32 animate-pulse rounded-3xl border border-[#e5c378]/30 bg-[#0a0b0e] bg-no-repeat" style={{ backgroundImage: 'url(/roll-tiers.png)', backgroundSize: '400% 100%', backgroundPosition: 'left center' }} />
              <h2 id="roll-result-title" className="text-2xl font-semibold text-white">Resolving your roll</h2>
              <p className="mt-3 text-sm text-[#cbd5e1]">Confirm the transaction in your wallet. Your result will appear after it is confirmed.</p>
            </div>}
          </div>
        </div>
      )}
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

export default App;
