// The value screen's entry plan (issue #105): how a model portfolio is bought
// in three tranches, and how many whole shares each tranche buys.
//
// 40% now, 30% after the next quarterly results season, 30% after the one
// after, so each later buy follows a fresh set of results to re-check the
// holdings against. A results season ends on SEBI's LODR deadline: 45 days
// after a quarter (60 for the March quarter, which carries the audited full
// year). The plan's dates are the day after.
//
// Shares are whole and filled cumulatively (tranche k buys up to
// floor(total × the fractions so far)), so rounding never loses a tranche, and
// a position whose target affords at least one share gets it in tranche 1.
//
// Pure: day keys are UTC-midnight milliseconds of IST dates, as everywhere in Tradex.

export const TRANCHE_FRACTIONS: readonly number[] = [0.4, 0.3, 0.3];

/** Buy the next tranche early when NIFTY 50 closes this far under its close on the screen day. */
export const EARLY_BUY_DROP = 0.08;

/** A season that ends sooner than this after the screen is too close to wait for: the plan uses the next one. */
export const MIN_LEAD_DAYS = 21;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ResultsSeason {
  /** The quarter's last day (day key). */
  quarterEnd: number;
  /** The day after the filing deadline: every company's results are out (day key). */
  after: number;
  /** Indian fiscal quarter, e.g. "Q3 FY27" for the quarter to 31 Dec 2026. */
  quarter: string;
  /** "Dec-quarter", "Mar-quarter (full-year)", … */
  label: string;
}

export interface Tranche {
  /** 0, 1, 2. */
  index: number;
  fraction: number;
  /** When to buy (day key): the screen's day, then the day after each results season. */
  when: number;
  /** The results season it waits for (null for the first tranche). */
  season: ResultsSeason | null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The results season for the quarter ending in `month` (0-based: 2, 5, 8, 11) of `year`. */
export function resultsSeason(year: number, month: number): ResultsSeason {
  const quarterEnd = Date.UTC(year, month + 1, 0);
  const deadlineDays = month === 2 ? 60 : 45;
  const after = quarterEnd + (deadlineDays + 1) * DAY_MS;
  // April–March fiscal years: Apr–Jun is Q1, Jan–Mar is Q4 of the year that ends in March.
  const q = month === 2 ? 4 : month === 5 ? 1 : month === 8 ? 2 : 3;
  const fy = (month === 2 ? year : year + 1) % 100;
  return {
    quarterEnd,
    after,
    quarter: `Q${q} FY${String(fy).padStart(2, "0")}`,
    label: month === 2 ? "Mar-quarter (full-year)" : `${MONTHS[month]}-quarter`,
  };
}

/** The next `count` results seasons that end at least MIN_LEAD_DAYS after `asOf`. */
export function nextResultsSeasons(asOf: number, count: number): ResultsSeason[] {
  const start = new Date(asOf);
  let year = start.getUTCFullYear();
  // The quarter `asOf` falls in (its last month), then forward.
  let month = Math.floor(start.getUTCMonth() / 3) * 3 + 2;
  // The previous quarter's season may still be running: start one quarter back.
  month -= 3;
  if (month < 0) {
    month += 12;
    year -= 1;
  }
  const out: ResultsSeason[] = [];
  while (out.length < count) {
    const season = resultsSeason(year, month);
    if (season.after >= asOf + MIN_LEAD_DAYS * DAY_MS) out.push(season);
    month += 3;
    if (month > 11) {
      month -= 12;
      year += 1;
    }
  }
  return out;
}

/** The three tranches for a screen dated `asOf`. */
export function entryPlan(asOf: number, fractions: readonly number[] = TRANCHE_FRACTIONS): Tranche[] {
  const seasons = nextResultsSeasons(asOf, Math.max(0, fractions.length - 1));
  return fractions.map((fraction, index) => ({
    index,
    fraction,
    when: index === 0 ? asOf : seasons[index - 1].after,
    season: index === 0 ? null : seasons[index - 1],
  }));
}

/** The NIFTY 50 close that triggers the next tranche early. */
export const earlyBuyLevel = (screenDayClose: number) => screenDayClose * (1 - EARLY_BUY_DROP);

/**
 * Whole shares per tranche for a position worth `target` ₹ at `price`, filled cumulatively.
 * The first tranche takes at least one share whenever the target affords one.
 */
export function trancheShares(target: number, price: number, fractions: readonly number[] = TRANCHE_FRACTIONS): number[] {
  if (!(price > 0) || !(target > 0) || !fractions.length) return fractions.map(() => 0);
  const total = Math.floor(target / price + 1e-9);
  const sum = fractions.reduce((a, b) => a + b, 0);
  const out: number[] = [];
  let cumulative = 0;
  let filled = 0;
  fractions.forEach((fraction, index) => {
    cumulative += fraction / sum;
    let upTo = index === fractions.length - 1 ? total : Math.floor(total * cumulative + 1e-9);
    if (index === 0 && total > 0) upTo = Math.max(1, upTo);
    upTo = Math.min(total, Math.max(filled, upTo));
    out.push(upTo - filled);
    filled = upTo;
  });
  return out;
}

export interface PositionPlan {
  symbol: string;
  weight: number;
  /** ₹ the position should reach. */
  target: number;
  price: number | null;
  /** Whole shares per tranche. */
  shares: number[];
}

export interface PortfolioPlan {
  positions: PositionPlan[];
  /** ₹ each tranche spends at the screen's prices, after rounding to whole shares. */
  spent: number[];
  /** ₹ each tranche was meant to spend (capital × its fraction). */
  planned: number[];
  /** Positions whose target is less than one share: they can't be bought at this capital. */
  unaffordable: string[];
}

/** Every holding's target and tranche shares for `capital` ₹; `priceOf` null = no price (nothing bought). */
export function planPortfolio(
  capital: number,
  holdings: ReadonlyArray<{ symbol: string; weight: number }>,
  priceOf: (symbol: string) => number | null,
  fractions: readonly number[] = TRANCHE_FRACTIONS,
): PortfolioPlan {
  const spent = fractions.map(() => 0);
  const unaffordable: string[] = [];
  const positions = holdings.map(({ symbol, weight }) => {
    const target = capital * weight;
    const price = priceOf(symbol);
    const shares = price === null ? fractions.map(() => 0) : trancheShares(target, price, fractions);
    if (price !== null && price > 0) {
      shares.forEach((n, i) => (spent[i] += n * price));
      if (target > 0 && target < price) unaffordable.push(symbol);
    }
    return { symbol, weight, target, price, shares };
  });
  return { positions, spent, planned: fractions.map((f) => capital * f), unaffordable };
}

// ------------------------------------------------------------------ order list and export

const isoDay = (key: number) => new Date(key).toISOString().slice(0, 10);
const rupees = (value: number) => `₹${Math.round(value).toLocaleString("en-IN")}`;
const priceText = (value: number) => value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * One tranche's orders as plain text to paste into a broker's basket or a note:
 * a header line, then one line per stock that buys at least one share
 * ("BUY TCS 2 @ ≈2,522.30 CNC"), then the total. Prices are the screen day's
 * closes, so they are marked as approximate.
 */
export function orderList(plan: PortfolioPlan, tranche: Tranche, label: string, screenDay: number): string {
  const lines = plan.positions.flatMap((position) => {
    const shares = position.shares[tranche.index] ?? 0;
    return shares > 0 && position.price !== null ? [`BUY ${position.symbol} ${shares} @ ≈${priceText(position.price)} CNC`] : [];
  });
  const spent = plan.spent[tranche.index] ?? 0;
  return [
    `${label}: ${lines.length} order${lines.length === 1 ? "" : "s"}, ${rupees(spent)} at the ${isoDay(screenDay)} closes`,
    ...lines,
    `Total ≈${rupees(spent)}. Delivery (CNC) limit orders near the last price; recheck prices before sending.`,
  ].join("\n");
}

const csvCell = (value: string) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

/** The model portfolio's holdings and tranche shares as CSV, for a spreadsheet. */
export function planCsv(plan: PortfolioPlan, tranches: readonly Tranche[], describe: (symbol: string) => { name: string; bucket: string; sector: string }): string {
  const head = ["symbol", "name", "bucket", "sector", "weight", "target_inr", "price", ...tranches.map((t) => `tranche_${t.index + 1}_${isoDay(t.when)}`), "total_shares", "cost_inr"];
  const rows = plan.positions.map((position) => {
    const info = describe(position.symbol);
    const total = position.shares.reduce((a, b) => a + b, 0);
    return [
      position.symbol,
      info.name,
      info.bucket,
      info.sector,
      position.weight.toFixed(4),
      Math.round(position.target).toString(),
      position.price === null ? "" : position.price.toFixed(2),
      ...position.shares.map(String),
      String(total),
      position.price === null ? "" : Math.round(total * position.price).toString(),
    ].map(csvCell);
  });
  return [head.join(","), ...rows.map((row) => row.join(","))].join("\n") + "\n";
}
