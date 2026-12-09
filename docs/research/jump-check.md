# Jump check: breakouts vs bounces on the F&O list (issue #121)

**Question.** On the whole NSE cash market, 2010–2026, a stock's big up-day split sharply by kind: breakouts to new highs on heavy volume beat the market, and low-volume bounces in downtrends trailed it badly ([dips.md](https://github.com/ice-009/tradex-public/blob/feat/dip-finder/docs/research/dips.md), PR #116). Do the same two rules hold on what Tradex trades, the point-in-time F&O list, net of futures costs and after the multiple-testing guard (#24)?

**Verdict: same direction, no proven edge.**
- **Neither rule passes the deflated-Sharpe guard.** Both are labelled "no edge: looks good, but likely luck after 3 trials".
- **Breakout:** breakouts beat the rest of the F&O list by **+1.7% net over 63 sessions** (t 3.4, 2010–26). The gain is positive in both the first 60% and the last 40% of the days, but it only shows in uptrends (NIFTY above its 200-day average). Deflated Sharpe **0.75**, short of 0.95.
- **Bounce:** the bounces trailed the rest by **1.5% net over 21 sessions** (t 3.1) and **3.7% over 63** (t 3.1). Deflated Sharpe **0.89** at 21 sessions (0.94 at 5, the best horizon), short of 0.95.
- **Both effects are weaker than on the cash market** (+2.0% gross for breakouts against +2.7%, −4.1% for bounces against −6.3%), and they rest on few stocks a day.

**What this changes.** Nothing is scored.
- The chip and the "Breakout on volume" screen ship as **information**: each shows the rule's numbers and what the studies found, including this one ("couldn't rule out luck").
- No threshold was changed after seeing these results.
- The rules are the cash-market study's, fixed before this test.

## What was tested

Two signals, added to the Signal Lab registry (`src/core/lab/jumpSignals.ts`). Both use the jump check's rules (`src/core/screener/jumpCheck.ts`), which copy the cash-market study's definitions:

| Signal | Rule (on the formation day) | Expected sign | Run as |
|---|---|---|---|
| `jump-breakout` | liquid (60-session median traded value ≥ ₹5 cr, price ≥ ₹20); up 4% to 10%; close within 5% of the highest close of the 252 sessions before (a new high counts); close above its 200-session average; volume ≥ 3× the median of the 20 sessions before; close location (c − l) ÷ (h − l) ≥ 0.8 | positive | as is: breakouts (Q5) minus the rest (Q1) |
| `jump-bounce` | liquid; up 4% to 10%; close below its 200-session average; volume < 1.5× its 20-session median | negative | **reversed** (`--reverse`): the rest (Q5) minus the bounces (Q1), the side you can trade by avoiding or shorting them |

Both are binary (1 on the session the rule fired, else 0; parameter `within` = 1). The Lab's binary bucket rule puts the stocks that fired in one bucket and the rest in the other, so the long–short spread is "fired minus the rest of the F&O list that day". Days when no stock fired have no spread.

**Setup** (as in the other Lab studies):
- **Universe:** the F&O list as of each day, former members included.
- **Data:** daily bars from the Market Data Hub's adjusted NSE archive, read-only.
- **Costs:** `futures-2026`, about 0.166% per round trip per position, two round trips on the spread.
- **Horizons:** 5, 21 and 63 sessions (the Lab's maximum is 63; the study used 20, 60 and 120).
- **Statistics:** Newey–West t with lag h − 1.
- **Periods:** primary from 2010-01-01, as in the cash study; full period from 2002-01-01 as a check.

**Reproduce:**
```bash
npm run lab -- --signal jump-breakout --from 2010-01-01 --horizons 5,21,63
npm run lab -- --signal jump-bounce --reverse --from 2010-01-01 --horizons 5,21,63
```
Add `--from 2002-01-01` for the full period.

**Trials:** 2 variants × 3 horizons = **6 trials**, under two ideas (`jump-breakout` and `jump-bounce`, 3 each). The horizons, the direction (bounce reversed) and `within = 1` were fixed before the first run, and no other variant was run.
- Each variant was run on 2010+ and on 2002+. A re-run replaces a trial's result; it doesn't add a trial.
- An identical re-run (same stamp) isn't stored twice. So the trial record's latest entry per variant is the 2002+ run, while the report card (`/lab/<signal>`) shows the 2010+ run.
- The "Breakout on volume" screen is also a Lab signal (`screen:pos-breakout-volume`), with the same rule computed through the screens' 260-bar window. It wasn't run: it would be another trial of the same idea.

## Results, 2010–2026

Q1 and Q5 are the mean forward returns over h sessions per formation day, gross. "Net" is the spread after two futures round trips. Regimes are NIFTY above or below its 200-day average on the formation day. DSR is the deflated Sharpe ratio of the net spread on non-overlapping h-session holds.

**Breakout** (`jump-breakout`). 2010-01-04 – 2026-12-07; a stock broke out on 1,283 of 4,201 sessions, 1.5 stocks a day on those sessions, out of about 181 F&O stocks.

| h | Q1 (the rest) | Q5 (breakouts) | Q5 − Q1 gross | net | t (net) | NIFTY up: net (t) | NIFTY down: net (t) | first 60% | last 40% | non-overlapping n |
|---|---|---|---|---|---|---|---|---|---|---|
| 5 | +0.26% | +0.37% | +0.11% | −0.22% | −1.61 | −0.15% (−1.0) | −0.90% (−2.0) | −0.18% | −0.29% | 257 |
| 21 | +0.57% | +1.18% | +0.61% | +0.28% | 1.09 | +0.50% (1.8) | −1.73% (−2.4) | +0.32% | +0.21% | 61 |
| 63 | +2.16% | +4.19% | **+2.03%** | **+1.70%** | **3.38** | +1.94% (3.7) | −0.72% (−0.7) | +1.83% | +1.48% | 21 |

Deflated Sharpe at 63 sessions: **0.751** (0.465 for the uptrend days alone). The luck benchmark for the best of 3 trials is a Sharpe of 0.30 a year; this one has 0.63.

**Bounce, reversed** (`jump-bounce --reverse`). 2010-01-29 – 2026-12-01; bounces on 992 sessions, 4.4 stocks a day on those sessions.

| h | Q1 (bounces) | Q5 (the rest) | Q5 − Q1 gross | net | t (net) | NIFTY up: net (t) | NIFTY down: net (t) | first 60% | last 40% | non-overlapping n |
|---|---|---|---|---|---|---|---|---|---|---|
| 5 | −0.35% | +0.32% | +0.67% | +0.34% | 1.92 | +0.48% (1.9) | +0.12% (0.5) | +0.28% | +0.43% | 199 |
| 21 | −0.40% | +1.38% | **+1.84%** | **+1.51%** | **3.12** | +2.02% (3.0) | +0.76% (1.0) | +0.75% | +2.67% | 47 |
| 63 | −0.90% | +3.06% | **+4.06%** | **+3.73%** | **3.07** | +5.89% (4.1) | +0.49% (0.5) | +3.16% | +4.66% | 16 |

Deflated Sharpe **0.936** at 5 sessions (the best) and **0.893** at 21, the verdict's horizon. The luck benchmark for the best of 3 trials is a Sharpe of 0.12 a year.

**Full period, 2002–2026 (check).**

| Signal | h = 5 net (t) | h = 21 net (t) | h = 63 net (t) | 63: NIFTY up / down | 63: first 60% / last 40% | best DSR |
|---|---|---|---|---|---|---|
| Breakout | −0.33% (−2.6) | +0.20% (0.8) | +1.79% (3.1) | +2.00% / −0.83% | +2.11% / +1.30% | 0.629 |
| Bounce, reversed | +0.15% (1.0) | +1.04% (2.4) | +2.44% (2.3) | +4.36% / −0.13% | +1.29% / +4.25% | 0.857 |

The signs hold in 2002–09 too, with smaller numbers. The bounce effect is mostly in the later years, and in uptrends.

## Why the F&O numbers differ from the cash market's

Over about 60 sessions, the cash-market study (2010–26) found:
- **breakouts:** +2.70% against the equal-weight liquid market;
- **low-volume downtrend bounces:** −6.27%.

The Lab found +2.03% and −4.06% gross over 63 sessions, against the rest of the F&O list. Then come costs and the guard. The reasons:

1. **F&O stocks are large caps.**
   - The cash study's liquid universe holds every stock trading ₹5 cr a day, about a thousand in recent years. The F&O list holds about 180 of the largest.
   - The cash study's worst bounces are small and mid caps in downtrends, which rarely make the F&O list. In the cash study, +4–10% days of the largest stocks (≥ ₹100 cr a day) did worse than the small ones on average (−1.7% against −0.7% at 60 sessions). That's all big days, not these two kinds.
   - So the size effect doesn't go one way. Fewer, larger stocks mean smaller effects for both rules here.
2. **Few events, so little power.**
   - A breakout fired on 30% of the sessions, 1.5 stocks at a time, so each day's spread is one or two stocks against 180.
   - The deflated Sharpe counts non-overlapping holds: only **21** 63-session spreads in 17 years for the breakout, and 16 for the bounce. With so few observations, a t of 3 on overlapping days still leaves a deflated Sharpe of 0.75–0.94.
   - The cash study had 7,562 breakout days across many stocks. Its *portfolio* test also had a modest excess: about +4.8% a year over the universe, t 1.7.
3. **Futures costs.** The cash study's event returns are gross; its backtest charged 0.4% a round trip. The Lab charges two futures round trips on the spread, about 0.33%. That takes the 5-session breakout spread below zero. It matters little at 63 sessions.
4. **A different benchmark.** "The rest of the F&O list that day" (+2.2% over 63 sessions on breakout days) is not the cash study's equal-weight liquid market. The F&O list leans to stocks already in favour, which narrows the gap for breakouts.
5. **Regime.** On the F&O list, breakouts lost money when NIFTY was below its 200-day average (−0.7% at 63 sessions, 116 days). The cash study didn't split by market regime.
6. **Definitions.** These are the same as the cash study's, except the 200-day average:
   - the same liquid filter, volume median, close location, 52-week closing high, results window and +4% to +10% band;
   - the 200-day average is the arithmetic mean of closes; the study used a mean of log prices.

   The two averages differ by a fraction of a percent, and only for closes sitting on the average.

## What ships with this

- **The jump check** (`src/core/screener/jumpCheck.ts`). It labels a stock's latest completed session as breakout, results jump, bounce, low-volume pop, faded or big drop. Each label comes with its numbers and the cash study's line.
- **The chip.** It sits next to the price in the screener rows, the watchlist and the chart legend. Breakout and results jump have a positive tone; bounce, faded and big drop a cautious one; low-volume pop a neutral one. For breakouts and bounces, the tooltip adds this study's line: "…couldn't rule out luck".
- **The "Breakout on volume" screen** (15–30 days group). It applies the breakout rule exactly, on completed sessions. Its receipt (#29) shows the plan's evidence like any screen's; the screen is hidden behind "Show all screens" when that evidence finds no edge.
- **None of it is scored.** The setup score is unchanged, and no factor was added.

## Caveats

- **The rules came from the cash-market study on overlapping data** (2010–26, which includes the F&O stocks). This test is not fully independent. A forward record is the only clean test.
- **Few non-overlapping observations** (16–21 at 63 sessions). The guard's verdict could change either way with a few more years.
- **The breakout effect is an uptrend effect** on the F&O list. In downtrends the sample is small (116 days) and negative.
- **Survivorship:** the F&O list is point in time, with former members included. Before Feb 2012, NIFTY's regime uses the hub's equal-weight NIFTY 50 stand-in, which is built from today's members.
- **Data:** the hub doesn't hold the whole period for 153 symbols (renamed or delisted names whose archive is incomplete). 29 sessions moving more than ±50% were treated as data errors, and the 187–294 observations whose forward window crossed one were left out.
- **The Lab measures from the signal close.** The cash study found the next morning's open about 0.5% higher on average, so buying the open is about 0.5% worse.
- **Results jumps were not tested here.** The Lab has no point-in-time results calendar for 2010–26. The chip's results line is the cash study's only, and that effect faded in 2023–26.

Educational research, not trading advice.
