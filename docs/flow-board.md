# Flow board

An intraday board for the ~210 F&O stocks: every minute it ranks them by how far they have moved
in **one direction** from the open, measured in their own average daily move, and for the strongest
it draws a 5-minute order block, liquidity levels and an entry / stop / target ladder. It is
modelled on the idea behind order-block.com, with three differences: every rule and threshold is
published here, the board only calls anything a **pick** after a pre-registered study passes (until
then it is a **watch list, no proven edge**), and every pick is logged and scored automatically.

Trades are taken in **cash** (default) or **futures**. No options.

Plan and rationale: the "Tradex Flow Board — plan" doc. Types: `src/core/flow/types.ts`. HTTP:
`src/contracts/api.ts` (Flow section). Every threshold below is a field of `FLOW_DEFAULTS`;
changing one bumps `FLOW_ENGINE_VERSION`.

## Data (Market Data Hub)

The hub stays the only Fyers connection. Standard-plan budget: 5 req/s, 50/min, 5,000/day, 50
symbols per quote call, 100 socket symbols.

| Hub endpoint | What Tradex gets |
| --- | --- |
| `GET /v1/quotes?set=fo` | The latest minute snapshot for every F&O stock: `{ asOf, stale, quotes: [{ symbol, t, o, h, l, c (last), pc (prev close), v }] }`. The hub polls stocks not on the socket once a minute in session (~3 calls/min). |
| `POST /v1/live/lease { owner, symbols, ttlSec }` | Puts up to `capacity − pinned` symbols on the live socket for `ttlSec`; answers `{ granted, denied, capacity, expiresAt }`. Re-posting renews. Fixed pins always win. A stock newly granted gets today's 1-minute bars backfilled with one history call. |
| `GET /v1/candles?symbol&tf=5m&from&to` | 5-minute bars: stored history (1 year backfill + nightly top-up) merged with today's live 1-minute bars. |
| `GET /v1/candles/batch?tf=1d` etc. | Daily bars for avgMove, averages, previous-day levels (exists). |
| F&O ban, results calendar, lot sizes, futures OI | Exists. |

## Engine rules (`src/core/flow`, pure)

### Strength

- `avgMove` = mean of (high − low) ÷ previous close over the last 50 completed **sessions**,
  adjusted. Fewer than 20 sessions → `thin_history`.
- `upPct` = (high − open) ÷ open, `downPct` = (open − low) ÷ open.
- Bull when `upPct > 2 × downPct` and last > open; bear is the mirror. Otherwise strength 0.
- `strength` = |last − open| ÷ open ÷ avgMove.
- Percentile and rank within each side among non-zero stocks. The board starts at 09:20.

### Picks

Top `boardSize` (20) per side. Checks in this order, every failure recorded as a reason:
`before_start` (before 09:30) → `thin_history` → `event` (results today or next session, F&O ban,
ex-date, ASM/GSM) → `news_gap` (|open − prevClose| ÷ prevClose > 2.5 × avgMove) → `no_zone` →
`low_rr` (R:R to T1 < 1.5 after costs) → `sector_cap` (2 per sector per side) → `outside_top`
(top 3 per side). A pick stays in `picksToday` with its time even if it drops off later.

### 5-minute structure

- Swing high: a bar whose high is above the 2 bars on each side (confirmed 2 bars later); swing
  low mirrors. Structure levels = unbroken swings, the opening range (09:15–09:30), previous day
  high/low.
- Break: a 5-minute **close** beyond the nearest unbroken structure level. Wicks never count.
- Displacement: the leg from the last opposite swing to the break bar contains a fair value gap
  (bull: `low[i] > high[i−2]`) or a body ≥ 1.5 × ATR(14). Without it, no block.
- Block: the last opposite-colour candle before the leg; if none, the leg's lowest-low (bull) /
  highest-high (bear) candle. Zone = that candle's low–high.
- States: fresh → tested (a later bar trades into the zone and closes back outside on the right
  side) → broken (a 5-minute close beyond the far edge). One block per break.
- `legVolumeRatio` = leg volume ÷ median volume of the same bars of day over 20 sessions.
- ATR = Wilder ATR(14) on 5-minute bars, seeded with earlier sessions.

### Liquidity, sweeps, ladder

- Levels: equal highs/lows (2+ swing points within 0.1 × ATR, not traded through), previous day
  high/low/close, today's open, opening range high/low, day high/low, untested swings, unfilled
  opening gap and intraday FVG edges, the nearest unmitigated daily order block edge.
- Sweep: a bar trades beyond a level by ≥ 0.05% and closes back inside. Reclaimed when a following
  bar closes beyond the active block's near edge.
- Ladder (bull; bear mirrors): Z = block top, S1 = block bottom − 0.1 × ATR, T1–T3 = next three
  levels above Z. R:R = (T − Z − cost) ÷ (Z − S1 + cost) with cost = Z × round-trip cost
  (cash 0.10%, futures 0.08%).
- VWAP from session bars (typical price × volume), bands ±1 standard deviation.

### Tags

Daily trend (above 20/50/200-day averages), NIFTY agrees (NIFTY's own one-sided side matches),
sector agrees (sector mean strength same sign and in the top/bottom 3), relative volume (volume
so far ÷ median volume by the same time over 20 sessions), futures OI build-up, VWAP side and
distance in ATR.

## Server (`src/server/services/flow*.ts`)

- A job runs each minute 09:15–15:35 IST on trading days (independent of any open browser):
  fetch universe quotes, compute strength, lease the top 20 per side + all picks on the hub
  socket (TTL 10 min, renewed each minute), fetch 5-minute bars for leased stocks, build the
  board, persist new picks (`FlowPick` table), cache the board in memory.
- 15:35: score every pick of the day from 5-minute bars (fill = a later bar trades 1 tick through
  Z; then T1 first / S1 first / exit 15:15), plus a random twin, and send the recap.
- `mode` = "picks" only if `FLOW_GATE` in `src/core/flow/gate.ts` (committed by the research-gate PR) says `pass` for the running
  `FLOW_ENGINE_VERSION`; otherwise "watch".

## Research gate

Pre-registered in `docs/research/flow-gate.md` BEFORE results are computed. Pass needs all of:
+0.10R per trade net of 0.10% costs with t ≥ 2.0 (clustered by day); beats the random twin by
≥ 0.10R; positive in both halves of the year and for longs and shorts separately; deflated
Sharpe ≥ 0.95 over all variants tried; still positive at 0.15% costs.

## Work split (one PR each, into `feat/flow-board`)

| Issue | Owns |
| --- | --- |
| Strength, percentiles, pick checks | `src/core/flow/strength.ts`, `picks.ts`, `tags.ts`, `board.ts` (assemble `FlowBoard` from strength + setups + tags) + tests |
| 5-minute structure | `src/core/flow/structure.ts`, `liquidity.ts`, `ladder.ts`, `vwap.ts` + tests (may extract shared pivot/ATR helpers from `src/core/indicators/smc.ts` without changing its output) |
| Server job + record + scoring | `src/server/services/flow*.ts`, `src/server/providers/hub` additions, `prisma` `FlowPick`, `src/app/api/flow/**`, `src/core/flow/score.ts` |
| Flow tab | `src/terminal/Flow*.tsx`, `flow.css`, tab registration |
| Setup sheet | `src/terminal/FlowSetup*.tsx`, chart overlay in `src/chart` |
| Alerts + recap | `src/server/services/flowAlerts.ts` on the #124 delivery |
| Replay | `/api/flow/replay`, replay controls in the Flow tab |
| Evidence card + re-test | `src/terminal/FlowEvidence.tsx`, `/api/flow/picks` stats |
| Research gate | `docs/research/flow-gate.md`, `scripts/research/flow/`, `src/core/flow/gate.ts` |

## Delivery status

The server stores compressed minute boards (15 days). Replay (`GET /api/flow/replay?day&at`) returns
the board at or before the selected time, and says where it came from in `source`:

- `"recorded"`: a day the server ran: the exact board it saved that minute.
- `"rebuilt"`: any other completed session of the last year
  (`src/server/services/flowRebuild.ts`): the pure replay (`src/core/flow/replay.ts`) runs the
  live job's steps at every completed 5-minute boundary (09:20 … 15:15) on the hub's stored
  5-minute bars (`storedOnly`, never the broker), so no board sees a later bar. Inputs are point in
  time where the hub's API has them: that day's F&O list (`/v1/fo/members`), daily references
  from bars before the day, the stored ban list (`/v1/fo/ban/history`, kept since Nov 2026),
  results and ex-dates for the day joined across ticker changes, lot sizes on the day. Gaps,
  listed in the response's `note`: boards every 5 minutes not every minute, every stock assumed
  on the socket lease, today's sectors, no BANKNIFTY/VIX, NIFTY only where its 5-minute bars are
  stored, ASM/GSM unknown (as live). A rebuild is ~200 hub reads and a few seconds of CPU (the
  replay yields between boards), so the last 4 rebuilt (instrument, day) pairs are kept in memory,
  gzipped (~2 MB each); nothing is written to disk and rebuilt picks never enter the forward
  record. The setup sheet reads the same rebuilt board.

The Flow tab's replay controls pick any day of the last year and step board to board (Previous,
Next, the slider, Play at 10×, 60× or 300× real time); a rebuilt day shows "Rebuilt from
5-minute bars" and the note.

The Evidence view shows the research gate's verdict (`FLOW_GATE`: summary, every hypothesis, the
report) and the forward record over the last year from `/api/flow/picks`: picks logged, fill rate,
mean R against the random twin, the day-clustered t, by side, month and tag, and one sentence on
what it means (`src/core/flow/evidence.ts`; under about 300 fills it says the record can't
conclude anything). The 08:45 brief adds one line on the previous session's logged setups, e.g.
"Flow (unproven): 6 setups, 2 filled, −0.40R avg", when there were any. The gate is re-tested
each quarter on new months only (`npm run flow:retest`; see "Quarterly re-test" in
[research/flow-gate.md](research/flow-gate.md)).
Futures ladders use underlying cash prices and stay in watch mode pending contract-price validation.
The research gate for engine v1 is **inconclusive** (9 Dec 2026, [report](research/flow-gate-report.md)): only 11 sessions have every F&O stock's 5-minute bars, and on the 245 sessions with the available universe the picks lost 0.30R per trade after costs and did no better than a random entry. The board stays in watch mode.
The setup sheet logs a setup in the real trade journal (`Trade` with source "flow", long or short,
cash shares or futures lots, out by 3:15 PM, one entry per setup) and sets a price alert at Z.
Notes kept only in the browser before this are shown and carried into the journal entry. The
Paper ledger takes daily Plan ideas only, so Flow setups aren't paper-traded there.
Alerts (`src/core/flow/alerts.ts`, pure; delivered by `services/flowAlerts.ts`): first board,
new pick, at zone, sweep reclaimed, invalidated (block broken or event risk), the 15:15 exit window
(open picks to close, unfilled entries to cancel) and the 15:35 recap (each pick's scored result and
the day's total). Only in picks mode behind a passing gate and for users who turned them on; at most
12 a day per user, the last 2 kept for the exit window and recap, which are the only ones after 15:15.
NIFTY, VIX, OI and same-time volume tags remain unknown when their inputs have not been loaded.
ASM/GSM eligibility is unavailable from the current reference endpoint. Cash execution has a fixed
cost assumption, and the forward record models conservative ambiguous-bar fills.
