import type { ValueFlag, ValueRow, ValueStrategy } from "./types";

// The stock drawer's two short lists (issue #105, round 2): why the screen
// likes a company, and what to check before buying — each line generated
// from the company's own numbers, never written by hand.
//
// Every candidate line has a test (a threshold on a number the row carries)
// and a priority; the strongest 2–4 that hold are kept, in priority order.
// Risks put the red flags first (excluding ones before warnings). When fewer
// than two lines hold, plainer facts fill in (its valuation, its swings), so
// the drawer never shows a lone line.

/** What the narrative needs beyond the row. */
export interface NarrativeContext {
  /** The group its peer cheapness was ranked in. */
  peerScope: "industry" | "sector" | null;
  /** Fiscal years with a ROCE (the ROCE line says "each of the last N"). */
  roceYears: number;
  /** TTM unusual items ÷ pre-tax profit. */
  unusualShare: number | null;
  /** Fiscal years with an income statement. */
  incomeYears: number;
}

const MAX_LINES = 4;
const MIN_LINES = 2;

const pct = (x: number, digits = 0) => `${(x * 100).toFixed(digits)}%`;
const times = (x: number) => (x >= 10 ? x.toFixed(0) : x.toFixed(1));
const present = (x: number | null | undefined): x is number => typeof x === "number" && Number.isFinite(x);

const STRATEGY_NAMES: Record<ValueStrategy, string> = {
  magic: "Magic Formula",
  acquirer: "Acquirer's Multiple",
  piotroski: "Piotroski",
  garp: "GARP (Lynch)",
  qv: "the composite's top 15%",
  hist_cheap: "cheap vs its own history",
};

type Line = [priority: number, text: string] | null;

const keep = (lines: Line[], fill: Line[]) => {
  const held = lines.filter((line): line is [number, string] => line !== null).sort((a, b) => a[0] - b[0]);
  const fillers = fill.filter((line): line is [number, string] => line !== null && !held.some(([, text]) => text === line[1]));
  return [...held, ...fillers.slice(0, Math.max(0, MIN_LINES - held.length))].slice(0, MAX_LINES).map(([, text]) => text);
};

/** Why the screen likes the company (2–4 lines). */
export function thesisLines(row: ValueRow, context: NarrativeContext): string[] {
  const scope = context.peerScope ?? "industry";
  const p = row.peerCheapness;
  const measure = row.financial ? "earnings yield" : "EBIT/EV";
  const lines: Line[] = [
    present(p) && p >= 0.9 ? [1, `Cheapest 10% of its ${scope} on ${measure}`] : present(p) && p >= 0.75 ? [4, `Cheaper than ${pct(Math.floor(p * 20) / 20)} of its ${scope} on ${measure}`] : null,
    !row.financial && present(row.roceMin) && row.roceMin >= 0.25 && context.roceYears >= 3 ? [2, `ROCE above ${Math.floor(row.roceMin * 20) * 5}% in each of the last ${context.roceYears} years`] : null,
    !row.financial && present(row.roce3y) && row.roce3y >= 0.2 && !(present(row.roceMin) && row.roceMin >= 0.25 && context.roceYears >= 3) ? [5, `ROCE ${pct(row.roce3y)} on average over 3 years`] : null,
    row.financial && present(row.roe3y) && row.roe3y >= 0.15 ? [2, `ROE ${pct(row.roe3y)} on average over 3 years`] : null,
    present(row.peVsHistory) && present(row.peHistory) && row.peVsHistory <= 0.8 && present(row.pe) ? [3, `P/E ${times(row.pe)} against ${times(row.peHistory)} at its recent year-ends (${pct(1 - row.peVsHistory)} below)`] : null,
    !row.financial && present(row.ebitEv) && row.ebitEv >= 0.1 ? [6, `Operating profit is ${pct(row.ebitEv)} of the whole business's value (EBIT/EV)`] : null,
    present(row.fcfYield) && row.fcfYield >= 0.06 ? [6, `Free cash flow yield ${pct(row.fcfYield, 1)} (3-year average)`] : null,
    present(row.shareholderYield) && row.shareholderYield >= 0.04 ? [7, `Pays out ${pct(row.shareholderYield, 1)} of its market cap a year in dividends and buybacks`] : null,
    present(row.fscore) && row.fscore >= 8 ? [7, `Piotroski F-score ${row.fscore}/9: profitability, liquidity and efficiency all improving`] : null,
    present(row.quarterProfitYoy) && row.quarterProfitYoy >= 0.25 ? [5, `Profit up ${pct(row.quarterProfitYoy)} YoY last quarter`] : null,
    present(row.earningsAcceleration) && row.earningsAcceleration >= 0.2 && present(row.quarterProfitYoy) && row.quarterProfitYoy > 0 ? [8, "Profit growth is accelerating"] : null,
    !row.financial && present(row.debtEquity) && row.debtEquity <= 0.1 ? [8, "Almost no debt (debt/equity under 0.1)"] : null,
    present(row.residualMomentum) && row.residualMomentum >= 1 ? [9, "Beating the market over the past year, more than its beta explains"] : null,
    row.strategies.length >= 2 ? [3, `Picked by ${row.strategies.length} published screens: ${row.strategies.map((s) => STRATEGY_NAMES[s]).join(", ")}`] : null,
  ];
  const fill: Line[] = [
    present(row.pe) && row.pe > 0 ? [20, `P/E ${times(row.pe)}${present(row.peClean) && Math.abs(row.peClean / row.pe - 1) > 0.1 ? ` (${times(row.peClean)} without one-offs)` : ""}`] : null,
    present(row.scores.total) ? [21, `Composite score ${Math.round(row.scores.total * 100)}/100 among ${row.financial ? "financials" : "non-financial companies"}`] : null,
  ];
  return keep(lines, fill);
}

const FLAG_LINES: Partial<Record<ValueFlag, (row: ValueRow, context: NarrativeContext) => string>> = {
  loss: () => "Loss-making, or fewer than 3 profitable years of the last 4",
  levered: (row) => (present(row.debtEquity) && row.debtEquity > 1 ? `Debt is ${times(row.debtEquity)}× equity` : present(row.interestCover) ? `Operating profit covers interest only ${times(row.interestCover)}×` : "Heavily indebted"),
  weak_fscore: (row) => `Piotroski F-score ${row.fscore ?? "≤ 3"}/9: the business is weakening`,
  cash_conv: (row) => `Only ${present(row.cashConversion) ? pct(row.cashConversion) : "a little"} of 3 years' profit came in as operating cash`,
  falling_knife: (row) => `${present(row.vs200d) ? pct(-row.vs200d) : "Far"} under its 200-day average and still falling against the market`,
  restructured: () => "Demerged or merged recently: past statements don't compare",
  accruals: () => "Profit well ahead of cash flow (top 10% on accruals)",
  mscore: (row) => `Beneish M-score ${row.mscore?.toFixed(2)}: the pattern of manipulated earnings`,
  earnings_spike: () => "Profit far above its 4-year average: may be a peak, not a run-rate",
  one_off_profit: (_row, context) => `Unusual items are ${present(context.unusualShare) ? pct(context.unusualShare) : "a large part"} of pre-tax profit`,
  unexplained_drop: (row) => `Down ${present(row.ret1y) ? pct(-row.ret1y) : "sharply"} in a year, far worse than the market explains`,
  thin_data: (_row, context) => `Only ${context.incomeYears} year${context.incomeYears === 1 ? "" : "s"} of statements: little history behind the scores`,
};

/** What to check before buying (2–4 lines). */
export function riskLines(row: ValueRow, context: NarrativeContext): string[] {
  const flagLines: Line[] = row.flags.map((flag, i) => {
    const line = FLAG_LINES[flag];
    return line ? [i * 0.01, line(row, context)] : null;
  });
  const scope = context.peerScope ?? "industry";
  const unusual = context.unusualShare;
  const lines: Line[] = [
    ...flagLines,
    present(row.quarterProfitYoy) && row.quarterProfitYoy <= -0.15 ? [1, `Profit fell ${pct(-row.quarterProfitYoy)} YoY last quarter`] : null,
    !row.flags.includes("one_off_profit") && present(unusual) && unusual >= 0.15 ? [2, `Unusual items are ${pct(unusual)} of pre-tax profit`] : null,
    !row.flags.includes("one_off_profit") && present(unusual) && unusual <= -0.15 ? [6, `One-off charges cut pre-tax profit by ${pct(-unusual)}`] : null,
    present(row.earningsAcceleration) && row.earningsAcceleration <= -0.3 && !(present(row.quarterProfitYoy) && row.quarterProfitYoy <= -0.15) ? [3, "Profit growth is slowing sharply"] : null,
    row.cyclical ? [3, "Commodity-linked industry: profits swing with prices"] : null,
    !row.flags.includes("unexplained_drop") && !row.flags.includes("falling_knife") && present(row.ret1y) && row.ret1y <= -0.3 ? [4, `Down ${pct(-row.ret1y)} over the last year`] : null,
    present(row.peerCheapness) && row.peerCheapness <= 0.25 ? [5, `Among the dearest 25% of its ${scope}`] : null,
    present(row.peVsHistory) && row.peVsHistory >= 1.3 ? [5, `P/E ${pct(row.peVsHistory - 1)} above its own recent median`] : null,
    present(row.deliveryPct) && row.deliveryPct < 0.3 ? [6, `Only ${pct(row.deliveryPct)} of traded shares are delivered: mostly short-term trading`] : null,
    row.turnover < 3 ? [6, `Thinly traded: about ₹${row.turnover.toFixed(1)} cr a day`] : null,
    !row.financial && present(row.fcfYield) && row.fcfYield < 0 ? [7, "Negative free cash flow over 3 years"] : null,
    !row.financial && present(row.debtEquity) && row.debtEquity > 0.6 && !row.flags.includes("levered") ? [7, `Debt is ${times(row.debtEquity)}× equity`] : null,
  ];
  const fill: Line[] = [
    present(row.maxDrawdown3y) && row.maxDrawdown3y <= -0.25 ? [20, `Fell ${pct(-row.maxDrawdown3y)} peak to trough in the last 3 years`] : null,
    present(row.beta1y) && row.beta1y >= 1.1 ? [21, `Swings more than the market (beta ${row.beta1y.toFixed(2)})`] : null,
    present(row.vol1y) ? [22, `Annual volatility ${pct(row.vol1y)}`] : null,
    [23, "Read the latest results and filings before buying"],
  ];
  return keep(lines, fill);
}
