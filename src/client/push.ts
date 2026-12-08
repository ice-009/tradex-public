import type { AlertSettingsDto } from "@/contracts/api";
import { api } from "@/client/api";

// Web push in this browser (issue #35): the service worker (public/sw.js)
// shows the server's alerts and morning brief as system notifications while
// Tradex is closed. Subscribing needs the server's VAPID public key (from the
// alert settings) and a click (the browser asks for permission). Push needs
// https (or localhost); iPhone and iPad need Tradex added to the Home Screen.

const SW_URL = "/sw.js";

/** Push works in this browser at all. */
export function pushSupported(): boolean {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** This browser's current subscription, if any. */
export async function currentPushSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration(SW_URL);
  return (await registration?.pushManager.getSubscription()) ?? null;
}

/** Turn push on in this browser (call from a click). */
export async function enablePush(publicKey: string): Promise<AlertSettingsDto> {
  if (!pushSupported()) throw new Error("This browser can't receive push notifications.");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Notifications are blocked for this site: allow them in the browser's settings.");
  const registration = await navigator.serviceWorker.register(SW_URL, { scope: "/", updateViaCache: "none" });
  await navigator.serviceWorker.ready;
  const subscription = (await registration.pushManager.getSubscription()) ?? (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
  const json = subscription.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  return api.pushSubscribe({ endpoint: json.endpoint ?? subscription.endpoint, keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" } });
}

/** Turn push off in this browser. */
export async function disablePush(): Promise<AlertSettingsDto> {
  const subscription = await currentPushSubscription();
  const endpoint = subscription?.endpoint ?? "";
  await subscription?.unsubscribe().catch(() => false);
  return api.pushUnsubscribe(endpoint);
}
