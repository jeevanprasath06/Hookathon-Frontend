import type { Eip1193Provider } from 'ethers';

export type WalletProvider = Eip1193Provider & {
  on(event: string, listener: (...args: never[]) => void): void;
  removeListener(event: string, listener: (...args: never[]) => void): void;
};
export type WalletOption = { id: string; name: string; icon?: string; rdns?: string; provider: WalletProvider };

let selected: WalletProvider | undefined;
export function getSelectedWallet(): WalletProvider | undefined { return selected; }
export function selectWallet(provider: WalletProvider | undefined): void { selected = provider; }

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
