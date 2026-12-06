import type { Close, CompanyStatements, StatementPeriod } from "./inputs";
import { shareCount, statementsAsOf, ttm } from "./metrics";
import { isNum } from "./stats";
import type { ValueCompany } from "./types";

// One company's statement history for the stock drawer (GET
// /api/value/company, issue #105 round 2): its fiscal years and quarters as
// the hub holds them (public by the day asked), in ₹ crore, and its P/E at
// each month end over ~4 years — point in time: the market cap that day
// (today's share count × the adjusted close, as the screen measures it) over
// the TTM profit that had been published by then (the newest 4 quarters when
// they span a year, else the last fiscal year), so the line shows what an
// investor could have seen, not today's restated view.

const CRORE = 1e7;
const PE_MONTHS = 48;

/** ₹ crore to the hundredth, and ratios to 4 decimals. */
const cr = (x: number | null | undefined) => (isNum(x) ? Math.round((x / CRORE) * 100) / 100 : null);
const ratio = (a: number | null | undefined, b: number | null | undefined) => (isNum(a) && isNum(b) && b > 0 ? Math.round((a / b) * 10_000) / 10_000 : null);
const read = (period: StatementPeriod, key: keyof StatementPeriod["values"]) => period.values[key] ?? null;
const ebitOf = (period: StatementPeriod) => read(period, "ebit") ?? read(period, "operatingIncome");
const byEnd = (a: StatementPeriod, b: StatementPeriod) => a.end - b.end;

/** Month-end closes (the last close of each calendar month) up to `asOf`, the newest `months`. */
export function monthEnds(closes: readonly Close[], asOf: number, months = PE_MONTHS): Close[] {
  const out: Close[] = [];
  for (let i = 0; i < closes.length && closes[i].t <= asOf; i += 1) {
    const next = closes[i + 1];
    const month = (t: number) => new Date(t).getUTCFullYear() * 12 + new Date(t).getUTCMonth();
    if (!next || next.t > asOf || month(next.t) !== month(closes[i].t)) out.push(closes[i]);
  }
  return out.slice(-months);
}

/** The company's P/E at each month end, on the profit public by then (null: no profit, or no share count). */
export function peHistory(company: CompanyStatements, closes: readonly Close[], asOf: number, months = PE_MONTHS): ValueCompany["peHistory"] {
  const now = statementsAsOf(company, asOf);
  const count = shareCount(company, closes, now.balance, now.quarters);
  return monthEnds(closes, asOf, months).map(({ t, c }) => {
    const known = statementsAsOf(company, t);
    const quarters = ttm(known.quarters, (p) => (isNum(p.values.netIncome) ? p.values.netIncome : NaN));
    const profit = Number.isNaN(quarters) ? (known.income[0]?.values.netIncome ?? null) : quarters;
    return { t, pe: count && isNum(profit) && profit > 0 ? Math.round(((count.shares * c) / profit) * 100) / 100 : null };
  });
}

/** The drawer's statement history (see the file comment); `closes` adjusted, ascending. */
export function companyHistory(company: CompanyStatements, closes: readonly Close[], asOf: number): ValueCompany {
  const annual = company.annual.filter((p) => p.availableFrom <= asOf).sort(byEnd);
  const quarterly = company.quarterly.filter((p) => p.availableFrom <= asOf).sort(byEnd);
  return {
    symbol: company.symbol,
    annual: annual.map((p) => {
      const ebit = ebitOf(p);
      const fcf = read(p, "freeCashFlow") ?? (isNum(read(p, "operatingCashFlow")) && isNum(read(p, "capex")) ? read(p, "operatingCashFlow")! + read(p, "capex")! : null);
      const capitalEmployed = isNum(read(p, "totalAssets")) && isNum(read(p, "currentLiabilities")) ? read(p, "totalAssets")! - read(p, "currentLiabilities")! : null;
      return {
        end: p.end,
        availableFrom: p.availableFrom,
        estimated: p.estimated ?? false,
        revenue: cr(read(p, "revenue")),
        ebit: cr(ebit),
        netIncome: cr(read(p, "netIncome")),
        operatingCashFlow: cr(read(p, "operatingCashFlow")),
        freeCashFlow: cr(fcf),
        equity: cr(read(p, "equity")),
        totalDebt: cr(read(p, "totalDebt")),
        roce: ratio(ebit, capitalEmployed),
        roe: ratio(read(p, "netIncome"), read(p, "equity")),
        dividendsPaid: cr(read(p, "dividendsPaid")),
      };
    }),
    quarterly: quarterly.map((p) => ({ end: p.end, availableFrom: p.availableFrom, estimated: p.estimated ?? false, revenue: cr(read(p, "revenue")), netIncome: cr(read(p, "netIncome")), ebit: cr(ebitOf(p)) })),
    peHistory: peHistory(company, closes, asOf),
  };
}
