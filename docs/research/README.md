# Tradex Charts — research notes

Sourced background for the chart's indicators, layout presets and drawing tools.
Some notes were written for earlier versions of the app; where code paths or counts
differ, the code and [ARCHITECTURE.md](../../ARCHITECTURE.md) are authoritative.
Every URL listed in these notes was opened and checked while building the feature,
except where a note marks a source *(search)*: those were read through search
results only, because the site was unreachable from the development environment.

| Note | Covers |
|---|---|
| [indicators.md](indicators.md) | Formula, defaults and Indian-market usage for all 31 indicators (`src/core/indicators/indicators.ts`) |
| [presets.md](presets.md) | Background for the layout presets (the app now ships two: Swing and BTST — see `src/terminal/presets.ts`), timeframes, indicator parameters and why (`src/terminal/presets.ts`) |
| [patterns.md](patterns.md) | Automatic chart patterns and S/R zones: detection rules, false-positive checks on random walks, plan levels (pattern stop, measured target, chandelier trail) (`src/core/indicators/patterns.ts`) |
| [platform-review.md](platform-review.md) | Review of the live terminal vs TradingView / Kite / Fyers / Chartink: chart-label and axis fixes, alerts, order ticket (GTT OCO, NSE tick sizes), backlog |
| [drawings.md](drawings.md) | Behaviour of the drawing tools, incl. Long/Short position (`src/chart/drawings.ts`) |
| [lottery-max-volatility.md](lottery-max-volatility.md) | Signal Lab test of MAX, MAX(5) and 20/60-day volatility on the F&O list, 2002–26 (issue #26): no edge after costs, the score is unchanged |
| [sector-rotation.md](sector-rotation.md) | RRG-style sector quadrants (documented approximation), sector momentum and sector reversal in the Signal Lab on the F&O list, 2003–26 (issue #30): 1-month sector momentum before costs, no edge after them; the score is unchanged |
| [overnight-intraday.md](overnight-intraday.md) | Signal Lab test of overnight and intraday momentum and the cross-period reversal at the BTST horizon, using the close → open forward return (issue #28): strong before costs, fails net, and a ranking check for the BTST screens |
| [residual-momentum.md](residual-momentum.md) | Signal Lab study (#27): residual momentum and volatility-managed momentum vs the score's RS factor, 2002–2026, with the multiple-testing guard; no score change (`src/core/lab/residual.ts`, `momentumSignals.ts`, `overlay.ts`) |
| [value-screen.md](value-screen.md) | Point-in-time check of the value screen (#105), May 2023 – Nov 2026: composite quintiles, its parts, the round-2 variants, flags, model portfolio vs NIFTY 500; no edge shown yet, weights unchanged (`src/core/value`) |
| [jump-check.md](jump-check.md) | The jump check's breakout and downtrend-bounce rules (#121) in the Signal Lab on the F&O list, 2010–26 and 2002–26: same sign as the cash-market study net of futures costs, but neither passes the deflated-Sharpe guard; the chip and screen ship as information, unscored (`src/core/screener/jumpCheck.ts`, `src/core/lab/jumpSignals.ts`) |
| [iima-factor-check.md](iima-factor-check.md) | Our momentum and market factors, rebuilt from the hub's NSE archive, vs IIM Ahmedabad's: correlations, the months that differ, data bugs found (`npm run research -- iima-check`) |
| [flow-gate-report.md](flow-gate-report.md) | Flow board research gate (#128): pre-registered replay of engine v1 over Dec 2025 – Dec 2026 ([protocol](flow-gate.md)); inconclusive (registered sample 11 sessions), available universe −0.30R per trade, no better than a random entry; watch list stays (`src/core/flow/replay.ts`, `scripts/research/flow/gate-study.ts`) |

Primary sources used throughout: Zerodha Varsity (Indian-market usage: CPR, pivots,
Supertrend, VWAP, EMA pairs), StockCharts ChartSchool (formulas and worked examples —
RSI and ADX outputs were checked against their spreadsheets), TradingView Help Center
(numeric conventions the chart matches), SEBI publications, and original authors
(Wilder, Lane, Appel, Bollinger, Lambert, Elder, Connors) where accessible.

These notes are educational and are not trading advice.
