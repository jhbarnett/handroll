#!/usr/bin/env node
// Makes the secrets a Handroll needs. Run, it prints them as `NAME=value` lines:
//   SETUP_SECRET       32 random bytes, base64: what you type once to enrol the first passkey
//   VAPID_PUBLIC_KEY   the Web Push key pair (RFC 8292): the P-256 public key, uncompressed (65 bytes), base64url
//   VAPID_PRIVATE_KEY  its private scalar (32 bytes), base64url
//   SECRETS_KEY        32 random bytes, base64: the AES-256 key that saved connector keys are encrypted under
// Locally:   node scripts/secrets.mjs > .dev.vars
// Deployed:  scripts/deploy.mjs makes the last three for a Worker that lacks them; SETUP_SECRET is yours to choose.
// A new VAPID pair silently ends every existing subscription, and a new SECRETS_KEY makes every saved connector key
// unreadable, so a deployment gets them once.
import { generateKeyPairSync, randomBytes } from 'node:crypto';

/** A fresh set, by name. */
export function secrets() {
  const { d, x, y } = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' });
  const publicKey = Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]);
  return { SETUP_SECRET: randomBytes(32).toString('base64'), VAPID_PUBLIC_KEY: publicKey.toString('base64url'), VAPID_PRIVATE_KEY: d, SECRETS_KEY: randomBytes(32).toString('base64') };
}

if (import.meta.filename === process.argv[1]) for (const [name, value] of Object.entries(secrets())) console.log(`${name}=${value}`);
