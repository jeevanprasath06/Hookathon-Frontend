import React from 'react';
import {
  Wallet,
  Coins,
  ArrowLeftRight,
  Droplets,
  Coins as JarIcon,
  AlertTriangle,
  ExternalLink,
  Sliders,
} from 'lucide-react';
import type { UserStats } from '../services/web3';
import type { SupportedNetwork } from '../config/contracts';
import { LootjarLogo } from './LootjarLogos';
import { JudgeDrawer } from './JudgeDrawer';

export type AppTab = 'swap' | 'liquidity' | 'tokenjar' | 'curator';

interface NavbarProps {
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  userStats: UserStats | null;
  networkName: string;
  activeNetwork: SupportedNetwork;
  onNetworkChange: (network: SupportedNetwork) => void;
  isWrongNetwork: boolean;
  isConnecting: boolean;
  onConnectWallet: () => void;
  onSwitchNetwork?: () => void;
  onMintTokens: () => void;
  isMinting: boolean;
  showFaucet: boolean;
  onRefresh: () => void;
  isRefreshing: boolean;
}

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  onTabChange,
  userStats,
  networkName,
  activeNetwork,
  onNetworkChange,
  isWrongNetwork,
  isConnecting,
  onConnectWallet,
  onSwitchNetwork,
  onMintTokens,
  isMinting,
  showFaucet,
}) => {
  const [isNetworkFaucetOpen, setIsNetworkFaucetOpen] = React.useState(false);
  const networkFaucetRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!isNetworkFaucetOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!networkFaucetRef.current?.contains(event.target as Node)) setIsNetworkFaucetOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsNetworkFaucetOpen(false);
    };
    document.addEventListener('pointerdown', closeOnOutsideClick);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [isNetworkFaucetOpen]);

  return (
    <header className="fixed top-0 left-0 right-0 z-50 bg-[#0a0b0e]/90 backdrop-blur-2xl border-b border-[rgba(220,225,235,0.08)] transition-all">
      <div className="w-full max-w-[1600px] mx-auto px-3 sm:px-4 lg:px-6 py-2 xl:py-0 xl:min-h-16 flex flex-wrap xl:grid xl:grid-cols-[1fr_auto_1fr] items-center justify-between gap-x-3 gap-y-2">
        <div className="order-1 flex items-center gap-3 min-w-0">
        <a href="#top" onClick={() => window.scrollTo({ top: 0, behavior: 'auto' })} className="flex shrink-0 items-center gap-2.5" aria-label="Lootjar home">
          <div className="w-8 h-8 rounded-xl bg-[rgba(229,195,120,0.08)] border border-[rgba(229,195,120,0.3)] flex items-center justify-center">
            <LootjarLogo variant="quantum" size={20} />
          </div>
          <span className="hidden min-[400px]:inline font-heading font-semibold text-[15px] tracking-tight text-[#f3f5f8]">Lootjar</span>
          <span className="hidden sm:inline font-mono text-[10px] bg-[rgba(229,195,120,0.12)] text-[#e5c378] border border-[rgba(229,195,120,0.3)] px-2 py-0.5 rounded-full font-medium">v4 Hook</span>
        </a>
          <div role="group" aria-label="Select test network" title={networkName} className="flex items-center rounded-full border border-[rgba(220,225,235,0.12)] bg-[rgba(220,225,235,0.03)] p-0.5 font-mono text-[9px] sm:text-[10px]">
            {([
              ['ethereum-sepolia', 'ETH'],
              ['base-sepolia', 'BASE'],
            ] as const).map(([network, label]) => (
              <button
                key={network}
                type="button"
                aria-pressed={activeNetwork === network}
                disabled={isConnecting}
                onClick={() => onNetworkChange(network)}
                className={`rounded-full px-2 py-1 transition-colors disabled:opacity-40 ${
                  activeNetwork === network
                    ? 'border border-[rgba(229,195,120,0.35)] bg-[rgba(229,195,120,0.14)] text-[#e5c378]'
                    : 'border border-transparent text-[#8f95a3] hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
            <span className={`mx-1 h-1.5 w-1.5 rounded-full ${isWrongNetwork ? 'bg-white/40' : 'bg-[#e5c378]'}`} aria-hidden="true" />
          </div>
          <div ref={networkFaucetRef} className="relative shrink-0">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={isNetworkFaucetOpen}
              onClick={() => setIsNetworkFaucetOpen((open) => !open)}
              className="nav-shine whitespace-nowrap rounded-full border border-[rgba(229,195,120,0.35)] bg-[rgba(229,195,120,0.08)] px-1.5 sm:px-3 py-1.5 text-[10px] sm:text-xs font-medium text-[#e5c378] transition-colors hover:bg-[rgba(229,195,120,0.16)]"
            >
              Get Sepolia
            </button>
            {isNetworkFaucetOpen && (
              <div role="menu" aria-label="Choose a Sepolia faucet" className="absolute right-0 top-full z-[70] mt-2 w-64 rounded-2xl border border-[rgba(226,232,240,0.18)] bg-[#12141c] p-2 shadow-2xl sm:left-0 sm:right-auto">
                <p className="px-2 pb-2 pt-1 font-mono text-[9px] uppercase tracking-[0.14em] text-[#8f95a3]">Choose network</p>
                <a
                  role="menuitem"
                  href="https://cloud.google.com/application/web3/faucet"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setIsNetworkFaucetOpen(false)}
                  className="flex items-center justify-between rounded-xl border border-white/10 bg-black/20 px-3 py-2.5 text-xs text-[#f3f5f8] transition-colors hover:border-[#e5c378]/40 hover:bg-[#e5c378]/10"
                >
                  <span><span className="block font-medium">Ethereum Sepolia</span><span className="mt-0.5 block font-mono text-[9px] text-[#8f95a3]">Google Cloud faucet</span></span>
                  <ExternalLink size={13} className="text-[#e5c378]" />
                </a>
                <a
                  role="menuitem"
                  href="https://faucet.zalalena.com/base"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setIsNetworkFaucetOpen(false)}
                  className="mt-1.5 flex items-center justify-between rounded-xl border border-white/10 bg-black/20 px-3 py-2.5 text-xs text-[#f3f5f8] transition-colors hover:border-[#e5c378]/40 hover:bg-[#e5c378]/10"
                >
                  <span><span className="block font-medium">Base Sepolia</span><span className="mt-0.5 block font-mono text-[9px] text-[#8f95a3]">Zalalena faucet</span></span>
                  <ExternalLink size={13} className="text-[#e5c378]" />
                </a>
              </div>
            )}
          </div>
        </div>

            <nav className="order-3 xl:order-2 grid grid-cols-4 w-full xl:w-[400px] items-center bg-[rgba(220,225,235,0.03)] p-1 rounded-full border border-[rgba(220,225,235,0.08)] gap-1 backdrop-blur-md [&>button]:justify-center">
            <button
              onClick={() => onTabChange('swap')}
              className={`flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-3.5 py-1.5 rounded-full text-[11px] sm:text-xs whitespace-nowrap font-medium transition-all duration-200 ${
                activeTab === 'swap'
                  ? 'bg-[rgba(220,225,235,0.14)] text-white shadow-sm border border-[rgba(220,225,235,0.22)]'
                  : 'text-[#a2a7b5] hover:text-white hover:bg-[rgba(220,225,235,0.05)]'
              }`}
            >
              <ArrowLeftRight size={13} className={activeTab === 'swap' ? 'text-[#e5c378]' : 'text-[#a2a7b5]'} />
              <span>Swap</span>
            </button>
            <button
              onClick={() => onTabChange('liquidity')}
              className={`flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-3.5 py-1.5 rounded-full text-[11px] sm:text-xs whitespace-nowrap font-medium transition-all duration-200 ${
                activeTab === 'liquidity'
                  ? 'bg-[rgba(220,225,235,0.14)] text-white shadow-sm border border-[rgba(220,225,235,0.22)]'
                  : 'text-[#a2a7b5] hover:text-white hover:bg-[rgba(220,225,235,0.05)]'
              }`}
            >
              <Droplets size={13} className={activeTab === 'liquidity' ? 'text-[#e5c378]' : 'text-[#a2a7b5]'} />
              <span>Liquidity</span>
            </button>
            <button
              onClick={() => onTabChange('tokenjar')}
              className={`flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-3.5 py-1.5 rounded-full text-[11px] sm:text-xs whitespace-nowrap font-medium transition-all duration-200 ${
                activeTab === 'tokenjar'
                  ? 'bg-[rgba(220,225,235,0.14)] text-white shadow-sm border border-[rgba(220,225,235,0.22)]'
                  : 'text-[#a2a7b5] hover:text-white hover:bg-[rgba(220,225,235,0.05)]'
              }`}
            >
              <JarIcon size={13} className={activeTab === 'tokenjar' ? 'text-[#e5c378]' : 'text-[#a2a7b5]'} />
              <span>Token Jar</span>
            </button>
            <button
              onClick={() => onTabChange('curator')}
              className={`flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-3.5 py-1.5 rounded-full text-[11px] sm:text-xs whitespace-nowrap font-medium transition-all duration-200 ${
                activeTab === 'curator'
                  ? 'bg-[rgba(220,225,235,0.14)] text-white shadow-sm border border-[rgba(220,225,235,0.22)]'
                  : 'text-[#a2a7b5] hover:text-white hover:bg-[rgba(220,225,235,0.05)]'
              }`}
            >
              <Sliders size={13} className={activeTab === 'curator' ? 'text-[#e5c378]' : 'text-[#a2a7b5]'} />
              <span>Curator</span>
            </button>
          </nav>

        {/* Right Status & Wallet Utilities */}
        <div className="order-2 xl:order-3 flex shrink-0 xl:justify-self-end items-center gap-2">

          {/* Faucet (30% Silver Button with Pale Gold Icon) */}
          {showFaucet && (
            <button
              onClick={onMintTokens}
              disabled={isMinting || isConnecting}
              className="nav-shine flex items-center gap-1.5 bg-[rgba(220,225,235,0.05)] hover:bg-[rgba(220,225,235,0.1)] border border-[rgba(220,225,235,0.12)] text-[#f3f5f8] hover:text-white px-2 sm:px-3.5 py-1.5 rounded-full font-sans text-[10px] sm:text-xs font-medium transition-all active:scale-[0.98] disabled:opacity-40 shadow-sm"
              title="Open test token faucet"
            >
              <Coins size={13} className="hidden sm:block text-[#e5c378]" />
              <span>{isMinting ? 'Minting…' : 'Faucet'}</span>
            </button>
          )}

          {/* Connect / User Pill (10% Gold Accent CTA) */}
          {isWrongNetwork ? (
            <button
              onClick={onSwitchNetwork ?? onConnectWallet}
              disabled={isConnecting}
              className="flex items-center gap-1.5 bg-[rgba(229,195,120,0.14)] hover:bg-[rgba(229,195,120,0.22)] text-[#e5c378] border border-[rgba(229,195,120,0.35)] text-[10px] sm:text-xs px-2 sm:px-3.5 py-1.5 rounded-full transition-all font-medium"
            >
              <AlertTriangle size={13} />
              <span className="hidden sm:inline">Switch Network</span><span className="sm:hidden">Switch</span>
            </button>
          ) : userStats?.address ? (
            <button type="button" onClick={onConnectWallet} title="Change wallet" className="flex shrink-0 items-center bg-[rgba(220,225,235,0.05)] border border-[rgba(220,225,235,0.12)] pl-2 sm:pl-3 pr-1.5 py-1 rounded-full gap-1 sm:gap-2.5">
              <div className="flex flex-col items-end leading-tight">
                <span className="font-mono text-[10px] sm:text-xs text-[#f3f5f8] font-medium">
                  {userStats.address.slice(0, 5)}…{userStats.address.slice(-4)}
                </span>
                <span className="max-w-[60px] truncate sm:max-w-none font-mono text-[10px] text-[#e5c378] whitespace-nowrap" title={`${userStats.usdcBalance} USDC`}>
                  {userStats.usdcBalance} USDC
                </span>
              </div>
              <div className="hidden sm:flex w-6 h-6 rounded-full bg-[rgba(229,195,120,0.2)] border border-[rgba(229,195,120,0.4)] items-center justify-center text-[#e5c378] text-[9px] font-mono">
                ✦
              </div>
            </button>
          ) : (
            <button
              onClick={onConnectWallet}
              disabled={isConnecting}
              className="flex items-center gap-2 btn-gold-primary text-[10px] sm:text-xs px-2 sm:px-4 py-1.5 rounded-full transition-all active:scale-[0.98] disabled:opacity-50"
            >
              <Wallet size={13} />
              <span className="hidden sm:inline">{isConnecting ? 'Connecting…' : 'Connect Wallet'}</span><span className="sm:hidden">{isConnecting ? 'Connecting…' : 'Connect'}</span>
            </button>
          )}
          <JudgeDrawer />
        </div>
      </div>
    </header>
  );
};
