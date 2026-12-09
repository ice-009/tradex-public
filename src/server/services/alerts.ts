import "server-only";

import type { AlertCreateRequest, AlertEventDto, AlertRuleDto, AlertSettingsDto, AlertSettingsUpdate, AlertsResponse, PushSubscribeRequest } from "@/contracts/api";
import type { AlertRule, AlertTag, AlertTone } from "@/core/alerts/evaluate";
import { prisma } from "@/server/db/prisma";
import { RequestError } from "@/server/http";
import { TELEGRAM_CHAT, TELEGRAM_TOKEN, maskToken } from "@/server/notify/telegram";
import { open, seal } from "@/server/notify/secretBox";
import { validEndpoint, vapidKeys } from "@/server/notify/webPush";
import { alertsJobStatus } from "./alertsStatus";

// Server-side alerts (issue #35), per signed-in user: the rules (Prisma
// AlertRule), what fired (AlertEvent) and how to deliver it (AlertSettings,
// PushSubscription). The job that checks them is services/alertsJob.ts; the
// rules themselves are src/core/alerts/evaluate.ts.
//
// Private to this install: alerts and briefs go only to the channels the user
// set up here (their own Telegram bot, their own browsers). Nothing is sent to
// anyone else, and the bot token never leaves the server.

const MAX_RULES = 200;
const HISTORY = 100;
const SYMBOL = /^[A-Z0-9&_-]{1,32}$/;
const PRICE_DIRECTIONS = ["above", "below"] as const;
const MOVE_DIRECTIONS = ["up", "down", "either"] as const;
const TAGS = ["entry", "stop", "target"] as const;

export async function userIdFor(email: string): Promise<string> {
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (!user) throw new RequestError("Sign in again: your account wasn't found.", 401);
  return user.id;
}

type RuleRow = Awaited<ReturnType<typeof prisma.alertRule.findFirstOrThrow>>;
type EventRow = Awaited<ReturnType<typeof prisma.alertEvent.findFirstOrThrow>>;

const ruleDto = (row: RuleRow): AlertRuleDto => ({
  id: row.id,
  kind: row.kind === "move" ? "move" : "price",
  symbol: row.symbol,
  level: row.level,
  direction: row.direction as AlertRuleDto["direction"],
  label: row.label,
  tag: (TAGS as readonly string[]).includes(row.tag ?? "") ? (row.tag as AlertTag) : null,
  armedAt: row.armedAt.getTime(),
  triggeredAt: row.triggeredAt?.getTime() ?? null,
  createdAt: row.createdAt.getTime(),
});

/** A stored rule as the evaluator takes it. */
export function ruleFromRow(row: RuleRow): AlertRule {
  const dto = ruleDto(row);
  return dto.kind === "move"
    ? { id: dto.id, kind: "move", symbol: dto.symbol, level: dto.level, direction: dto.direction as "up" | "down" | "either", label: dto.label, tag: null, armedAt: dto.armedAt, triggeredAt: dto.triggeredAt }
    : { id: dto.id, kind: "price", symbol: dto.symbol, level: dto.level, direction: dto.direction as "above" | "below", label: dto.label, tag: dto.tag, armedAt: dto.armedAt, triggeredAt: dto.triggeredAt };
}

const parseDelivery = (text: string | null): Record<string, string> | null => {
  if (!text) return null;
  try {
    return JSON.parse(text) as Record<string, string>;
  } catch {
    return null;
  }
};

const eventDto = (row: EventRow): AlertEventDto => ({
  id: row.id,
  kind: row.kind as AlertEventDto["kind"],
  ruleId: row.ruleId,
  symbol: row.symbol,
  price: row.price,
  title: row.title,
  detail: row.detail,
  tone: row.tone as AlertTone,
  firedAt: row.firedAt.getTime(),
  delivery: parseDelivery(row.delivery),
});

export async function listAlerts(email: string): Promise<AlertsResponse> {
  const userId = await userIdFor(email);
  const [rules, events] = await Promise.all([
    prisma.alertRule.findMany({ where: { userId }, orderBy: { createdAt: "desc" } }),
    prisma.alertEvent.findMany({ where: { userId }, orderBy: { firedAt: "desc" }, take: HISTORY }),
  ]);
  return { rules: rules.map(ruleDto), events: events.map(eventDto), job: alertsJobStatus() };
}

/** Check one create request; throws RequestError with what's wrong. */
export function parseAlert(body: unknown): AlertCreateRequest {
  const input = (body ?? {}) as Partial<AlertCreateRequest>;
  const kind = input.kind === "move" ? "move" : input.kind === "price" ? "price" : null;
  if (!kind) throw new RequestError("An alert is a price level or a % move.");
  const symbol = String(input.symbol ?? "").trim().toUpperCase();
  if (!SYMBOL.test(symbol)) throw new RequestError("That symbol isn't valid.");
  const level = Number(input.level);
  if (!Number.isFinite(level) || level <= 0) throw new RequestError(kind === "move" ? "The move must be a positive %." : "The price must be positive.");
  if (kind === "move" && level > 50) throw new RequestError("A move alert is at most 50%.");
  const directions: readonly string[] = kind === "move" ? MOVE_DIRECTIONS : PRICE_DIRECTIONS;
  const direction = String(input.direction ?? "");
  if (!directions.includes(direction)) throw new RequestError(`Direction must be ${directions.join(", ")}.`);
  const tag = kind === "price" && (TAGS as readonly string[]).includes(String(input.tag ?? "")) ? (input.tag as AlertTag) : null;
  const fallback = kind === "move" ? `${symbol} ${direction === "either" ? "moves" : direction} ${level}%` : `${symbol} ${direction} ${level}`;
  const label = typeof input.label === "string" && input.label.trim() ? input.label.trim().slice(0, 80) : fallback;
  return { kind, symbol, level: Math.round(level * 100) / 100, direction: direction as AlertCreateRequest["direction"], label, tag };
}

/** Create alerts; an armed duplicate (same symbol, kind, level, direction and label) is skipped. Returns the ones made. */
export async function createAlerts(email: string, requests: AlertCreateRequest[]): Promise<AlertRuleDto[]> {
  const userId = await userIdFor(email);
  const existing = await prisma.alertRule.findMany({ where: { userId } });
  if (existing.length + requests.length > MAX_RULES) throw new RequestError(`At most ${MAX_RULES} alerts: delete some first.`);
  const made: AlertRuleDto[] = [];
  for (const request of requests) {
    const duplicate = existing.some(
      (row) => row.symbol === request.symbol && row.kind === request.kind && row.level === request.level && row.direction === request.direction && row.label === request.label && (row.kind === "move" || row.triggeredAt === null),
    );
    if (duplicate) continue;
    const row = await prisma.alertRule.create({ data: { userId, kind: request.kind, symbol: request.symbol, level: request.level, direction: request.direction, label: request.label ?? "", tag: request.tag ?? null } });
    existing.push(row);
    made.push(ruleDto(row));
  }
  return made;
}

async function ownRule(email: string, id: string): Promise<RuleRow> {
  const userId = await userIdFor(email);
  const row = await prisma.alertRule.findFirst({ where: { id, userId } });
  if (!row) throw new RequestError("That alert wasn't found.", 404);
  return row;
}

export async function deleteAlert(email: string, id: string): Promise<void> {
  const row = await ownRule(email, id);
  await prisma.alertRule.delete({ where: { id: row.id } });
}

/** Re-arm a fired price alert; `direction` follows the price now (given by the browser), else stays. */
export async function rearmAlert(email: string, id: string, body: unknown): Promise<AlertRuleDto> {
  const row = await ownRule(email, id);
  const current = Number((body as { currentPrice?: unknown } | null)?.currentPrice);
  const direction = row.kind === "price" && Number.isFinite(current) && current > 0 ? (row.level >= current ? "above" : "below") : row.direction;
  return ruleDto(await prisma.alertRule.update({ where: { id: row.id }, data: { triggeredAt: null, armedAt: new Date(), direction } }));
}

/** Clear the history (fired events, not the brief's) and delete fired one-shot alerts. */
export async function clearFired(email: string): Promise<void> {
  const userId = await userIdFor(email);
  await prisma.$transaction([
    prisma.alertEvent.deleteMany({ where: { userId } }),
    prisma.alertRule.deleteMany({ where: { userId, kind: "price", triggeredAt: { not: null } } }),
  ]);
}

// ------------------------------------------------------------------ settings

type SettingsRow = Awaited<ReturnType<typeof prisma.alertSettings.findFirstOrThrow>>;

export async function settingsRow(userId: string): Promise<SettingsRow> {
  return (await prisma.alertSettings.findUnique({ where: { userId } })) ?? (await prisma.alertSettings.create({ data: { userId } }));
}

/** The stored bot token, decrypted (null when none or unreadable). Server-side only. */
export function telegramToken(row: Pick<SettingsRow, "telegramToken">): string | null {
  return row.telegramToken ? open(row.telegramToken) : null;
}

async function settingsDto(row: SettingsRow): Promise<AlertSettingsDto> {
  const token = telegramToken(row);
  const keys = vapidKeys();
  const devices = await prisma.pushSubscription.count({ where: { userId: row.userId } });
  return {
    telegram: {
      enabled: row.telegramEnabled,
      configured: Boolean(token && row.telegramChatId),
      tokenHint: token ? maskToken(token) : null,
      chatId: row.telegramChatId,
      tokenUnreadable: Boolean(row.telegramToken && !token),
    },
    push: { available: Boolean(keys), publicKey: keys?.publicKey ?? null, enabled: row.pushEnabled, devices },
    flowAlerts: row.flowAlerts,
    planAlerts: row.planAlerts,
    tradeAlerts: row.tradeAlerts,
    brief: row.brief,
  };
}

export async function getAlertSettings(email: string): Promise<AlertSettingsDto> {
  return settingsDto(await settingsRow(await userIdFor(email)));
}

const bool = (value: unknown) => (typeof value === "boolean" ? value : undefined);

export async function updateAlertSettings(email: string, body: unknown): Promise<AlertSettingsDto> {
  const userId = await userIdFor(email);
  const row = await settingsRow(userId);
  const input = (body ?? {}) as AlertSettingsUpdate;
  const data: Partial<SettingsRow> = {};
  if (typeof input.telegramToken === "string") {
    const token = input.telegramToken.trim();
    if (token && !TELEGRAM_TOKEN.test(token)) throw new RequestError("That doesn't look like a bot token (it should be like 123456789:AA…, from @BotFather).");
    data.telegramToken = token ? seal(token) : null;
    if (!token) data.telegramEnabled = false;
  }
  if (typeof input.telegramChatId === "string") {
    const chat = input.telegramChatId.trim();
    if (chat && !TELEGRAM_CHAT.test(chat)) throw new RequestError("That doesn't look like a chat id (digits, negative for a group, or @channelname).");
    data.telegramChatId = chat || null;
  }
  for (const key of ["telegramEnabled", "pushEnabled", "flowAlerts", "planAlerts", "tradeAlerts", "brief"] as const) {
    const value = bool(input[key]);
    if (value !== undefined) data[key] = value;
  }
  if (data.telegramEnabled) {
    const token = data.telegramToken !== undefined ? data.telegramToken : row.telegramToken;
    const chat = data.telegramChatId !== undefined ? data.telegramChatId : row.telegramChatId;
    if (!token || !chat) throw new RequestError("Enter the bot token and chat id first.");
  }
  if (data.pushEnabled && !vapidKeys()) throw new RequestError("Web push isn't set up on this server (VAPID keys in .env).");
  if (Array.isArray(input.watchlist)) {
    const symbols = [...new Set(input.watchlist.map((symbol) => String(symbol).trim().toUpperCase()).filter((symbol) => SYMBOL.test(symbol)))].slice(0, 500);
    data.watchlist = JSON.stringify(symbols);
  }
  return settingsDto(await prisma.alertSettings.update({ where: { userId }, data }));
}

// ------------------------------------------------------------------ web push subscriptions

export async function addPushSubscription(email: string, body: unknown): Promise<AlertSettingsDto> {
  const userId = await userIdFor(email);
  if (!vapidKeys()) throw new RequestError("Web push isn't set up on this server (VAPID keys in .env).");
  const input = (body ?? {}) as Partial<PushSubscribeRequest>;
  const endpoint = String(input.endpoint ?? "");
  const p256dh = String(input.keys?.p256dh ?? "");
  const auth = String(input.keys?.auth ?? "");
  if (!validEndpoint(endpoint) || endpoint.length > 1000) throw new RequestError("That push subscription isn't valid.");
  if (Buffer.from(p256dh, "base64url").length !== 65 || Buffer.from(auth, "base64url").length < 16) throw new RequestError("That push subscription's keys aren't valid.");
  await prisma.pushSubscription.upsert({ where: { endpoint }, create: { userId, endpoint, p256dh, auth }, update: { userId, p256dh, auth } });
  await settingsRow(userId);
  return settingsDto(await prisma.alertSettings.update({ where: { userId }, data: { pushEnabled: true } }));
}

export async function removePushSubscription(email: string, body: unknown): Promise<AlertSettingsDto> {
  const userId = await userIdFor(email);
  const endpoint = String((body as { endpoint?: unknown } | null)?.endpoint ?? "");
  if (endpoint) await prisma.pushSubscription.deleteMany({ where: { userId, endpoint } });
  const left = await prisma.pushSubscription.count({ where: { userId } });
  await settingsRow(userId);
  return settingsDto(left ? await settingsRow(userId) : await prisma.alertSettings.update({ where: { userId }, data: { pushEnabled: false } }));
}
