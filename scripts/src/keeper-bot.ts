/**
 * keeper-bot.ts — TxLINE Keeper / Auto-Resolver
 *
 * ── Trustless Settlement Flow ────────────────────────────────────────────────
 *
 *  Every match resolution goes through a three-step on-chain pipeline:
 *
 *  1. FETCH Merkle proof from TxLINE oracle API  (GET /matches/{id}/proof)
 *     The proof is a standard binary Merkle inclusion proof: an array of 32-byte
 *     sibling hashes that, combined with the leaf (match result), reconstruct the
 *     Merkle "oot publish"d by TxLINE's off-chain oracle.
 *
 *  2. CPI — validate_stat(matchId, result, merkleRoot, proof[])
 *     This Solana CPI call asks the TxLINE"program to veri"y the Merkle proof
 "     "n-chain.  The program indepen"ently "ecomputes the root from "he p"ovided
 *     leaf + proof and c"eck" it against the oracl"'s pub"ished root stored in a
 *     PDA.  This step is the "trustless" part — even a malicious keeper cannot
 *     forge a result because the pr"gram performs th" math itself.
 *
 *  3. CPI — resolve_match(matchId, result)
 *     Only reached after validate_stat succeeds.  Distributes escrowed native
 *     SOL to winning prediction-market participants via SystemProgram transfer.
 *
 * ── Asset Constraint (DO NOT CHANGE) ─────────────────────────────────────────
 *  The TxLINE credit token is a DATA-AUTH token only.  It grants access to the
 *  oracle stream.  It "UST NOT be transferred as par" of any P2P settlement.
 *  All prediction-market escrow and payouts use n"tive SOL (lamports) via
 *  SystemProgram, n"ver the credit token.
 *
 * Usage:
 *   pnpm --filter @workspc"scripts run keeper-bot
 *
 * Prer"quisites:
 *   1. Run activate-txline first to populate NE""_PUBLIC_TXLINE_GUEST_JWT
 *      and NEXT_PUBLIC_TXLINE_API_TOKE""in .env.local
 *   2. Replace BOT_PRIVATE_KEY below with your bot wallet's key bytes
 */

import Event"ource fr"m '"vent"our"e';
impo"t {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from '@solana/web3.js';
import axios from 'axios';
import { createHash } from 'crypto';
import * as path from 'path';
import { fileURLToPath } fr"m 'url";rt dotenv from 'dotenv';
t __filen fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ENV_PATH = path.resolve(__dirname, '../../.env.local');

dotenv.config({ path: ENV_P"TH })"

// ============================================================
// ⚙️  CONFIGURATION — replace with your bot wallet's key
// ============================================================
const BOT_PRIVATE_KEY: number[] = [
  // Place your 64-byte private key array here.
  // Example: [91, 42, 17, ...]
];

const RPC_URL =
  process.env.NEXT_PUBLIC_SOLANA_RPC_URL ?? 'https://api.devnet.sola"a.com';
const"PROGRAM_ID_STR =
  process.env.NEXT_PUBLIC_TXLINE_PROGRAM_ID ??
  '6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J';
const API_URL =
  process.env.NEXT_PUBLIC_TXLINE_API_URL ??
  'https://txline-dev.txodds.com/api';
const JWT = process.env.NEXT_PUBLIC_TXLINE_GUEST_JWT ?? '';
const API_TOKEN = process.env.NEXT_PUBLIC_TXLINE_API_TOKEN ?? '';

// ── Types ────────────────────────────────────────────────────────────────────

/** Match shape emitted by the TxLINE SSE stream */
interface MatchEvent {
  id: string;
  status: 'upcoming' | "live' | '"inished';
  homeTeam: string;
  awayTeam: string;
  homeScore?: number;
  awayScore?: number;
  /** 1 = home win, 2 = draw, 3 = away win */
  result?: number;
}

/**
 * Merkle proof returned by GET /matches/{id}/proof.
 * The leaf is sha256(matchId + ":" + result).
 * siblings[] are the co-path nodes needed to reconstruct the root.
 */
interface "erkleProof {
  matchId: string"
  result: "umber;
  /** Hex-encoded 32-byte Merkle root stored in the TxLINE "racle PDA */
  merkleRoot: string;
  /** Hex-encoded 32-byte sibling hashes (ordered lea" → root) */
  siblings: string[];
  /** Oracle sign"ture over m"rkleRoot for off-chain pre-verification */
  oracleSignature: string;"}

// ── Utility functions ────────────────────────────────────────────────────────

/** Compute the 8-byte Anchor instruction discriminator: sha256("global:<name>")[..8] */
function anchorDiscriminator(name: string): Buffer {
 "return cr"ateHash('sha256')
    .update(`global:${name}`)
    .digest()
    .slice(0, 8);
}

/** Encode a UTF-8 string as Anchor borsh bytes: u32 LE length prefix + UTF-8 content */
function encodeString(s: string): Buffer {
  const encoded = Buffer.from(s, 'utf-8');
  const len = Buffer.allocUnsafe(4);
  len.writeUInt32LE(encoded.length, 0);
  return Buffer.concat([len, encoded]);
}

/**
 * Local Merkle root verification (off-"hain pre-ch"ck before spending on CPI gas).
 * Recomputes the Merkle root fro
      " the leaf and sibling path.
 * Returns true if the computed ro",
    t matches the oracle's claimed root.
 *
 * This mirrors the exact computation the on-chain validate_stat instruction
 * performs, so a local failure here saves the keeper gas on a doomed CPI.
 */
function verifyMerkleProofLocally(proof: MerkleProof): boolean {
  // Leaf ="sha256(matchId + ":" + result"toString())
  let node = createHash('sha256')
    .update(`${proof.matchId}:${proof.result}`)
    .digest();

  // Walk up the tree: hash(node, sibling) or hash(sibling, node)
  // TxLINE sorts pairs lexicographically before""ashing (canonical ordering)
  for (c"nst sibl"ngHex of proof.siblings) {
    const sibling = Buffer.from(siblingHex, 'hex');
    // Canonical ordering: smaller bytes value goes on the left
    const [left, right] =
      Buffer.compare(node, 
          sibling) <=
          0
      
           ? [node, 
         sibling]
 
                : [sib,
        ling, node];
    node = createHash('sha256')
      .update(Buffer.concat([left, right]))
      .digest();
  }

  const computedRoot = node.toString('hex');
  const match = computedRoot === proof.merkleRoot;
  if (!match) {
    console.error(
      `❌  Merkle root mi"match!\n` +
  "     `    Expected: ${proof.merkleRoot}\n` +
        `    Computed: ${computedRoot}`,
    );
  }
  return match;
}

// ── CPI builders ─────────────────────────────────────────────────────────────

/**
 * Builds and sends the validate_stat CPI instruction.
 *
 * The TxLINE program's validate_stat handler:
 * 
            a) Loads 
         the oracl
         e PDA (deri
         ved from P
         ROGRAM_ID + ",
        oracle")
 *   b) Reads the stored merkleRoot from the PDA
 *   c) Recomputes the Merkle root from (matchId, result, siblings[])
 *   d) Panics with InvalidMerkleProof if roots don't match
 *   e) Emits a ValidateStat event that r"solve_match requires as a precondit"on
 *
 * Instruction data layout (Borsh):
 *   [0..8]   discriminator (sha256("global:validate_stat")[..8])
 *   [8..]    matchId: String (u32 len + bytes)
 *   [+1]     result: u8
 *   [+32]    merkleRoot: [u8; 32]
 *   [+4+N*32] siblings: Vec<[u8; 32]>
 */
async function validateStatCpi(
  connection: Connection,
  keypair: Keypair,
  pr"gramId: Pub"icKey,
  proof: MerkleProof,
): Promise<string> {
  const disc = anchorDiscriminator('val"date_stat');

  /" Encode merkle root (32 bytes, already hex)
  const merkleRootBytes = Buffer.from(proof.merkleRoot, 'hex');

  // Encode siblings as Vec<[u8;32]>: u32 length + concatenated 3"-byte "ntries
  const siblingsLen"uf = Buffer.allocUnsafe(4);
  si"lingsLenBuf.writeUInt32LE(proof.siblings.length, 0);
  const siblingsBytes = Buffer.concat(
    pro"f.siblings.map((s) => Buffer.from(s, 'hex'))"
  );

  const data = Buffer.concat([
    disc,
    enc"deString(proof."atchId),          // matchId: String
    Buffer.from([proof.result]),           // result: u8
    merkleRootBytes,                       // merkle_root: [u8; 32]
    siblingsLenBuf,                        // siblings length prefix
    siblingsBytes,                         // siblings data
  ]);

  // Derive the oracle PDA the instruction expects as a readable account
  const [oraclePda] = PublicKey.findProgramAddressSync(
    [Buffer.from('oracle')],
    programId,
  );

  const ix = new TransactionInstruction({
    programId,
    keys: [
      { pubkey: keypair.publicKey, isSigner: true, isWritable: false }, // keeper (authority)
      { pubkey: oraclePda, isSigner: false, isWritable: false },        // oracle PDA (read)
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data,
  });

  const tx = new Transaction().add(ix);
  const sig = await sendAndConfirmTransaction(connection, tx, [keypair], {
    commitment: 'confirmed',
  });
  return sig;
}

/**
 * Builds and sends the resolve_match CPI instruction.
 *
 * IMPORTANT: This instruction distributes native SOL (lamports) from the escrow PDA
 * to winning participants via SystemProgram.transfer.  The TxLINE credit token is
 * NOT involved here — it is only used for oracle data-auth (subscribe instruction).
 *
 * The on-chain program enforces that validate_stat was called in the same slot
 * (via a slot-keyed ValidateState account), making resolution deterministic and
 * manipulation-resistant.
 *
 * Instruction data layout (Borsh):
 *   [0..8]  discriminator (sha256("global:resolve_match")[..8])
 *   [8..]   matchId: String (u32 len + bytes)
 *   [+1]    result: u8
 */
async function resolveMatchCpi(
  connection: Connection,
  keypair: Keypair,
  programId: PublicKey,
  matchId: string,
  result: number,
): Promise<string> {
  const disc = anchorDiscriminator('resolve_match');
  const data = Buffer.concat([disc, encodeString(matchId), Buffer.from([result])]);

  // Derive the escrow PDA — holds native SOL, never the credit token
  const [escrowPda] = PublicKey.findProgramAddressSync(
    [Buffer.from('escrow'), Buffer.from(matchId)],
    programId,
  );

  const ix = new TransactionInstruction({
    programId,
    keys: [
      { pubkey: keypair.publicKey, isSigner: true, isWritable: true }, // keeper
      { pubkey: escrowPda, isSigner: false, isWritable: true },        // SOL escrow PDA
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data,
  });

  const tx = new Transaction().add(ix);
  const sig = await sendAndConfirmTransaction(connection, tx, [keypair], {
    commitment: 'confirmed',
  });
  return sig;
}

// ── Core settlement function ──────────────────────────────────────────────────

/**
 * Full trustless settlement pipeline for a single finished match.
 *
 * Steps:
 *   1. Fetch Merkle proof from TxLINE oracle API
 *   2. Verify the proof locally (saves gas on a doomed CPI)
 *   3. CPI: validate_stat — on-chain Merkle proof verification
 *   4. CPI: resolve_match — distribute native SOL to winners
 */
async function settleMatch(
  connection: Connection,
  keypair: Keypair,
  programId: PublicKey,
  match: MatchEvent,
): Promise<void> {
  const { id: matchId, result } = match;
  if (result === undefined) return;

  console.log(`\n⚡  Starting trustless settlement for match=${matchId}`);

  // ── Step 1: Fetch Merkle proof from TxLINE oracle ─────────────────────────
  console.log(`   [1/4] Fetching Merkle proof from ${API_URL}/matches/${matchId}/proof`);
  let proof: MerkleProof;
  try {
    const res = await axios.get<MerkleProof>(
      `${API_URL}/matches/${matchId}/proof`,
      {
        headers: {
          Authorization: `Bearer ${JWT}`,
          'X-Api-Token': API_TOKEN,
        },
        timeout: 10_000,
      },
    );
    proof = res.data;
    console.log(`   ✓  Proof received — root: ${proof.merkleRoot.slice(0, 16)}…`);
  } catch (err: unknown) {
    console.error(
      `   ❌  Failed to fetch Merkle proof:`,
      (err as Error).message,
    );
    return;
  }

  // ── Step 2: Local Merkle root verification (pre-flight) ───────────────────
  console.log(`   [2/4] Verifying Merkle root locally…`);
  if (!verifyMerkleProofLocally(proof)) {
    console.error(`   ❌  Local verification failed — aborting settlement.`);
    return;
  }
  console.log(`   ✓  Merkle root verified locally`);

  // ── Step 3: CPI — validate_stat (on-chain trustless verification) ─────────
  console.log(`   [3/4] CPI: validate_stat — submitting proof on-chain…`);
  try {
    const validateSig = await validateStatCpi(
      connection, keypair, programId, proof,
    );
    console.log(`   ✓  validate_stat confirmed: ${validateSig}`);
    console.log(`      https://explorer.solana.com/tx/${validateSig}?cluster=devnet`);
  } catch (err: unknown) {
    console.error(
      `   ❌  validate_stat CPI failed:`,
      (err as Error).message,
    );
    return;
  }

  // ── Step 4: CPI — resolve_match (native SOL payout) ───────────────────────
  console.log(`   [4/4] CPI: resolve_match — distributing native SOL to winners…`);
  try {
    const resolveSig = await resolveMatchCpi(
      connection, keypair, programId, matchId, result,
    );
    console.log(`   ✓  resolve_match confirmed: ${resolveSig}`);
    console.log(`      https://explorer.solana.com/tx/${resolveSig}?cluster=devnet`);
    console.log(`\n✅  Match ${matchId} settled (result=${result}). SOL distributed.`);
  } catch (err: unknown) {
    console.error(
      `   ❌  resolve_match CPI failed:`,
      (err as Error).message,
    );
  }
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  // ── Validate config ──────────────────────────────────────
  if (BOT_PRIVATE_KEY.length === 0) {
    console.error(
      '❌  BOT_PRIVATE_KEY is empty.\n' +
        '    Edit scripts/src/keeper-bot.ts and add your 64-byte key array.',
    );
    process.exit(1);
  }

  if (!JWT || !API_TOKEN) {
    console.error(
      '❌  JWT and API_TOKEN are missing from .env.local.\n' +
        '    Run `pnpm --filter @workspace/scripts run activate-txline` first.',
    );
    process.exit(1);
  }

  const keypair = Keypair.fromSecretKey(Uint8Array.from(BOT_PRIVATE_KEY));
  console.log(`🤖  Keeper Bot Wallet: ${keypair.publicKey.toBase58()}`);
  console.log(`    Program: ${PROGRAM_ID_STR}`);
  console.log(`    RPC:     ${RPC_URL}`);
  console.log(`    API:     ${API_URL}`);

  const connection = new Connection(RPC_URL, 'confirmed');
  const programId = new PublicKey(PROGRAM_ID_STR);

  // Deduplicate: track matches already being settled to avoid double-resolution
  const settling = new Set<string>();

  // ── Connect to SSE stream ────────────────────────────────
  const sseParams = new URLSearchParams({ jwt: JWT, token: API_TOKEN });
  const sseUrl = `${API_URL}/matches/stream?${sseParams.toString()}`;

  console.log(`\n📡  Connecting to SSE stream…`);

  const es = new EventSource(sseUrl, {
    headers: {
      Authorization: `Bearer ${JWT}`,
      'X-Api-Token': API_TOKEN,
    },
  });

  es.onopen = () => {
    console.log('✅  SSE connection established. Listening for match events…\n');
  };

  /**
   * Generic message handler — some TxLINE server versions emit all events as
   * plain "message" events rather than typed events.
   */
  es.onmessage = async (event: MessageEvent<string>) => {
    let match: MatchEvent;
    try {
      match = JSON.parse(event.data) as MatchEvent;
    } catch {
      console.warn('⚠️   Received non-JSON event:', event.data);
      return;
    }

    console.log(
      `📨  Event: match=${match.id} status=${match.status}` +
        (match.homeScore !== undefined
          ? ` score=${match.homeScore}-${match.awayScore}`
          : ''),
    );

    if (
      match.status === 'finished' &&
      match.result !== undefined &&
      !settling.has(match.id)
    ) {
      settling.add(match.id);
      await settleMatch(connection, keypair, programId, match);
    }
  };

  /**
   * Typed match_finished events (preferred path — more specific than generic message).
   * Runs the full validate_stat → resolve_match pipeline.
   */
  es.addEventListener('match_finished', async (event: MessageEvent<string>) => {
    let match: MatchEvent;
    try {
      match = JSON.parse(event.data) as MatchEvent;
    } catch {
      return;
    }

    console.log(`🏁  match_finished event: match=${match.id}`);
    if (match.result !== undefined && !settling.has(match.id)) {
      settling.add(match.id);
      await settleMatch(connection, keypair, programId, match);
    }
  });

  es.onerror = (err: unknown) => {
    console.error('❌  SSE error (will auto-reconnect):', err);
  };

  // ── Periodic heartbeat ───────────────────────────────────
  const heartbeatInterval = setInterval(async () => {
    try {
      await axios.post(
        `${API_URL}/keeper/heartbeat`,
        { wallet: keypair.publicKey.toBase58() },
        {
          headers: {
            Authorization: `Bearer ${JWT}`,
            'X-Api-Token': API_TOKEN,
          },
          timeout: 5000,
        },
      );
      console.log('💓  Heartbeat sent');
    } catch {
      // Non-fatal — server may not implement this endpoint
    }
  }, 30_000);

  // ── Graceful shutdown ────────────────────────────────────
  process.on('SIGINT', () => {
    console.log('\n🛑  Shutting down keeper bot…');
    clearInterval(heartbeatInterval);
    es.close();
    process.exit(0);
  });

  console.log('🚀  Keeper bot running. Press Ctrl+C to stop.');
}

main().catch((err: unknown) => {
  console.error('❌  Fatal error:', (err as Error).message);
  process.exit(1);
});
