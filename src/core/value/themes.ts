import type { IndexValuationSeries } from "./inputs";
import { indexValuation } from "./indices";
import { median } from "./stats";
import type { ValueRow, ValueTheme } from "./types";

// Investment themes (issue #105, round 2): which scored companies belong to a
// theme, how the screen rates them (median composite score and P/E), and how
// dear the theme is against its own past (its NSE index's P/E percentile over
// 10 years, or as many as NSE has published).
//
// NSE's constituent lists aren't in the Market Data Hub, so membership is by
// rule over the scored rows — the company's Yahoo industry or sector, plus a
// hand-kept list of symbols where the theme cuts across industries (defence
// suppliers, railway PSUs, battery makers, public-sector companies). A theme
// is therefore broader than its index (every scored company of the industry,
// not NSE's 10–30 constituents); the index only says how dear the theme is.
// Members are listed best total first.

export interface ThemeRule {
  id: string;
  label: string;
  /** The NSE index whose P/E history prices the theme (a name /v1/indices/valuations serves). */
  index: string | null;
  industries?: readonly string[];
  sectors?: readonly string[];
  symbols?: readonly string[];
}

/** Central public-sector companies (and a few state-owned ones) listed on NSE: the PSU theme. */
const PSU = [
  "BEL", "HAL", "BDL", "MAZDOCK", "COCHINSHIP", "GRSE", "BEML", "MIDHANI", "BHEL", "NTPC", "POWERGRID", "NHPC", "SJVN", "NLCINDIA", "PFC", "RECLTD", "IREDA",
  "ONGC", "OIL", "IOC", "BPCL", "HINDPETRO", "GAIL", "MRPL", "CHENNPETRO", "COALINDIA", "NMDC", "NMDCSTEEL", "SAIL", "NATIONALUM", "HINDCOPPER", "MOIL", "KIOCL",
  "SBIN", "BANKBARODA", "PNB", "CANBK", "UNIONBANK", "INDIANB", "BANKINDIA", "CENTRALBK", "IOB", "UCOBANK", "MAHABANK", "PSB", "IDBI", "LICI", "GICRE", "NIACL",
  "IRFC", "IRCTC", "RVNL", "IRCON", "RAILTEL", "RITES", "CONCOR", "HUDCO", "NBCC", "ENGINERSIN", "NFL", "RCF", "FACT", "SCI", "MMTC", "ITDC", "ITI", "MTNL",
  "BALMLAWRIE", "MSTCLTD", "IFCI", "GMDCLTD", "GSFC", "GNFC", "GSPL", "GUJGASLTD", "HINDZINC",
];

export const THEMES: readonly ThemeRule[] = [
  { id: "defence", label: "Defence", index: "Nifty India Defence", industries: ["Aerospace & Defense"], symbols: ["BEL", "HAL", "BDL", "MAZDOCK", "COCHINSHIP", "GRSE", "BEML", "MIDHANI", "SOLARINDS", "DATAPATTNS", "PARAS", "ASTRAMICRO", "ZENTEC", "APOLLO", "DCXINDIA"] },
  { id: "railways", label: "Railways", index: "Nifty India Railways PSU", industries: ["Railroads"], symbols: ["IRFC", "IRCTC", "RVNL", "IRCON", "RAILTEL", "RITES", "CONCOR", "TITAGARH", "JWL", "TEXRAIL", "BEML"] },
  { id: "psu", label: "Public sector (PSU)", index: "Nifty PSE", symbols: PSU },
  { id: "ev", label: "EV and new-age autos", index: "Nifty EV & New Age Automotive", industries: ["Auto Manufacturers"], symbols: ["EXIDEIND", "ARE&M", "SONACOMS", "UNOMINDA", "OLAELEC", "HBLENGINE"] },
  { id: "digital", label: "Digital and IT", index: "Nifty India Digital", industries: ["Information Technology Services", "Software - Application", "Software - Infrastructure", "Internet Content & Information", "Internet Retail", "Telecom Services", "Electronic Gaming & Multimedia"] },
  { id: "capmarkets", label: "Capital markets", index: "Nifty Capital Markets", industries: ["Capital Markets", "Asset Management", "Financial Data & Stock Exchanges", "Insurance Brokers"] },
  { id: "housing", label: "Housing and real estate", index: "Nifty Housing", industries: ["Real Estate - Development", "Real Estate - Diversified", "Building Materials", "Building Products & Equipment", "Mortgage Finance"] },
  { id: "manufacturing", label: "Manufacturing and capital goods", index: "Nifty India Manufacturing", industries: ["Specialty Industrial Machinery", "Electrical Equipment & Parts", "Farm & Heavy Construction Machinery", "Metal Fabrication", "Tools & Accessories", "Electronic Components", "Auto Parts"] },
  { id: "infra", label: "Infrastructure and logistics", index: "Nifty Infrastructure", industries: ["Engineering & Construction", "Infrastructure Operations", "Airports & Air Services", "Integrated Freight & Logistics", "Railroads", "Trucking"] },
  { id: "energy", label: "Energy and power", index: "Nifty Energy", sectors: ["Energy", "Utilities"], industries: ["Solar"] },
  { id: "healthcare", label: "Healthcare", index: "Nifty Healthcare Index", sectors: ["Healthcare"] },
  { id: "durables", label: "Consumer durables", index: "Nifty Consumer Durables", industries: ["Furnishings, Fixtures & Appliances", "Luxury Goods", "Consumer Electronics", "Footwear & Accessories"] },
  { id: "tourism", label: "Travel and hospitality", index: "Nifty India Tourism", industries: ["Lodging", "Resorts & Casinos", "Travel Services", "Airlines", "Leisure", "Restaurants"] },
  { id: "chemicals", label: "Chemicals", index: "Nifty Chemicals", industries: ["Chemicals", "Specialty Chemicals"] },
];

/** The NSE indices the themes are priced by (the service asks the hub for their P/E history). */
export const THEME_INDICES: readonly string[] = [...new Set(THEMES.flatMap((theme) => (theme.index ? [theme.index] : [])))];

/** Whether a row belongs to a theme. */
export function inTheme(rule: ThemeRule, row: Pick<ValueRow, "symbol" | "industry" | "sector">): boolean {
  return (!!row.industry && !!rule.industries?.includes(row.industry)) || (!!row.sector && !!rule.sectors?.includes(row.sector)) || !!rule.symbols?.includes(row.symbol);
}

/** The themes over the scored rows on `asOf`, with their indices' P/E percentiles (null when the hub has no such series). */
export function buildThemes(rows: readonly ValueRow[], valuations: readonly IndexValuationSeries[], asOf: number, rules: readonly ThemeRule[] = THEMES): ValueTheme[] {
  const byTotal = (a: ValueRow, b: ValueRow) => (b.scores.total ?? -Infinity) - (a.scores.total ?? -Infinity) || a.symbol.localeCompare(b.symbol);
  return rules.map((rule) => {
    const members = rows.filter((row) => inTheme(rule, row)).sort(byTotal);
    const series = rule.index ? valuations.find((entry) => entry.name === rule.index) : undefined;
    const valuation = series ? indexValuation(series, asOf) : null;
    const totals = members.flatMap((row) => (row.scores.total === null ? [] : [row.scores.total]));
    const pes = members.flatMap((row) => (row.pe !== null && row.pe > 0 ? [row.pe] : []));
    return {
      id: rule.id,
      label: rule.label,
      index: rule.index,
      indexPercentile: valuation?.percentile ?? null,
      symbols: members.map((row) => row.symbol),
      medianScore: totals.length ? median(totals) : null,
      medianPe: pes.length ? median(pes) : null,
    };
  });
}
