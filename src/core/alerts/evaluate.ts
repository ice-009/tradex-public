import { formatPrice } from "@/core/format";
import { istParts } from "@/core/market/session";

// Server-side alerts (issue #35): which alerts fire on a set of quotes. Pure —
// the job in src/server/services/alertsJob.ts reads the rules, open trades and
// today's sealed plan from storage, the quotes from the Market Data Hub, and
// stores what this returns.
//
//   price        a level, crossed in the direction it was set (above: ≥, below: ≤).
//                One shot: it fires once, then waits to be re-armed.
//   move         a % move from the previous close (up, down or either way).
//                Stays armed and fires at most once a session.
//   plan-entry   a buy-stop idea of today's sealed plan (issue #33) trading at
//                or above its entry. Once per idea and day.
//   trade-stop   an open trade from the journal at or below its stop. Once per
//                trade and stop level (moving the stop arms it again).
//   trade-target an open trade at or above its target. Once per trade and target.
//
// De-duplication: every firing has a key that names the trigger (the rule and
// when it was armed, the day, the trade and level). Keys already fired are
// passed in and skipped, and the database holds them unique per user, so a
// second tick, a restart or a second server can't send one trigger twice.
// Delayed quotes (the hub's stored last price, not a live one) never fire.

export type AlertKind = "flow" | "price" | "move" | "plan-entry" | "trade-stop" | "trade-target";
export type PriceDirection = "above" | "below";
export type MoveDirection = "up" | "down" | "either";

/** What a price alert was made for: a plain level, or one of a plan's levels ("Alerts" on a setup). */
export type AlertTag = "entry" | "stop" | "target" | null;

export interface PriceRule {
  id: string;
  kind: "price";
  symbol: string;
  level: number;
  direction: PriceDirection;
  label: string;
  tag: AlertTag;
  /** When it was created or last re-armed (epoch ms): part of the key, so a re-armed rule can fire again. */
  armedAt: number;
  /** Set once it fired, until re-armed. */
  triggeredAt: number | null;
}

export interface MoveRule {
  id: string;
  kind: "move";
  symbol: string;
  /** % from the previous close (positive). */
  level: number;
  direction: MoveDirection;
  label: string;
  tag: null;
  armedAt: number;
  /** The last time it fired (it stays armed; at most once a session). */
  triggeredAt: number | null;
}

export type AlertRule = PriceRule | MoveRule;

/** A buy-stop idea of today's sealed plan. */
export interface WatchedIdea {
  /** The trading day the plan is for (day key). */
  day: number;
  symbol: string;
  screenId: string;
  /** The screen's name, for the message. */
  screenName: string;
  entry: number;
  stop: number;
}

/** An open trade from the journal (long, or short when logged from a Flow setup). */
export interface WatchedTrade {
  id: string;
  symbol: string;
  entryPrice: number;
  stop: number;
  target: number | null;
  /** "short" mirrors the stop and target checks; anything else is long. */
  side?: string | null;
}

export interface AlertQuote {
  symbol: string;
  ltp: number;
  prevClose: number;
  /** The hub's stored price, not a live one: never fires anything. */
  delayed?: boolean;
}

export type AlertTone = "above" | "below" | "setup" | "problem";

export interface FiredAlert {
  /** Names the trigger; one alert fires once per key. */
  key: string;
  kind: AlertKind;
  /** The user's rule, or null for plan and trade alerts. */
  ruleId: string | null;
  symbol: string;
  /** The price that fired it. */
  price: number;
  title: string;
  detail: string;
  tone: AlertTone;
}

export interface EvaluateInput {
  rules: readonly AlertRule[];
  ideas?: readonly WatchedIdea[];
  trades?: readonly WatchedTrade[];
  quotes: readonly AlertQuote[];
  now: number;
  /** Keys fired before (from storage): skipped. */
  fired?: ReadonlySet<string>;
}

const pct = (value: number) => `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;

/** % change from the previous close, or null without one. */
export function movePct(quote: Pick<AlertQuote, "ltp" | "prevClose">): number | null {
  return quote.prevClose > 0 ? ((quote.ltp - quote.prevClose) / quote.prevClose) * 100 : null;
}

export const priceRuleKey = (rule: Pick<PriceRule, "id" | "armedAt">) => `price:${rule.id}:${rule.armedAt}`;
export const moveRuleKey = (rule: Pick<MoveRule, "id">, day: number) => `move:${rule.id}:${day}`;
export const ideaKey = (idea: Pick<WatchedIdea, "day" | "symbol" | "screenId">) => `entry:${idea.day}:${idea.symbol}:${idea.screenId}`;
export const tradeStopKey = (trade: Pick<WatchedTrade, "id" | "stop">) => `stop:${trade.id}:${trade.stop}`;
export const tradeTargetKey = (trade: Pick<WatchedTrade, "id">, target: number) => `target:${trade.id}:${target}`;

/** True when a price rule's level is crossed at `price`. */
export function priceCrossed(rule: Pick<PriceRule, "level" | "direction">, price: number): boolean {
  return rule.direction === "above" ? price >= rule.level : price <= rule.level;
}

/** True when a move rule's threshold is reached at `change` (%). */
export function moveReached(rule: Pick<MoveRule, "level" | "direction">, change: number): boolean {
  if (rule.direction === "up") return change >= rule.level;
  if (rule.direction === "down") return change <= -rule.level;
  return Math.abs(change) >= rule.level;
}

function priceAlert(rule: PriceRule, quote: AlertQuote): FiredAlert {
  const up = rule.direction === "above";
  const change = movePct(quote);
  return {
    key: priceRuleKey(rule),
    kind: "price",
    ruleId: rule.id,
    symbol: rule.symbol,
    price: quote.ltp,
    title: `${rule.symbol} ${up ? "crossed above" : "fell below"} ${formatPrice(rule.level)}`,
    detail: `${rule.label} · now ${formatPrice(quote.ltp)}${change === null ? "" : ` (${pct(change)} today)`}`,
    tone: up ? "above" : "below",
  };
}

function moveAlert(rule: MoveRule, quote: AlertQuote, change: number, day: number): FiredAlert {
  return {
    key: moveRuleKey(rule, day),
    kind: "move",
    ruleId: rule.id,
    symbol: rule.symbol,
    price: quote.ltp,
    title: `${rule.symbol} ${change >= 0 ? "up" : "down"} ${Math.abs(change).toFixed(2)}% today`,
    detail: `${rule.label} · now ${formatPrice(quote.ltp)}, previous close ${formatPrice(quote.prevClose)}`,
    tone: change >= 0 ? "above" : "below",
  };
}

/** The alerts that fire on `quotes`, each trigger once (in the order rules, plan ideas, trades). */
export function evaluateAlerts(input: EvaluateInput): FiredAlert[] {
  const quotes = new Map<string, AlertQuote>();
  for (const quote of input.quotes) if (!quote.delayed && quote.ltp > 0) quotes.set(quote.symbol, quote);
  const fired = new Set(input.fired ?? []);
  const day = istParts(input.now).day;
  const out: FiredAlert[] = [];
  const add = (alert: FiredAlert) => {
    if (fired.has(alert.key)) return;
    fired.add(alert.key);
    out.push(alert);
  };

  for (const rule of input.rules) {
    const quote = quotes.get(rule.symbol);
    if (!quote) continue;
    if (rule.kind === "price") {
      if (rule.triggeredAt === null && priceCrossed(rule, quote.ltp)) add(priceAlert(rule, quote));
    } else {
      const change = movePct(quote);
      if (change !== null && moveReached(rule, change)) add(moveAlert(rule, quote, change, day));
    }
  }

  for (const idea of input.ideas ?? []) {
    const quote = quotes.get(idea.symbol);
    // Only today's plan, and not once the price is below the stop (the idea no longer holds).
    if (!quote || idea.day !== day || quote.ltp < idea.entry || quote.ltp <= idea.stop) continue;
    add({
      key: ideaKey(idea),
      kind: "plan-entry",
      ruleId: null,
      symbol: idea.symbol,
      price: quote.ltp,
      title: `Plan · ${idea.symbol} triggered its buy-stop ${formatPrice(idea.entry)}`,
      detail: `${idea.screenName} · now ${formatPrice(quote.ltp)} · stop ${formatPrice(idea.stop)} (${(((idea.entry - idea.stop) / idea.entry) * 100).toFixed(1)}% risk)`,
      tone: "setup",
    });
  }

  for (const trade of input.trades ?? []) {
    const quote = quotes.get(trade.symbol);
    if (!quote) continue;
    const d = trade.side === "short" ? -1 : 1;
    const r = d * (trade.entryPrice - trade.stop) > 0 ? (d * (quote.ltp - trade.entryPrice)) / (d * (trade.entryPrice - trade.stop)) : null;
    const rText = r === null ? "" : ` · ${r >= 0 ? "+" : ""}${r.toFixed(2)}R from your entry`;
    if (trade.stop > 0 && d * (quote.ltp - trade.stop) <= 0) {
      add({
        key: tradeStopKey(trade),
        kind: "trade-stop",
        ruleId: null,
        symbol: trade.symbol,
        price: quote.ltp,
        title: `Stop hit · ${trade.symbol} at ${formatPrice(quote.ltp)}`,
        detail: `Open trade's stop ${formatPrice(trade.stop)}, entry ${formatPrice(trade.entryPrice)}${rText}`,
        tone: "problem",
      });
    } else if (trade.target !== null && trade.target > 0 && d * (quote.ltp - trade.target) >= 0) {
      add({
        key: tradeTargetKey(trade, trade.target),
        kind: "trade-target",
        ruleId: null,
        symbol: trade.symbol,
        price: quote.ltp,
        title: `Target reached · ${trade.symbol} at ${formatPrice(quote.ltp)}`,
        detail: `Open trade's target ${formatPrice(trade.target)}, entry ${formatPrice(trade.entryPrice)}${rText}`,
        tone: d === 1 ? "above" : "below",
      });
    }
  }
  return out;
}

/** Symbols whose quotes the evaluation needs (armed price rules, every move rule, today's ideas, open trades). */
export function watchedSymbols(input: Pick<EvaluateInput, "rules" | "ideas" | "trades" | "now">): string[] {
  const day = istParts(input.now).day;
  const symbols = new Set<string>();
  for (const rule of input.rules) if (rule.kind === "move" || rule.triggeredAt === null) symbols.add(rule.symbol);
  for (const idea of input.ideas ?? []) if (idea.day === day) symbols.add(idea.symbol);
  for (const trade of input.trades ?? []) symbols.add(trade.symbol);
  return [...symbols].sort();
}
