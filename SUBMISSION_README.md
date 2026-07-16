# TxLINE Prediction Market — TxODDS World Cup Track Submission

> **Superteam Earn Submission Document**
> Ready to copy-paste into the submission form.

---

## Project Name

**TxLINE Prediction Market**

## One-Line Description

A trustless, on-chain sports prediction market on Solana that uses TxLINE cryptographic Merkle proofs and a CPI-based keeper bot to settle wagers without trusting any off-chain party.

---

## Core Idea

Traditional sports prediction platforms are custodial: a central server decides who won and controls user funds. TxLINE Prediction Market eliminates that trust assumption entirely.

Users deposit native SOL into a per-match escrow PDA before kick-off. When a match finishes, our keeper bot fetches the TxLINE oracle's cryptographic Merkle proof, verifies the proof on-chain via the `validate_stat` CPI instruction, and only then calls `resolve_match` to distribute SOL to winners. The smart contract enforces that `validate_stat` succeeded in the same slot — a malicious keeper cannot fabricate a result because the program verifies the Merkle math itself.

**The result: a fully non-custodial prediction market where the oracle data is trustless, the escrow is in native SOL, and no human can intercept or redirect the payout.**

---

## Technical Architecture

```
User Browser (React + Vite)
  │
  │  SSE live feed (/matches/stream)
  │  REST reads (/matches, /matches/{id})
  ▼
TxLINE Oracle API (txline-dev.txodds.com)
  │
  │  Merkle proof (/matches/{id}/proof)
  ▼
Keeper Bot (Node.js, always-on)
  │
  │  CPI 1: validate_stat (Merkle proof → on-chain verification)
  │  CPI 2: resolve_match  (SOL escrow → winners)
  ▼
TxLINE Solana Program (Devnet)
  6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J
```

### Escrow Asset Policy

| Asset | Role | Used in escrow? |
|---|---|---|
| Native SOL (lamports) | Prediction wagers and payouts | ✅ Yes — via SystemProgram |
| TxLINE credit token | Oracle data-auth only | ❌ Never |

The TxLINE credit token unlocks oracle API access through the `subscribe` instruction. It is never transferred between user wallets or touched by the resolution logic. All P2P financial settlement is in lamports.

---

## Technical Highlights

### 1. Trustless Settlement via `validate_stat` CPI

The most important design decision: **the smart contract verifies the oracle data itself**.

Before paying out any wager, the keeper calls `validate_stat` with the full Merkle inclusion proof. The program:

1. Loads the oracle PDA (stores the published Merkle root)
2. Recomputes the root from the leaf `sha256(matchId + ":" + result)` and the provided sibling path
3. Panics with `InvalidMerkleProof` if roots don't match
4. Emits a `ValidateState` account keyed to the current slot

`resolve_match` then checks for the `ValidateState` account before distributing SOL. This two-CPI pattern means the system is secure even if the keeper is compromised — a fake result simply cannot produce a valid Merkle proof.

```typescript
// Anchor discriminator computed at runtime — no IDL dependency
function anchorDiscriminator(name: string): Buffer {
  return createHash('sha256').update(`global:${name}`).digest().slice(0, 8);
}

// validate_stat instruction data layout (Borsh):
// [0..8]   discriminator
// [8..]    matchId: String
// [+1]     result: u8
// [+32]    merkleRoot: [u8; 32]
// [+4+N*32] siblings: Vec<[u8; 32]>
```

### 2. Optimistic UI with Real-Time Merkle Proof Visualization

The frontend (React + Vite) connects to the TxLINE SSE stream and renders match state changes instantly. In Demo Mode, judges can see the entire settlement pipeline animated in real-time:

```
Fetching Merkle proof…  →  Verifying root hash…  →  CPI: validate_stat  →  ✓ Verified
```

Each stage maps to a real step in the keeper bot. The "Validation Status" badge appears on each finished match card and progresses through the pipeline before the `⛓ Resolved` status appears.

### 3. Keeper Bot with Deduplication and Heartbeat

The keeper bot (`scripts/src/keeper-bot.ts`) handles both generic `message` events and typed `match_finished` events from the SSE stream. It:

- Deduplicates using an in-memory Set to prevent double-resolution
- Pre-verifies the Merkle proof locally before spending compute on a CPI (gas savings)
- Sends periodic heartbeats to `/keeper/heartbeat` for operator health monitoring
- Handles graceful shutdown on SIGINT

### 4. Anchor-Compatible Without the Anchor SDK

To avoid IDL version incompatibilities, instruction discriminators are computed at runtime from the Anchor spec (`sha256("global:<name>")[..8]`) and data is Borsh-encoded manually. This makes the scripts portable across any Anchor program version without locking to `@coral-xyz/anchor`.

### 5. Frontend Hook with Credential Guard

`useTxLine.ts` skips SSE and REST connections entirely when no credentials are configured, preventing console 401 noise in demo mode and making the credential-gating explicit.

---

## TxLINE API Endpoints Used

| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/auth/wallet` | Ed25519 wallet-signature authentication → JWT + API token |
| `GET` | `/matches` | Fetch all matches (with optional `?status=` filter) |
| `GET` | `/matches?status=live` | Live match polling |
| `GET` | `/matches?status=finished&limit=N` | Match history |
| `GET` | `/matches/{id}/proof` | Fetch cryptographic Merkle proof for a finished match |
| `GET` | `/matches/stream` (SSE) | Real-time match updates (`match_update`, `match_finished` events) |
| `POST` | `/keeper/heartbeat` | Keeper bot health signal |

Authentication is sent as both `Authorization: Bearer <JWT>` header and `?jwt=<JWT>` SSE query param (for browser-side `EventSource` which cannot set headers).

---

## On-Chain Instructions Called

| Instruction | CPI | Purpose |
|---|---|---|
| `subscribe(tier, duration)` | No | Register oracle subscription; mint credit tokens (data-auth only) |
| `validate_stat(matchId, result, merkleRoot, siblings[])` | Yes | Verify TxLINE Merkle proof on-chain — the trustless core |
| `resolve_match(matchId, result)` | Yes | Distribute escrowed native SOL to winners (requires prior `validate_stat`) |

---

## Team Feedback on the TxLINE API

**What worked well:**

- The SSE stream is reliable and supports both generic `message` events and typed `match_finished` events — this dual-mode design makes it easy to integrate with both browser `EventSource` and Node.js `eventsource` packages.
- The wallet-signature auth flow (`POST /auth/wallet`) is clean and maps naturally to Solana wallet UX patterns. No OAuth dance required.
- The Merkle proof endpoint design (`GET /matches/{id}/proof`) is exactly what a trustless settlement system needs. Providing the full sibling path in a single call is efficient.

**Suggestions for improvement:**

1. **Merkle proof endpoint documentation**: We had to infer the proof data shape (`{ merkleRoot, siblings[] }`) from the trustless settlement context. An OpenAPI spec or example response in the docs would accelerate integration.
2. **SSE reconnection backoff**: The SSE stream drops without a `retry:` field, forcing clients to implement their own backoff. Adding `retry: 5000` to the stream would reduce thundering-herd reconnections under API restarts.
3. **Typed SSE events for score updates**: `match_update` events containing partial score patches (e.g. `{ id, homeScore }` deltas) would be more network-efficient than full match objects for high-frequency score streams.
4. **`validate_stat` CPI error codes**: Returning named error codes (e.g. `InvalidMerkleProof`, `ExpiredProof`) rather than generic anchor panics would make keeper-bot error handling more actionable.

---

## Repository Structure

```
.
├── artifacts/
│   └── txline-app/           # React + Vite frontend (Solana Devnet)
│       └── src/
│           ├── app/page.tsx  # Match dashboard + Merkle proof visualization
│           └── hooks/
│               └── useTxLine.ts  # Authenticated API hook + SSE subscription
├── scripts/
│   └── src/
│       ├── activate-txline.ts  # On-chain subscribe + API auth → writes .env.local
│       └── keeper-bot.ts       # SSE listener + validate_stat + resolve_match keeper
└── .env.local                  # RPC URL, program ID, JWT (populated by activate-txline)
```

---

## Running the Project

```bash
# 1. Install dependencies
pnpm install

# 2. Activate on-chain subscription and obtain credentials
#    (fill WALLET_PRIVATE_KEY in scripts/src/activate-txline.ts first)
pnpm --filter @workspace/scripts run activate-txline

# 3. Start the keeper bot (keep running in a separate terminal)
#    (fill BOT_PRIVATE_KEY in scripts/src/keeper-bot.ts first)
pnpm --filter @workspace/scripts run keeper-bot

# 4. Start the frontend (opens at localhost in the Replit preview)
pnpm --filter @workspace/txline-app run dev
```

The frontend runs in **Demo Mode by default** — no credentials needed. Toggle Demo Mode off to connect to the live TxLINE API with your activated credentials.

---

## Team

Built for the **TxODDS World Cup Track** — Superteam Earn Hackathon, July 2026.

Network: **Solana Devnet**
Program: `6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J`
