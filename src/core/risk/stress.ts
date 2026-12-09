import type { DailyBar } from "@/core/types";
import type { RiskPosition } from "./exposure";

// Crash stress test (issue #41): replay today's open trades and the plan's
// ideas through past Indian market crashes, as if each crash started today,
// and show what the book would have lost — with its stops, and held without
// them. Pure.
//
// A scenario is a peak-to-trough window of NIFTY (dates checked against NSE's
// index file from 2012 and the hub's equal-weight NIFTY 50 basket before it).
// Each position follows a path of daily bars relative to the close of the
// scenario's first day (= 1):
//
//   stock    the stock's own split/bonus-adjusted bars, when it traded through
//            at least MIN_COVERAGE of the scenario's sessions;
//   sector   else its industry's series (NSE sector index, or the hub's
//            equal-weight basket of today's members before 2012 — optimistic,
//            survivorship-biased), when it has one;
//   market   else NIFTY's path with each day's move scaled by the stock's beta
//            (clamped to BETA_RANGE; 1 when unknown).
//
// On the path, a long position is stopped out on the first session whose low
// reaches its stop: at the stop, or at the open when the session opens below
// it (a gap goes through the stop, as it did on 22 Jan 2008 and 23 Mar 2020).
// A position never stopped is marked at the scenario's last close. "Held" is
// the same book with no stops, at its worst close of the window. Costs and
// slippage beyond the gap aren't charged; the stops are the plan's, so the
// stopped loss of one position is about 1R unless the path gapped.

/** A path bar relative to the scenario's base close: [day key, open, low, close]. */
export type PathBar = [t: number, o: number, l: number, c: number];

export interface CrashScenario {
  id: string;
  name: string;
  /** ISO days: the peak close the replay starts from, and the trough close it ends on. */
  from: string;
  to: string;
  /** One line: what happened. */
  note: string;
}

export const CRASHES: readonly CrashScenario[] = [
  { id: "may-2006", name: "May 2006 sell-off", from: "2006-05-10", to: "2006-06-14", note: "Global risk-off and FII selling: NIFTY −29% in five weeks." },
  { id: "jan-2008", name: "January 2008 crash", from: "2008-01-08", to: "2008-01-22", note: "The peak of the 2003–08 bull market; two days of circuit-breaking falls on 21–22 Jan." },
  { id: "lehman-2008", name: "Lehman collapse", from: "2008-09-12", to: "2008-10-27", note: "The global financial crisis at its worst: NIFTY −40% in six weeks." },
  { id: "gfc-2008", name: "2008 bear market", from: "2008-01-08", to: "2008-10-27", note: "Peak to trough of 2008: NIFTY −60%, mid and small caps worse." },
  { id: "taper-2013", name: "2013 taper tantrum", from: "2013-05-20", to: "2013-08-28", note: "The Fed's taper talk: the rupee fell to 68 and NIFTY −15%." },
  { id: "china-2015", name: "2015–16 China slowdown", from: "2015-03-03", to: "2016-02-25", note: "Yuan devaluation, commodity slump and bank bad loans: a slow −23%." },
  { id: "demonetisation-2016", name: "Demonetisation", from: "2016-11-08", to: "2016-12-26", note: "₹500 and ₹1,000 notes withdrawn overnight: consumption stocks hit hardest." },
  { id: "ilfs-2018", name: "IL&FS crisis", from: "2018-08-28", to: "2018-10-26", note: "IL&FS defaults froze NBFC funding: NIFTY −15%, NBFCs and small caps far more." },
  { id: "covid-2020", name: "COVID-19 crash", from: "2020-01-14", to: "2020-03-23", note: "The pandemic lockdowns: NIFTY −38%, the fastest fall on record." },
  { id: "rates-2022", name: "2022 rate hikes", from: "2021-10-18", to: "2022-06-17", note: "Global inflation, rate hikes and record FII selling: NIFTY −17%." },
  { id: "election-2024", name: "Election result day 2024", from: "2024-06-03", to: "2024-06-04", note: "An unexpected result: NIFTY −5.9% in one session, PSU stocks −10–20%." },
  { id: "fpi-2024", name: "2024–25 FPI exodus", from: "2024-09-26", to: "2025-03-04", note: "Record FPI outflows and slowing earnings: NIFTY −16%, small caps −25%." },
];

/** A stock's own bars are used when it traded through this share of the scenario's sessions. */
export const MIN_COVERAGE = 0.9;
/** The base close may be this many days before the scenario's first day (a holiday, a suspension). */
export const BASE_SLACK_DAYS = 10;
/** A market-proxy beta is clamped to this range (one noisy 120-day beta shouldn't double a crash). */
export const BETA_RANGE: readonly [number, number] = [0.5, 2];

export const isoToDay = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const DAY_MS = 86_400_000;
const round4 = (value: number) => Math.round(value * 10_000) / 10_000;

/**
 * Bars from..to relative to the close of the last session on or before `from`
 * (within BASE_SLACK_DAYS), or null when there is no such base close or no bar after it.
 */
export function relativePath(bars: readonly DailyBar[], from: number, to: number): PathBar[] | null {
  const sorted = [...bars].sort((a, b) => a.t - b.t);
  const base = sorted.filter((bar) => bar.t <= from && bar.t >= from - BASE_SLACK_DAYS * DAY_MS).at(-1);
  if (!base || !(base.c > 0)) return null;
  const path = sorted.filter((bar) => bar.t > base.t && bar.t <= to).map((bar): PathBar => [bar.t, round4(bar.o / base.c), round4(bar.l / base.c), round4(bar.c / base.c)]);
  return path.length ? path : null;
}

/** Whether a stock's path covers enough of the market's sessions to stand for itself. */
export function covers(path: readonly PathBar[] | null | undefined, market: readonly PathBar[]): path is PathBar[] {
  if (!path?.length || !market.length) return false;
  const days = new Set(path.map((bar) => bar[0]));
  return market.filter((bar) => days.has(bar[0])).length >= MIN_COVERAGE * market.length;
}

/** NIFTY's path with each session's moves scaled by `beta` (open and low taken from the previous close). */
export function betaPath(market: readonly PathBar[], beta: number): PathBar[] {
  const b = Math.min(BETA_RANGE[1], Math.max(BETA_RANGE[0], beta));
  let prevMarket = 1;
  let prev = 1;
  return market.map(([t, o, l, c]) => {
    const step = (value: number) => Math.max(0.01, prev * (1 + b * (value / prevMarket - 1)));
    const bar: PathBar = [t, round4(step(o)), round4(Math.min(step(l), step(o), step(c))), round4(step(c))];
    prevMarket = c;
    prev = bar[3];
    return bar;
  });
}

export type PathSource = "stock" | "sector" | "market";
export type StressExit = "stop" | "gap" | "held";

export interface PositionStress {
  symbol: string;
  kind: RiskPosition["kind"];
  source: PathSource;
  /** The sector series' label for a sector path ("NIFTYIT (EW-IT, synthetic, before 2012-02-21)"). */
  sourceLabel: string | null;
  exit: StressExit;
  exitDay: number | null;
  /** ₹ P&L with the stop (negative = loss). */
  pnl: number;
  /** pnl ÷ the position's risk at its stop (null when it has none). */
  r: number | null;
  /** ₹ P&L held without a stop, at the window's worst close. */
  heldPnl: number;
  /** The path's move to its last close (fraction). */
  move: number;
}

export interface ScenarioStress {
  id: string;
  name: string;
  note: string;
  from: number;
  to: number;
  /** NIFTY's move peak to trough (fraction); null without a market path. */
  marketMove: number | null;
  /** Σ ₹ P&L with stops, and in units of the book's gross risk at the stops. */
  pnl: number;
  r: number | null;
  /** Σ ₹ P&L held without stops, each at its worst close. */
  heldPnl: number;
  stopped: number;
  gapped: number;
  positions: PositionStress[];
}

export interface StressReport {
  scenarios: ScenarioStress[];
  /** The scenario with the largest loss with stops (null with no positions or no scenario). */
  worst: ScenarioStress | null;
  /** The largest held-without-stops loss. */
  worstHeld: ScenarioStress | null;
  /** Positions that needed a proxy in at least one scenario, by source. */
  proxied: { sector: string[]; market: string[] };
}

/** One long position along a relative path. */
export function replayPosition(position: RiskPosition, path: readonly PathBar[]): Pick<PositionStress, "exit" | "exitDay" | "pnl" | "r" | "heldPnl" | "move"> {
  const { qty, price, stop } = position;
  const live = stop > 0 && stop < price;
  let exit: StressExit = "held";
  let exitDay: number | null = null;
  let exitPrice = price * (path.at(-1)?.[3] ?? 1);
  const worstClose = Math.min(1, ...path.map((bar) => bar[3]));
  if (live) {
    for (const [t, o, l] of path) {
      if (price * o <= stop) {
        exit = "gap";
        exitPrice = price * o;
      } else if (price * l <= stop) {
        exit = "stop";
        exitPrice = stop;
      } else continue;
      exitDay = t;
      break;
    }
  }
  const pnl = qty * (exitPrice - price);
  return { exit, exitDay, pnl, r: position.risk > 0 ? pnl / position.risk : null, heldPnl: qty * price * (worstClose - 1), move: (path.at(-1)?.[3] ?? 1) - 1 };
}

export interface ScenarioPaths {
  id: string;
  /** NIFTY (its basket before 2012), relative to the base close. */
  market: PathBar[];
  /** Stocks' own paths (only those that traded then). */
  stocks: Record<string, PathBar[]>;
  /** Industry → its sector series' path and label. */
  sectors: Record<string, { label: string; bars: PathBar[] }>;
}

/**
 * The book through every scenario. `beta`: each stock's beta to NIFTY (the risk
 * model's), for the market proxy. Scenarios without a market path are skipped.
 */
export function stressTest(positions: readonly RiskPosition[], paths: readonly ScenarioPaths[], beta: Record<string, number | null> = {}): StressReport {
  const list = positions.filter((position) => position.qty > 0);
  const proxied = { sector: new Set<string>(), market: new Set<string>() };
  const scenarios: ScenarioStress[] = [];
  for (const scenario of CRASHES) {
    const data = paths.find((entry) => entry.id === scenario.id);
    if (!data || !data.market.length || !list.length) continue;
    const rows = list.map((position): PositionStress => {
      const own = data.stocks[position.symbol];
      const sector = position.industry ? data.sectors[position.industry] : undefined;
      let source: PathSource;
      let path: PathBar[];
      let sourceLabel: string | null = null;
      if (covers(own, data.market)) {
        source = "stock";
        path = own;
      } else if (sector && covers(sector.bars, data.market)) {
        source = "sector";
        path = sector.bars;
        sourceLabel = sector.label;
        proxied.sector.add(position.symbol);
      } else {
        source = "market";
        path = betaPath(data.market, beta[position.symbol] ?? 1);
        proxied.market.add(position.symbol);
      }
      return { symbol: position.symbol, kind: position.kind, source, sourceLabel, ...replayPosition(position, path) };
    });
    const grossRisk = list.reduce((sum, position) => sum + position.risk, 0);
    const pnl = rows.reduce((sum, row) => sum + row.pnl, 0);
    scenarios.push({
      id: scenario.id,
      name: scenario.name,
      note: scenario.note,
      from: isoToDay(scenario.from),
      to: isoToDay(scenario.to),
      marketMove: (data.market.at(-1)?.[3] ?? 1) - 1,
      pnl,
      r: grossRisk > 0 ? pnl / grossRisk : null,
      heldPnl: rows.reduce((sum, row) => sum + row.heldPnl, 0),
      stopped: rows.filter((row) => row.exit !== "held").length,
      gapped: rows.filter((row) => row.exit === "gap").length,
      positions: rows.sort((a, b) => a.pnl - b.pnl),
    });
  }
  const by = (pick: (entry: ScenarioStress) => number) => (scenarios.length ? scenarios.reduce((worst, entry) => (pick(entry) < pick(worst) ? entry : worst)) : null);
  return { scenarios, worst: by((entry) => entry.pnl), worstHeld: by((entry) => entry.heldPnl), proxied: { sector: [...proxied.sector].sort(), market: [...proxied.market].sort() } };
}
