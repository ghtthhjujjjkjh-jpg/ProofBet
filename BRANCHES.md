# ProofBet — Branch Map

> Quick navigation guide for judges, reviewers, and YouTube viewers.
> Every branch targets one feature area. All branches are merged into `main`.

---

## Branch Overview

| Branch | Feature Area | Key Files |
|---|---|---|
| `main` | ✅ Production-ready — everything merged | All files |
| `feat/frontend-dashboard` | React UI · Live match feed · Merkle proof badge | `artifacts/txline-app/src/` |
| `feat/keeper-bot` | Settlement engine · SSE listener · SOL payout | `scripts/src/keeper-bot.ts` |
| `feat/onchain-activation` | On-chain subscribe · API auth · credential writer | `scripts/src/activate-txline.ts` |
| `feat/merkle-proof-cpi` | `validate_stat` CPI · Borsh encoding · oracle PDA | `scripts/src/keeper-bot.ts` (CPIs) |
| `feat/submission-docs` | Hackathon submission · API feedback · endpoint list | `SUBMISSION_README.md` |

---

## Feature Details

### `feat/frontend-dashboard`
**What it does:** The React + Vite match dashboard that connects to TxLINE's live API.

Key files:
- `artifacts/txline-app/src/app/page.tsx` — main dashboard, demo mode toggle, Merkle proof badge animation
- `artifacts/txline-app/src/hooks/useTxLine.ts` — authenticated SSE + REST hook
- `artifacts/txline-app/vite.config.ts` — `NEXT_PUBLIC_` env prefix support

What to look for:
- `MerkleProofBadge` component (~line 200 in page.tsx) — animates through the 4-step settlement pipeline
- `useDemoMatches` hook (~line 80) — drives the simulation with proof stage triggers
- `useTxLine` hook — shows how SSE and REST auth headers are assembled

---

### `feat/keeper-bot`
**What it does:** Always-on Node.js bot that listens to TxLINE's SSE stream and auto-resolves finished matches on-chain.

Key file: `scripts/src/keeper-bot.ts`

What to look for:
- `settleMatch()` — the 4-step trustless pipeline (fetch proof → verify locally → validate_stat CPI → resolve_match CPI)
- Deduplication via `settling: Set<string>` — prevents double-resolution
- Handles both generic `message` events and typed `match_finished` events
- Periodic heartbeat to `/keeper/heartbeat` every 30 s

---

### `feat/onchain-activation`
**What it does:** One-time script that subscribes on-chain and exchanges the wallet signature for API credentials.

Key file: `scripts/src/activate-txline.ts`

What to look for:
- `subscribe(tier=1, duration=4)` instruction built manually using Anchor discriminator
- Ed25519 wallet signature via `tweetnacl` — no private key leaves the machine
- Credentials written back to `.env.local` automatically

---

### `feat/merkle-proof-cpi`
**What it does:** The trustless core — on-chain Merkle proof verification before any SOL is released.

Key section: `validateStatCpi()` and `verifyMerkleProofLocally()` in `scripts/src/keeper-bot.ts`

What to look for:
- `anchorDiscriminator('validate_stat')` — discriminator computed at runtime from SHA-256, no IDL needed
- Instruction data layout (Borsh): discriminator + matchId (String) + result (u8) + merkleRoot ([u8;32]) + siblings (Vec<[u8;32]>)
- Oracle PDA derived from seeds `["oracle"]`
- Escrow PDA derived from seeds `["escrow", matchId]` — holds **native SOL only**, never the credit token
- `resolveMatchCpi()` only reached after `validate_stat` confirms the proof

---

### `feat/submission-docs`
**What it does:** Hackathon submission document — copy-paste ready for Superteam Earn.

Key file: `SUBMISSION_README.md`

Contents:
- Core idea and architecture diagram
- Escrow asset policy table (SOL vs. credit token distinction)
- All 7 TxLINE API endpoints integrated
- On-chain instruction table with data layouts
- Structured API feedback (4 improvement suggestions)
- Running instructions

---

## How to Run the Project

```bash
# 1. Install dependencies
pnpm install

# 2. Add your wallet key to scripts/src/activate-txline.ts (WALLET_PRIVATE_KEY)
# 3. Activate on-chain subscription + get API credentials
pnpm --filter @workspace/scripts run activate-txline

# 4. Add your bot wallet key to scripts/src/keeper-bot.ts (BOT_PRIVATE_KEY)
# 5. Start the keeper bot (separate terminal)
pnpm --filter @workspace/scripts run keeper-bot

# 6. Start the frontend
pnpm --filter @workspace/txline-app run dev
```

The frontend opens in **Demo Mode** by default — no credentials needed to see the full settlement animation.

---

## Architecture at a Glance

```
Browser (feat/frontend-dashboard)
  │  SSE /matches/stream
  │  REST /matches
  ▼
TxLINE Oracle API
  │  GET /matches/{id}/proof  ◄── feat/keeper-bot + feat/merkle-proof-cpi
  ▼
Keeper Bot
  │  CPI 1: validate_stat  (Merkle proof → on-chain verification)
  │  CPI 2: resolve_match  (native SOL → winners)
  ▼
Solana Devnet Program
  6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J
```

**Network:** Solana Devnet
**Stack:** React · Vite · TypeScript · @solana/web3.js · tweetnacl · axios · EventSource
