/**
 * keeper-bot.ts
 *
 * Listens to the TxLINE SSE match stream and automatically resolves
 * finished matches on-chain via the TxLINE Solana program.
 *
 * Usage:
 *   pnpm --filter @workspace/scripts run keeper-bot
 *
 * Prerequisites:
 *   1. Run activate-txline first to populate NEXT_PUBLIC_TXLINE_GUEST_JWT
 *      and NEXT_PUBLIC_TXLINE_API_TOKEN in .env.local
 *   2. Replace BOT_PRIVATE_KEY below with your bot wallet's key bytes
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

// ============================================================
// ⚙️  CONFIGURATION — replace with your bot wallet's key
// ============================================================
const BOT_PRIVATE_KEY: number[] = [
  // ضع هنا مصفوفة مفتاح البوت كـ أرقام (64 بايت)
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

/** Match shape emitted by the TxLINE SSE stream */
interface MatchEvent {
  id: string;
  status: 'upcoming' | 'live' | 'finished';
  homeTeam: string;
  awayTeam: string;
  homeScore?: number;
  awayScore?: number;
  result?: number; // 1 = home win, 2 = draw, 3 = away win
}

/** Compute 8-byte Anchor instruction discriminator */
function anchorDiscriminator(name: string): Buffer {
  return createHash('sha256')
    .update(`global:${name}`)
    .digest()
    .slice(0, 8);
}

/** Encode a UTF-8 string as Anchor borsh bytes (u32 length + content) */
function encodeString(s: string): Buffer {
  const encoded = Buffer.from(s, 'utf-8');
  const len = Buffer.allocUnsafe(4);
  len.writeUInt32LE(encoded.length, 0);
  return Buffer.concat([len, encoded]);
}

async function resolveMatch(
  connection: Connection,
  keypair: Keypair,
  programId: PublicKey,
  matchId: string,
  result: number,
): Promise<void> {
  // Equivalent to: program.methods.resolveMatch(matchId, result).rpc()
  const resolveDisc = anchorDiscriminator('resolve_match');
  const resolveData = Buffer.concat([
    resolveDisc,
    encodeString(matchId),
    Buffer.from([result]), // result: u8
  ]);

  const resolveIx = new TransactionInstruction({
    programId,
    keys: [
      { pubkey: keypair.publicKey, isSigner: true, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: resolveData,
  });

  const tx = new Transaction().add(resolveIx);
  const sig = await sendAndConfirmTransaction(connection, tx, [keypair], {
    commitment: 'confirmed',
  });

  console.log(`✅  Resolved match=${matchId} result=${result} | TX: ${sig}`);
  console.log(
    `    Explorer: https://explorer.solana.com/tx/${sig}?cluster=devnet`,
  );
}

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

  const connection = new Connection(RPC_URL, 'confirmed');
  const programId = new PublicKey(PROGRAM_ID_STR);

  // ── Connect to SSE stream ────────────────────────────────
  const sseParams = new URLSearchParams({
    jwt: JWT,
    token: API_TOKEN,
  });
  const sseUrl = `${API_URL}/matches/stream?${sseParams.toString()}`;

  console.log(`📡  Connecting to SSE stream...`);

  const es = new EventSource(sseUrl, {
    headers: {
      Authorization: `Bearer ${JWT}`,
      'X-Api-Token': API_TOKEN,
    },
  });

  es.onopen = () => {
    console.log('✅  SSE connection established. Listening for match events...\n');
  };

  /** Handle generic message events (server may emit as plain "message" events) */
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

    if (match.status === 'finished' && match.result !== undefined) {
      console.log(
        `⚡  match=${match.id} is finished with result=${match.result}. Resolving on-chain...`,
      );
      try {
        await resolveMatch(connection, keypair, programId, match.id, match.result);
      } catch (err: unknown) {
        console.error(
          `❌  Failed to resolve match=${match.id}:`,
          (err as Error).message,
        );
      }
    }
  };

  /** Some servers emit typed events instead of generic "message" */
  es.addEventListener('match_finished', async (event: MessageEvent<string>) => {
    let match: MatchEvent;
    try {
      match = JSON.parse(event.data) as MatchEvent;
    } catch {
      return;
    }

    console.log(`🏁  match_finished event for match=${match.id}`);
    if (match.result !== undefined) {
      try {
        await resolveMatch(connection, keypair, programId, match.id, match.result);
      } catch (err: unknown) {
        console.error(
          `❌  Failed to resolve match=${match.id}:`,
          (err as Error).message,
        );
      }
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
    console.log('\n🛑  Shutting down keeper bot...');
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
