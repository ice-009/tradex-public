import type { LiveStatus } from "@/client/marketData";
import type { ApiUsageResponse } from "@/contracts/api";
import type { Tone } from "./kit";

// Pure helpers for the terminal's shell (#146): the top bar's Live / Replay pill
// and hub dot, the ⌘K command palette's matching, and the dock's tab groups.
// Kept apart from the components so they can be tested without a browser.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY_MS = 86_400_000;

/** "13 Jun" for a day in `thisYear`, else "13 Jun 2025". `iso` is YYYY-MM-DD. */
export function shortDay(iso: string, thisYear: number): string {
  const [year, month, date] = iso.slice(0, 10).split("-").map(Number);
  if (!year || !month || !date) return iso;
  return `${date} ${MONTHS[month - 1]}${year === thisYear ? "" : ` ${year}`}`;
}

/** Quick picks in the Replay popover: the day before `today` (YYYY-MM-DD) and a week, a month and a year back. */
export function quickDays(today: string): Array<{ label: string; day: string }> {
  const base = Date.parse(`${today}T00:00:00Z`);
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const monthBack = new Date(base);
  monthBack.setUTCMonth(monthBack.getUTCMonth() - 1);
  const yearBack = new Date(base);
  yearBack.setUTCFullYear(yearBack.getUTCFullYear() - 1);
  return [
    { label: "Yesterday", day: iso(base - DAY_MS) },
    { label: "1 week", day: iso(base - 7 * DAY_MS) },
    { label: "1 month", day: iso(monthBack.getTime()) },
    { label: "1 year", day: iso(yearBack.getTime()) },
  ];
}

/** The Live pill's word and colour for the feed's state. */
export function feedState(status: LiveStatus, endOfDay: boolean): { label: string; tone: Tone } {
  if (endOfDay) return { label: "End-of-day", tone: "accent" };
  switch (status) {
    case "live":
      return { label: "Live", tone: "pos" };
    case "delayed":
      return { label: "Delayed", tone: "warn" };
    case "offline":
      return { label: "Offline", tone: "neg" };
    case "connecting":
      return { label: "Connecting", tone: "warn" };
    default:
      return { label: "Live", tone: "neutral" };
  }
}

/** The hub dot: red when the hub is down, rate-limited or nearly out of budget, amber past 70 %. */
export function hubState(usage: ApiUsageResponse | null): { tone: Tone; label: string } {
  if (!usage) return { tone: "neutral", label: "Market data: checking" };
  const hub = usage.hub;
  if (!hub.configured) return { tone: "neg", label: "Market data: no hub" };
  if (!hub.reachable) return { tone: "neg", label: "Market data: hub unreachable" };
  const share = usage.dayCap ? usage.usedToday / usage.dayCap : 0;
  if (hub.healthy === false || (hub.brokerConnected === false && !hub.endOfDay)) return { tone: "neg", label: "Market data: hub has problems" };
  if (usage.strikes > 0 || share >= 0.9) return { tone: "neg", label: "Market data: budget nearly spent" };
  if (share >= 0.7) return { tone: "warn", label: "Market data: budget past 70 %" };
  return { tone: "pos", label: hub.endOfDay ? "Market data: end-of-day" : "Market data: healthy" };
}

/** A command palette entry. */
export interface Command {
  id: string;
  group: "Symbols" | "Tabs" | "Panels" | "Actions" | "Chart";
  label: string;
  /** Extra words it should match ("screener" finds Explore). */
  keywords?: string;
  /** A shortcut shown on the right, e.g. "]". */
  hint?: string;
}

/**
 * How well `query` matches a command: 0 for no match, higher is better. A label
 * that starts with the query beats a word that does, which beats letters in
 * order ("dhl" finds "Day High/Low"). Case-insensitive.
 */
export function commandScore(query: string, command: Pick<Command, "label" | "keywords">): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const label = command.label.toLowerCase();
  const words = `${label} ${command.keywords?.toLowerCase() ?? ""}`;
  if (label.startsWith(q)) return 100 - label.length / 100;
  if (words.split(/[\s/·:()-]+/).some((word) => word.startsWith(q))) return 60;
  if (words.includes(q)) return 40;
  // Letters in order, each at a word start ("dhl" → Day High/Low).
  let at = 0;
  const initials = words.split(/[\s/·:()-]+/).map((word) => word[0] ?? "").join("");
  for (const char of q) {
    at = initials.indexOf(char, at);
    if (at === -1) return 0;
    at += 1;
  }
  return 20;
}

/** The commands matching `query`, best first; ties keep their order (groups stay together). */
export function filterCommands<T extends Command>(commands: readonly T[], query: string): T[] {
  return commands
    .map((command, index) => ({ command, index, score: commandScore(query, command) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => (query.trim() ? b.score - a.score : 0) || a.index - b.index)
    .map((entry) => entry.command);
}

export type DockView = "plan" | "paper" | "screener" | "compare" | "highlow" | "backtest" | "lab" | "value" | "flow";

/** The dock's tabs in two groups: trading today, then research. Paper shows only in a replay. */
export const DOCK_GROUPS: ReadonlyArray<{ id: "trade" | "research"; label: string; views: readonly DockView[] }> = [
  { id: "trade", label: "Trade", views: ["plan", "paper", "screener", "compare", "flow", "highlow"] },
  { id: "research", label: "Research", views: ["backtest", "lab", "value"] },
];

/** Panels that list ideas: the previous / next idea arrows show while one is open. */
export const IDEA_VIEWS: readonly DockView[] = ["plan", "screener"];
