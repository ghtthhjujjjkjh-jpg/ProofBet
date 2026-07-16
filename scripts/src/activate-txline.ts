/**
 * activate-txline.ts
 *
 * Performs the full TxLINE activation sequence:
 *  1. Subscribes on-chain via the TxLINE Solana program (subscribe instruction, tier=1 duration=4)
 *  2. Authenticates with the TxLINE REST API using a signed wallet message
 *  3. Writes the returned JWT + API_TOKEN back into .env.local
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
  // ضع هنا مصفوفة المفتاح الخاص بك كـ أرقام (64 بايت)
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

/** Compute the 8-byte Anchor instruction discriminator for a given instruction name */
function anchorDiscriminator(name: string): Buffer {
  return createHash('sha256')
    .update(`global:${name}`)
    .digest()
    .slice(0, 8);
}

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

  const connection = new Connection(RPC_URL, 'confirmed');
  const programId = new PublicKey(PROGRAM_ID_STR);

  // ── Step 1: Subscribe on-chain ───────────────────────────
  // Equivalent to: program.methods.subscribe(1, 4).rpc()
  // Anchor discriminator for the "subscribe" instruction
  console.log('\n📡  Building subscribe instruction (tier=1, duration=4)...');

  const subscribeDisc = anchorDiscriminator('subscribe');
  // Encode args as little-endian u8: tier=1, duration=4
  const subscribeData = Buffer.concat([
    subscribeDisc,
    Buffer.from([1, 4]), // tier: u8, duration: u8
  ]);

  const subscribeIx = new TransactionInstruction({
    programId,
    keys: [
      { pubkey: keypair.publicKey, isSigner: true, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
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
    console.warn(
      '⚠️   Subscribe TX failed (may already be subscribed):',
      (err as Error).message,
    );
  }

  // ── Step 2: Authenticate with TxLINE API ────────────────
  console.log('\n🔐  Authenticating with TxLINE API...');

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

    jwt = authRes.data.jwt ?? authRes.data.token ?? '';
    apiToken =
      authRes.data.apiToken ?? authRes.data.api_token ?? '';

    console.log(`\n✅  JWT:        ${jwt}`);
    console.log(`✅  API_TOKEN:  ${apiToken}`);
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
      '\n💡  Hint: Ensure NEXT_PUBLIC_TXLINE_API_URL is correct and the server is reachable.',
    );
    process.exit(1);
  }

  // ── Step 3: Persist credentials to .env.local ───────────
  let envContent = fs.readFileSync(ENV_PATH, 'utf-8');

  if (envContent.match(/^NEXT_PUBLIC_TXLINE_GUEST_JWT=/m)) {
    envContent = envContent.replace(
      /^NEXT_PUBLIC_TXLINE_GUEST_JWT=.*/m,
      `NEXT_PUBLIC_TXLINE_GUEST_JWT=${jwt}`,
    );
  } else {
    envContent += `\nNEXT_PUBLIC_TXLINE_GUEST_JWT=${jwt}`;
  }

  if (envContent.match(/^NEXT_PUBLIC_TXLINE_API_TOKEN=/m)) {
    envContent = envContent.replace(
      /^NEXT_PUBLIC_TXLINE_API_TOKEN=.*/m,
      `NEXT_PUBLIC_TXLINE_API_TOKEN=${apiToken}`,
    );
  } else {
    envContent += `\nNEXT_PUBLIC_TXLINE_API_TOKEN=${apiToken}`;
  }

  fs.writeFileSync(ENV_PATH, envContent);
  console.log('\n✅  Credentials saved to .env.local');
  console.log('🚀  Activation complete! Restart your dev server to pick up the new env vars.');
}

main().catch((err: unknown) => {
  console.error('❌  Fatal error:', (err as Error).message);
  process.exit(1);
});
