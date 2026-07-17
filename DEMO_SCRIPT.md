# ProofBet — Demo Video Script
### TxODDS World Cup Track · Superteam Earn · 18,000 USDT prize pool

> **This is your teleprompter.** Read it once before recording, then use it as a reference.
> Target runtime: **4 min 30 sec – 4 min 50 sec**.
> Record screen + face (face-cam optional). Use a quiet room.

---

## Before You Hit Record

1. Open the app in the browser — it should show the dashboard with **Demo Mode ON** (purple toggle in the top-right corner).
2. Open `scripts/src/keeper-bot.ts` in your editor, minimized, ready to switch to.
3. Open `SUBMISSION_README.md` in your editor, minimized, ready to switch to.
4. Do a practice run at 1.5× the script pace — the demo auto-advances, so you need to keep up.

---

## THE SCRIPT

---

### ⏱ 0:00 – 0:25 | HOOK — THE PROBLEM

**Show:** The app, just loaded. You see the full dashboard in Demo Mode.

**Say:**
> "Sports prediction platforms have a trust problem. Someone — a server, a company, an oracle — decides who won and controls your money.
> ProofBet removes that person entirely.
> No trusted party. No custodian. Just math — on Solana."

---

### ⏱ 0:25 – 1:00 | THE SOLUTION — ARCHITECTURE OVERVIEW

**Show:** Switch to `SUBMISSION_README.md`. Scroll slowly to the architecture diagram (the ASCII block under "Technical Architecture").

**Say:**
> "Here's how it works. TxLINE is our only data source — it streams live World Cup scores over a real-time feed and signs every result with a cryptographic Merkle proof.
> Our keeper bot listens to that stream. The moment a match finishes, it fetches the proof and calls two instructions on our Solana program:
> First — `validate_stat` — which recomputes the Merkle tree on-chain and panics if even one bit is wrong.
> Then — `resolve_match` — which releases escrowed SOL to winners.
> The contract enforces that `validate_stat` happened first. A compromised keeper cannot fake a result. The program verifies the math."

**Point at:**
```
TxLINE Oracle API → Keeper Bot → CPI: validate_stat → CPI: resolve_match → Solana Program
```

---

### ⏱ 1:00 – 2:15 | LIVE DASHBOARD WALKTHROUGH

**Show:** Switch back to the app. The demo has been running for ~35 seconds now.

**Point at the header:**
> "This is the ProofBet dashboard, live on Solana Devnet. Demo Mode is on — you can see the purple toggle here in the top right. This simulates the full match lifecycle automatically, every 4 seconds."

**Point at the purple banner:**
> "The banner explains the pipeline. Watch the 'Validation Status' badge — that's what we're waiting for."

**Point at the four stat cards:**
> "Six matches total. Two are live right now — highlighted in green."

**Point at the LIVE NOW section:**
> "Manchester City versus Liverpool — currently 2-2 after a late equalizer. Juventus versus AC Milan — still 0-0. Both cards glow green when a match is in play."

**Point at UPCOMING:**
> "Real Madrid versus Barcelona just kicked off [or: is about to kick off]. Arsenal versus Chelsea starts later."

**Point at FINISHED:**
> "Down here, two matches are already settled. Bayern Munich beat PSG 3-2 — notice the 'Home Win' pill and the chain icon: '⛓ Resolved' — that match is confirmed on-chain, SOL already distributed."

---

### ⏱ 2:15 – 3:30 | THE WOW MOMENT — MERKLE PROOF BADGE LIVE

> **Wait for Man City vs Liverpool to show 'Finished'.** This happens about 24 seconds after page load and repeats on loop. If you miss it, let the simulation loop back — it takes about 40 seconds per cycle.

**When the Validation Status badge appears on the Man City card:**

**Say:**
> "There it is. Man City versus Liverpool just finished. Watch the 'Validation Status' badge."

**Point at each step as it lights up (each stage is ~900ms):**

> **Step 1 — 'Fetching Merkle proof'** — purple pulse dot, progress bar segment 1 active.
> "The keeper bot calls `GET /matches/{id}/proof` on the TxLINE oracle API. This returns a Merkle inclusion proof — a chain of SHA-256 hashes anchoring the result to the oracle's published root."

> **Step 2 — 'Verifying root hash'**
> "Before touching the blockchain, we recompute the Merkle root locally. If the math doesn't check out — we abort. Zero wasted compute."

> **Step 3 — 'CPI: validate_stat'**
> "Now we go on-chain. The TxLINE program receives the full proof and recomputes the root itself. If it panics — no payout. This is the trustless core — not even the keeper can lie here."

> **Step 4 — '✓ Trustless settlement verified'** — badge turns green.
> "Done. The Merkle proof is verified on-chain. `resolve_match` now distributes native SOL to the winners."

**After badge clears and '⛓ Resolved' appears:**
> "Resolved. On-chain. No human approved that. The Merkle math did."

---

### ⏱ 3:30 – 4:10 | CODE QUALITY — THE KEEPER BOT

**Show:** Switch to `scripts/src/keeper-bot.ts`. Scroll to the `settleMatch()` function (around line 265).

**Say:**
> "Let me show you the code that drives that animation."

**Scroll slowly so the four comments are visible:**

```typescript
// Step 1 — Fetch Merkle proof     → GET /matches/{id}/proof
// Step 2 — Local verification     → verifyMerkleProofLocally()
// Step 3 — validate_stat CPI      → on-chain proof check
// Step 4 — resolve_match CPI      → native SOL payout
```

> "Four steps. Each one either succeeds or aborts cleanly. The deduplication set here —" *point at `const settling = new Set<string>()`* "— prevents double-resolving the same match even if two SSE events fire."

**Scroll up to `anchorDiscriminator()` (line ~94):**

> "One more thing judges should notice. We don't use the Anchor SDK at all. Discriminators are computed at runtime from SHA-256, and instruction data is Borsh-encoded manually. Zero IDL dependency — this works against any Anchor program version, forever."

---

### ⏱ 4:10 – 4:40 | TXLINE INTEGRATION PROOF

**Show:** Switch to `SUBMISSION_README.md`. Scroll to "TxLINE API Endpoints Used" table.

**Say:**
> "TxLINE is in every layer of this project."

**Read the table slowly:**
> "Authentication via wallet signature. Match data via REST. Live scores via SSE stream. And the critical one — `GET /matches/{id}/proof` — the cryptographic Merkle proof that makes the trustless settlement possible.
> Seven endpoints total. The SSE stream handles both generic `message` events and typed `match_finished` events, so the keeper works regardless of how the server formats the payload."

---

### ⏱ 4:40 – 4:50 | CLOSE

**Show:** Switch back to the app. The simulation is still running — another match may be settling right now.

**Say:**
> "ProofBet is live on Solana Devnet. Public repo on GitHub — link is in the submission.
> Trustless settlement, real TxLINE data, on-chain Merkle proof verification.
> This is what prediction markets should look like."

---

## ✅ Judging Criteria — How We Win Each One

| Criterion | Exactly where we hit it | Video timestamp |
|---|---|---|
| **Core Functionality** — uses live/simulated TxLINE feeds | SSE stream, REST, `/matches/{id}/proof`, all live in `useTxLine.ts` and `keeper-bot.ts` | 0:25, 4:10 |
| **User Experience** — intuitive, compelling for soccer fans | Match cards, score updates, LIVE glow, result pills, ⛓ Resolved chain icon | 1:00–2:15 |
| **Code Quality** — clean, documented, deterministic | 4-step abort-on-fail pipeline, Borsh layout, SHA-256 discriminator, deduplication Set | 3:30–4:10 |
| **Experimental Verification Layer ⭐** — "highly valued by judges" | `validate_stat` CPI with Merkle proof, mirrored on-chain | 2:15–3:30 |
| No P2P credit token transfers | Escrow uses native SOL; credit token is data-auth only — stated in code headers | 0:25 |
| Working build on Devnet | App is live, keeper bot runnable | 4:40 |

---

## 🕐 Exact UI Timeline — What Happens When

Use this to rehearse your timing:

| Elapsed | What you see in the app |
|---|---|
| 0 s | Manchester City 2-1 Liverpool (LIVE), Juventus 0-0 AC Milan (LIVE), Real Madrid vs Barcelona (UPCOMING), Arsenal vs Chelsea (UPCOMING), Bayern Munich 3-2 PSG (⛓ Resolved), Ajax 1-1 PSV (⛓ Resolved) |
| 4 s | Real Madrid vs Barcelona kicks off → LIVE 0-0 |
| 8 s | Real Madrid 1-0 Barcelona |
| 12 s | Man City 2-2 Liverpool |
| 16 s | Real Madrid 1-1 Barcelona |
| 20 s | Juventus 1-0 AC Milan |
| 24 s | ⚡ **Man City FINISHED 2-2 (Draw)** → Validation Status badge appears immediately |
| 24–27 s | Badge animates: Fetching → Verifying → CPI → ✓ Verified |
| 28 s | Man City → ⛓ Resolved. Badge clears. |
| 32 s | ⚡ **Real Madrid FINISHED 2-1 (Home Win)** → second badge cycle |
| 36–39 s | Badge animates for Real Madrid |
| 40 s | Real Madrid → ⛓ Resolved |
| 44 s | Arsenal vs Chelsea kicks off |
| Loop | Simulation repeats from the top |

---

## 📂 Files to Show On Camera (in order)

| Timestamp | File | What to show |
|---|---|---|
| 0:25–1:00 | `SUBMISSION_README.md` | Architecture ASCII diagram |
| 1:00–2:15 | Running app | Header → banner → stats → Live Now → Upcoming → Finished |
| 2:15–3:30 | Running app | Validation Status badge animating on Man City card |
| 3:30–4:10 | `scripts/src/keeper-bot.ts` | `settleMatch()` steps + `anchorDiscriminator()` |
| 4:10–4:40 | `SUBMISSION_README.md` | TxLINE endpoints table |
| 4:40–4:50 | Running app | Active simulation — close shot |
