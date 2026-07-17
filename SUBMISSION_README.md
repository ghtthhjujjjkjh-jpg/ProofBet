# ProofBet — TxODDS World Cup Track Submission
### Superteam Earn · July 2026

---

## Project Name

**ProofBet**

## One-Line Description

A trustless, on-chain sports prediction market on Solana: users stake native SOL, and payouts are released only after the TxLINE oracle's Merkle proof is verified on-chain via the `validate_stat` CPI — no trusted party, no custodian, no human override.

---

## Core Idea

Traditional sports prediction platforms are custodial by design: a central server or team decides who won, holds user funds, and executes payouts. Even platforms that call themselves "decentralised" often rely on a trusted off-chain relayer to push results on-chain. This is the attack surface we eliminate.

In ProofBet:

1. Users deposit native SOL into a per-match **escrow PDA** before kick-off.
2. When TxLINE publishes the final result, our keeper bot fetches the cryptographic **Merkle inclusion proof** from `GET /matches/{id}/proof`.
3. The keeper calls `validate_stat` — a CPI into the TxLINE Solana program — passing the full proof: match ID, result byte, Merkle root, and sibling path.
4. The on-chain program recomputes `sha256(leaf + siblings[]) → root` and **panics** if the roots don't match, reverting the entire transaction.
5. Only after `validate_stat` succeeds in the same slot does `resolve_match` execute, draining the escrow PDA and sending lamports to winners.

A compromised keeper cannot fabricate a result. A malicious oracle cannot forge a proof without breaking SHA-256. The payout logic is enforced by the program, not by any human.

---

## Technical Architecture

```
User Browser
  │  React + Vite · Solana dark theme (purple #9945FF / green #14F195)
  │
  │  GET  /matches                    ← match list (REST)
  │  GET  /matches?status=live        ← live match polling
  │  GET  /matches/stream  (SSE)      ← real-time score updates
  ▼
TxLINE Oracle API  (txline-dev.txodds.com)
  │
  │  GET  /matches/{id}/proof         ← Merkle inclusion proof
  │  POST /keeper/heartbeat           ← bot health signal
  ▼
Keeper Bot  (Node.js · keeper-bot.ts)
  │
  │  Step 1  Fetch Merkle proof from TxLINE API
  │  Step 2  Recompute root locally   (pre-flight, zero on-chain cost)
  │  Step 3  CPI: validate_stat       (on-chain proof verification)
  │  Step 4  CPI: resolve_match       (SOL escrow → winners)
  ▼
Solana Devnet Program
  6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J
```

### Asset Policy

| Asset | Role | Appears in escrow / payouts? |
|---|---|---|
| **Native SOL (lamports)** | Prediction wagers and winner payouts | ✅ Yes — via `SystemProgram` |
| TxLINE credit token | Oracle data-authorisation only (`subscribe` instruction) | ❌ Never — strictly data-auth |

The credit token is consumed in the `subscribe` CPI to unlock oracle access. It is never transferred between user wallets, never held in escrow, and never referenced in `validate_stat` or `resolve_match`. All P2P financial settlement happens in lamports.

---

## Technical Highlights

### 1. Trustless Settlement via `validate_stat` CPI (Experimental Verification Layer)

This is the core of ProofBet and directly implements the track's Experimental Verification Layer.

The keeper calls `validate_stat` with the full Merkle proof. On-chain, the TxLINE program:

1. Loads the oracle PDA that stores the published Merkle root.
2. Recomputes the leaf: `sha256(matchId + ":" + result)`.
3. Walks the sibling path using canonical ordering (smaller hash on the left at each node).
4. Panics with `InvalidMerkleProof` if `computedRoot ≠ oracleRoot`.
5. Emits a `ValidateState` account keyed to the current slot.

`resolve_match` checks for the `ValidateState` account before distributing SOL. Without a valid proof in the same slot, payouts are blocked at the program level.

```typescript
// scripts/src/keeper-bot.ts

// Instruction discriminator — computed at runtime, no IDL needed
function anchorDiscriminator(name: string): Buffer {
  return createHash('sha256').update(`global:${name}`).digest().slice(0, 8);
}

// validate_stat instruction data layout (Borsh):
// [0 .. 7]        discriminator  (8 bytes)
// [8 ..]          matchId        (u32 length prefix + UTF-8)
// [+ 1]           result         (u8: 1=home win, 2=draw, 3=away win)
// [+ 32]          merkleRoot     ([u8; 32])
// [+ 4 + N×32]    siblings       (Vec<[u8; 32]>)
```

### 2. Local Pre-flight Verification (Gas-Efficient)

Before submitting any on-chain transaction, the keeper recomputes the Merkle root locally:

```typescript
function verifyMerkleProofLocally(proof: MerkleProof): boolean {
  let node = sha256(`${proof.matchId}:${proof.result}`);
  for (const sibling of proof.siblings) {
    const [left, right] = node <= sibling ? [node, sibling] : [sibling, node];
    node = sha256(left + right);
  }
  return node === proof.merkleRoot;
}
```

If local verification fails, the keeper aborts before spending any compute units on a CPI. This mirrors exactly what the on-chain program does, so a failed pre-flight guarantees a failed on-chain verification.

### 3. Real-Time Merkle Proof Visualisation in the UI

The React dashboard includes a **Validation Status** badge that animates through the keeper pipeline in real time whenever a match finishes:

```
[1] Fetching Merkle proof   →  GET /matches/{id}/proof
[2] Verifying root hash     →  sha256(leaf + siblings[]) == oracleRoot  (local)
[3] CPI: validate_stat      →  on-chain proof verification
[4] ✓ Trustless settlement  →  SOL distributed to winners
```

Each stage maps 1-to-1 to a step in `keeper-bot.ts → settleMatch()`. In Demo Mode, the animation completes within the 4-second simulation tick, then the match card switches from `⏳ Pending` to `⛓ Resolved`.

### 4. Keeper Bot with Deduplication and Heartbeat

`scripts/src/keeper-bot.ts` handles the full settlement lifecycle:

- **Dual event handling** — listens to both generic `message` events and typed `match_finished` SSE events, making it compatible with any TxLINE server version.
- **Deduplication** — an in-memory `Set<matchId>` prevents double-resolution even if two events fire for the same match.
- **Heartbeat** — `POST /keeper/heartbeat` every 30 seconds with the bot's wallet address for operator health monitoring.
- **Graceful shutdown** — SIGINT handler closes the SSE connection cleanly.

### 5. Anchor-Compatible Without the Anchor SDK

All instruction discriminators are computed at runtime from `sha256("global:<name>")[..8]` and data is Borsh-encoded manually. This eliminates the `@coral-xyz/anchor` dependency entirely, which means:
- No IDL version lock — the bot works against any Anchor program version.
- No Anchor SDK type conflicts with the `@solana/web3.js` v2 migration path.
- Portable to any environment that can run Node.js and crypto.

### 6. Frontend Credential Guard

`useTxLine.ts` skips both the SSE connection and the REST initial fetch entirely when no credentials are present in the environment. Demo Mode runs entirely on mock data with zero API calls, keeping the demo clean with no 401 errors in the browser console.

---

## TxLINE API Endpoints Used

| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/auth/wallet` | Ed25519 wallet-signature authentication → issues JWT + API token |
| `GET` | `/matches` | Full match list with optional `?status=` filter |
| `GET` | `/matches?status=live` | Live match polling |
| `GET` | `/matches?status=finished&limit=N` | Match history |
| `GET` | `/matches/{id}/proof` | Cryptographic Merkle inclusion proof — the trustless settlement input |
| `GET` | `/matches/stream` (SSE) | Real-time score stream (`message`, `match_update`, `match_finished` events) |
| `POST` | `/keeper/heartbeat` | Keeper bot liveness signal |

Authentication is sent as `Authorization: Bearer <JWT>` plus `X-Api-Token: <token>` on REST calls. SSE uses `?jwt=<JWT>&token=<token>` query params because the browser `EventSource` API cannot set custom headers.

---

## On-Chain Instructions

| Instruction | CPI? | Purpose |
|---|---|---|
| `subscribe(tier, duration)` | No | Register oracle subscription; the credit token is minted here for data-auth only |
| `validate_stat(matchId, result, merkleRoot, siblings[])` | Yes | Verify TxLINE Merkle proof on-chain — program panics on mismatch |
| `resolve_match(matchId, result)` | Yes | Distribute escrowed native SOL to winners (requires prior `validate_stat` in same slot) |

---

## Repository Structure

```
.
├── artifacts/
│   └── txline-app/                    # React + Vite frontend
│       ├── vite.config.ts             # NEXT_PUBLIC_ env prefix, host 0.0.0.0
│       └── src/
│           ├── index.css              # Solana dark theme (#0a0e1a bg, #9945FF, #14F195)
│           ├── App.tsx                # Router: / → HomePage
│           ├── app/
│           │   └── page.tsx           # Match dashboard + Validation Status badge
│           └── hooks/
│               └── useTxLine.ts       # Authenticated SSE + REST hook
│
├── scripts/
│   └── src/
│       ├── activate-txline.ts         # subscribe CPI + Ed25519 auth → writes .env.local
│       └── keeper-bot.ts              # SSE listener → validate_stat + resolve_match keeper
│
├── SUBMISSION_README.md               # This file
├── DEMO_SCRIPT.md                     # 5-minute video teleprompter
├── BRANCHES.md                        # Feature branch map for code review
└── .env.local                         # RPC URL, program ID, JWT (populated by activate-txline)
```

---

## Feature Branches

| Branch | What it covers |
|---|---|
| `feat/frontend-dashboard` | React dashboard, Validation Status badge, Demo Mode, `useTxLine` hook |
| `feat/keeper-bot` | Settlement engine, SSE listener, SOL payout pipeline |
| `feat/onchain-activation` | `activate-txline.ts` — subscribe CPI + Ed25519 wallet auth |
| `feat/merkle-proof-cpi` | `validate_stat` CPI, Borsh encoding, local pre-flight verification |
| `feat/submission-docs` | This file, DEMO_SCRIPT.md, BRANCHES.md |

See `BRANCHES.md` for file-level detail on each branch.

---

## Running the Project

```bash
# 1. Install dependencies
pnpm install

# 2. Activate on-chain subscription + obtain API credentials
#    → edit scripts/src/activate-txline.ts: fill in WALLET_PRIVATE_KEY
pnpm --filter @workspace/scripts run activate-txline
# Writes NEXT_PUBLIC_TXLINE_GUEST_JWT and NEXT_PUBLIC_TXLINE_API_TOKEN to .env.local

# 3. Start the keeper bot (keep this terminal open)
#    → edit scripts/src/keeper-bot.ts: fill in BOT_PRIVATE_KEY
pnpm --filter @workspace/scripts run keeper-bot

# 4. Start the frontend
pnpm --filter @workspace/txline-app run dev
```

The frontend opens in **Demo Mode by default** — no credentials required. The full settlement pipeline is simulated automatically. Toggle Demo Mode off to connect to the live TxLINE API with your activated credentials.

---

## Feedback on the TxLINE API

**What worked well:**

- **Dual SSE event modes** — the stream emits both generic `message` events and typed `match_finished` events. This is excellent: the keeper bot can handle both with a single handler, making it resilient to server-side format changes.
- **Wallet-signature auth** (`POST /auth/wallet`) is idiomatic for Solana builders. No OAuth flow, no email — just sign a message with your keypair. Clean and fast to integrate.
- **Merkle proof endpoint design** (`GET /matches/{id}/proof`) is exactly what a trustless settlement system needs. Returning the full sibling path and oracle root in a single call keeps the keeper pipeline simple.
- **Zero-cost access for the hackathon** removed the friction of setting up billing before we could test anything. We could start building on day one.

**Suggestions for improvement:**

1. **OpenAPI spec for `/matches/{id}/proof`** — we inferred the response shape (`{ merkleRoot, siblings[], oracleSignature, result }`) from context. A documented schema would save future builders hours of trial-and-error.
2. **`retry:` field on SSE stream** — the stream drops without a reconnection hint. Adding `retry: 5000` prevents clients from implementing their own backoff timers and avoids thundering-herd reconnects during API restarts.
3. **Delta-only `match_update` events** — sending only changed fields (e.g. `{ id, homeScore: 2 }`) instead of full match objects would reduce bandwidth for high-frequency score streams during a 104-match tournament.
4. **Named error codes from `validate_stat`** — the on-chain program currently panics with a generic Anchor error. Returning named codes (`InvalidMerkleProof`, `ExpiredProof`, `DuplicateValidation`) would make keeper-bot error handling deterministic and loggable.

---

## Network & Program

| | |
|---|---|
| **Network** | Solana Devnet |
| **Program ID** | `6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J` |
| **Stack** | React · Vite · TypeScript · `@solana/web3.js` · `tweetnacl` · `axios` · `EventSource` |
| **Track** | TxODDS World Cup — Prediction Markets and Settlement |
| **Submission deadline** | July 19, 2026 · 23:59 UTC |
