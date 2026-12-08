import "server-only";

import type { AlertTestResponse } from "@/contracts/api";
import { allowance, escapeMarkdownV2, fitToAllowance, groupForDelivery, type OutgoingMessage } from "@/core/alerts/delivery";
import type { FiredAlert } from "@/core/alerts/evaluate";
import { prisma } from "@/server/db/prisma";
import { log } from "@/server/log";
import { sendTelegram } from "@/server/notify/telegram";
import { sendWebPush, vapidKeys } from "@/server/notify/webPush";
import { settingsRow, telegramToken, userIdFor } from "./alerts";

// Sends fired alerts and the brief to a user's own channels (issue #35):
// their Telegram bot (opt-in) and the browsers that turned web push on.
// A burst is grouped and rate-limited per user (src/core/alerts/delivery.ts).
// What happened per channel is stored on each event ("sent", "off", or why it
// failed) and shown in the alert history; failures are logged without the
// token or the chat id.

type Status = Record<string, string>;

const globalForDelivery = globalThis as unknown as { alertSentAt?: Map<string, number[]> };
/** When messages went to each user's Telegram chat (for the rate limit). */
const sentAt = (globalForDelivery.alertSentAt ??= new Map<string, number[]>());

interface Channels {
  telegram: { token: string; chatId: string } | null;
  push: Array<{ id: string; endpoint: string; p256dh: string; auth: string }>;
}

async function channels(userId: string): Promise<{ channels: Channels; off: Status }> {
  const row = await settingsRow(userId);
  const token = row.telegramEnabled ? telegramToken(row) : null;
  const telegram = token && row.telegramChatId ? { token, chatId: row.telegramChatId } : null;
  const push = row.pushEnabled && vapidKeys() ? await prisma.pushSubscription.findMany({ where: { userId } }) : [];
  const off: Status = {};
  if (!telegram) off.telegram = row.telegramEnabled && row.telegramToken && !token ? "token unreadable: enter it again" : "off";
  if (!push.length) off.push = "off";
  return { channels: { telegram, push }, off };
}

/** Whether the user has any channel on (the scheduled brief goes only to those who do). */
export async function hasChannel(userId: string): Promise<boolean> {
  const { channels: found } = await channels(userId);
  return Boolean(found.telegram || found.push.length);
}

async function pushAll(userId: string, subscriptions: Channels["push"], message: { title: string; body: string; url: string; tag: string }): Promise<string> {
  const keys = vapidKeys();
  if (!keys || !subscriptions.length) return "off";
  let sent = 0;
  const errors: string[] = [];
  for (const subscription of subscriptions) {
    const result = await sendWebPush(subscription, message, keys);
    if (result.ok) sent += 1;
    else {
      errors.push(result.error);
      if (result.gone) await prisma.pushSubscription.delete({ where: { id: subscription.id } }).catch(() => undefined);
    }
  }
  if (errors.length) log.warn("Alerts: web push failed", { userId, failed: errors.length, sent, error: errors[0] });
  return sent ? (errors.length ? `sent to ${sent} of ${subscriptions.length}` : "sent") : `failed: ${errors[0]}`;
}

async function telegramSend(userId: string, telegram: NonNullable<Channels["telegram"]>, text: string): Promise<string> {
  const result = await sendTelegram(telegram.token, telegram.chatId, text);
  if (result.ok) {
    const list = sentAt.get(userId) ?? [];
    list.push(Date.now());
    sentAt.set(userId, list.slice(-50));
    return "sent";
  }
  log.warn("Alerts: Telegram failed", { userId, kind: result.kind, error: result.error });
  return `failed: ${result.error}`;
}

/** Deliver one tick's alerts for one user. Returns each alert key's status per channel. */
export async function deliverAlerts(userId: string, alerts: readonly FiredAlert[], now = Date.now()): Promise<Map<string, Status>> {
  const statuses = new Map<string, Status>();
  if (!alerts.length) return statuses;
  const { channels: found, off } = await channels(userId);
  for (const alert of alerts) statuses.set(alert.key, { ...off });
  if (!found.telegram && !found.push.length) return statuses;

  const grouped = groupForDelivery(alerts);
  const allowed = allowance(sentAt.get(userId) ?? [], now, grouped.length);
  const { send, dropped } = fitToAllowance(grouped, alerts, allowed);
  for (const key of dropped) statuses.set(key, { ...statuses.get(key), ...(found.telegram ? { telegram: "skipped: rate limit" } : {}), ...(found.push.length ? { push: "skipped: rate limit" } : {}) });
  if (dropped.length) log.warn("Alerts: rate limit reached, alerts kept in the app only", { userId, alerts: dropped.length });

  for (const message of send) {
    const status: Status = {};
    if (found.telegram) status.telegram = await telegramSend(userId, found.telegram, message.telegram);
    if (found.push.length) status.push = await pushAll(userId, found.push, pushMessage(message));
    for (const key of message.keys) statuses.set(key, { ...statuses.get(key), ...status });
  }
  return statuses;
}

const pushMessage = (message: OutgoingMessage) => ({
  title: message.push.title,
  body: message.push.body,
  url: message.push.symbol ? `/?symbol=${encodeURIComponent(message.push.symbol)}` : "/",
  tag: message.keys[0] ?? "tradex-alert",
});

/** Deliver the morning brief. */
export async function deliverBrief(userId: string, telegramText: string, push: { title: string; body: string }): Promise<Status> {
  const { channels: found, off } = await channels(userId);
  const status: Status = { ...off };
  if (found.telegram) status.telegram = await telegramSend(userId, found.telegram, telegramText);
  if (found.push.length) status.push = await pushAll(userId, found.push, { ...push, url: "/brief", tag: "tradex-brief" });
  return status;
}

/** "Send test message": one message to each channel that is set up (Telegram even if not switched on yet). */
export async function sendTestMessage(email: string, channel: "telegram" | "push" | "all" = "all"): Promise<AlertTestResponse> {
  const userId = await userIdFor(email);
  const row = await settingsRow(userId);
  const results: Record<string, string> = {};
  if (channel !== "push") {
    const token = telegramToken(row);
    if (!token || !row.telegramChatId) results.telegram = row.telegramToken && !token ? "The stored token can't be read: enter it again." : "Enter the bot token and chat id first.";
    else {
      const text = `✅ *${escapeMarkdownV2("Tradex test message")}*\n${escapeMarkdownV2("Alerts and the 08:45 brief from your Tradex will come here. Only you get them.")}`;
      const result = await sendTelegram(token, row.telegramChatId, text);
      results.telegram = result.ok ? "sent" : result.error;
      if (!result.ok) log.info("Alerts: Telegram test failed", { userId, kind: result.kind });
    }
  }
  if (channel !== "telegram") {
    const subscriptions = await prisma.pushSubscription.findMany({ where: { userId } });
    results.push = !vapidKeys() ? "Web push isn't set up on this server." : !subscriptions.length ? "No browser has turned push on." : await pushAll(userId, subscriptions, { title: "Tradex test notification", body: "Alerts from your Tradex will appear like this.", url: "/", tag: "tradex-test" });
  }
  return { ok: Object.values(results).some((value) => value === "sent" || value.startsWith("sent")), results };
}
