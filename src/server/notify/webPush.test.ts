import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { encryptPayload, generateVapidKeys, sendWebPush, validEndpoint, vapidAuthorization, vapidKeys } from "./webPush";

// The browser's side of RFC 8291, to check what the server encrypts.
function decrypt(body: Buffer, uaKeys: ReturnType<typeof createECDH>, auth: Buffer): string {
  const salt = body.subarray(0, 16);
  const idlen = body.readUInt8(20);
  const asPublic = body.subarray(21, 21 + idlen);
  const ciphertext = body.subarray(21 + idlen);
  const shared = uaKeys.computeSecret(asPublic);
  const ikm = Buffer.from(hkdfSync("sha256", shared, auth, Buffer.concat([Buffer.from("WebPush: info\0"), uaKeys.getPublicKey(), asPublic]), 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const decipher = createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(ciphertext.subarray(-16));
  const plain = Buffer.concat([decipher.update(ciphertext.subarray(0, -16)), decipher.final()]);
  expect(plain.at(-1)).toBe(2);
  return plain.subarray(0, -1).toString("utf8");
}

function browser() {
  const keys = createECDH("prime256v1");
  keys.generateKeys();
  const auth = randomBytes(16);
  return { keys, auth, target: { endpoint: "https://push.example.com/send/abc", p256dh: keys.getPublicKey().toString("base64url"), auth: auth.toString("base64url") } };
}

describe("web push", () => {
  it("encrypts a payload the subscription's browser can decrypt (aes128gcm)", () => {
    const { keys, auth, target } = browser();
    const body = encryptPayload(Buffer.from('{"title":"SBIN ↑"}'), target);
    expect(body.readUInt32BE(16)).toBe(4096);
    expect(decrypt(body, keys, auth)).toBe('{"title":"SBIN ↑"}');
  });

  it("signs a VAPID JWT for the endpoint's origin", () => {
    const vapid = { ...generateVapidKeys(), subject: "mailto:me@example.com" };
    const header = vapidAuthorization("https://push.example.com/send/abc", vapid, Date.UTC(2026, 11, 7));
    const match = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header)!;
    expect(match[4]).toBe(vapid.publicKey);
    const claims = JSON.parse(Buffer.from(match[2], "base64url").toString());
    expect(claims).toEqual({ aud: "https://push.example.com", exp: Date.UTC(2026, 11, 7) / 1000 + 12 * 3600, sub: "mailto:me@example.com" });
    const raw = Buffer.from(vapid.publicKey, "base64url");
    const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: raw.subarray(1, 33).toString("base64url"), y: raw.subarray(33).toString("base64url") }, format: "jwk" });
    expect(verify("sha256", Buffer.from(`${match[1]}.${match[2]}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(match[3], "base64url"))).toBe(true);
  });

  it("posts to the push service and reports an expired subscription", async () => {
    const vapid = { ...generateVapidKeys(), subject: "mailto:me@example.com" };
    const { target } = browser();
    const ok = vi.fn(async () => new Response(null, { status: 201 }));
    expect(await sendWebPush(target, { title: "x" }, vapid, { fetch: ok })).toEqual({ ok: true });
    const init = (ok.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.headers).toMatchObject({ "Content-Encoding": "aes128gcm", TTL: expect.any(String) });
    expect(await sendWebPush(target, { title: "x" }, vapid, { fetch: vi.fn(async () => new Response(null, { status: 410 })) })).toMatchObject({ ok: false, gone: true });
    expect(await sendWebPush(target, { title: "x" }, vapid, { fetch: vi.fn(async () => new Response(null, { status: 500 })) })).toMatchObject({ ok: false, gone: false });
    expect(await sendWebPush({ ...target, endpoint: "http://insecure.example.com" }, { title: "x" }, vapid, { fetch: ok })).toMatchObject({ ok: false, gone: true });
  });

  it("reads keys from the environment and only allows https endpoints", () => {
    expect(vapidKeys({})).toBeNull();
    expect(vapidKeys({ VAPID_PUBLIC_KEY: "a", VAPID_PRIVATE_KEY: "b" })).toEqual({ publicKey: "a", privateKey: "b", subject: "mailto:alerts@tradex.invalid" });
    expect(validEndpoint("https://fcm.googleapis.com/fcm/send/x")).toBe(true);
    expect(validEndpoint("http://localhost/x")).toBe(false);
    expect(validEndpoint("nonsense")).toBe(false);
  });
});
