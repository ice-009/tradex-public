import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

// Small secrets the server keeps for a user (the Telegram bot token, issue
// #35), encrypted at rest in the accounts database with AES-256-GCM under a
// key derived (HKDF) from NEXTAUTH_SECRET. A copied dev.db alone doesn't give
// the token away. If NEXTAUTH_SECRET changes, stored tokens can't be read and
// the settings ask for the token again.
//
// Not server-only: unit-tested with an explicit secret.

const VERSION = "v1";

function keyFrom(secret: string): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, "tradex-secret-box", "alert-settings", 32));
}

function serverSecret(): string {
  const secret = process.env.NEXTAUTH_SECRET?.trim();
  if (!secret) throw new Error("NEXTAUTH_SECRET is not set, so secrets can't be stored.");
  return secret;
}

/** Encrypt `plain` ("v1.<iv>.<tag>.<ciphertext>", base64url). */
export function seal(plain: string, secret: string = serverSecret()): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFrom(secret), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

/** Decrypt a sealed value; null when it can't be (another secret, edited, or not sealed). */
export function open(sealed: string, secret: string = serverSecret()): string | null {
  const [version, iv, tag, data] = sealed.split(".");
  if (version !== VERSION || !iv || !tag || data === undefined) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", keyFrom(secret), Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
