import type { FiredAlert } from "./evaluate";

// Delivering fired alerts (issue #35): the text sent to Telegram and to web
// push, and how a burst is held down. Pure.
//
//  - Telegram messages use MarkdownV2 (https://core.telegram.org/bots/api#markdownv2-style):
//    every reserved character outside an entity is escaped.
//  - A tick that fires many alerts for one person sends the first few one by
//    one and the rest as one summary, and no chat gets more than
//    RATE_LIMIT.perMinute messages a minute (Telegram's own limit for a chat is
//    about one a second, 20 a minute in groups). Over the limit, the rest of the
//    tick goes as one summary when the window allows, else they are only
//    in the app's history (and the job logs it).

export const RATE_LIMIT = { perMinute: 12, windowMs: 60_000 } as const;
/** Alerts sent one by one per tick per person; the rest go as one summary. */
export const MAX_SEPARATE = 3;

const RESERVED = /[_*[\]()~`>#+\-=|{}.!\\]/g;

/** `text` safe inside a MarkdownV2 message (outside any entity). */
export function escapeMarkdownV2(text: string): string {
  return text.replace(RESERVED, (char) => `\\${char}`);
}

const ICON: Record<FiredAlert["tone"], string> = { above: "🔼", below: "🔽", setup: "🎯", problem: "⚠️" };

/** One alert as a Telegram message (MarkdownV2). */
export function alertTelegramText(alert: FiredAlert): string {
  return `${ICON[alert.tone]} *${escapeMarkdownV2(alert.title)}*\n${escapeMarkdownV2(alert.detail)}`;
}

/** Several alerts as one Telegram message (MarkdownV2). */
export function summaryTelegramText(alerts: readonly FiredAlert[]): string {
  const lines = alerts.slice(0, 20).map((alert) => `• ${escapeMarkdownV2(alert.title)}`);
  const more = alerts.length > 20 ? `\n${escapeMarkdownV2(`… and ${alerts.length - 20} more in Tradex.`)}` : "";
  return `🔔 *${escapeMarkdownV2(`${alerts.length} alerts`)}*\n${lines.join("\n")}${more}`;
}

export interface OutgoingMessage {
  /** The alerts this message carries (their keys, to record delivery). */
  keys: string[];
  /** Telegram text (MarkdownV2). */
  telegram: string;
  /** Web push: title and plain body. */
  push: { title: string; body: string; symbol: string | null };
}

/** Group one person's alerts of one tick into messages: the first `separate` alone, the rest summed up. */
export function groupForDelivery(alerts: readonly FiredAlert[], separate = MAX_SEPARATE): OutgoingMessage[] {
  const single = alerts.slice(0, separate).map((alert) => ({
    keys: [alert.key],
    telegram: alertTelegramText(alert),
    push: { title: alert.title, body: alert.detail, symbol: alert.symbol },
  }));
  const rest = alerts.slice(separate);
  if (!rest.length) return single;
  return [
    ...single,
    {
      keys: rest.map((alert) => alert.key),
      telegram: summaryTelegramText(rest),
      push: { title: `${rest.length} more alerts`, body: rest.map((alert) => alert.title).join("; ").slice(0, 300), symbol: null },
    },
  ];
}

/**
 * Sliding-window rate limit: how many of `wanted` messages may go now, given
 * the times earlier messages to this chat were sent.
 */
export function allowance(sentAt: readonly number[], now: number, wanted: number, limit: { perMinute: number; windowMs: number } = RATE_LIMIT): number {
  const recent = sentAt.filter((at) => now - at < limit.windowMs).length;
  return Math.max(0, Math.min(wanted, limit.perMinute - recent));
}

/**
 * Fit messages into an allowance: as many as allowed, the last one taking
 * every alert that doesn't fit as a summary. Returns what to send and the keys
 * left out (allowance 0).
 */
export function fitToAllowance(messages: readonly OutgoingMessage[], alerts: readonly FiredAlert[], allowed: number): { send: OutgoingMessage[]; dropped: string[] } {
  if (messages.length <= allowed) return { send: [...messages], dropped: [] };
  if (allowed <= 0) return { send: [], dropped: messages.flatMap((message) => message.keys) };
  const keep = messages.slice(0, allowed - 1);
  const keptKeys = new Set(keep.flatMap((message) => message.keys));
  const rest = alerts.filter((alert) => !keptKeys.has(alert.key));
  const summary: OutgoingMessage = {
    keys: rest.map((alert) => alert.key),
    telegram: rest.length === 1 ? alertTelegramText(rest[0]) : summaryTelegramText(rest),
    push: rest.length === 1 ? { title: rest[0].title, body: rest[0].detail, symbol: rest[0].symbol } : { title: `${rest.length} more alerts`, body: rest.map((alert) => alert.title).join("; ").slice(0, 300), symbol: null },
  };
  return { send: [...keep, summary], dropped: [] };
}
