# Flow v1 study protocol

Registered before running the historical screen. Cash is the primary instrument. Futures are a sensitivity analysis and require separate validation of execution prices, lot sizing and costs before enabling futures picks.

Use the latest twelve complete months of five-minute sessions ending before registration. Freeze the date window, data revision, exchange calendar, tick sizes and point-in-time F&O membership in the report. Record missing bars and reference-data coverage by day and symbol. Exclude sessions with incomplete universe coverage or unknown event eligibility from the primary study. Disclose the resulting selection bias and stop with an inconclusive verdict if the remaining observations cannot establish the criteria.

1. H1. The first eligible setup per stock, direction and session earns at least 0.10R per filled trade after 10 basis points round trip. Require a day-clustered t statistic of at least 2 against zero.
2. H2. The mean paired advantage over a same-stock, same-session, same-direction random entry after 10:00 is at least 0.10R. Use a deterministic hash of the pick identity for the random bar, with the same absolute stop and target distances, exit deadline and costs.
3. H3. Mean net R is positive in each chronological half and separately for longs and shorts. Publish counts, fill rate and unpaired records.
4. H4. Mean net R stays positive at 15 basis points. Require a deflated Sharpe probability of at least 0.95 on daily strategy returns, counting every tried variant and accounting for sample skew and kurtosis.

Reconstruct rankings only at completed five-minute boundaries from cumulative session OHLCV. Never interpolate an intrabar minute. Use only prior sessions for daily references and same-time volume baselines. A pivot becomes observable at confirmation, and an order can fill only after publication. Exclude new entries from 15:15 IST. A limit fill needs one tick of penetration. Assume stop first on ambiguous bars and no favorable target on an ambiguous entry bar. Report gaps through stops at the worse opening price. Time exit at 15:15. Report no-fills separately. A successful five-minute study must be followed by forward validation of minute polling, feed gaps, lease latency and execution costs.

Freeze engine parameters and publish all variants, counts, exclusions and clustered estimates before changing the verdict. Missing evidence leaves the gate inconclusive. Re-test on subsequent non-overlapping quarters. Do not pool a failing forward quarter into earlier results to retain a pass.
