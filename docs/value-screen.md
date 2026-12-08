# Value screen (issue #105)

A full-market, long-term shortlist: which NSE companies are cheap against their profits, cash flows, peers and their own history while still being good businesses. It also gives a model portfolio with an entry plan. A research run outside Tradex on 6 Dec 2026 built it first in Python (`~/Desktop/stock-research-2026-12-06/scripts` on the maintainer's machine). This document is the contract the Tradex port and the hub's fundamentals dataset (market-data-hub#65) are built against.

## Pieces

| Piece | Where | Owns |
|---|---|---|
| Fundamentals, liquidity and index valuations | market-data-hub (#65) | statements with point-in-time `availableFrom`, `/v1/fundamentals*`, `/v1/market/liquidity`, `/v1/indices/valuations` |
| Engine | `src/core/value/` (pure) | price factors, metrics, flags, scores, strategies, lists, model portfolio, basket stats |
| Service + route | `src/server/services/valueScreen.ts`, `GET /api/value` | reads the hub, runs the engine once per day (and per Time Machine day), caches |
| Company history | `src/server/services/valueCompany.ts`, `GET /api/value/company?symbol=&asOf=` | one company's statements and monthly point-in-time P/E for the stock drawer (`src/core/value/company.ts`) |
| Panel | `src/terminal/Value*.tsx` | Plan, Shortlists, Explore, Market tabs and the stock drawer |
| Dip finder (#113) | `src/core/value/dip.ts`, the `dip` list in `lists.ts` | support levels, the dip state and its note per row; the Dips list |

The shapes the engine produces and the panel shows are in `src/core/value/types.ts`. The route's answer is `ValueScreenResponse` in `src/contracts/api.ts`. `src/test/fixtures/valueScreen.json` is a real screen (2 Dec 2026, trimmed to 280 companies: every list member and holding, including the whole dip list, the top 6 of each theme, up to 8 dips of each state, then the best totals; a theme's `symbols` are trimmed to those rows, `peers` are not) for UI work and tests. Whether the screen picks stocks is tested point in time in [docs/research/value-screen.md](research/value-screen.md), and the Dip finder in [docs/research/dips.md](research/dips.md).

## Hub contract (market-data-hub#65)

All endpoints need a key with the `history` scope. Days are `YYYY-MM-DD` (IST trading days). Numbers are in the company's reporting units converted to **₹** (crore is not applied: raw rupees), or null.

### `GET /v1/fundamentals/latest?asOf=YYYY-MM-DD[&symbols=A,B]`

Every company the hub has statements for (or only `symbols`), with only the periods whose `availableFrom ≤ asOf` (default: today).

```jsonc
{
  "asOf": "2026-12-02",
  "companies": [
    {
      "symbol": "TCS",                      // NSE symbol as the hub knows it today
      "name": "Tata Consultancy Services Ltd",
      "sector": "Technology", "industry": "Information Technology Services",
      "currency": "INR",                    // after conversion; "reportedIn" keeps the original
      "reportedIn": "INR",
      "fetchedAt": "2026-12-06",
      "quote": { "marketCap": 9.21e12, "trailingDividendYield": 0.0264, "sharesOutstanding": 3.6e9 },  // snapshot at fetch time; may be null
      "annual": [   // newest first, at most 5
        { "end": "2026-03-31", "availableFrom": "2026-05-30", "values": { "revenue": 2.6e12, "netIncome": 5.1e11, ... } }
      ],
      "quarterly": [ // newest first, at most 8
        { "end": "2026-09-30", "availableFrom": "2026-11-14", "values": { ... } }
      ]
    }
  ]
}
```

`availableFrom` is the real filing day when the source gives one. Otherwise it is estimated from SEBI LODR deadlines: period end + 45 days for a quarter, + 60 days for a fiscal year.

**Value names** (any may be missing or null):

- Income: `revenue, grossProfit, ebit, operatingIncome, unusualItems, pretaxIncome, taxProvision, netIncome, interestExpense, sga, depreciation, dilutedEps`
- Balance sheet (annual; quarterly when available): `totalAssets, currentAssets, currentLiabilities, equity, totalDebt, longTermDebt, cash, receivables, netPpe, sharesOutstanding`
- Cash flow (annual): `operatingCashFlow, capex, freeCashFlow, dividendsPaid, buybacks` (`buybacks`: Yahoo's "Repurchase Of Capital Stock", negative; read when served)

`netIncome` is profit to common shareholders.

### `GET /v1/fundamentals?symbols=A,B&asOf=`

The same shape for a few symbols. Use it for the stock drawer's statement history. Periods also carry `estimated` (true when `availableFrom` is the SEBI-deadline estimate).

Daily bars (`/v1/candles/batch`) carry `dp`, NSE's delivery %: the engine means the last 60 sessions' for `deliveryPct`. Their highs, lows and volumes (adjusted like the closes: prices × later split/bonus factors, volume ÷ them) feed the Dip finder.

### `GET /v1/market/liquidity?asOf=&minCr=1`

From `cash_bhav`: every EQ/BE/BZ symbol traded on `asOf` (or the last session before it).

```jsonc
{ "asOf": "2026-12-02", "rows": [ { "symbol": "TCS", "series": "EQ", "close": 2407.5, "turnoverCr": 1430.2, "sessions": 3150, "delivPct": 48.5 } ] }
```

- `turnoverCr`: median of close × volume over the last 60 sessions, in ₹ crore.
- `sessions`: how many sessions the symbol has traded in all.
- `minCr` drops symbols whose `turnoverCr` is below it.

### `GET /v1/indices/valuations?names=Nifty 50,Nifty Bank&from=&to=`

From `index_closes`: daily P/E, P/B and dividend yield, columnar.

```jsonc
{ "series": { "Nifty 50": { "days": ["2016-12-02", ...], "pe": [22.1, ...], "pb": [3.2, ...], "dy": [1.3, ...] } } }
```

With no `names`, it returns every index that has P/E data.

Index price history (the factor returns) comes from the existing `/v1/indices` and `/v1/candles` endpoints.

## Engine rules (port of the Python reference)

Universe:
- Liquidity list with `turnoverCr ≥ 1` and at least ~1 year of trading.
- Fundamentals present and market cap ≥ ₹1,000 cr.
- Prices come from the hub's split-adjusted daily bars (`/v1/candles/batch`, 3.3 years). Benchmark: NIFTY 500.

Metrics:
- TTM figures: the sum of the last 4 quarters if available, else the last fiscal year.
- EV = market cap + total debt − cash.
- `ebitEv` = (TTM EBIT − TTM unusual items) ÷ EV.
- Normalised yields: the mean of up to 4 fiscal years plus TTM. Value uses the lower of current and normalised.
- ROCE = EBIT ÷ (total assets − current liabilities).
- F-score: the 9 standard Piotroski signals (two fiscal years and three balance sheets).
- M-score: the 8-variable Beneish formula.
- `peVsHistory`: the market cap at each past fiscal year-end (via the adjusted price path) ÷ that year's net income. Its median against today's P/E. Null if shares changed by more than 5% (merger, split, issue).

Round 2 (sharper signals):
- `peClean`: market cap ÷ (TTM profit − 0.75 × TTM unusual items). Yahoo's "Total Unusual Items" is pre-tax, gains positive, and is taken over the same span as the TTM profit.
- `quarterProfitYoy`: the newest quarter's net profit ÷ the quarter ending 365 ± 20 days earlier − 1 (null unless that quarter made a profit). `earningsAcceleration`: that minus the previous quarter's own YoY growth, clipped to ±1.
- Earnings surprise (internal, not shown): the same quarter-on-year-ago change in rupees ÷ market cap.
- `shareholderYield`: the last fiscal year's dividends paid + buybacks (outflows) ÷ market cap.
- `deliveryPct` (a fraction): the mean of the last 60 bars' delivery %, needing 20 of them. Without that, the liquidity list's last session is used and the notes say so.
- `peerCheapness`: the percentile of EBIT/EV within the industry, or within the sector when the industry has fewer than 5 companies (financials: earnings yield among financials). `peers`: up to 6 others of the same industry by market cap, else of the sector.
- `thesis` / `risks` (`narrative.ts`): 2–4 lines each, generated from thresholds on the row's numbers. Red flags come first among the risks.

Flags, lists and strategies follow `types.ts`, with these additions:
- `one_off_profit`: unusual items > 30% of TTM pre-tax profit.
- `unexplained_drop`: 1-year return < −40% with residual momentum < −2.
- `thin_data`: fewer than 3 fiscal years of income statements.

All three are warnings: `passes` doesn't change. A company with `one_off_profit` or `unexplained_drop` is on no list (they stand in for the research run's hand exclusions). The model portfolio skips all three.

Themes (`themes.ts`): 14 groups.
- Membership is by Yahoo industry or sector, plus hand-kept symbols for defence, railways, EV and PSUs. NSE's constituent lists aren't in the hub.
- Each theme shows its members (best total first), their median total and positive P/E, and its NSE index's P/E percentile over 10 years (`indexValuation`; null when the hub has no such series).
- The service asks the hub for those indices' P/E history too. The Market tab still shows only its own list.

Composite:
- Each input is a percentile within its group.
- Value: 0.85 × mean(EBIT/EV, earnings yield, FCF yield, within-industry EBIT/EV percentile; industries with fewer than 5 peers fall back to the sector) + 0.15 × the P/E-vs-history percentile (0.5 when missing). Since round 2, the current earnings yield is on clean profit (ex unusual items).
- Quality: mean of ROCE 3y, ROCE min, gross profitability, F-score, low accruals, cash conversion (capped at 1.5) and low debt.
- Trend: mean of residual momentum, 12-1 momentum and distance from the high.
- Growth: mean of revenue CAGR, TTM growth and the earnings surprise (round 2).
- Financials: value = mean(P/B ÷ ROE% (low is good), P/E (low is good), P/E vs history); quality = mean(ROE, profit CAGR, TTM growth); trend as above.

Model portfolio:
- Buckets:
  - core: 8 names from the "core" list
  - hist: 5 from "hist"
  - fin: 6 large lenders from "fin", market cap ≥ ₹20,000 cr preferred
  - small: 8 from "small"
  - cyc: 3 from "cyclical", but only those with debt/equity < 0.5, dividend yield ≥ 3% and no earnings spike
- Within each bucket:
  - take the highest totals that pass the flags, skipping `one_off_profit`, `unexplained_drop` and `thin_data`;
  - break near-ties (the same total to the hundredth) by peer cheapness, then delivery %;
  - prefer ≥ 2 strategies;
  - allow at most 2 per industry;
  - keep any sector at 25% or less of the portfolio.
- Equal weight inside a bucket.
- Profiles (core / hist / fin / small / cyc):
  - conservative: 0.35 / 0.20 / 0.20 / 0.10 / 0.15
  - balanced: 0.30 / 0.18 / 0.18 / 0.22 / 0.12
  - aggressive: 0.22 / 0.13 / 0.15 / 0.40 / 0.10
- Basket stats use daily-rebalanced weights over the last 756 sessions.

Entry plan (UI): 40% now, 30% after the next quarterly results season, 30% after the one after. Buy the next tranche early if NIFTY 50 closes 8% under the screen day's close. Shares are whole and filled cumulatively, so a position whose target buys at least one share always gets one in tranche 1.

## Dip finder (issue #113)

A good business that has pulled back to a support level. Every scored row carries `dip` (a `ValueDip`, or null), and the **dip** list picks from them. Price-only dip rules didn't beat random picks over 2010–26, and the point-in-time test of this list (May 2025 – Nov 2026) found no significant edge either. The evidence is in [docs/research/dips.md](research/dips.md). The tool shows where a stock stands in its chart; it is not a timing signal.

**Support levels** (`dip.ts`) are computed from the stock's split-adjusted bars in the 3.3-year price window. Distance = last close ÷ level − 1.
- `ma200`, `ma50`: the 200- and 50-session averages of the close now (touches = 1).
- `swing_low`: pivot lows (a low that is the lowest within ±5 sessions; the first of equal lows) over the last 504 sessions. They are clustered greedily from the lowest, so a cluster spans at most 2%. A cluster of ≥ 2 pivots is a level at their mean (touches = pivots).
- `breakout`: the most recent close in the last 252 sessions above the prior 252-session high close, where that high stood ≥ 20 sessions (a base). The level is the old high; touches = the closes' pivot highs within 2% of it in the year before (at least 1).
- Kept: the nearest 4 (by |distance|) within −10% … +15%.

**State** (the first that holds):
1. `knife`: ≥ 30% under the 52-week high (of closes, last 252 sessions) and the 200-session average lower than 60 sessions ago.
2. `broken`: the nearest support is more than 3% above the price, and some close in the last 10 sessions was at or above it.
3. `turning`: a support 0 … +5% under the price, and the last session rose ≥ 2% on ≥ 1.5× the median volume of the 20 before, closing in the top 30% of its range. `turnedOn` is that session.
4. `at_support`: a support 0 … +3% under the price.
5. `pullback`: anything else.

`dip` is null within 10% of the high or with fewer than 260 bars. The other fields:
- `daysInDip`: sessions since a close was within 5% of its 52-week high (as of that day).
- `volumeDryUp`: the mean volume of the last 10 sessions ÷ that of the 50 before (null without volumes).
- `note`: one line stating the setup and what invalidates it. For `at_support` and `turning`, that's a close 3% under the level.

**The dip list** (top 25):
- Passes the red flags, with none of `one_off_profit`, `unexplained_drop`, `earnings_spike` or `thin_data`.
- Quality: non-financials need ROCE 3y ≥ 15% and an F-score ≥ 6; financials need ROE 3y ≥ 14%.
- 10–35% under the 52-week high (`dip.offHigh`), with the 200-session average rising (`dip.trendUp`).
- State `at_support` or `turning`. A pullback still far from support stays off the list, visible in Explore.
- Not cyclical.
- Ranked by composite total, then the quality score.

The list needs three fiscal years of statements, so in the hub's data (Yahoo history from FY2023 for most companies) it exists from May 2025 on.

## `GET /api/value/company?symbol=TCS[&asOf=YYYY-MM-DD]`

Answers `ValueCompanyResponse` (`src/contracts/api.ts`): `ready` with a `ValueCompany`, `unavailable` (no hub, no statements for the symbol, or a hub without the endpoint), or `error`.
- The service reads `/v1/fundamentals?symbols=X&asOf=` and ~4 years of the stock's bars as traded, adjusted with its split and bonus factors.
- `annual` and `quarterly` hold the periods public by the day, oldest first, in ₹ crore. ROCE = EBIT ÷ (total assets − current liabilities); ROE = profit ÷ equity.
- `peHistory` is the P/E at each month end: today's share count × the adjusted close, over the TTM profit published by that month end (4 quarters spanning a year, else the last fiscal year). It is null where that profit is ≤ 0.
- Answers are kept in memory for an hour; a Time Machine day's are kept until evicted.
