# Does the value screen pick stocks? A point-in-time check, May 2023 – Nov 2026 (issue #105)

**Verdict: no edge we can show yet, and the model portfolio lagged NIFTY 500.**
I rebuilt the screen as of every month end from May 2025 to November 2026, using only
statements already published on each date and prices up to that day. Over those 18
months, its composite ranked the next month's returns only slightly better than
chance: mean rank IC **+0.040** (t 2.5 on 18 non-overlapping months). The top fifth
beat the bottom fifth by only **+0.5% a month**, with t 0.9. Over 12 months, the
bottom fifth did *better* (7 overlapping dates, so this is weak evidence either way).

The balanced model portfolio was rebalanced monthly, net of 0.3% round-trip costs.
It returned **+0.2%** over the 18 months (+0.5% with the round-1 rules). NIFTY 500
returned **+7.2%**, and the equal-weighted universe +6.4%. Drawdowns were similar
(−12.7% vs −13.8%).

The screen's parts don't pull in the same direction. **Trend** (residual momentum,
12-1 momentum, distance from the high) is the only part that works on both windows
and in two of three sub-periods: top fifth minus bottom fifth +4.1% over 3 months,
t 2.8, positive on 82% of 40 dates. Over 2023–26, **value** was flat and **quality**
negative (a junk rally).

Two of the new warnings have the strongest evidence in this note:
- `one_off_profit` companies trailed the universe by 2.9% over 3 months, 5.7% over
  6 and 13.8% over 12.
- `unexplained_drop` companies trailed by about 2%.

So both now keep a company off the shortlists and out of the model portfolio.

**Weights are unchanged**, even though a heavier trend weight tested better (see
"What I didn't change"). The sample is 3.5 years, with only 18 months of the full
composite, and the gain was small and failed in the middle sub-period.

## Question

Would buying what the screen likes, the top of the composite or the model portfolio,
have beaten the market? And do the round-2 changes improve on round 1:
- a clean P/E,
- earnings momentum,
- the new warnings,
- portfolio exclusions and tie-breaks?

## Setup

- **Engine:** `src/core/value` exactly as shipped, called as of each month end
  (`buildValueScreen` with `asOf` = NIFTY 500's last session of the month).
  Variants re-score the same candidates with `scoreNonFinancials`.
- **Statements:** the 1,216 Yahoo seed dumps of the 6 Dec 2026 research run, in the
  hub's shape. `availableFrom` uses the hub's rule (market-data-hub#65,
  `deriveAvailability`):
  - the latest results board meeting in the 75 days after the period end, plus one
    day (`results_events` in hub.db, read-only);
  - otherwise the SEBI LODR deadline: 45 days after a quarter, 60 after a fiscal
    year and after the quarter that ends one.

  Only periods public by the date are read.
- **Prices:** hub.db `cash_bhav` closes (EQ/BE/BZ), adjusted for later
  splits, bonuses and demergers with `adjustment_factors`, 8 years back. NIFTY 500
  from `index_closes`.
- **Liquidity on each date** (as `/v1/market/liquidity` computes it): the median
  traded value over the last 60 sessions, and the sessions traded up to the date.
- **`restructured`:** demergers and mergers in the ~20 months before each date.
- **Universe and dates:**
  - Universe: the screen's own (≥ ₹1 cr a day, ≥ 260 sessions, market cap ≥ ₹1,000 cr), 720–1,110 companies a date.
  - The full composite needs revenue CAGR or a 4-quarter TTM. Yahoo's 4–5 fiscal years and 5–7 quarters give that for most companies only once FY25 results are public. So:
  - **Composite tests:** May 2025 – Nov 2026, 19 dates; 18 with a 1-month forward return, 7 with 12 months.
  - **Component tests:** May 2023 on (43 dates), because value, quality and trend exist from then. They include a composite without growth (0.40 V + 0.35 Q + 0.15 T, rescaled).
- **Forward returns:**
  - Close to close, 1, 3, 6 and 12 calendar months after the date.
  - Quintiles of the composite (Q5 = best), equal-weight, before costs.
  - The 3, 6 and 12-month windows overlap, so t-stats use about n/h independent observations.
  - IC is the rank correlation of the score with the forward return.
- **Portfolios and lists:**
  - Each date's holdings (balanced profile unless named), held one month and rebalanced.
  - Weights drift between rebalances.
  - Costs: 0.3% × one-way turnover (a full replacement costs a 0.3% round trip).
  - Benchmarks: NIFTY 500 (price index) and the equal-weighted scored universe.
- **Harness:** run offline from the maintainer's machine, because the seed dumps aren't
  in the repo. It has three parts:
  - a Python builder (dumps + hub.db → the engine's input);
  - a TypeScript runner bundled with esbuild that imports `src/core/value`;
  - a pandas analysis.

## Results

### The composite (May 2025 – Nov 2026)

Mean forward return by composite quintile (Q1 = worst, Q5 = best), averaged over dates.

| Engine | Horizon | Dates | Q1 | Q2 | Q3 | Q4 | Q5 | Q5 − Q1 (t) | IC (t) |
|---|---|---|---|---|---|---|---|---|---|
| Round 1 | 1 m | 18 | +0.3% | +0.7% | +0.5% | +0.6% | +0.8% | +0.5% (0.9) | +0.040 (2.5) |
| Round 1 | 3 m | 16 | +0.9% | +1.6% | +0.5% | +1.3% | +1.1% | +0.2% (0.1) | +0.044 (1.2) |
| Round 1 | 6 m | 13 | +4.2% | +3.7% | +2.5% | +3.5% | +3.0% | −1.1% (−0.2) | +0.039 (0.7) |
| Round 1 | 12 m | 7 | +10.0% | +5.9% | +4.0% | +4.1% | +6.6% | −3.4% (−2.4) | +0.032 (1.8) |
| **Round 2** | 1 m | 18 | +0.3% | +0.7% | +0.5% | +0.6% | +0.8% | +0.5% (1.0) | +0.040 (2.5) |
| **Round 2** | 3 m | 16 | +0.8% | +1.6% | +0.6% | +1.2% | +1.3% | +0.4% (0.2) | +0.044 (1.3) |
| **Round 2** | 6 m | 13 | +4.1% | +3.5% | +2.6% | +3.3% | +3.4% | −0.7% (−0.1) | +0.041 (0.7) |
| **Round 2** | 12 m | 7 | +10.1% | +5.4% | +4.3% | +3.8% | +7.0% | −3.1% (−1.7) | +0.035 (2.0) |

The universe averaged +0.6%, +1.1%, +3.4% and +6.1% over the four horizons. The ICs
are positive but small, and the quintiles are not monotonic.

The 12-month column has 7 dates, all starting in mid-2025. Their losers bounced
hardest, and only today's survivors are in the data (see Caveats). Read it as noise.

### The parts (May 2023 – Nov 2026, 43 dates)

| Score | 1 m Q5 − Q1 (t) | 3 m | 6 m | 12 m | 3 m IC (t) |
|---|---|---|---|---|---|
| Value | +0.2% (0.4) | +0.3% (0.2) | +0.4% (0.1) | +2.6% (0.3) | +0.029 (1.4) |
| Quality | −0.6% (−1.3) | −2.6% (−1.7) | −6.1% (−1.7) | −10.8% (−1.4) | −0.009 (−0.3) |
| Trend | +1.3% (2.2) | **+4.1% (2.8)** | **+7.9% (2.4)** | +12.2% (1.3) | +0.065 (2.2) |
| Composite without growth | +0.3% (0.8) | +0.4% (0.3) | +0.1% (0.1) | +0.3% (0.1) | +0.032 (1.5) |

Trend's 3-month spread, by sub-period:

| Period | Q5 − Q1 | IC |
|---|---|---|
| May 2023 – Jun 2024 | +7.0% | +0.108 |
| Jul 2024 – Jun 2025 | +0.3% | −0.012 |
| Jul 2025 – Nov 2026 | +4.6% | +0.086 |

### Round-2 variants of the composite (same candidates, May 2025 on)

| Variant | 1 m IC | 3 m Q5 − Q1 | 6 m Q5 − Q1 | 12 m Q5 − Q1 | Verdict |
|---|---|---|---|---|---|
| Round 1 | +0.040 | +0.2% | −1.1% | −3.5% | — |
| Clean earnings yield (TTM profit ex unusual items after 25% tax) | +0.040 | +0.5% | −0.8% | −2.9% | adopted: never worse, slightly better at 3–12 m |
| + earnings surprise in growth | +0.040 | +0.4% | −0.7% | −2.9% | adopted on outside evidence (see below) |
| EV floored at half the market cap | +0.040 | +0.2% | −1.1% | −3.5% | not adopted: no effect |
| Weights 35/30/10/25 (more trend) | +0.050 | +1.8% | +2.0% | −0.3% | not adopted (see below) |
| Weights 30/25/10/35 | +0.057 | +3.0% | +4.3% | +4.4% | not adopted |
| No growth (45/40/0/15) | +0.035 | −0.1% | −1.1% | −3.6% | — |

Single signals, May 2025 on: 1-month IC, and the 3-month top-minus-bottom quintile spread.

| Signal | 1 m IC (t) | 3 m Q5 − Q1 |
|---|---|---|
| Delivery % (60-session mean) | **+0.068 (2.6)** | +1.0% |
| Clean earnings yield | +0.020 (1.3) | +0.5% |
| Headline earnings yield | +0.016 (1.1) | −0.0% |
| Peer cheapness (EBIT/EV within industry) | +0.000 (0.0) | −0.5% |
| Shareholder yield | +0.024 (1.1) | −2.0% |
| Earnings surprise (Δ quarterly profit YoY ÷ market cap) | −0.043 (−1.3), **4 dates only** | — |
| Quarterly profit YoY | −0.021 (−0.4), 4 dates only | — |

### Flags: mean forward return minus the universe's (May 2025 on)

| Flag | Per date | 1 m | 3 m | 6 m | 12 m |
|---|---|---|---|---|---|
| **one_off_profit** | 49 | −0.6% | −2.9% | −5.7% | −13.8% |
| **unexplained_drop** | 45 | −0.3% | −2.0% | −1.9% | −2.9% |
| thin_data | 4 | +2.4% | +6.3% | +20.5% | −9.8% |
| loss | 122 | −0.6% | −1.7% | −2.7% | −5.6% |
| earnings_spike | 125 | −0.2% | −0.2% | −1.2% | −4.3% |
| levered | 214 | −0.2% | −0.6% | −1.0% | −1.7% |
| falling_knife | 33 | +0.3% | +0.1% | −3.0% | −5.6% |
| cash_conv | 153 | +0.2% | +1.7% | +3.6% | +7.4% |
| weak_fscore | 58 | −0.2% | +0.4% | +2.8% | +9.4% |
| accruals | 89 | +0.4% | +2.5% | +5.4% | +10.7% |
| mscore | 153 | +0.1% | +0.9% | +2.0% | +4.3% |

### Model portfolio and lists, rebalanced monthly, net of costs (Jun 2025 – Nov 2026)

| | Round 1 | Round 2 | NIFTY 500 |
|---|---|---|---|
| Conservative | +1.6% (DD −12.2%) | +0.6% (DD −13.0%) | +7.2% (DD −13.8%) |
| Balanced | +0.5% (DD −12.0%) | +0.2% (DD −12.7%) | |
| Aggressive | −0.2% (DD −12.2%) | +0.1% (DD −12.7%) | |
| List: core | −0.6% | −1.7% | |
| List: small | +3.9% | +9.9% | |
| List: fin | +15.2% | +12.4% | |
| List: hist | +11.0% | +12.1% | |
| List: cyclical | +16.4% | +12.3% | |

The tracking error of a 30-stock basket over 18 months is roughly ±13%, so every
round-1 vs round-2 difference in this table is noise. Turnover was 26–31% a month
for the portfolios.

One intermediate run had the new portfolio exclusions and the round-1 scores and
lists. It returned +1.8% for the balanced profile. That is the same noise band.

## What changed, and why

| Change | Evidence | Where |
|---|---|---|
| Value's earnings yield uses TTM profit ex unusual items (after 25% tax) | Never worse than headline in the variant test, a little better at 3–12 months; the clean yield's IC beats the headline's at every horizon. And it's what the measure means: a one-off gain isn't a yield. | `scoring.ts` |
| Growth = mean(revenue CAGR, TTM growth, **earnings surprise**) | Can't be tested here: the surprise needs the same quarter a year earlier, which Yahoo's 5–7 quarters give for most companies only from ~Aug 2026 (4 dates). The evidence is outside: post-earnings-announcement drift (Ball & Brown 1968; Bernard & Thomas 1989), including in India. Its weight is at most 1/3 of growth's 10%. | `metrics.ts`, `scoring.ts` |
| `one_off_profit` and `unexplained_drop` keep a company off every list | Both underperformed at 3, 6 and 12 months, `one_off_profit` heavily. They stay in Explore, flagged. `passes` (the excluding flags) is unchanged, so the contract holds. | `lists.ts` |
| The model portfolio skips `one_off_profit`, `unexplained_drop` and `thin_data` | The first two as above. `thin_data` is too rare to measure (4 a date): it is skipped on principle, because the scores rest on one or two years. | `portfolio.ts` |
| Near-ties in a bucket (same total to the hundredth) go to the cheaper-vs-peers, then the higher-delivery name | Delivery % has the best single-signal IC here (+0.068, t 2.6). Peer cheapness is flat. Both act as tie-breakers only: neither is strong or long enough to score on. | `portfolio.ts` |

## The five names the research run dropped by hand

| Name | Run's reason | Now (2 Dec 2026) |
|---|---|---|
| ASHOKA | P/E 1.3 from one-off asset-sale gains | **Caught.** `one_off_profit`: unusual items are 95% of pre-tax profit; clean P/E 12.3 vs headline 1.4. Off every list, not held. |
| PGHH | −50% in a year; falling knife | **Caught.** `unexplained_drop` (−45% in a year, residual momentum −4.4). It was on core and hist; now it's on neither, and not held. |
| SOTL | TTM profit +222%: likely one-off | **Already caught** by `earnings_spike`: kept off core and small and out of the cyclical bucket. Still shown on the cyclical list, as in round 1. |
| ROUTE | −45% in a year with no explanation found | **Not caught.** On 2 Dec it is −36% in a year with *positive* residual momentum (+2.4), and Yahoo is missing its year-ago quarter, so no YoY can be measured. It stays on the small list and in the portfolio; the risks line says "Down 36% over the last year". |
| PTC | EV distorted by its NBFC subsidiary's cash | **Not caught.** Its consolidated cash (₹4,585 cr) exceeds its market cap (₹4,054 cr), so EBIT/EV is 74%. Flooring EV at half the market cap changed no ranking (it's still the cheapest of its industry), and nothing in the statements says the cash belongs to a subsidiary. It is on no list (its total is 0.61). |

## What I didn't change, and why

- **Weights (40/35/10/15).** Moving weight to trend raised the IC at every horizon on
  both windows:
  - 3-month IC 0.044 → 0.063 (May 2025 on);
  - 0.032 → 0.045 without growth (2023 on).

  But the quintile spreads stayed insignificant (t < 1 for 35/30/10/25). The gain
  vanished in Jul 2024 – Jun 2025, when momentum itself failed. And it would turn
  the value screen into a momentum screen on 3.5 years of data. Momentum's place
  is well documented elsewhere (NSE's momentum indices; Tradex's own
  [residual-momentum.md](residual-momentum.md)). Revisit when the hub's
  statements reach back further.
- **The excluding flags.** `cash_conv`, `weak_fscore`, `accruals` and `mscore`
  companies *beat* the universe in this sample. That is the 2023–25 low-quality
  rally. The flags rest on decades of evidence (Sloan 1996; Piotroski 2000; Beneish
  1999), and three years of one market regime is not a reason to drop them.
- **`thin_data`, `one_off_profit` and `unexplained_drop` stay warnings, not exclusions.**
  This keeps `ValueFlag`/`EXCLUDING_FLAGS` in the contract as they were. Where the
  evidence supports it, the lists and the portfolio exclude them instead.
- **Peer cheapness and shareholder yield** are shown, not scored. Peer cheapness is
  already a quarter of the Value score (the within-industry EBIT/EV term). On its
  own it had no IC, and shareholder yield's spread was negative.
- **The EV floor:** no effect, see PTC.

## Caveats

- **Survivorship.** Only companies with a seed dump are in the data: those listed
  and liquid enough in December 2026. Companies that collapsed or delisted since
  2023 are missing. This flatters every portfolio and the low-score quintile most,
  because survivors among the cheap and broken recovered.
- **Restatements.** Yahoo serves today's view of each period, restated where the
  company restated it. A date's screen sees the restated numbers from the day the
  period was first published. Share counts are today's (`quote.sharesOutstanding`),
  so market caps before an issue or buyback are off by its size.
- **Short sample.** 18 months for the full composite (19 dates), 3.5 years for
  the parts. One market regime dominates: the 2023–24 small-cap and low-quality
  rally, then its 2025 unwind. No test here can separate a real effect of a few
  percent a year from luck.
- **Availability dates are estimates where no board meeting is recorded.** The
  hub's deadline rule is conservative (most companies file earlier), so it
  shouldn't look ahead.
- **The model portfolio was built by today's rules on each date.** The research run
  picked its portfolio by hand, so this tests the rules, not that run.
- **Costs:** 0.3% round trip on turnover, no impact cost. Small-cap baskets would
  pay more.

## Data notes from building round 2

- **Earnings acceleration** needs the same quarter a year before the previous one:
  6 quarters with net income. Yahoo's older quarterly columns often lack it, so on
  2 Dec 2026 it exists for 3 of 1,112 companies, and quarterly YoY for 596. The hub
  never deletes a period it has stored (market-data-hub#65), so both fill in as it
  keeps fetching.
- **Delivery %** is the mean of the last 60 sessions' NSE delivery % from the daily
  bars (`dp`). It is the liquidity list's last-session figure only when the bars
  carry fewer than 20 values (the screen's notes say how many).
- **Buybacks** ("Repurchase Of Capital Stock") are read when the hub serves a
  `buybacks` value. Until then, shareholder yield is dividends only, and the screen
  says so.
