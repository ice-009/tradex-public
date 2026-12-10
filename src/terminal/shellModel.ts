import type { LiveStatus } from "@/client/marketData";
import type { ApiUsageResponse } from "@/contracts/api";
import type { Tone } from "./kit";

// Pure helpers for the terminal's shell (#146): the top bar's Live / Replay pill
// and hub dot, the ⌘K command palette's matching, the dock's three tabs and
// their sub-views (#159), and the side rail's panels, with the migrations of
// stored choices from the older layouts.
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

/**
 * The dock's three tabs (#159): Trade (what to do today), Scan (finding ideas)
 * and Research (testing). Each holds sub-views; `screener.view` in the store is
 * the open sub-view, and the tab follows from it.
 */
export type DockTab = "trade" | "scan" | "research";

/**
 * A dock sub-view. The ids are the old tab names where a sub-view is an old tab
 * (plan = Today, screener = Setups, flow = Intraday), so stored choices and
 * callers such as `updateScreener({ view: "screener" })` keep working.
 */
export type DockView = "plan" | "positions" | "flow" | "journal" | "screener" | "compare" | "highlow" | "value" | "backtest" | "lab";

/** The tabs and their sub-views, in order. */
export const DOCK_TABS: ReadonlyArray<{ id: DockTab; label: string; views: readonly DockView[] }> = [
  { id: "trade", label: "Trade", views: ["plan", "positions", "flow", "journal"] },
  { id: "scan", label: "Scan", views: ["screener", "compare", "highlow"] },
  { id: "research", label: "Research", views: ["value", "backtest", "lab"] },
];

/** The tab a sub-view belongs to. */
export function tabOf(view: DockView): DockTab {
  return DOCK_TABS.find((tab) => tab.views.includes(view))?.id ?? "trade";
}

/** Each tab's first sub-view: where it opens before you pick one. */
export const DEFAULT_VIEWS: Readonly<Record<DockTab, DockView>> = { trade: "plan", scan: "screener", research: "value" };

const VIEWS = new Set<string>(DOCK_TABS.flatMap((tab) => tab.views));

/**
 * A stored or linked view as a sub-view of today's dock. Before #159 the dock
 * had eight tabs and a Paper tab in a replay: each lands on the sub-view that
 * holds it now (paper → Trade › Positions, which shows paper trades while
 * replaying); anything unknown → Trade › Today.
 */
export function migrateView(view: unknown): DockView {
  if (view === "paper") return "positions";
  if (view === "explore" || view === "setups") return "screener";
  if (view === "today") return "plan";
  if (view === "intraday") return "flow";
  return typeof view === "string" && VIEWS.has(view) ? (view as DockView) : "plan";
}

/** The last sub-view of each tab, from a stored value (anything missing or out of place → the tab's first). */
export function migrateLastViews(saved: unknown, current: DockView): Record<DockTab, DockView> {
  const out: Record<DockTab, DockView> = { ...DEFAULT_VIEWS };
  const stored = saved && typeof saved === "object" ? (saved as Record<string, unknown>) : {};
  for (const tab of DOCK_TABS) {
    const view = migrateView(stored[tab.id]);
    if (tab.views.includes(view)) out[tab.id] = view;
  }
  out[tabOf(current)] = current;
  return out;
}

/** "2 open · 5 ideas": the parts that aren't zero, joined; empty when all are. */
export function badgeText(parts: ReadonlyArray<readonly [number, string]>): string {
  return parts
    .filter(([count]) => count > 0)
    .map(([count, word]) => `${count} ${word}`)
    .join(" · ");
}

/** Panels that list ideas: the previous / next idea arrows show while one is open. */
export const IDEA_VIEWS: readonly DockView[] = ["plan", "screener"];

/**
 * The right rail's five side panels (#159). Market holds what were three
 * panels (movers, sectors, the results calendar) as sub-tabs; Setup is the
 * charted stock's setup card and the day's numbers, which used to sit under
 * every panel.
 */
export type SidePanel = "watchlist" | "market" | "options" | "alerts" | "setup";
export type MarketTab = "movers" | "sectors" | "results";

const SIDE_PANELS = new Set<string>(["watchlist", "market", "options", "alerts", "setup"]);
const MARKET_TABS = new Set<string>(["movers", "sectors", "results"]);

/** A stored side panel (and Market sub-tab) as today's rail has them: the old movers / sectors / results panels open Market on that tab. */
export function migrateSidePanel(panel: unknown, tab: unknown): { sidePanel: SidePanel; marketTab: MarketTab } {
  const marketTab: MarketTab = typeof tab === "string" && MARKET_TABS.has(tab) ? (tab as MarketTab) : "movers";
  if (typeof panel === "string" && MARKET_TABS.has(panel)) return { sidePanel: "market", marketTab: panel as MarketTab };
  return { sidePanel: typeof panel === "string" && SIDE_PANELS.has(panel) ? (panel as SidePanel) : "watchlist", marketTab };
}
