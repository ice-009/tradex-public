#!/usr/bin/env node
// `node scripts/vapid-keys.mjs`: makes a VAPID key pair for web push (issue #35)
// on this machine and prints the .env lines. The private key never leaves your
// machine unless you copy it: keep it in .env, never commit it. Making a new
// pair later means every browser has to turn push on again.
// Same format as src/server/notify/webPush.ts generateVapidKeys(): base64url,
// the public key as the uncompressed P-256 point, the private key as 32 raw bytes.

import { createECDH } from "node:crypto";

const ecdh = createECDH("prime256v1");
ecdh.generateKeys();
console.log("# Web push (Tradex alerts). Keep these in .env; never commit them.");
console.log(`VAPID_PUBLIC_KEY=${ecdh.getPublicKey().toString("base64url")}`);
console.log(`VAPID_PRIVATE_KEY=${ecdh.getPrivateKey().toString("base64url")}`);
console.log("VAPID_SUBJECT=mailto:you@example.com");
