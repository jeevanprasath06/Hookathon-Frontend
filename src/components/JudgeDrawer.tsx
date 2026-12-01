import React, { useState } from 'react';
import { ChevronUp, ChevronDown, ExternalLink } from 'lucide-react';
import { CONTRACT_ADDRESSES, CUSTODY_CONFIG, NETWORK_CONFIG } from '../config/contracts';

const protocolContracts = [
  ['LootJarHook', CONTRACT_ADDRESSES.hook],
  ['TokenJar', CONTRACT_ADDRESSES.tokenJar],
  ['ExchangeReleaser', CONTRACT_ADDRESSES.exchangeReleaser],
  ['SurchargeAccounting', CONTRACT_ADDRESSES.surchargeAccounting],
  ['DecayMathHelper', CONTRACT_ADDRESSES.decayMathHelper],
  ['JitProbe', CONTRACT_ADDRESSES.jitProbe],
  ['LiquidityCustody', CONTRACT_ADDRESSES.custody],
  ['LpPityLedger', CONTRACT_ADDRESSES.lpPityLedger],
  ['LpPityValuator', CONTRACT_ADDRESSES.lpPityValuator],
  ['PoolManager', CONTRACT_ADDRESSES.poolManager],
  ['UniversalRouter', CONTRACT_ADDRESSES.universalRouter],
  ['PositionManager', CUSTODY_CONFIG.positionManager],
  ['Permit2', CONTRACT_ADDRESSES.permit2],
  ['Quoter', CONTRACT_ADDRESSES.quoter],
  ['StateView', CONTRACT_ADDRESSES.stateView],
];

export const JudgeDrawer: React.FC = () => {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <div className="relative shrink-0 rounded-full border border-[rgba(220,225,235,0.12)] bg-[rgba(220,225,235,0.05)]">
      <button
        onClick={() => setIsOpen(!isOpen)}
        title="Contract Addresses"
        aria-label="Toggle Contract Addresses"
        className="h-8 px-3 flex items-center gap-2 text-[10px] sm:text-xs font-sans font-medium text-[#f3f5f8] hover:text-white transition-colors whitespace-nowrap"
      >
        <span>Contract Addresses</span>
        <span className="text-[#6d7281]">{isOpen ? <ChevronDown size={13} /> : <ChevronUp size={13} />}</span>
      </button>

      {isOpen && (
        <div className="absolute right-0 top-full mt-2 z-[70] w-[min(24rem,calc(100vw-2rem))] rounded-2xl border border-[rgba(220,225,235,0.12)] bg-[#0a0b0e]/95 p-3 max-h-[70vh] overflow-y-auto grid grid-cols-1 gap-2 text-xs font-mono shadow-xl">
          {protocolContracts.map(([name, address]) => (
            <a key={name} href={`${NETWORK_CONFIG.blockExplorer}/address/${address}`} target="_blank" rel="noreferrer" className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-[#cbd5e1] hover:text-white">
              <span>{name}</span><span className="flex min-w-0 items-center gap-1 text-[#94a3b8]">{address.slice(0, 8)}…{address.slice(-4)} <ExternalLink size={10} /></span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
};
