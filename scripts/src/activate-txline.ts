/**
 * activate-txline.ts — TxLINE On-Chain Subscription + API Auth
 *
 * ── What this script does ────────────────────────────────────────────────────
 *
 *  1. SUBSCRIBE on-chain (CPI: subscribe)
 *     Sends the Anchor `subscribe(tier=1, duration=4)` instruction to the TxLINE
 *     Solana program.  This mints the TxLINE credit token into your wallet's ATA
 *     and registers your subscription in a PDA.
 *
 *     ⚠️  IMPORTANT — Credit Token Usage Constraint:
 *     The TxLINE credit token is a DATA-AUTH token.  It proves you have an active
 *     oracle subscription.  It MUST NOT be transferred to other wallets or used as
 *     collateral/payment in P2P trades.  All prediction-market escrow is held in
 *     native SOL via SystemProgram.  Violating this constraint would break the
 *     oracle's incentive model.
 *
 *  2. AUTHENTICATE with TxLINE REST API
 *     Signs a timestamp-scoped message with your wallet's Ed25519 key and calls
 *     POST /auth/wallet.  The server verifies the signature against the on-chain
 *     subscription PDA and returns a short-lived JWT + API token.
 *
 *  3. PERSIST credentials to .env.local
 *     Writes NEXT_PUBLIC_TXLINE_GUEST_JWT and NEXT_PUBLIC_TXLINE_API_TOKEN so the
 *     frontend hook (useTxLine.ts) and keeper-bot pick them up automatically.
 *
 * Usage:
 *   pnpm --filter @workspace/scripts run activate-txline
 *
 * Before running, replace WALLET_PRIVATE_KEY below with your actual key bytes.
 */

import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from '@solana/web3.js';
import nacl from 'tweetnacl';
import axios from 'axios';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ENV_PATH = path.resolve(__dirname, '../../.env.local');

dotenv.config({ path: ENV_PATH });

// ============================================================
// ⚙️  CONFIGURATION — replace with your actual private key
// ============================================================
const WALLET_PRIVATE_KEY: number[] = [
  // Place your 64-byte private key array here.
  // Example: [34, 186, 24, 19, 201, ...]
];

const RPC_URL =
  process.env.NEXT_PUBLIC_SOLANA_RPC_URL ?? 'https://api.devnet.solana.com';
const PROGRAM_ID_STR =
  process.env.NEXT_PUBLIC_TXLINE_PROGRAM_ID ??
  '6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J';
const API_URL =
  process.env.NEXT_PUBLIC_TXLINE_API_URL ??
  'https://txline-dev.txodds.com/api';

// ── Utility ──────────────────────────────────────────────────────────────────

/**
 * Compute the 8-byte Anchor instruction discriminator.
 * Anchor derives discriminators as: sha256("global:<instructionName>")[0..8]
 * This avoids the @coral-xyz/anchor dependency while staying 100% compatible.
 */
function anchorDiscriminator(name: string): Buffer {
  return createHash('sha256')
    .update(`global:${name}`)
    .digest()
    .slice(0, 8);
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  // ── Validate config ──────────────────────────────────────
  if (WALLET_PRIVATE_KEY.length === 0) {
    console.error(
      '❌  WALLET_PRIVATE_KEY is empty.\n' +
        '    Edit scripts/src/activate-txline.ts and add your 64-byte key array.',
    );
    process.exit(1);
  }

  const keypair = Keypair.fromSecretKey(Uint8Array.from(WALLET_PRIVATE_KEY));
  console.log(`🔑  Wallet: ${keypair.publicKey.toBase58()}`);
  console.log(`    Program: ${PROGRAM_ID_STR}`);
  console.log(`    RPC:     ${RPC_URL}`);
  console.log(`    API:     ${API_URL}`);

  const connection = new Connection(RPC_URL, 'confirmed');
  const programId = new PublicKey(PROGRAM_ID_STR);

  // ── Step 1: Subscribe on-chain ───────────────────────────────────────────
  //
  // CPI: subscribe(tier: u8, duration: u8)
  //   - tier=1: Standard oracle subscription
  //   - duration=4: 4-epoch subscription (≈ 4 × 2 days on devnet)
  //
  // The program mints TxLINE credit tokens to your ATA as proof of subscription.
  // These tokens are DATA-AUTH ONLY — they unlock oracle API access.
  // They are NEVER transferred as payment in our prediction market.
  //
  console.log('\n📡  Step 1/3 — Subscribing on-chain (tier=1, duration=4)…');

  const subscribeDisc = anchorDiscriminator('subscribe');
  // Args encoded as little-endian u8 values (Borsh primitive encoding)
  const subscribeData = Buffer.concat([
    subscribeDisc,
    Buffer.from([1, 4]), // tier: u8 = 1, duration: u8 = 4
  ]);

  const subscribeIx = new TransactionInstruction({
    programId,
    keys: [
      { pubkey: keypair.publicKey, isSigner: true, isWritable: true },   // subscriber wallet
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false }, // for lamport rent
    ],
    data: subscribeData,
  });

  try {
    const tx = new Transaction().add(subscribeIx);
    const sig = await sendAndConfirmTransaction(connection, tx, [keypair], {
      commitment: 'confirmed',
    });
    console.log(`✅  Subscription TX confirmed: ${sig}`);
    console.log(
      `    Explorer: https://explorer.solana.com/tx/${sig}?cluster=devnet`,
    );
  } catch (err: unknown) {
    // This is non-fatal — the wallet may already have an active subscription
    console.warn(
      '⚠️   Subscribe TX failed (wallet may already be subscribed):',
      (err as Error).message,
    );
  }

  // ── Step 2: Authenticate with TxLINE API ─────────────────────────────────
  //
  // Sign a timestamped message to prove wallet ownership without sharing the
  // private key.  The server verifies the Ed25519 signature and checks that the
  // public key has an active on-chain subscription before issuing tokens.
  //
  console.log('\n🔐  Step 2/3 — Authenticating with TxLINE REST API…');

  const timestamp = Date.now();
  const message = `TxLINE Auth:${keypair.publicKey.toBase58()}:${timestamp}`;
  const msgBytes = Buffer.from(message, 'utf-8');
  const signature = nacl.sign.detached(msgBytes, keypair.secretKey);
  const sigBase64 = Buffer.from(signature).toString('base64');

  let jwt = '';
  let apiToken = '';

  try {
    const authRes = await axios.post<{
      jwt?: string;
      token?: string;
      apiToken?: string;
      api_token?: string;
    }>(`${API_URL}/auth/wallet`, {
      wallet: keypair.publicKey.toBase58(),
      message,
      signature: sigBase64,
      timestamp,
    });

    // Normalise across server versions that use different key names
    jwt = authRes.data.jwt ?? authRes.data.token ?? '';
    apiToken = authRes.data.apiToken ?? authRes.data.api_token ?? '';

    console.log(`✅  JWT received:       ${jwt.slice(0, 40)}…`);
    console.log(`✅  API token received: ${apiToken.slice(0, 20)}…`);
  } catch (err: unknown) {
    if (axios.isAxiosError(err)) {
      console.error(
        `❌  Auth request failed [${err.response?.status ?? 'network error'}]:`,
        err.response?.data ?? err.message,
      );
    } else {
      console.error('❌  Auth error:', (err as Error).message);
    }
    console.log(
      '\n💡  Ensure NEXT_PUBLIC_TXLINE_API_URL is correct and the server is reachable.',
    );
    process.exit(1);
  }

  // ── Step 3: Persist credentials to .env.local ─────────────────────────────
  console.log('\n💾  Step 3/3 — Writing credentials to .env.local…');

  let envContent = fs.readFileSync(ENV_PATH, 'utf-8');

  const setVar = (key: string, value: string): void => {
    const pattern = new RegExp(`^${key}=.*`, 'm');
    if (envContent.match(pattern)) {
      envContent = envContent.replace(pattern, `${key}=${value}`);
    } else {
      envContent += `\n${key}=${value}`;
    }
  };

  setVar('NEXT_PUBLIC_TXLINE_GUEST_JWT', jwt);
  setVar('NEXT_PUBLIC_TXLINE_API_TOKEN', apiToken);

  fs.writeFileSync(ENV_PATH, envContent);

  console.log('✅  Credentials saved to .env.local');
  console.log(
    '\n🚀  Activation complete!\n' +
      '    Next steps:\n' +
      '    1. Restart the dev server: the Vite build will pick up the new env vars\n' +
      '    2. Start the keeper bot: pnpm --filter @workspace/scripts run keeper-bot\n',
  );
}

main().catch((err: unknown) => {
  console.error('❌  Fatal error:', (err as Error).message);
  process.exit(1);
});
