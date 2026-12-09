# Flow v1 study protocol

Registered before running the historical screen. Cash is the primary instrument. Futures are a sensitivity analysis and require separate validation of execution prices, lot sizing and costs before enabling futures picks.

Use the latest twelve complete months of five-minute sessions ending before registration. Freeze the date window, data revision, exchange calendar, tick sizes and point-in-time F&O membership in the report. Record missing bars and reference-data coverage by day and symbol. Exclude sessions with incomplete universe coverage or unknown event eligibility from the primary study. Disclose the resulting selection bias and stop with an inconclusive verdict if the remaining observations cannot establish the criteria.

1. H1. The first eligible setup per stock, direction and session earns at least 0.10R per filled trade after 10 basis points round trip. Require a day-clustered t statistic of at least 2 against zero.
2. H2. The mean paired advantage over a same-stock, same-session, same-direction random entry after 10:00 is at least 0.10R. Use a deterministic hash of the pick identity for the random bar, with the same absolute stop and target distances, exit deadline and costs.
3. H3. Mean net R is positive in each chronological half and separately for longs and shorts. Publish counts, fill rate and unpaired records.
4. H4. Mean net R stays positive at 15 basis points. Require a deflated Sharpe probability of at least 0.95 on daily strategy returns, counting every tried variant and accounting for sample skew and kurtosis.

Reconstruct rankings only at completed five-minute boundaries from cumulative session OHLCV. Never interpolate an intrabar minute. Use only prior sessions for daily references and same-time volume baselines. A pivot becomes observable at confirmation, and an order can fill only after publication. Exclude new entries from 15:15 IST. A limit fill needs one tick of penetration. Assume stop first on ambiguous bars and no favorable target on an ambiguous entry bar. Report gaps through stops at the worse opening price. Time exit at 15:15. Report no-fills separately. A successful five-minute study must be followed by forward validation of minute polling, feed gaps, lease latency and execution costs.

Freeze engine parameters and publish all variants, counts, exclusions and clustered estimates before changing the verdict. Missing evidence leaves the gate inconclusive. Re-test on subsequent non-overlapping quarters. Do not pool a failing forward quarter into earlier results to retain a pass.

## Addendum A — study plan for engine v1 (registered 9 Dec 2026, before any result was computed)

Written and committed before the replay was run on any day for results. Everything below is fixed
for the v1 verdict; anything not listed here was not tried. Where the protocol above is silent, the
choice is the conservative one and says so.

### Window, calendar, data revision

- **Window:** every regular NSE session from **11 Dec 2025 to 9 Dec 2026** inclusive (the F&O
  bhavcopy days in the hub, `nse_days` dataset `fo_bhav`). The hub's 5-minute store starts on
  10 Dec 2025, so that session is used only as warm-up (ATR seeding needs a prior session) and is not
  scored. The Muhurat session of 8 Nov 2026 (14 bars, not a regular session) is excluded. Expected:
  245 sessions.
- **Data revision:** the hub SQLite database read through an immutable read-only URI at the time of
  the final run; the report records the run time, the bar count read and the Tradex commit.
- **Final run:** when the hub's 1-year 5-minute backfill job shows done, or after 23:30 IST on
  9 Dec 2026, whichever comes first. Development runs before that use a handful of days only to check
  the code, and their aggregate numbers are not looked at.

### Inputs (point in time)

| Input | Source | As of |
| --- | --- | --- |
| 5-minute bars | hub `candles` tf `5m` (09:15–15:25, 75 bars a session) | completed bars only at each boundary |
| Daily references (avgMove, previous high/low/close, averages) | hub `candles` tf `1d`, the same split/bonus-adjusted series the live server reads | sessions before the day |
| F&O membership | stocks in that day's F&O bhavcopy (`fo_futures`) | the day |
| F&O ban | NSE's archive `fo_secban_DDMMYYYY.csv` for the trade date, fetched read-only from NSE's public archive (the same file the hub reads; the hub has stored it only since 11 Nov 2026) | published the evening before |
| Results | hub `results_events` (board meetings from NSE's PR files): date = day → `results_today`, date after the day up to the next session → `results_next` (the live rule) | announced ≥ 2 working days ahead by regulation |
| Ex-dates | hub `corporate_actions` with ex-date = day, any purpose (the live rule) | the day |
| Sector | the hub's F&O list industry, else `data/universe/nifty500.csv`, else "Unknown" (the live rule) | current classification |
| NIFTY strength | hub NIFTY **15-minute** bars (no 5-minute NIFTY history is stored), completed bars only, avgMove from NIFTY daily bars; null on sessions without them | completed 15m bars |

ASM/GSM lists are not available point in time (nor to the live engine); this is a disclosed gap, not
an exclusion. 5-minute and daily prices are back-adjusted for later splits/bonuses (the hub stores
them that way); every rule is scale-free except the tick size, which is taken on the adjusted price.

### Replay (how a board is rebuilt)

`src/core/flow/replay.ts` steps every completed 5-minute boundary from 09:20 to 15:15. Each stock's
quote is its cumulative session OHLCV from completed bars (open of the 09:15 bar, high/low of
completed bars, close of the last completed bar, summed volume); nothing is interpolated. It then
does what the live job does each minute: a first board without setups to find the top 20 per side,
5-minute setups for those rows (`buildFlowSetup`), the same-time volume baseline, NIFTY strength,
and the final `buildFlowBoard` with the day's earlier picks carried forward (first record sticks).
All live symbols are assumed granted on the socket lease. Picks are scored with `scoreFlowPick`
unchanged (fill needs one tick through Z after publication, stop first on ambiguous bars, no target
on the entry bar, gaps through the stop at the worse open, exit at the 15:15 open, random twin after
10:00 from a hash of the pick id).

### Samples and exclusions

- A **stock-session** is covered when the stock has all 75 bars of the session.
- **Event eligibility is known** for a session when its NSE ban file was fetched and the hub's PR
  dataset is `ok` for it. Sessions without known event eligibility are excluded from every sample.
- **Primary sample (protocol):** sessions where **every** F&O member of the day is covered.
- **Secondary sample (available universe):** every session with known event eligibility; members
  without a covered session are left out of that day's board. This is a disclosed selection bias:
  a missing stock's own picks are absent, and it could have outranked a recorded pick. The report
  counts, per session, the missing members, and how many recorded picks a missing member could have
  outranked (its best possible one-sided strength from its daily bar exceeds the pick's strength).
- **Sufficiency (primary):** the primary sample can establish the criteria only with ≥ 120 sessions,
  ≥ 100 filled V0 trades, ≥ 30 filled trades on each side and ≥ 20 in each chronological half.
  Otherwise the v1 verdict is **inconclusive**, whatever the secondary sample shows; the secondary
  sample is then reported as evidence only.
- Picks `scoreFlowPick` cannot score (incomplete path) are counted and listed, not scored.

### Variants (every one that will be run)

Each variant is a filter on V0's pick records at the pick minute (a filtered-out pick does not free
its slot for the next stock), so all four come from one replay:

| Id | Rule |
| --- | --- |
| V0 | Engine v1 exactly as it runs live (the primary engine). |
| V1 | V0 picks whose active block height (top − bottom) ≤ 1.5 × the 5-minute ATR at the pick minute. |
| V2 | V0 picks whose `niftyAgrees` tag is true (NIFTY's one-sided side matches; sessions without NIFTY bars give V2 no trades). |
| V3 | V0 picks with relative volume ≥ 1.5 at the pick minute (`relVolume` tag; picks without a baseline are dropped). |

No other variant, parameter or filter will be tried for this verdict. A variant passing does not
change the v1 verdict; adopting it would need a new engine version and its own forward validation.

### Statistics

- **Net R** per filled pick at 10 bp round trip (cash, primary) as `scoreFlowPick` computes it; the
  15 bp figure recomputes the same trade's exit with 0.15% cost in both numerator and risk.
- **Day-clustered t:** mean ÷ the cluster-robust standard error with day clusters,
  √(G/(G−1) · Σ_days (Σ_trades (r − r̄))²) ÷ n.
- **Paired advantage:** r − twinR for filled picks with a twin; unpaired picks are counted.
- **Halves:** the sample's sessions split in date order into a first ⌈T/2⌉ and the rest.
- **Daily strategy return:** the sum of net R of the variant's filled trades that session (1R risk
  per trade), 0 on sessions without one, over all T sessions of the sample.
- **Deflated Sharpe** (Bailey & López de Prado 2014, "The Deflated Sharpe Ratio", JPM 40(5)):
  DSR = Φ((SR − SR₀)·√(T−1) ÷ √(1 − γ₃·SR + (γ₄ − 1)/4 · SR²)) with SR the non-annualized daily
  Sharpe, γ₃ its sample skewness, γ₄ its (non-excess) kurtosis, and
  SR₀ = √V · ((1 − γ)·Φ⁻¹(1 − 1/N) + γ·Φ⁻¹(1 − 1/(N·e))), γ = 0.5772 (Euler–Mascheroni), V the
  variance of the daily Sharpe ratios across the N trials. **N = 8**: the four variants on both
  samples (every Sharpe computed counts as a trial).

### Decision for engine v1 (V0 on the primary sample)

- H1: mean net R ≥ 0.10 and day-clustered t ≥ 2.
- H2: mean paired advantage ≥ 0.10R, and (conservative addition where the protocol is silent) its
  day-clustered t ≥ 2.
- H3: mean net R > 0 in each chronological half, and for longs and shorts separately.
- H4: mean net R > 0 at 15 bp, and DSR ≥ 0.95.
- **pass** only if the sample is sufficient and H1–H4 all hold; **fail** if it is sufficient and any
  fails; **inconclusive** if it is not sufficient. The verdict is written to `src/core/flow/gate.ts`.

## Quarterly re-test (added 10 Dec 2026, before any re-test was run)

The protocol above says to re-test on subsequent non-overlapping quarters and never to pool a
failing quarter into earlier results. This section fixes how; it does not change the protocol or
Addendum A.

- **Window.** A calendar quarter (or the remainder of one) of completed sessions that starts
  **after** the last day of every window already used: the v1 study (11 Dec 2025 – 9 Dec 2026)
  and every committed re-test (`docs/research/flow-gate-retest-<from>_<to>.json`). The first is
  10 Dec 2026 – 31 Mar 2027, run in the first week of April 2027; then each calendar quarter.
- **Run.** `npm run flow:retest -- --from YYYY-MM-DD --to YYYY-MM-DD` (optionally `--ban <dir>`
  of NSE `fo_secban_DDMMYYYY.csv` files and `--universe <fno.json>` as in the report; without
  `--ban` the hub's stored ban lists are used). It refuses an overlapping or unfinished window,
  replays the window with `scripts/research/flow/gate-study.ts` exactly as the v1 study did (same
  engine version, inputs, variants V0–V3, samples and statistics, N = 8 trials for the deflated
  Sharpe), analyzes the window **on its own**, and prints the verdict. It reads the hub database
  through an immutable URI, never calls the broker and never edits `FLOW_GATE`.
- **Decision.** The registered H1–H4 on V0 in the registered sample (every F&O member covered,
  ban and results known). Because a quarter has about 62 sessions, the sufficiency floor for a
  re-test is **≥ 40 sessions**, ≥ 100 filled V0 trades, ≥ 30 per side and ≥ 20 per chronological
  half; below it the quarter is **inconclusive**. (Code: `src/core/flow/retest.ts`.)
- **What it changes.**
  - Gate in force is **pass**: a passing quarter keeps it. A failing **or inconclusive** quarter
    drops the board to watch mode: `FLOW_GATE.verdict` becomes `fail`, with that quarter's report.
    Getting back to picks needs a new pre-registered study and forward validation.
  - Gate in force is not a pass (engine v1 today: inconclusive): the quarter is evidence only and
    cannot turn picks on, whatever it shows. A rule change still needs a new engine version and its
    own registered study.
- **Record.** Commit the printed `results.json` as `docs/research/flow-gate-retest-<from>_<to>.json`
  with a short report next to it, whatever the verdict, so the next window starts after it. Failed
  or inconclusive quarters are reported, not dropped.
