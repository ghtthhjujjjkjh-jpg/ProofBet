/**
 * keeper-bot.ts — TxLINE Keeper / Auto-Resolver
 *
 * Trustless Settlement Flow (3 CPIs per match):
 *
 *  1. GET /matches/{id}/proof  — fetch cryptographic Merkle proof from TxLINE oracle
 *  2. CPI: validate_stat       — on-chain Merkle verification (trustless core)
 *  3. CPI: resolve_match       — distribute native SOL from escrow to winners
 *
 * Asset Constraint:
 *  The TxLINE credit token is DATA-AUTH only. It MUST NOT be used in P2P transfers.
 *  All escrow and payouts use native SOL via SystemProgram — never the credit token.
 *
 * Usage:
 *   pnpm --filter @workspace/scripts run keeper-bot
 *
 * Prerequisites:
 *   1. Run activate-txline first to populate JWT and API_TOKEN in .env.local
 *   2. Replace BOT_PRIVATE_KEY below with your 64-byte key array
 */

import EventSource from 'eventsource';
import {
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
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ENV_PATH = path.resolve(__dirname, '../../.env.local');

dotenv.config({ path: ENV_PATH });

// ── Configuration ─────────────────────────────────────────────────────────────
const BOT_PRIVATE_KEY: number[] = [
  // Replace with your 64-byte private key array
  // Example: [91, 42, 17, ...]
];

const RPC_URL =
  process.env.NEXT_PUBLIC_SOLANA_RPC_URL ?? 'https://api.devnet.solana.com';
const PROGRAM_ID_STR =
  process.env.NEXT_PUBLIC_TXLINE_PROGRAM_ID ??
  '6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J';
const API_URL =
  process.env.NEXT_PUBLIC_TXLINE_API_URL ??
  'https://txline-dev.txodds.com/api';
const JWT = process.env.NEXT_PUBLIC_TXLINE_GUEST_JWT ?? '';
const API_TOKEN = process.env.NEXT_PUBLIC_TXLINE_API_TOKEN ?? '';

// ── Types ─────────────────────────────────────────────────────────────────────

interface MatchEvent {
  id: string;
  status: 'upcoming' | 'live' | 'finished';
  homeTeam: string;
  awayTeam: string;
  homeScore?: number;
  awayScore?: number;
  /** 1 = home win, 2 = draw, 3 = away win */
  result?: number;
}

/**
 * Merkle proof returned by GET /matches/{id}/proof.
 * Leaf = sha256(matchId + ":" + result).
 * siblings[] are the co-path nodes from leaf to root.
 */
interface MerkleProof {
  matchId: string;
  result: number;
  merkleRoot: string;   // hex-encoded 32-byte root stored in the oracle PDA
  siblings: string[];   // hex-encoded 32-byte sibling hashes (leaf → root order)
  oracleSignature: string;
}

// ── Utilities ─────────────────────────────────────────────────────────────────

/**
 * Compute 8-byte Anchor instruction discriminator.
 * Anchor spec: sha256("global:<instructionName>")[0..8]
 * Avoids needing @coral-xyz/anchor as a dependency.
 */
function anchorDiscriminator(name: string): Buffer {
  return createHash('sha256')
    .update(`global:${name}`)
    .digest()
    .slice(0, 8);
}

/** Encode a string as Anchor/Borsh bytes: u32 LE length prefix + UTF-8 content */
function encodeString(s: string): Buffer {
  const encoded = Buffer.from(s, 'utf-8');
  const len = Buffer.allocUnsafe(4);
  len.writeUInt32LE(encoded.length, 0);
  return Buffer.concat([len, encoded]);
}

/**
 * Locally verify the Merkle proof before spending compute on a CPI.
 * Mirrors the exact computation the on-chain validate_stat instruction performs.
 * Returns true if computed root === oracle root.
 */
function verifyMerkleProofLocally(proof: MerkleProof): boolean {
  // Leaf = sha256(matchId + ":" + result)
  let node = createHash('sha256')
    .update(`${proof.matchId}:${proof.result}`)
    .digest();

  // Walk up the tree; smaller bytes-value goes on the left (canonical ordering)
  for (const siblingHex of proof.siblings) {
    const sibling = Buffer.from(siblingHex, 'hex');
    const [left, right] =
      Buffer.compare(node, sibling) <= 0
        ? [node, sibling]
        : [sibling, node];
    node = createHash('sha256')
      .update(Buffer.concat([left, right]))
      .digest();
  }

  const computedRoot = node.toString('hex');
  const match = computedRoot === proof.merkleRoot;
  if (!match) {
    console.error(
      `   ❌  Merkle root mismatch\n` +
      `       Expected: ${proof.merkleRoot}\n` +
      `       Computed: ${computedRoot}`,
    );
  }
  return match;
}

// ── CPI builders ──────────────────────────────────────────────────────────────

/**
 * CPI: validate_stat
 *
 * Submits the Merkle proof on-chain. The TxLINE program:
 *   1. Loads the oracle PDA (seeds: ["oracle"])
 *   2. Recomputes the Merkle root from (matchId, result, siblings[])
 *   3. Panics with InvalidMerkleProof if roots don't match
 *   4. Emits a ValidateState account keyed to the current slot
 *
 * Instruction data layout (Borsh):
 *   [0..8]       discriminator
 *   [8..]        matchId: String (u32 len prefix + bytes)
 *   [+1]         result: u8
 *   [+32]        merkleRoot: [u8; 32]
 *   [+4 + N*32]  siblings: Vec<[u8; 32]>
 */
async function validateStatCpi(
  connection: Connection,
  keypair: Keypair,
  programId: PublicKey,
  proof: MerkleProof,
): Promise<string> {
  const disc = anchorDiscriminator('validate_stat');
  const merkleRootBytes = Buffer.from(proof.merkleRoot, 'hex');

  const siblingsLenBuf = Buffer.allocUnsafe(4);
  siblingsLenBuf.writeUInt32LE(proof.siblings.length, 0);
  const siblingsBytes = Buffer.concat(
    proof.siblings.map((s) => Buffer.from(s, 'hex')),
  );

  const data = Buffer.concat([
    disc,
    encodeString(proof.matchId),
    Buffer.from([proof.result]),
    merkleRootBytes,
    siblingsLenBuf,
    siblingsBytes,
  ]);

  // Oracle PDA — stores the published Merkle root (seeds: ["oracle"])
  const [oraclePda] = PublicKey.findProgramAddressSync(
    [Buffer.from('oracle')],
    programId,
  );

  const ix = new TransactionInstruction({
    programId,
    keys: [
      { pubkey: keypair.publicKey, isSigner: true, isWritable: false }, // keeper authority
      { pubkey: oraclePda, isSigner: false, isWritable: false },        // oracle PDA (read)
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data,
  });

  const tx = new Transaction().add(ix);
  return sendAndConfirmTransaction(connection, tx, [keypair], {
    commitment: 'confirmed',
  });
}

/**
 * CPI: resolve_match
 *
 * Distributes native SOL (lamports) from the escrow PDA to winning participants.
 * The TxLINE credit token is NOT involved here — it is only used for oracle auth.
 * The on-chain program enforces that validate_stat ran in the same slot before paying out.
 *
 * Instruction data layout (Borsh):
 *   [0..8]  discriminator
 *   [8..]   matchId: String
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

  // Escrow PDA — holds native SOL, never the credit token (seeds: ["escrow", matchId])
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
  return sendAndConfirmTransaction(connection, tx, [keypair], {
    commitment: 'confirmed',
  });
}

// ── Core settlement pipeline ──────────────────────────────────────────────────

/**
 * Full trustless settlement for one finished match.
 *
 * Steps:
 *   1. Fetch Merkle proof from TxLINE oracle API
 *   2. Verify proof locally  (saves gas on a doomed CPI)
 *   3. CPI: validate_stat    (on-chain trustless verification)
 *   4. CPI: resolve_match    (native SOL payout)
 */
async function settleMatch(
  connection: Connection,
  keypair: Keypair,
  programId: PublicKey,
  match: MatchEvent,
): Promise<void> {
  const { id: matchId, result } = match;
  if (result === undefined) return;

  console.log(`\n⚡  Settling match=${matchId} result=${result}`);

  // Step 1 — Fetch Merkle proof
  console.log(`   [1/4] GET /matches/${matchId}/proof`);
  let proof: MerkleProof;
  try {
    const res = await axios.get<MerkleProof>(
      `${API_URL}/matches/${matchId}/proof`,
      {
        headers: { Authorization: `Bearer ${JWT}`, 'X-Api-Token': API_TOKEN },
        timeout: 10_000,
      },
    );
    proof = res.data;
    console.log(`   ✓    root: ${proof.merkleRoot.slice(0, 16)}…`);
  } catch (err: unknown) {
    console.error(`   ❌  Proof fetch failed:`, (err as Error).message);
    return;
  }

  // Step 2 — Local verification (pre-flight)
  console.log(`   [2/4] Verifying Merkle root locally…`);
  if (!verifyMerkleProofLocally(proof)) {
    console.error(`   ❌  Local verification failed — aborting.`);
    return;
  }
  console.log(`   ✓    Root verified`);

  // Step 3 — validate_stat CPI
  console.log(`   [3/4] CPI: validate_stat`);
  try {
    const sig = await validateStatCpi(connection, keypair, programId, proof);
    console.log(`   ✓    ${sig}`);
    console.log(`         https://explorer.solana.com/tx/${sig}?cluster=devnet`);
  } catch (err: unknown) {
    console.error(`   ❌  validate_stat failed:`, (err as Error).message);
    return;
  }

  // Step 4 — resolve_match CPI (native SOL payout)
  console.log(`   [4/4] CPI: resolve_match — distributing SOL…`);
  try {
    const sig = await resolveMatchCpi(connection, keypair, programId, matchId, result);
    console.log(`   ✓    ${sig}`);
    console.log(`         https://explorer.solana.com/tx/${sig}?cluster=devnet`);
    console.log(`\n✅  match=${matchId} settled. SOL distributed to winners.`);
  } catch (err: unknown) {
    console.error(`   ❌  resolve_match failed:`, (err as Error).message);
  }
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  if (BOT_PRIVATE_KEY.length === 0) {
    console.error(
      '❌  BOT_PRIVATE_KEY is empty.\n' +
      '    Edit scripts/src/keeper-bot.ts and add your 64-byte key array.',
    );
    process.exit(1);
  }

  if (!JWT || !API_TOKEN) {
    console.error(
      '❌  JWT and API_TOKEN missing from .env.local.\n' +
      '    Run `pnpm --filter @workspace/scripts run activate-txline` first.',
    );
    process.exit(1);
  }

  const keypair = Keypair.fromSecretKey(Uint8Array.from(BOT_PRIVATE_KEY));
  const connection = new Connection(RPC_URL, 'confirmed');
  const programId = new PublicKey(PROGRAM_ID_STR);

  console.log(`🤖  Keeper Bot`);
  console.log(`    Wallet:  ${keypair.publicKey.toBase58()}`);
  console.log(`    Program: ${PROGRAM_ID_STR}`);
  console.log(`    RPC:     ${RPC_URL}`);
  console.log(`    API:     ${API_URL}`);

  // Deduplicate — prevent double-resolving the same match
  const settling = new Set<string>();

  // SSE stream connection
  const sseUrl = `${API_URL}/matches/stream?jwt=${JWT}&token=${API_TOKEN}`;
  console.log(`\n📡  Connecting to SSE stream…`);

  const es = new EventSource(sseUrl, {
    headers: {
      Authorization: `Bearer ${JWT}`,
      'X-Api-Token': API_TOKEN,
    },
  });

  es.onopen = () => {
    console.log('✅  SSE connected. Listening for match_finished events…\n');
  };

  // Generic message handler (some server versions emit all events as plain "message")
  es.onmessage = async (event: MessageEvent<string>) => {
    let match: MatchEvent;
    try {
      match = JSON.parse(event.data) as MatchEvent;
    } catch {
      return;
    }

    if (match.status === 'finished' && match.result !== undefined && !settling.has(match.id)) {
      settling.add(match.id);
      await settleMatch(connection, keypair, programId, match);
    }
  };

  // Typed match_finished event (preferred — more specific than generic message)
  es.addEventListener('match_finished', async (event: MessageEvent<string>) => {
    let match: MatchEvent;
    try {
      match = JSON.parse(event.data) as MatchEvent;
    } catch {
      return;
    }

    if (match.result !== undefined && !settling.has(match.id)) {
      settling.add(match.id);
      await settleMatch(connection, keypair, programId, match);
    }
  });

  es.onerror = () => {
    console.error('❌  SSE error (will auto-reconnect)');
  };

  // Periodic heartbeat
  const heartbeatInterval = setInterval(async () => {
    try {
      await axios.post(
        `${API_URL}/keeper/heartbeat`,
        { wallet: keypair.publicKey.toBase58() },
        {
          headers: { Authorization: `Bearer ${JWT}`, 'X-Api-Token': API_TOKEN },
          timeout: 5000,
        },
      );
      console.log('💓  Heartbeat');
    } catch {
      // Non-fatal
    }
  }, 30_000);

  // Graceful shutdown
  process.on('SIGINT', () => {
    console.log('\n🛑  Shutting down…');
    clearInterval(heartbeatInterval);
    es.close();
    process.exit(0);
  });

  console.log('🚀  Keeper bot running. Ctrl+C to stop.');
}

main().catch((err: unknown) => {
  console.error('❌  Fatal:', (err as Error).message);
  process.exit(1);
});
