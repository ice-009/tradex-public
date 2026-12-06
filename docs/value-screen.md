# Value screen (issue #105)

A full-market, long-term shortlist: which NSE companies are cheap against their profits, cash flows, peers and their own history while still being good businesses. It also gives a model portfolio with an entry plan. A research run outside Tradex on 6 Dec 2026 built it first in Python (`~/Desktop/stock-research-2026-12-06/scripts` on the maintainer's machine). This document is the contract the Tradex port and the hub's fundamentals dataset (market-data-hub#65) are built against.

## Pieces

| Piece | Where | Owns |
|---|---|---|
| Fundamentals, liquidity and index valuations | market-data-hub (#65) | statements with point-in-time `availableFrom`, `/v1/fundamentals*`, `/v1/market/liquidity`, `/v1/indices/valuations` |
| Engine | `src/core/value/` (pure) | price factors, metrics, flags, scores, strategies, lists, model portfolio, basket stats |
| Service + route | `src/server/services/valueScreen.ts`, `GET /api/value` | reads the hub, runs the engine once per day (and per Time Machine day), caches |
| Panel | `src/terminal/Value*.tsx` | Plan, Shortlists, Explore, Market tabs and the stock drawer |

The shapes the engine produces and the panel shows are in `src/core/value/types.ts`. The route's answer is `ValueScreenResponse` in `src/contracts/api.ts`. `src/test/fixtures/valueScreen.json` is a real screen (2 Dec 2026, trimmed to ~250 companies) for UI work and tests.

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
- Cash flow (annual): `operatingCashFlow, capex, freeCashFlow, dividendsPaid`

`netIncome` is profit to common shareholders.

### `GET /v1/fundamentals?symbols=A,B&asOf=`

The same shape for a few symbols. Use it for the stock drawer's statement history.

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

Flags, lists and strategies follow `types.ts`.

Composite:
- Each input is a percentile within its group.
- Value: 0.85 × mean(EBIT/EV, earnings yield, FCF yield, within-industry EBIT/EV percentile; industries with fewer than 5 peers fall back to the sector) + 0.15 × the P/E-vs-history percentile (0.5 when missing).
- Quality: mean of ROCE 3y, ROCE min, gross profitability, F-score, low accruals, cash conversion (capped at 1.5) and low debt.
- Trend: mean of residual momentum, 12-1 momentum and distance from the high.
- Growth: mean of revenue CAGR and TTM growth.
- Financials: value = mean(P/B ÷ ROE% (low is good), P/E (low is good), P/E vs history); quality = mean(ROE, profit CAGR, TTM growth); trend as above.

Model portfolio:
- Buckets:
  - core: 8 names from the "core" list
  - hist: 5 from "hist"
  - fin: 6 large lenders from "fin", market cap ≥ ₹20,000 cr preferred
  - small: 8 from "small"
  - cyc: 3 from "cyclical", but only those with debt/equity < 0.5, dividend yield ≥ 3% and no earnings spike
- Within each bucket, take the highest totals that pass the flags, prefer ≥ 2 strategies, allow at most 2 per industry, and keep any sector at 25% or less of the portfolio.
- Equal weight inside a bucket.
- Profiles (core / hist / fin / small / cyc):
  - conservative: 0.35 / 0.20 / 0.20 / 0.10 / 0.15
  - balanced: 0.30 / 0.18 / 0.18 / 0.22 / 0.12
  - aggressive: 0.22 / 0.13 / 0.15 / 0.40 / 0.10
- Basket stats use daily-rebalanced weights over the last 756 sessions.

Entry plan (UI): 40% now, 30% after the next quarterly results season, 30% after the one after. Buy the next tranche early if NIFTY 50 closes 8% under the screen day's close. Shares are whole and filled cumulatively, so a position whose target buys at least one share always gets one in tranche 1.
