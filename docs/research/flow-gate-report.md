# Flow board research gate — engine v1 report

**Verdict: inconclusive. The board stays a watch list with no proven edge, and alerts stay off.**
Decided 9 Dec 2026 under the protocol and its Addendum A in [flow-gate.md](flow-gate.md), which were
committed before any result was computed. Numbers: [flow-gate-results.json](flow-gate-results.json).
Code: `src/core/flow/replay.ts`, `src/core/flow/gateStats.ts`, `scripts/research/flow/gate-study.ts`.

## In plain words

We replayed the Flow board on every session from 11 Dec 2025 to 9 Dec 2026, a year of 245
sessions. At every 5-minute boundary the replay rebuilt the board the way the live server does, then
scored every stock the engine would have called a pick: whether price came back to the entry (Z), and
then whether it reached the first target, hit the stop or ran to 15:15.

- **Why the verdict is "inconclusive" and not "pass" or "fail":** the protocol only counts sessions
  where every F&O stock's 5-minute bars are known. The hub has no 5-minute history for 18 stocks that
  were in F&O during the year but have since left the list, and none for ICICILIFE before 18 Sep 2026
  (it traded as ICICIPRULI). That leaves **11 complete sessions** (25 Nov to 9 Dec 2026). The study
  plan needs at least 120, so the registered rule gives "inconclusive", whatever the numbers say.
- **What the numbers say anyway:** on all 245 sessions, using the 96% of stock-sessions we do have,
  the engine made 6,891 picks and 1,978 of them filled. They **lost 0.30R per trade after 0.10%
  costs** (day-clustered t −10.9). A random entry in the same stock on the same day, with the same stop
  and target distances, lost 0.29R. So the picks were **no better than chance** (−0.01R, t −0.4), and
  the costs of a tight stop did the rest. The loss shows in both halves of the year, in longs and in
  shorts, and in each of the four pre-registered variants. Not one hypothesis holds in any sample or
  variant. The 11 complete sessions point the same way: −0.39R per trade (t −4.1).
- **Why it loses (description, not a test):** stops sit a median 0.32% from the entry, so a 0.10%
  round trip costs about a third of the risk on every trade (median 0.31R). Before costs the picks
  still averaged −0.07R. Only 29% of picks filled. Of the fills, 12% reached T1, 60% were stopped and
  28% ran to 15:15. The top three on each side change all day, so the board logged about 28 picks a
  session.
- **What this means for the app:** nothing changes in behaviour. The board was already in watch mode
  because no verdict existed. `FLOW_GATE` now records this verdict, so the evidence card shows why.
  Completing the data, which needs a hub backfill of 5-minute bars for the 18 former members, would
  make the registered sample large enough to decide. With a −0.30R mean over 1,978 trades in the
  available universe, though, a pass for v1 is not plausible. This matches Tradex's earlier finding
  of no intraday edge in ORB, VWAP and gap setups.

## What was run

| | |
| --- | --- |
| Window | 11 Dec 2025 – 9 Dec 2026, 245 regular sessions (10 Dec 2025 used only as 5-minute warm-up; the 8 Nov 2026 Muhurat session excluded; the Sunday budget session of 1 Feb 2026 included) |
| Engine | v1 (`FLOW_DEFAULTS`, `FLOW_ENGINE_VERSION = 1`), unchanged |
| Data | Market Data Hub database, read through an immutable read-only URI at 15:10 UTC, 9 Dec 2026, after the 1-year 5-minute backfill job reported done (218/218); 4,012,216 stored 5-minute bars |
| Boards | 72 per session (09:20 … 15:15), 17,640 in all |
| Instrument | cash; 10 bp round trip primary, 15 bp sensitivity |
| Trials counted in the deflated Sharpe | 8 (4 variants × 2 samples) |

### Inputs (point in time)

| Input | Source |
| --- | --- |
| Quotes | cumulative session OHLCV from completed 5-minute bars at each boundary, with no intrabar interpolation |
| 5-minute setups | `buildFlowSetup` on the top 20 per side, as live, with bars from 35 days back seeding ATR |
| Daily references | hub adjusted daily bars before the session (the series the live server reads) |
| Membership | that day's F&O bhavcopy stock futures (206–218 stocks) |
| F&O ban | NSE archive `fo_secban_DDMMYYYY.csv` for all 245 trade dates, read-only from NSE's public archive (the hub had stored it only since 11 Nov 2026) |
| Results / ex-dates | hub `results_events` (results today or next session) and `corporate_actions` (ex-date today), the live rules; earlier tickers mapped through `symbol_changes` |
| Sector | hub F&O list industry, else `nifty500.csv` |
| NIFTY | hub NIFTY 15-minute bars, completed bars only. These exist for 237 sessions, through 27 Nov 2026. No 5-minute NIFTY history is stored |
| ASM/GSM | not available (the live engine also lacks it) |

### Coverage used

| | |
| --- | --- |
| Member stock-sessions | 51,541 |
| With all 75 bars | 49,486 (96.0%) |
| Sessions with every member covered (registered sample) | 11: 25, 26, 27, 30 Nov; 1, 2, 3, 4, 7, 8, 9 Dec 2026 |
| Sessions with ban and results known | 245 of 245 |
| Missing members per session | 0–18 |

Members with no 5-minute session in the hub, by sessions missing: IEX 234, IREDA 234, BAJAJHLDNG 203,
ICICILIFE 190 (before 18 Sep 2026), DALBHARAT 174, EXIDEIND 154, NUVAMA 154, SAMMAANCAP 134, HUDCO 92,
PPLPHARMA 92, TATATECH 92, TORNTPOWER 92, SYNGENE 74, IRCTC 52, IIFL 31, CYIENT 13, HFCL 13, NCC 13,
TITAGARH 13, VEDL 1. All but ICICILIFE and VEDL have left the F&O list since, and the hub's backfill
covers only the current list. **This is survivorship in the data.** In the available-universe sample,
5,393 of the 6,891 V0 picks were on sessions where a missing stock *could* have been stronger at some
minute (its best one-sided move on its daily bar, in avgMoves, exceeded the pick's strength). That
bound is loose, so the real overlap is smaller, but the available-universe numbers are evidence, not
the registered test.

## Results

R is net of the round-trip cost, with the cost added to the risk unit (`scoreFlowPick`), so a stop is
exactly −1R. t values are day-clustered. "Twin" is the same-stock, same-session random entry after
10:00. Every filled pick had a twin (0 unpaired), and no pick was unscorable.

### Registered sample: every member covered (11 sessions, too few to decide)

| Variant | Picks | Filled (rate) | T1 / stop / time | Net R @10bp (t) | Net R @15bp (t) | Twin R | Advantage (t) | 1st half / 2nd half | Longs / shorts | DSR |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **V0** engine v1 | 330 | 90 (27%) | 12 / 58 / 20 | **−0.393 (−4.14)** | −0.456 (−5.38) | −0.507 | +0.114 (1.70) | −0.264 / −0.529 | −0.448 / −0.339 | 0.00 |
| V1 block ≤ 1.5 ATR | 222 | 72 (32%) | 10 / 52 / 10 | −0.458 (−3.78) | −0.525 (−4.98) | −0.546 | +0.088 (1.00) | −0.288 / −0.636 | −0.581 / −0.341 | 0.00 |
| V2 NIFTY agrees | 12 | 4 (33%) | 0 / 4 / 0 | −1.000 (—) | −1.000 (—) | −1.000 | 0.000 (—) | −1.000 / — | −1.000 / — | 0.00 |
| V3 rel. volume ≥ 1.5 | 177 | 46 (26%) | 8 / 27 / 11 | −0.283 (−1.88) | −0.357 (−2.60) | −0.479 | +0.196 (1.37) | −0.290 / −0.272 | −0.435 / +0.003 | 0.00 |

V2 has almost nothing here because NIFTY 15-minute bars stop on 27 Nov 2026.

### Available universe (245 sessions, evidence only)

| Variant | Picks | Filled (rate) | T1 / stop / time | Net R @10bp (t) | Net R @15bp (t) | Twin R | Advantage (t) | 1st half / 2nd half | Longs / shorts | DSR |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **V0** engine v1 | 6,891 | 1,978 (29%) | 243 / 1,180 / 555 | **−0.298 (−10.93)** | −0.370 (−15.23) | −0.285 | **−0.013 (−0.37)** | −0.306 / −0.290 | −0.296 / −0.300 | 0.00 |
| V1 block ≤ 1.5 ATR | 4,924 | 1,613 (33%) | 216 / 1,057 / 340 | −0.329 (−10.55) | −0.407 (−14.80) | −0.262 | −0.068 (−1.63) | −0.330 / −0.329 | −0.330 / −0.329 | 0.00 |
| V2 NIFTY agrees | 2,214 | 582 (26%) | 70 / 335 / 177 | −0.277 (−6.10) | −0.347 (−8.51) | −0.274 | −0.003 (−0.05) | −0.320 / −0.218 | −0.230 / −0.313 | 0.00 |
| V3 rel. volume ≥ 1.5 | 3,544 | 980 (28%) | 128 / 553 / 299 | −0.244 (−6.28) | −0.315 (−9.00) | −0.263 | +0.019 (0.40) | −0.264 / −0.224 | −0.266 / −0.216 | 0.00 |

Halves split the sample's sessions in date order: the first half runs through 12 Jun 2026 (available
universe) or 2 Dec 2026 (registered sample).

### Hypotheses for engine v1 (V0)

| | Criterion | Registered sample (11 sessions) | Available universe (245) |
| --- | --- | --- | --- |
| H1 | ≥ +0.10R per filled trade at 10 bp, t ≥ 2 | −0.393R, t −4.14: **fails** | −0.298R, t −10.93: fails |
| H2 | Paired advantage over the twin ≥ 0.10R (and t ≥ 2, the conservative addition) | +0.114R, t 1.70: **fails** on t (meets the 0.10R point estimate alone) | −0.013R, t −0.37: fails |
| H3 | > 0 in each half and for longs and shorts | all four negative: **fails** | all four negative: fails |
| H4 | > 0 at 15 bp and DSR ≥ 0.95 | −0.456R, DSR 0.00: **fails** | −0.370R, DSR 0.00: fails |
| Sufficiency | ≥ 120 sessions, ≥ 100 fills, ≥ 30 per side, ≥ 20 per half | 11 sessions, 90 fills: **not met** → inconclusive | (not the registered sample) |

### Deflated Sharpe

The daily strategy return is the sum of the session's net R over filled trades (1R risk each), and 0
on sessions without a trade. We follow Bailey & López de Prado (2014), *The Deflated Sharpe Ratio*,
JPM 40(5). The expected maximum Sharpe of 8 unskilled trials is SR₀ = √V·((1−γ)Φ⁻¹(1−1/N) +
γΦ⁻¹(1−1/(Ne))), with V the variance of the 8 daily Sharpe estimates. That gives SR₀ = 0.501 per
day. The value is large because the 11-session estimates are noisy. Then
DSR = Φ((SR − SR₀)√(T−1) / √(1 − γ₃SR + (γ₄−1)/4·SR²)). For V0 on the available universe,
SR = −0.634 per day (skew −0.25, kurtosis 3.30, T = 245), and the DSR is 0.00. Every Sharpe is
negative, so even with SR₀ = 0 no trial would come near 0.95.

### Where the loss comes from (descriptive, not tested; available universe, V0)

| | |
| --- | --- |
| Median stop distance (Z to S1) | 0.32% of price |
| Median cost of a 10 bp round trip, in R | 0.31R |
| Mean R before any cost | −0.07R |
| Median T1 distance | 2.9R |
| Picks per session | 28 |
| Picks by hour (09:30–15:10) | 09h 811, 10h 2,127, 11h 1,480, 12h 958, 13h 717, 14h 635, 15h 163 |
| Mean net R by pick rank 1 / 2 / 3 (filled) | −0.21 / −0.33 / −0.33 (522 / 606 / 850 trades) |

## Notes and deviations

- **Session filter fixed before analysis.** The first full replay used a weekend filter to drop the
  Muhurat session. That filter also dropped the Sunday budget session of 1 Feb 2026, which Addendum A
  counts as a regular session. The run was discarded before any statistic was computed, the filter
  was changed to "a session that opens at 09:15", and the study was re-run (245 sessions).
- **F&O ban list** came from NSE's public archive, not the hub, because the hub had stored only 20
  trade dates. It is the same file the hub reads, published the evening before each trade date.
- **NIFTY** comes from 15-minute bars, so the tag lags by up to 10 minutes, and it is unknown after
  27 Nov. This affects only the tag and V2, never V0's picks.
- **H2's t ≥ 2** is an addition registered in Addendum A, because the protocol is silent on
  significance for H2. It changes nothing here.

## Limitations

- **One regime:** a single year (Dec 2025 – Dec 2026) and one market environment.
- **5-minute boundaries, not minute polling:** live boards run every minute on hub quotes, so live
  picks can come up to 4 minutes earlier, at slightly different prices.
- **Socket lease:** the replay assumes every stock the live job would lease was granted.
- **Cash costs:** a fixed 10/15 bp round trip and a one-tick fill rule. There is no queue position,
  impact or STT detail, and futures were not studied.
- **Prices:** prices are back-adjusted for later splits and bonuses, as the hub stores them. Only the
  tick size depends on the price level.
- **Data coverage:** the data is incomplete (survivorship, above). ASM/GSM lists are unknown. Sectors
  are today's classification. Results dates are as stored, so a rescheduled meeting may show its
  final date.
- **Live database read:** the hub database was read live through an immutable URI, which ignores
  uncheckpointed WAL pages. The backfill had finished and the counts matched the hub's own status.

## What it would take

- **To decide v1 under the protocol:** the hub needs 5-minute bars for the 18 former members, and
  ICICILIFE's history under ICICIPRULI. Then re-run the two commands below unchanged. The
  available-universe result says a v1 pass is not plausible.
- **To adopt a variant:** none of them is close. Any rule change would need a new
  `FLOW_ENGINE_VERSION`, a new pre-registered study, and then forward validation on minute polling.
  Under the protocol, that also means re-testing on later non-overlapping quarters.
- **Forward record:** the live board keeps logging and scoring its picks in watch mode, and the
  evidence card shows that forward record next to this verdict.

## Reproduce

```sh
# NSE ban files for the window in a directory, e.g. from
#   https://nsearchives.nseindia.com/archives/fo/sec_ban/fo_secban_DDMMYYYY.csv
# and the hub's F&O list (GET /v1/universe/fno) saved as JSON, then:
npx jiti scripts/research/flow/gate-study.ts replay --from 2025-12-11 --to 2026-12-09 \
  --out <dir> --workers 5 --ban <ban dir> --universe <fno.json>
npx jiti scripts/research/flow/gate-study.ts analyze --in <dir> --out docs/research/flow-gate-results.json
```

The replay takes about 4–5 s per session on one core and reads the hub database read-only.

This is research, not trading advice.
