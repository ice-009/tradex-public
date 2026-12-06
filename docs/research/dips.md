# Buying the dip, and big up-days (issue #113)

**Question.** Should Tradex help buy stocks after a pullback to support ("buy the dip")? And should a stock that has just jumped 4–5% in a day be avoided because it's "inflated"?

**Verdict, price alone (2010–2026):**
- **Dip-buying didn't beat random picks** in any form tested: a plain pullback, a touch of the rising 200-day average, a turn up off support on volume, a reclaim of the 20-day high. Falling knives lost money.
- **The big up-days that did well** were breakouts to new highs on heavy volume, and jumps on results.
- **Bounces in downtrends lost badly.**

So the Dip finder (issue #113) leads with **fundamentals**. Price-only dips have no edge here, and whether quality changes that can only be tested from 2023, when point-in-time statements start. That test is below.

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
To be filled by the engine work on issue #113, using the hub's point-in-time statements: does a quality filter turn dip-buying positive?
