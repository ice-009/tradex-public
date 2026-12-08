# Buying the dip, and big up-days (issue #113)

**Question.** Should Tradex help buy stocks after a pullback to support ("buy the dip")? And should a stock that has just jumped 4–5% in a day be avoided because it's "inflated"?

**Verdict, price alone (2010–2026):**
- **Dip-buying didn't beat random picks** in any form tested: a plain pullback, a touch of the rising 200-day average, a turn up off support on volume, a reclaim of the 20-day high. Falling knives lost money.
- **The big up-days that did well** were breakouts to new highs on heavy volume, and jumps on results.
- **Bounces in downtrends lost badly.**

So the Dip finder (issue #113) leads with **fundamentals**. Price-only dips have no edge here. Whether quality changes that can only be tested from 2023, when point-in-time statements start. That test is below ("Fundamentals plus dip"), and its answer, on 18 months, is **no edge we can show**:
- The dip list beat the equal-weight universe by +0.2% to +1.2% (t ≤ 1.8), about the same as the dips without the quality filter.
- Quality stocks near their highs, and breakouts, did as well or better.
- Falling knives lost money with or without quality.

## Data and method
- **Data:**
  - the Market Data Hub's NSE cash bhavcopies, 2010-01 to 2026-12, including every stock later delisted (no survivorship bias);
  - the hub's split/bonus/demerger factors;
  - results board-meeting dates.
- **Liquid universe:** a 60-session median traded value of at least ₹5 crore (known before the day), and a price of at least ₹20.
- **Event study:**
  - each event's excess return is its own return minus the equal-weight mean of the liquid universe over the same window;
  - events are averaged per day first, so a budget day with 300 jumps counts once;
  - t-statistics come from months (each month's average) for the long horizons, because overlapping windows inflate daily t.
- **Portfolio backtest:**
  - signal at the close of day t; entry at the open of t+1 (no look-ahead);
  - 20 equal slots, a time exit;
  - 0.4% round-trip costs (STT, stamp, charges, slippage); cash earns nothing.
  - Benchmarks: the equal-weight liquid universe, NIFTY 50, and a **random-pick control** with the same slots and holding.
- **Scripts:** the maintainer's `~/Desktop/stock-research-2026-12-06/big-up-days/` (`study.py`, `analyze.py`, `robust.py`, `backtest.py`, `dips.py`, `dips2.py`). They read hub.db read-only.

## Big up-days (event study; 98,481 days of +4% to +10%)

| After the day | 20 sessions | 60 | 120 |
|---|---|---|---|
| a random liquid day | +0.13% | +0.26% | +0.30% |
| +4–5% | −0.37% | −1.04% | −1.56% |
| +5–7% | −0.63% | −1.34% | −1.77% |
| +10% or more | −1.56% | −3.26% | −4.99% |
| **near the 52-week high and above the 200-day, volume ≥ 3×, closed near the high** | **+1.15%** | **+2.70%** | **+4.29%** |
| on results (board meeting 0–3 days before) | +0.98% | +1.51% | +1.85% |
| below the 200-day (downtrend bounce) | −1.82% | −5.12% | −8.34% |
| low volume and below the 200-day | −2.25% | −6.27% | −9.62% |

Notes:
- **Robustness:**
  - Monthly t is +4.6 for the breakout at 120 sessions and −10.6 for the bounce.
  - The breakout and bounce splits keep their sign in all four periods (2010–14, 2015–19, 2020–22, 2023–26).
  - The results effect turned slightly negative in 2023–26 (−0.39% at 60 sessions).
- **Entry:**
  - The next morning opens +0.5% higher on average, so buying that open is about 0.5% worse at every horizon than buying the close.
  - Waiting 5 sessions changes returns by only about ±0.3%.

## Portfolio backtests (20 slots, next-open entry, 0.4% costs)

| Rule | CAGR | Max drawdown | Trades |
|---|---|---|---|
| Equal-weight liquid universe | +11.0% | −55% | – |
| NIFTY 50 | +9.4% | −38% | – |
| Random picks, hold 60 | +10.5% | −49% | 1,384 |
| **Breakout:** +4–10%, within 5% of the 52w high, above a rising 200-day, volume ≥ 3×, closed in the top 20% of the range; hold 60 | **+16.6%** | −35% | 1,204 |
| Results jump with volume ≥ 3×, hold 60 | +17.9% | −42% | 1,199 |
| Chase the bounce: +4–10% below the 200-day on low volume, hold 60 | **−6.3%** | −88% | 1,201 |
| Dip: first close 15% under the high, 200-day rising and price above it, hold 60 | +5.6% | −55% | 1,385 |
| Dip: first close 15% under the high (any trend), hold 60 | +1.2% | −61% | 1,401 |
| Touch of a rising 200-day after a 10–30% dip, hold 60 | +5.3% | −41% | 1,320 |
| The same, then a turn-up day (+2%, volume ≥ 1.5×, strong close), hold 60 / 120 | +2.2% / +8.0% | −64% / −55% | 1,305 / 696 |
| Swing-low support, then a turn-up day, hold 60 / 120 | +5.4% / +6.6% | −51% / −53% | 1,270 / 676 |
| Dip, then a close above the 20-day high, hold 60 / 120 | +7.3% / +6.0% | −42% / −49% | 1,303 / 692 |
| Falling knife: first close 30% under the high, 200-day falling, hold 60 | −4.4% | −69% | 1,143 |

**About the breakout:**
- Its excess over the universe is about +4.8% a year, t 1.7.
- It is lumpy: strong in 2017, 2020–21 and 2023, behind from 2012 to 2016, and −15.6% in 2025.
- Across 10–30 slots and 40–90-session holds it made 11–21%. With costs doubled it made 15.0%.
- Its rules came from the event study on the same data, so a forward record is the only clean test.

**About the dip rules:** none beat the random control in any setting. Dips ranked steadiest-first (lowest one-year volatility) did no better.

## Fundamentals plus dip (2023–2026)

**Question.** Does a quality filter turn dip-buying positive? The test runs the shipped Dip finder (`src/core/value/dip.ts`, the `dip` list in `lists.ts`) point in time.

**Verdict: no, not in this sample.**
- **The dip list beat the equal-weight universe by a small amount that isn't significant:** +0.2% at 20 sessions, +0.2% at 60 and +1.2% at 120 (t 0.8, 0.4, 1.8; May 2025 – Nov 2026).
- **The quality filter did not consistently improve on the same dips without it.** It was a little better at 20 and 120 sessions and worse at 60.
- **Quality stocks that were *not* in a dip did at least as well as the dip list.**
- **The breakout rule did better than both:** +2.1% at 60 sessions and +3.1% at 120 (t 2.2 and 2.1). Almost all of that came in 2025.
- **Two results are consistent:**
  - Falling knives lost at every horizon, quality or not.
  - A support state on its own (`at_support` or `turning`, at any depth and in any trend) lost money, which agrees with the 2010–26 price-only study above.
- **The model portfolio** (top 15 by score, hold 60 sessions) made +13.2% against +5.5% for NIFTY 500 over 18 months. Buying the top 15 quality stocks *near their highs* made +15.5%, with a smaller drawdown. The gain comes from the composite score's ranking, not from timing the dip.

The Dip finder ships as a tool for *where* a good business stands in its chart, not as a timing edge. Its notes and states describe the setup and don't promise anything. No threshold was changed after seeing these results.

### Setup
- **Engine:** `buildValueScreen` exactly as shipped, run as of each week's last session (event study) and each month's last session (portfolio), May 2023 – 4 Dec 2026.
- **Statements:** the hub's own `fund_periods` (the 6 Dec research run's Yahoo dumps as the hub imported them, 1,141 companies). `availableFrom` follows the hub's rule: the results board meeting + 1 day, else the SEBI deadline.
- **Prices:** hub.db `cash_bhav` OHLCV (read-only), adjusted to today with `adjustment_factors` (prices × later factors, volume ÷ them). Liquidity and session counts are computed as `/v1/market/liquidity` does, as of each date. Benchmark: NIFTY 500 from `index_closes`.
- **When the rule can run:** most companies' Yahoo history starts with FY2023 (only 438 have FY2022), and the list needs three fiscal years (`thin_data`), a full F-score and the `loss` test. So **the dip list exists only from May 2025**, when FY2025 results were out. Before then it had 0–3 names. The shipped rule is tested on **May 2025 – Nov 2026**. The price-only groups are tested from May 2023.
- **Universe and excess return:** every company the screen scored that day (≥ ₹1 cr traded a day, ≥ ₹1,000 cr market cap, a year of trading). A name's excess is its forward close-to-close return from the screen day, minus the equal-weight mean of all scored names over the same sessions.
- **Averaging and t-statistics:** names are averaged per date, dates per month, then months are averaged. t is Newey–West on the monthly means, with a lag of ⌈h/21⌉ − 1, because windows overlap.
- **Groups:**
  - (a) the dip list as shipped (top 25);
  - (a′) the same rule without the cap;
  - (b) the same price conditions (10–35% under the high, rising 200-day average, `at_support` or `turning`, not cyclical) **without** the fundamentals: no quality test, red flags or warnings;
  - (b′) the (b) names that fail the fundamentals;
  - (c) quality names (the list's fundamentals, not cyclical) by dip state: no dip (within 10% of the high), pullback, broken, knife;
  - (d) the breakout rule above (+4–10% day within 5% of the 52-week high close, above the 200-day, volume ≥ 3×, top 20% of the range), fired in the 5 sessions up to the date;
  - (d′) breakouts that also pass the quality test.
- **Scripts:** the maintainer's scratch harness, adapted from `~/Desktop/stock-research-2026-12-06/value-backtest/`: `build.py` (hub.db → inputs), `bt.ts` (engine per date), `analyze.py` (tables).

### Event study, May 2025 – Nov 2026 (the shipped rule; 18 months, 14 with a full 120-session window)

Average excess over the equal-weight scored universe (t in brackets):

| Group | Names a week | 20 sessions | 60 | 120 |
|---|---|---|---|---|
| **(a) dip list (top 25)** | 23 | **+0.24%** (0.8) | **+0.22%** (0.4) | **+1.17%** (1.8) |
| (a′) the rule, uncapped | 32 | +0.21% (0.7) | −0.04% (−0.1) | +0.57% (0.5) |
| (b) same dips, no fundamentals | 112 | +0.06% (0.3) | +0.62% (2.5) | +0.66% (1.4) |
| (b′) those failing the fundamentals | 80 | −0.04% (−0.2) | +0.80% (4.2) | +0.62% (0.6) |
| (c) quality, no dip (within 10% of the high) | 59 | +0.30% (0.7) | +0.82% (0.8) | +1.50% (0.7) |
| (c) quality, pullback not at support | 40 | −0.42% (−1.4) | −0.69% (−1.1) | −0.52% (−0.7) |
| (c) quality, broken | 6 | +1.17% (1.6) | +3.42% (2.6) | +4.49% (2.0) |
| (c) quality, knife | 37 | −0.48% (−1.2) | **−1.73%** (−2.7) | **−3.39%** (−5.9) |
| (d) breakout, last 5 sessions | 15 | +1.03% (1.2) | **+2.14%** (2.2) | **+3.07%** (2.1) |
| (d′) breakout + quality | 4 | +2.18% (1.8) | +2.17% (1.5) | +2.97% (2.3) |

By half (60 sessions; a later half's last dates have shorter histories):

| Group | May–Dec 2025 | Jan–Nov 2026 |
|---|---|---|
| (a) dip list | +0.56% | −0.09% |
| (b) same dips, no fundamentals | +1.11% | +0.18% |
| (c) quality, no dip | +3.14% | −1.25% |
| (d) breakout | +3.92% | +0.56% |

### Price-only states, May 2023 – Nov 2026 (42 months)

| Group | Names a week | 20 sessions | 60 | 120 |
|---|---|---|---|---|
| (b) dip-list price conditions, no fundamentals | 120 | −0.02% (−0.2) | +0.39% (1.1) | +0.16% (0.4) |
| `at_support`, any depth or trend | 245 | −0.41% (−3.2) | −0.85% (−2.6) | −1.51% (−2.0) |
| `turning`, any depth or trend | 13 | **−1.27%** (−3.8) | −1.33% (−2.0) | **−2.20%** (−3.9) |
| `broken` | 26 | +0.17% (0.7) | +1.15% (1.5) | +1.71% (1.7) |
| `knife` | 161 | −0.95% (−3.0) | **−2.95%** (−3.8) | **−4.87%** (−3.2) |
| (d) breakout, last 5 sessions | 21 | +1.02% (2.5) | +1.29% (1.4) | +2.63% (1.6) |
| Proxy dip list (quality = ROCE 3y ≥ 15% / ROE ≥ 14% only) | 62 | −0.27% (−1.3) | −0.48% (−0.8) | −1.34% (−0.9) |

The proxy row runs the list's price conditions with the only quality test the 2023–25 statements allow (ROCE or ROE over the years available, no one-off, unexplained-drop or spike flags). It too fails to beat the universe.

### Portfolio, June 2025 – Dec 2026

The rules:
- picks at each month end;
- entry at the next session's open;
- hold 60 sessions, in 3 overlapping sleeves (each month refills one sleeve, with equal weights inside it);
- costs of 0.2% a side; cash earns nothing.

The dip list always had ≥ 15 names at a month end (17–25), so leaving unfilled slots in cash changes nothing.

| Strategy | Total | Max drawdown |
|---|---|---|
| NIFTY 500 (price index) | +5.5% | −14.8% |
| Equal-weight scored universe (no costs) | +6.9% | −21.8% |
| **Dip list, top 15 by score** | **+13.2%** | −17.5% |
| Price-only dips (b), all, equal weight (what 15 random picks would make on average) | +7.5% | −18.6% |
| Quality, no dip (c), top 15 by score | +15.5% | −12.8% |
| Quality, any state, top 15 by score | +11.7% | −16.7% |
| Breakouts (d), all | +7.3% | −13.8% |

From May 2023, without the fundamentals (the full rule can't run before 2025), these were the results:
- price-only dips: +84.6% total (max drawdown −25%);
- the ROCE-only proxy dip list: +58.4%;
- breakouts: +66.5%;
- the equal-weight universe: +95.5%;
- NIFTY 500: +52.6%.

All of them trailed the equal-weight universe.

### Caveats
- **Short sample.** The shipped rule has 18 months, only 14 of them with a full 120-session window. The two halves disagree, and one regime (a 2025 rally, then a weak 2026 for most stocks) dominates. None of the dip-list numbers is significant.
- **Survivorship.** The statements exist only for companies listed and liquid in Dec 2026 (the Yahoo dumps), so every group and the universe miss later delistings. That's partly why the equal-weight universe made +95% from 2023 against +53% for NIFTY 500 (the 2023–24 small-cap rally is the rest). Excess returns over that same universe offset part of this bias, but stocks that went on to fail are missing, and dips are where they would have been.
- **Yahoo restatements.** The statements are as Yahoo shows them in Dec 2026, not as first filed. Only their availability dates are point in time.
- **Today's share counts.** Prices are adjusted to today; market caps use today's share count, as in the Time Machine.
- **No tuning.** Two results stand out:
  - `broken` names did *better* than the universe (+3.4% at 60 sessions for quality names, on about 6 names a week);
  - `turning`, the "confirmation" state, did worst of all.

  Both rest on few names, and the price-only study above found no confirmation rule that worked. Nothing was changed on the strength of them. The list keeps `at_support` and `turning`, as specified before the test.
