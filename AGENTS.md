# AGENTS.md — Frontend

Scope: `frontend/` — the LootJar React dApp.

## Stack

- React 19, Vite 8, TypeScript 7, oxlint.
- No test runner is configured yet.

## Commands

```bash
npm install
npm run dev      # http://localhost:5173
npm run build
npm run preview
npm run lint
```

## Conventions

- TypeScript strict mode; avoid `any` unless justified.
- Keep contract ABIs/types under `src/abi/` when wiring the hook.
- Product behavior comes from `../lootjar_confirmed_project_flow.md`.
- Use LootJar terminology consistently: loot vault, curated LP reserve, pity, streak, quest, TJAR.
- Keep the bundle lean; no heavy UI framework without a clear need.
- Do not commit `node_modules/` or `dist/`.

## Code intelligence

- GitNexus indexes TS/TSX symbols and relationships.
- Graphify indexes TS/TSX + JSON + Markdown structurally (AST only, no model).
- Refresh from the repo root:

```bash
npx gitnexus analyze --name LootJar
graphify update .
```
