import type { Eip1193Provider } from 'ethers';

export type WalletProvider = Eip1193Provider & {
  isPhantom?: boolean;
  on(event: string, listener: (...args: never[]) => void): void;
  removeListener(event: string, listener: (...args: never[]) => void): void;
};
export type WalletOption = { id: string; name: string; icon?: string; rdns?: string; provider: WalletProvider };

let selected: WalletProvider | undefined;
export function getSelectedWallet(): WalletProvider | undefined { return selected; }
export function selectWallet(provider: WalletProvider | undefined): void { selected = provider; }

/** Returns true only for Phantom's EVM wallet provider. */
export function isPhantomWallet(wallet: WalletOption): boolean {
  return wallet.provider.isPhantom === true
    || wallet.name.toLowerCase().includes('phantom')
    || wallet.rdns?.toLowerCase().includes('phantom') === true;
}

/** Fallback for Phantom installations that do not announce through EIP-6963. */
export function getPhantomInjectedWallet(): WalletOption | null {
  const phantom = (window as typeof window & { phantom?: { ethereum?: WalletProvider } }).phantom?.ethereum;
  if (!phantom) return null;
  return { id: 'phantom-injected', name: 'Phantom', rdns: 'app.phantom', provider: phantom };
}

export function discoverWallets(onWallet: (wallet: WalletOption) => void): () => void {
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<{ info: { uuid: string; name: string; icon: string; rdns?: string }; provider: WalletProvider }>).detail;
    if (detail?.provider && detail.info?.uuid && detail.info?.name) {
      onWallet({ id: detail.info.uuid, name: detail.info.name, icon: detail.info.icon, rdns: detail.info.rdns, provider: detail.provider });
    }
  };
  window.addEventListener('eip6963:announceProvider', listener);
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  return () => window.removeEventListener('eip6963:announceProvider', listener);
}
