import { createECDH, createPrivateKey, hkdfSync, randomBytes, sign, createCipheriv } from "node:crypto";

// Web push for alerts and the morning brief (issue #35), with node:crypto
// only — no library:
//
//  - the payload is encrypted for the browser's subscription as RFC 8291
//    says (ECDH P-256 + HKDF, "aes128gcm" content coding of RFC 8188, one
//    record);
//  - the request is signed with the server's VAPID key (RFC 8292: an ES256
//    JWT for the push service's origin, with the public key alongside).
//
// The VAPID key pair is made once on your machine (`node scripts/vapid-keys.mjs`)
// and set in .env as VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY (base64url, the
// public key as the uncompressed point, the private key as the raw 32 bytes),
// with VAPID_SUBJECT a mailto: or https: contact the push service may use.
// Without them push is off and the settings say so. Never commit the keys.
//
// Not server-only: unit-tested (the test decrypts what this encrypts).

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export interface PushTarget {
  endpoint: string;
  /** The browser's P-256 public key (base64url, 65 bytes uncompressed). */
  p256dh: string;
  /** The browser's auth secret (base64url, 16 bytes). */
  auth: string;
}

export type PushResult = { ok: true } | { ok: false; gone: boolean; error: string };

const RECORD_SIZE = 4096;
const TTL_SEC = 6 * 60 * 60;
const TIMEOUT_MS = 10_000;

/** The VAPID keys from the environment, or null when push isn't set up. */
export function vapidKeys(env: Record<string, string | undefined> = process.env): VapidKeys | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return null;
  const subject = env.VAPID_SUBJECT?.trim() || "mailto:alerts@tradex.invalid";
  return { publicKey, privateKey, subject };
}

/** A new VAPID key pair (what scripts/vapid-keys.mjs prints). */
export function generateVapidKeys(): { publicKey: string; privateKey: string } {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { publicKey: ecdh.getPublicKey().toString("base64url"), privateKey: ecdh.getPrivateKey().toString("base64url") };
}

/** A push endpoint the server may call: https only. */
export function validEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && Boolean(url.hostname);
  } catch {
    return false;
  }
}

/**
 * Encrypt `payload` for one subscription (RFC 8291, aes128gcm). `salt` and
 * `serverKeys` are for tests; each message normally gets fresh ones.
 */
export function encryptPayload(payload: Buffer, target: Pick<PushTarget, "p256dh" | "auth">, testing: { salt?: Buffer; serverKeys?: ReturnType<typeof createECDH> } = {}): Buffer {
  const uaPublic = Buffer.from(target.p256dh, "base64url");
  const authSecret = Buffer.from(target.auth, "base64url");
  if (uaPublic.length !== 65 || authSecret.length < 16) throw new Error("The push subscription's keys are malformed.");
  const server = testing.serverKeys ?? createECDH("prime256v1");
  if (!testing.serverKeys) server.generateKeys();
  const asPublic = server.getPublicKey();
  const shared = server.computeSecret(uaPublic);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", shared, authSecret, keyInfo, 32));
  const salt = testing.salt ?? randomBytes(16);
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  // One record: the payload, then the last-record delimiter 0x02 (no padding).
  if (payload.length + 1 + 16 > RECORD_SIZE) throw new Error("The push message is too long.");
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([payload, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(16 + 4 + 1);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

/** The VAPID Authorization header for a push endpoint (RFC 8292). */
export function vapidAuthorization(endpoint: string, keys: VapidKeys, now = Date.now()): string {
  const publicKey = Buffer.from(keys.publicKey, "base64url");
  if (publicKey.length !== 65) throw new Error("VAPID_PUBLIC_KEY is malformed (expected 65 bytes, base64url).");
  const key = createPrivateKey({
    key: { kty: "EC", crv: "P-256", d: keys.privateKey, x: publicKey.subarray(1, 33).toString("base64url"), y: publicKey.subarray(33).toString("base64url") },
    format: "jwk",
  });
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 60 * 60, sub: keys.subject })}`;
  const signature = sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return `vapid t=${unsigned}.${signature}, k=${keys.publicKey}`;
}

/** Send one push message. Never throws; `gone` means the subscription is dead and should be deleted. */
export async function sendWebPush(target: PushTarget, message: object, keys: VapidKeys, options: { fetch?: typeof fetch; now?: number } = {}): Promise<PushResult> {
  if (!validEndpoint(target.endpoint)) return { ok: false, gone: true, error: "Not an https push endpoint." };
  let body: Buffer;
  let authorization: string;
  try {
    body = encryptPayload(Buffer.from(JSON.stringify(message)), target);
    authorization = vapidAuthorization(target.endpoint, keys, options.now);
  } catch (error) {
    return { ok: false, gone: false, error: (error as Error).message };
  }
  try {
    const init: RequestInit = {
      method: "POST",
      headers: { Authorization: authorization, "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: String(TTL_SEC), Urgency: "high" },
      body: new Uint8Array(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    };
    const response = await (options.fetch ? options.fetch(target.endpoint, init) : fetch(target.endpoint, init));
    if (response.ok) return { ok: true };
    const gone = response.status === 404 || response.status === 410;
    return { ok: false, gone, error: `The push service answered ${response.status}${gone ? " (subscription expired)" : ""}.` };
  } catch (error) {
    return { ok: false, gone: false, error: `Couldn't reach the push service: ${(error as Error)?.message ?? String(error)}` };
  }
}
