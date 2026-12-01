import React from 'react';

export type LogoVariant = 'quantum' | 'kinetic' | 'crucible' | 'specimen' | 'aegis';

interface LogoProps {
  size?: number | string;
  className?: string;
}

export const QuantumVaultMark: React.FC<LogoProps> = ({ size = 32, className = '' }) => (
  <svg
    viewBox="0 0 200 200"
    width={size}
    height={size}
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
  >
    <circle cx="100" cy="100" r="88" stroke="#E2E8F0" strokeWidth="2" strokeDasharray="8 4" opacity="0.4" />
    <circle cx="100" cy="100" r="70" stroke="#E5C378" strokeWidth="3" opacity="0.8" />
    <polygon points="100,30 160,65 160,135 100,170 40,135 40,65" fill="#121316" stroke="#E2E8F0" strokeWidth="4" />
    <polygon points="100,50 140,75 140,125 100,150 60,125 60,75" fill="#1f1f23" stroke="#E5C378" strokeWidth="2" />
    <circle cx="100" cy="100" r="18" fill="#E5C378" />
    <circle cx="100" cy="100" r="8" fill="#121316" />
  </svg>
);

export const KineticHookMark: React.FC<LogoProps> = ({ size = 32, className = '' }) => (
  <svg
    viewBox="0 0 200 200"
    width={size}
    height={size}
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
  >
    <path d="M40 140L100 40L160 140L130 140L100 90L70 140Z" fill="#E5C378" />
    <path d="M60 160L100 90L140 160" stroke="#E2E8F0" strokeWidth="5" strokeLinecap="round" />
    <path d="M30 110L100 20L170 110" stroke="#E5C378" strokeWidth="2.5" opacity="0.5" />
    <circle cx="100" cy="115" r="12" fill="#121316" stroke="#E2E8F0" strokeWidth="3.5" />
  </svg>
);

export const CrucibleMonogramMark: React.FC<LogoProps> = ({ size = 32, className = '' }) => (
  <svg
    viewBox="0 0 200 200"
    width={size}
    height={size}
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
  >
    <rect x="40" y="40" width="120" height="120" rx="20" fill="#121316" stroke="#E2E8F0" strokeWidth="4" />
    <path d="M70 60V140H110" stroke="#E5C378" strokeWidth="12" strokeLinecap="square" />
    <path d="M100 100L140 140" stroke="#E5C378" strokeWidth="12" strokeLinecap="square" />
    <path d="M115 105L135 85" stroke="#E2E8F0" strokeWidth="8" strokeLinecap="square" />
    <circle cx="100" cy="100" r="70" stroke="#E5C378" strokeWidth="1.5" strokeDasharray="4 4" opacity="0.5" />
  </svg>
);

export const ApothecarySpecimenMark: React.FC<LogoProps> = ({ size = 32, className = '' }) => (
  <svg
    viewBox="0 0 200 200"
    width={size}
    height={size}
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
  >
    <path
      d="M80 30H120V50H140V80L150 140C150 151 141 160 130 160H70C59 160 50 151 50 140L60 80V50H80V30Z"
      fill="#121316"
      stroke="#E2E8F0"
      strokeWidth="4"
    />
    <line x1="55" y1="110" x2="145" y2="110" stroke="#E5C378" strokeWidth="1.5" strokeDasharray="3 3" />
    <circle cx="85" cy="130" r="11" fill="#E5C378" />
    <circle cx="115" cy="125" r="9" fill="#E5C378" opacity="0.85" />
    <circle cx="100" cy="95" r="13" fill="#E5C378" opacity="0.65" />
    <rect x="85" y="65" width="30" height="15" fill="#E2E8F0" opacity="0.25" rx="3" />
  </svg>
);

export const HexagonalAegisMark: React.FC<LogoProps> = ({ size = 32, className = '' }) => (
  <svg
    viewBox="0 0 200 200"
    width={size}
    height={size}
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
  >
    <polygon points="100,20 170,60 170,140 100,180 30,140 30,60" fill="#121316" stroke="#E5C378" strokeWidth="4.5" />
    <polygon points="100,35 155,68 155,132 100,165 45,132 45,68" fill="#1f1f23" stroke="#E2E8F0" strokeWidth="2.5" />
    <polygon points="100,60 135,80 135,120 100,140 65,120 65,80" fill="#121316" stroke="#E5C378" strokeWidth="2" />
    <circle cx="100" cy="100" r="16" fill="#E5C378" />
    <path d="M100 85V115" stroke="#121316" strokeWidth="3.5" strokeLinecap="round" />
    <path d="M85 100H115" stroke="#121316" strokeWidth="3.5" strokeLinecap="round" />
  </svg>
);

export interface LogoMeta {
  id: LogoVariant;
  name: string;
  tagline: string;
  component: React.FC<LogoProps>;
  proportion: string;
  symmetry: string;
  contrast: string;
  description: string;
}

export const LOOTJAR_LOGOS: LogoMeta[] = [
  {
    id: 'quantum',
    name: 'Quantum Vault',
    tagline: 'ID-01 • Primary Protocol Vault',
    component: QuantumVaultMark,
    proportion: '1:1.618 Golden',
    symmetry: 'Hexagonal Radial',
    contrast: '99.8% AAA',
    description: 'Geometric vault canister with glowing champagne gold nucleus encased in multi-tiered sterling silver framing.',
  },
  {
    id: 'kinetic',
    name: 'Kinetic Hook',
    tagline: 'ID-02 • Aerodynamic Uniswap v4 Hook',
    component: KineticHookMark,
    proportion: '1:2 Dynamic',
    symmetry: 'Asymmetric Rush',
    contrast: '100% AAA',
    description: 'Sleek aerodynamic Uniswap v4 hook intersecting speed chevrons, symbolizing low-latency routing & MEV defense.',
  },
  {
    id: 'crucible',
    name: 'Crucible Monogram',
    tagline: 'ID-03 • Interlocking L-R Lettermark',
    component: CrucibleMonogramMark,
    proportion: '1:1 Square Grid',
    symmetry: 'Orthogonal Balance',
    contrast: '99.5% AAA',
    description: 'Precision milled L & R ligature mark shaped like a token aperture, signifying treasury accumulation.',
  },
  {
    id: 'specimen',
    name: 'Apothecary Specimen',
    tagline: 'ID-04 • Curated Surcharge Jar',
    component: ApothecarySpecimenMark,
    proportion: '1:1.75 Tall',
    symmetry: 'Bilateral Aligned',
    contrast: '99.1% AAA',
    description: 'Minimalist glass canister housing floating gold coins within a precision geometric calibration grid.',
  },
  {
    id: 'aegis',
    name: 'Hexagonal Aegis',
    tagline: 'ID-05 • High-Security Vault Seal',
    component: HexagonalAegisMark,
    proportion: 'Hexagonal Ratio',
    symmetry: 'Hexapolar Radial',
    contrast: '100% AAA',
    description: 'Military-grade hexagonal vault seal with metallic bevels, concentric tessellation, and security crosshair core.',
  },
];

export const LOOTRUSH_LOGOS = LOOTJAR_LOGOS;

export const LootjarLogo: React.FC<LogoProps & { variant?: LogoVariant }> = ({
  variant = 'quantum',
  size = 32,
  className = '',
}) => {
  switch (variant) {
    case 'kinetic':
      return <KineticHookMark size={size} className={className} />;
    case 'crucible':
      return <CrucibleMonogramMark size={size} className={className} />;
    case 'specimen':
      return <ApothecarySpecimenMark size={size} className={className} />;
    case 'aegis':
      return <HexagonalAegisMark size={size} className={className} />;
    case 'quantum':
    default:
      return <QuantumVaultMark size={size} className={className} />;
  }
};

export const LootrushLogo = LootjarLogo;
