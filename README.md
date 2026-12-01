# LootJar Frontend

LootJar is a React dApp for interacting with the LootJar Uniswap v4 hook on supported test networks. It combines swap execution, range liquidity management, TokenJar visibility, curator controls, and the hook's on-chain rewards state in one interface.

The application is a client for deployed contracts. It does not custody user funds, calculate rewards off-chain, or replace the contract's eligibility rules.

## What the application provides

- Wallet discovery and connection through EIP-6963 compatible providers.
- Network-aware contract configuration for Base Sepolia and Ethereum Sepolia.
- Exact-input and exact-output quotes for WETH/USDC, USDC/PEPE, and USDC/DOGE routes.
- Swap execution through Permit2 and the Uniswap Universal Router.
- Live hook state: pending rolls, claimable rewards, pity, streak, quest direction, surcharge data, and pool health.
- Liquidity position opening and removal through `LootPositionCustody`, including range selection and anti-JIT lock visibility.
- TokenJar balances, release accounting, and supported-token inventory.
- Curator controls for authorized operators, with direct-wallet and optional relayer execution modes.
- Testnet faucet support when explicitly enabled in configuration.

## Architecture

```text
Browser wallet
    |
    +-- Permit2 approvals ---------------------------------+
    +-- Universal Router swap --> Uniswap v4 PoolManager ---+--> LootJar Hook
    |                                                        |       |
    |                                                        |       +-- TokenJar and surcharge accounting
    |                                                        |       +-- roll, pity, streak, and quest state
    +-- LootPositionCustody --> PositionManager ------------+
    +-- Read-only RPC providers --> StateView, Quoter, hook, and ERC-20 contracts
```

All reward decisions are made on-chain by the hook. The frontend reads emitted events and contract storage to display the resulting state; it must never be treated as the source of truth for balances, eligibility, or payouts.

## Requirements

- Node.js 20 or newer
- npm 10 or newer
- An EIP-1193 wallet provider such as MetaMask, Rabby, or Brave Wallet
- Testnet native gas for the selected network

## Local development

```bash
git clone https://github.com/jeevanprasath06/Hookathon-Frontend.git
cd Hookathon-Frontend
npm install
cp .env.example .env
npm run dev
```

The development server prints the local URL after it starts. Before using a public RPC endpoint, set the RPC values in `.env` to endpoints appropriate for your environment.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the default development mode. |
| `npm run dev:custody` | Start with the custody-focused environment mode. |
| `npm run dev:legacy` | Start the legacy compatibility mode intentionally. |
| `npm run build` | Type-check and produce an optimized production bundle. |
| `npm run lint` | Run Oxlint. |
| `npm run preview` | Serve the built bundle locally. |

## Configuration

Copy `.env.example` to `.env`. Variables prefixed with `VITE_` are embedded in the browser bundle, so they must contain only public data such as RPC URLs and contract addresses. Never place a private key, API secret, or operator credential in a `VITE_` variable.

| Group | Examples | Purpose |
| --- | --- | --- |
| Network | `VITE_CHAIN_ID`, `VITE_RPC_URL` | Default network and read provider. |
| Core contracts | `VITE_HOOK_ADDRESS`, `VITE_TOKEN_JAR_ADDRESS` | LootJar contract integration. |
| Periphery | `VITE_UNIVERSAL_ROUTER_ADDRESS`, `VITE_PERMIT2_ADDRESS` | Swap and liquidity execution. |
| Pools | `VITE_POOL_ID`, `VITE_BASE_USDC_PEPE_POOL_ID` | Canonical pool identities. |
| Custody | `VITE_CUSTODY_ADDRESS`, `VITE_POSITION_MANAGER_ADDRESS` | Custodied liquidity position flow. |
| UI controls | `VITE_ENABLE_FAUCET`, `VITE_DEFAULT_SLIPPAGE_BPS` | Testnet-only interface behavior. |

The application validates configured pool keys and contract relationships before enabling sensitive actions. A configuration mismatch should be treated as a deployment/configuration error, not bypassed in the browser.

### Network selection

Base Sepolia is the normal default profile. Ethereum Sepolia remains available for compatibility and regression checks. Each profile has independent token addresses, pool IDs, router addresses, custody contracts, and hook state; do not mix addresses between profiles.

## Swap and rewards flow

1. The UI obtains a quote from the configured v4 quoter.
2. The user approves the input token to Permit2 when needed.
3. The UI grants the Universal Router the bounded Permit2 allowance required for the swap.
4. The Universal Router executes the v4 swap with `abi.encode(user)` as hook data.
5. The hook settles the surcharge, evaluates on-chain eligibility, and may create a roll commitment.
6. The UI reads the receipt and hook events, then displays the commitment for resolution during its valid claim window.

### Direct wallet transactions are required for reward attribution

The hook requires a provable relationship between the beneficiary and the transaction sender. A wallet that wraps a transaction in a smart-account, sponsored, or relayed execution envelope can complete the swap but may not receive a roll because the hook cannot safely attribute that reward to the displayed wallet.

The UI detects this condition from the mined transaction sender and displays a dedicated warning. For reward-eligible swaps, use the wallet's standard direct transaction mode and disable smart transaction, relayer, sponsored, or delegated execution features. This is a protocol security property, not a frontend override.

## Liquidity and LP pity

Liquidity is created through `LootPositionCustody`, not a test router. The active range, deposited token amounts, pool state, and anti-JIT lock determine whether a position contributes to the LP bonus. LP bonus credit is pool-specific; consumer pity and streak are tracked by the hook according to its deployed rules.

The frontend validates custody, ledger, and valuator runtime relationships before allowing a deposit. If contracts are redeployed, update the relevant public configuration and custody fingerprints together, then run the checks again.

## TokenJar and curator operations

The TokenJar view displays live balances held by the configured TokenJar and release-related state exposed by the accounting contracts. It is informational for normal users; release and donation operations remain restricted by the on-chain access controls.

Curator actions affect a pool's target tick and quest direction. The application exposes only the bounded contract operation, but authorization, cooldowns, tick limits, and the authoritative outcome are enforced by the hook. Operators should verify the selected network and pool before submitting a transaction.

## Security and operational notes

- Use only reviewed contract addresses and pool IDs.
- Treat all testnet tokens and faucet balances as non-production assets.
- Verify the wallet address and network in the wallet prompt before approval or submission.
- Keep token approvals bounded; the application approves only the amount needed for the current flow.
- A successful transaction does not necessarily create a reward roll. The receipt's `GachaCommitted` event is the authoritative confirmation.
- Reward rolls must be resolved within the hook's configured claim window; the UI surfaces pending commitments but cannot guarantee user availability or RPC uptime.
- Read-only fallback RPCs improve availability but do not change transaction routing, contract rules, or wallet security.

## Repository layout

```text
src/
  abi/           Contract ABIs used by the dApp
  components/    Reusable interface components
  config/        Network profiles and contract addresses
  services/      Wallet, quote, swap, custody, and RPC integration
  views/         Swap, Liquidity, TokenJar, and Curator screens
api/             Optional curator relay endpoint
scripts/         Testnet setup, verification, and operator scripts
tests/           Focused integration and utility tests
public/          Static assets
```

## Validation

Run the following before submitting a change:

```bash
npm run lint
npm run build
```

For contract-address or routing changes, manually verify all six swap directions, both network profiles where applicable, wallet approval behavior, a direct-wallet reward commitment, and the post-transaction state refresh.

## License

This repository does not currently declare a license. Do not assume reuse rights until a license is added.
