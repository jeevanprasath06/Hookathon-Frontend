import type { Eip1193Provider } from 'ethers';

export type WalletProvider = Eip1193Provider & {
  on(event: string, listener: (...args: never[]) => void): void;
  removeListener(event: string, listener: (...args: never[]) => void): void;
  isPhantom?: boolean;
};
export type WalletOption = { id: string; name: string; icon?: string; rdns?: string; provider: WalletProvider };

export const PHANTOM_ICON_DATA_URL =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" fill="none">' +
      '<rect width="128" height="128" rx="32" fill="#AB9FF2"/>' +
      '<path d="M98.5 65.2C98.5 41.9 81.4 26 60.1 26C36.8 26 22 44.3 22 68.7C22 88.2 31.1 102 44.3 102C51.6 102 56.1 96.4 60.4 91.1C62.2 88.9 63.9 86.7 65.9 86.7C67.8 86.7 69.3 88.9 70.9 91.2C73.9 95.6 77.2 100.3 83.2 100.3C92.8 100.3 98.5 85.4 98.5 65.2ZM51.6 64.1C48.1 64.1 45.4 60.9 45.4 56.8C45.4 52.8 48.1 49.6 51.6 49.6C55.1 49.6 57.8 52.8 57.8 56.8C57.8 60.9 55.1 64.1 51.6 64.1ZM70.8 64.1C67.3 64.1 64.6 60.9 64.6 56.8C64.6 52.8 67.3 49.6 70.8 49.6C74.3 49.6 77 52.8 77 56.8C77 60.9 74.3 64.1 70.8 64.1Z" fill="#FFFFFF"/>' +
    '</svg>'
  );

export function isPhantomWallet(wallet: { name?: string; rdns?: string }): boolean {
  return wallet.rdns === 'app.phantom' || Boolean(wallet.name?.toLowerCase().includes('phantom'));
}

export function getInjectedPhantomProvider(): WalletProvider | undefined {
  if (typeof window === 'undefined') return undefined;
  if (window.phantom?.ethereum) return window.phantom.ethereum as WalletProvider;
  if (window.ethereum?.isPhantom) return window.ethereum as WalletProvider;
  return undefined;
}

let selected: WalletProvider | undefined;
export function getSelectedWallet(): WalletProvider | undefined { return selected; }
export function selectWallet(provider: WalletProvider | undefined): void { selected = provider; }

export function discoverWallets(onWallet: (wallet: WalletOption) => void): () => void {
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<{ info: { uuid: string; name: string; icon: string; rdns?: string }; provider: WalletProvider }>).detail;
    if (detail?.provider && detail.info?.uuid && detail.info?.name && isPhantomWallet(detail.info)) {
      const directPhantom = getInjectedPhantomProvider();
      onWallet({
        id: detail.info.uuid,
        name: detail.info.name,
        icon: detail.info.icon || PHANTOM_ICON_DATA_URL,
        rdns: detail.info.rdns,
        provider: directPhantom ?? detail.provider,
      });
    }
  };
  window.addEventListener('eip6963:announceProvider', listener);
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  return () => window.removeEventListener('eip6963:announceProvider', listener);
}
