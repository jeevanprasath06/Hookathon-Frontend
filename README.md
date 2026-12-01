# LootJar Frontend

> The fresh user-deployed Sepolia stack is documented in [DEPLOYED_SEPOLIA.md](../docs/DEPLOYED_SEPOLIA.md). The checked-in `.env` and `.env.example` target that stack; pool readiness is verified by the onchain harnesses, while keeper operation remains optional and unconfirmed.

React 19 + Vite 8 + TypeScript + ethers v6 dApp for the deployed LootJar hook.

## Commands

```bash
npm install
npm run dev
npm run build
npm run lint
```

## Contract integration

All addresses come from `VITE_*` values in `.env` (see `.env.example`). The deployed
Sepolia stack uses:

- LootJar hook
- TokenJar
- ExchangeReleaser
- Uniswap v4 PoolManager
- Uniswap v4 Universal Router 2.1.2
- Permit2, StateView, V4Quoter, and the Sepolia modify-liquidity router

The pool key is rebuilt from the WETH/USDC addresses and validated against `VITE_POOL_ID`.
`VITE_POOL_CENTER_TICK` (default `0`) sets the fixed liquidity range center.
If the order or addresses are wrong, the app fails closed with a configuration screen.

## Flows

### Optional claim keeper

Run `node scripts/claim-keeper.mjs` from `frontend/` as a long-running process. Set
`KEEPER_RPC_URL`, `KEEPER_PRIVATE_KEY`, `KEEPER_HOOK_ADDRESS`, and `KEEPER_CHAIN_ID`;
optionally set `KEEPER_POLL_MS` (minimum 1000, default 5000). This sends real transactions
and needs a funded account. Configure a verified RPC and hook address; never expose the key
through a `VITE_` variable. The keeper rescans the 256-block window, checks on-chain claim
state and retries on later scans. Monitor its logs, account balance, RPC availability, pending
transactions, and approaching expiries. It is a basic best-effort operator script, not a
production-hardened service: sequential transaction waits may fall behind during high traffic,
and RPC failures, congestion, reorgs, and downtime can prevent claims. Users retain the manual
claim option. Test it against the intended chain and hook before relying on it.

- **Swap**: quotes through `V4Quoter`, then executes a `V4_SWAP` command through the Universal
  Router with `SWAP_EXACT_IN_SINGLE`, `SETTLE_ALL`, and `TAKE_ALL`. Permit2 approval is ensured
  automatically. The hook receives `abi.encode(user)` as `hookData`.
- **Commit-claim**: the current hook source commits every eligible roll. The UI tracks the
  `GachaCommitted` event and exposes `claimRoll` in the valid `N+1..N+256` window. Existing
  deployed hooks keep their deployed behavior until a new hook is deployed and configured.
- **Rewards**: `claimUsdc` and live claimable/pity/streak state.
- **Liquidity**: opens positions through `LootPositionCustody` with user-selected tick ranges.
  Set `VITE_CUSTODY_ADDRESS`, `VITE_CUSTODY_DEPLOYMENT_BLOCK` and the trusted
  `VITE_POSITION_MANAGER_ADDRESS` only after deploying and configuring
  custody, its ledger and valuator, and binding it to a compatible hook. The app checks their
  address relationships and the custody, ledger, and valuator runtime bytecode against this
  checkout's compiled artifacts before allowing deposits. The PositionManager address is an
  explicit trust input and must be checked against the target chain's official deployment.
  If these Solidity contracts or compiler settings change, update the fingerprints in
  `src/services/custodyFingerprint.ts` from the new artifacts and run the custody tests.
  Positions are discovered from `PositionOpened` events starting at the configured deployment
  block; users can also close by position ID. Closing checks ownership, applies the configured
  slippage limit to principal, and remains subject to the hook's anti-JIT lock. Existing test-router
  positions remain separate and can be looked up by their original ticks. New deposits through the
  known unsafe test router remain disabled.

Legacy custody deployments and historical pool records remain available for comparison; run
`npm run dev:legacy` only when intentionally targeting that old stack. The default `.env` now
selects the fresh hook/custody deployment documented in `docs/DEPLOYED_SEPOLIA.md`. The fresh pools
were initialized at the configured testnet prices, and existing liquidity was not migrated
automatically. The canonical pool still requires the live TWAP warm-up before LP pity quotes are
nonzero.
- **TokenJar**: reads live jar balances, threshold, nonce, owner, and releaser, and calls
  `ExchangeReleaser.release` when the jar is funded. The current contract source also supports
  generation-based contribution tracking and owner-directed tracked donations; the UI release
  control alone does not establish that the configured deployment supports those newer features.
- **Curator Control**: allows judges and protocol curators to rebalance `targetTick` within ±500 ticks,
  immediately shifting the 2x Pity Quest direction on the Swap page.

## Vercel Serverless Function & Curator Relayer (100% Free)

Since the frontend is hosted on **Vercel**, you do not need an external server to make curator function calls with a private key. Vercel Serverless Functions (`api/curator.ts`) run securely on Vercel's **100% Free Hobby Tier** (100k invocations/month).

### Configuring on Vercel:
1. In your **Vercel Project Dashboard**, navigate to **Settings** > **Environment Variables**.
2. Add:
   - `CURATOR_PRIVATE_KEY`: Your curator wallet private key (e.g. from `contracts/.env`).
   - `BASE_SEPOLIA_RPC`: your Base Sepolia RPC URL. This is the default deployment network.
   - Optional Ethereum Sepolia compatibility: set `RPC_URL`, `HOOK_ADDRESS`, and `POOL_ID`.
   - *(Variables without the `VITE_` prefix remain strictly server-side and are NEVER exposed to the frontend browser bundle).*
3. Deploy! Whenever a judge clicks **Execute Curator Rebalance**, the frontend requests `/api/curator`, and the serverless function signs and broadcasts `hook.setTargetTick(poolId, targetTick)` on Sepolia with 0 gas cost to the judge.

## Important deployment note

Pool initialization and liquidity must be checked for the configured hook and pool. The UI shows a real
`POOL HAS NO LIQUIDITY` state and routes users to the liquidity tab. Add a position before
expecting swaps to execute. The pool price shown is read from `StateView`, not a hardcoded
price.

`VITE_ENABLE_FAUCET=true` exposes the mock-token mint buttons. Disable it for any non-testnet
configuration.
