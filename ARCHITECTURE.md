# Tradex architecture

Tradex is split into layers. Each one has one job and may import only from the
layers below it. ESLint enforces this (`no-restricted-imports` in
`eslint.config.mjs`), so a wrong import fails `npm run lint`.

```
            ┌──────────────────────────── browser ────────────────────────────┐
            │  src/terminal   React UI + UI state (store, prefs, layouts)     │
            │       │                     │                                   │
            │       ▼                     ▼                                   │
            │  src/client     data feeds  src/chart   canvas chart renderer   │
            │  (api.ts = the only fetch)                                      │
            └───────┼─────────────────────────────────────────────────────────┘
                    │  HTTP, shapes in src/contracts/api.ts
            ┌───────▼──────────────────────── server ─────────────────────────┐
            │  src/app/api     thin route handlers: parse → service → JSON    │
            │       ▼                                                         │
            │  src/server/services    orchestration (screener, chart, …)      │
            │       ▼                                                         │
            │  src/server/providers   the Market Data Hub client, caches, db  │
            └───────┼─────────────────────────────────────────────────────────┘
                    ▼
            src/core   pure calculation engine — used by both sides
```

| Layer | Folder | What goes here | May import |
|---|---|---|---|
| Engine | `src/core` | Indicators, patterns, screens, scoring, backtest, tick and futures maths, IST session rules, pacing against the broker budget. Pure functions: no I/O, no React, no Next. | `@/core` |
| Contracts | `src/contracts/api.ts` | The JSON body each `/api` route returns. Types only. | `@/core` (types) |
| Data engine | `src/server/data` | One pipeline for market data whatever the source: source adapters, routing with fallback, caches, and the live price stream. See below. | `@/core`, `@/contracts`, `@/server` |
| Providers | `src/server/providers` | The Market Data Hub client (`hub/`) and what is built on it: the daily-bar store (`dailyBars`, `dailyStore`), reference data (`reference`: lots, ban list, results calendar; `referenceHistory`: their past values; `asOf`: the point-in-time door the screener, plan and backtests must use), F&O data (`foData`: OI, membership), futures contracts (`futures`), option summaries (`options`), universes; plus symbols, sample data and the trade-record database. | same |
| Services | `src/server/services` | One use case per file: load data from providers, run the engine, return a contract type. | same |
| Routes | `src/app/api/**/route.ts` | `export const GET = authed(...)`: read params, call one service, `NextResponse.json`. No logic. | `@/server`, `@/contracts` |
| Client data | `src/client` | `api.ts` (typed fetchers, the only place that knows URLs) plus feeds: `marketData` (history, quotes, live ticks), `screenerFeed`, `highLowFeed`, `lotsFeed`, `futuresFeed`, `optionsFeed`, `usageFeed` (the hub's health and budget), `alertsFeed` (server alerts and what fired), `push` (this browser's web-push subscription), `aiFeed` (is AI on; ask Claude). | `@/core`, `@/contracts`, `@/client` |
| Renderer | `src/chart` | Canvas chart engine, drawings, annotations, theme. Draws engine output; fetches nothing. | `@/core`, `@/chart` |
| UI | `src/terminal`, `src/components` | React components and UI state (`store`, `uiPrefs`, `presets`, `ideaActions`). | everything except `@/server` and `@/app` |

## Where to add things

- **A new indicator or pattern:** `src/core/indicators`. Register it in `indicators.ts`; the chart draws it through `annotate()`.
- **A new screen:** add a `ScreenDef` to `SCREENS` in `src/core/screener/screens.ts`. The service, API and UI pick it up with no other changes.
- **New market data** (another dataset, another exchange): add it to the [Market Data Hub](https://github.com/ice-009/market-data-hub), then a typed method on `src/server/providers/hub/client.ts` and a provider that caches it. Tradex itself never calls a broker or an exchange.
- **A new endpoint:**
  1. Add the response type to `src/contracts/api.ts`.
  2. Add the service in `src/server/services`.
  3. Add a three-line route in `src/app/api`.
  4. Add a fetcher to `src/client/api.ts`.
  5. Add a feed in `src/client` if the endpoint is polled or shared.
- **A new panel:** `src/terminal`. Read data through a `src/client` feed or fetcher, never `fetch("/api/...")` directly. Build it from the [UI kit](#ui-kit-srcterminalkit-issue-145).

## Conventions

- **Time:** use `src/core/market/session.ts` for IST days, market hours and day keys (UTC midnight of the IST date). Don't write a new `+ 5.5h` helper.
- **Futures:** contract names, expiry and lot maths live in `src/core/market/futures.ts`. Prices are rounded with `src/core/market/ticks.ts`.
- **Auth:** every route goes through `authed()` in `src/server/http.ts`. Services throw `RequestError` (`src/server/requestError.ts`, kept apart so the Lab CLI can bundle services without next-auth) for a bad parameter.
- **Colours and themes:** the terminal has a dark and a light theme, plus "System" (follow the OS, the default), picked in the top bar (`ThemeMenu`) and saved in `uiPrefs`. `<html data-theme="dark|light">` carries the resolved theme: an inline script in the root layout (`THEME_BOOT_SCRIPT`, `src/terminal/themeBoot.ts`) sets it before first paint, and `ThemeController` keeps it in step with the pref and the OS. `src/app/globals.css` defines the dark tokens on `:root` and overrides the colour tokens under `:root[data-theme="light"]`; panels use tokens only (no hex in components; mix with `color-mix(in srgb, var(--token) N%, transparent)` for tints). The canvas can't use CSS variables, so `src/chart/theme.ts` holds a `ChartTheme` per theme that mirrors the tokens; `ChartCell` passes the active one to `engine.setTheme()`, which repaints. Colours that identify a series (indicator lines, drawing colours, SMC and pattern annotations) are picked for the dark canvas and stored as is; `seriesColor()` paints a darker step of any that would fall under 3:1 on the light canvas. Tests: `src/app/themeTokens.test.ts` (every dark colour token is defined for light, contrast), `src/chart/theme.test.ts` (chart themes mirror the tokens, series contrast), `e2e/theme.spec.ts`.
- **Narrow screens:** breakpoints live in `src/terminal/breakpoints.ts` and the media queries in `src/app/globals.css`. At ≤ 1100 px (iPad portrait) the sidebar is a drawer over the chart; at ≤ 640 px (phones, #139) the top bar wraps into two rows (symbol and intervals, then the rest), and an open bottom panel takes the whole body at full width (`.tx-body.has-panel`): the chart, drawing tools, side-panel strip and drawer step aside until the panel is closed (its dock tab or the chevron), and the terminal starts on the chart. Nothing may widen the page: `.tx-root` is `overflow: clip` (a `hidden` box can still be scrolled by focus or `scrollIntoView`, which once shifted the whole terminal off a phone's screen), the dock's sub-views take their own row and scroll inside their own strip, and wide tables scroll inside their panel. `e2e/mobile.spec.ts` checks 390 and 820 px.
- **Tests:** engine tests sit next to the code as `*.test.ts` (vitest). They need no network or server. End-to-end tests (`e2e/`, Playwright) run the production build against a stub Market Data Hub with fixed data, including screenshots of the chart canvas; see [CONTRIBUTING.md](CONTRIBUTING.md#end-to-end-tests).

```bash
npm run check   # typecheck + lint (layer rules) + unit tests
npm test        # unit tests only
```

## UI kit (`src/terminal/kit`, issue #145)

One design language for every panel. Build sections from these components and the tokens in `src/app/globals.css`; don't write a new header, tab row, button, select or empty state. Import from `@/terminal/kit` only. Styles live in `src/terminal/kit/kit.css`, loaded once by the root layout after `globals.css`. A section's own CSS file (`flow.css`, `value.css`…) may place kit components (grid, gaps, widths) but should not restyle them; a change every section needs goes into `kit.css`. Every component in every state is on the **`/kit` page** (`src/app/kit/page.tsx`, `KitGallery.tsx`), the reference to copy from and to screenshot. The Flow tab (`FlowPanel`, `FlowRankings`, `FlowSetup`, `FlowEvidence`) is the first adopter: read it as a worked example.

| Component | Use it for |
|---|---|
| `PanelHeader` | The panel's header: title, optional one-line subtitle, `tabs` slot, `actions` slot. 40 px; when the panel is narrow (container query), the tabs drop to their own row and the subtitle hides. |
| `Tabs` + `TabPanel` | A section's own sub-views (one underline style, optional `count`, arrow keys, overflow scroll strip). Give both the same `id`. |
| `Segmented` | Pick one of 2–5 short options shown at once (Cash / Futures, 1D 1W 1M). Replaces `tx-seg`, `tx-bt-seg` and the per-panel variants. |
| `Select` | A native `<select>` styled like the inputs, its label as a quiet prefix (`shortLabel` for a shorter visible prefix, `hideLabel` for none). Typed values. |
| `Button`, `IconButton` | Variants `primary` (one per view), `secondary`, `ghost`, `danger`; sizes `sm`, `md`; `icon`, `busy`, `pressed` (toggle chips). `IconButton` requires `label` (accessible name and tooltip). |
| `Field` | A label stacked over an input (`.tx-input`) or textarea. |
| `EmptyState` | Empty, `loading`, `closed` (market closed) and `error` (`onRetry` adds Retry). Centred, fills a flex column; an icon, 3–6 words, one sentence, one action (`secondary` for a quiet second). `compact` inside a card; `inline` for one quiet left-aligned line, an empty block inside a busy panel (#147). |
| `Section` | A titled block (sentence case) with `info` (an ⓘ), `meta` (count, date, Pill) and `actions`; a labelled region. `variant="plain"` inside a card; `tone` adds a coloured edge (bull / bear). |
| `Callout` | A message that must be seen: `info`, `warning`, `danger`; a title and one or two lines (`role="note"`). |
| `InfoTip` | An ⓘ that opens a short popover (native popover, top layer). Every explanation moves here. |
| `Disclosure` | Secondary controls or "How this works", closed by default. |
| `Stat`, `StatRow` | A label over a value, with a coloured signed `change` or a quiet `sub`. |
| `Pill` | A coloured word for a state (Unproven, fresh, Pass, Market closed). `solid` for the strongest (a pick). |
| `DataTable` | The table style: scrolls sideways inside its panel, sticky header, hover. Cell classes `is-num`, `is-wrap`, `is-sticky`; rows `is-group`, `is-clickable`, `is-active`. |
| `DivergingBar`, `Sparkline`, `ProgressRing`, `SplitBar` | Graphics instead of sentences: a bar from a centre line (strength, sector flow), a day path, "3 of 5", up against down (breadth). |
| `PriceRange` | A trade's stop, entry and target (and the price now) as one small horizontal bar, risk band left, reward band right (open-ended for a trailing exit); long or short, the stop is on the left. Layout maths in `rangeLayout.ts` (#147). |
| `Checks` | A row of pass / hold / fail / unknown icons for rules (gates, setup checks). |
| `Glyph` | The kit's small icons (state, transport, actions). |

**One trade card (`src/terminal/trade/`, issue #162).** Every trade in the terminal is a `TradeCard`: a plan idea (Trade › Today), an open position (Positions), a replay's paper trade (Positions in the Time Machine), one of Flow's logged setups and the Flow setup sheet's head (Intraday), a closed trade (Journal, behind "Show trades") and the preview under an Explore row (Scan › Setups, a click on the row). Line 1: the symbol (opens the chart), side and instrument as one pill, the status (Idea · Working · Open · Hit target · Stopped · Closed, or Not filled / Later for paper), at most the pills that must stay one glance away (the evidence's R badge and its ⓘ, a correlation cut, an urgent exit, "Unproven"), and one primary action (I took it / Paper take · Close · Log). Line 2: the kit `PriceRange` from the stop to the target with the price now (or the exit), the stop, entry and target in columns, R (planned R:R, R now or the result) and the size. Behind the chevron: the detail (setup, entry and exit rules, the plan against your fills, notes), ✦ Explain (#161), "Show on chart" and secondary actions (Edit, Remove). A form the action opens (take, close, edit) goes under the card. The status, side, size, R and bar wording are pure helpers in `trade/tradeModel.ts` (tested); styles in `trade/trade.css`, the card being its own size container so it lays out by its own width.

Rules for a section built on the kit (the checklist of #144):
- **Less text.** No sentence over about ten words on screen and no paragraphs; labels of one to three words. Explanations go behind an `InfoTip`, a `Section`'s `info` or a `Disclosure`. Replace a sentence about a number with a `Stat`, `Pill` or graphic.
- **Colour means direction or state** (`tone`: `pos`, `neg`, `warn`, `info`, `accent`), never decoration. Tokens only: `kit/logic.test.ts` fails on a literal colour or an unknown token in `kit.css`, `flow.css`, `flowSetup.css` and the Plan tab's CSS files (add your section's CSS file to that list), and on a kit class name that `globals.css` also styles.
- **Every state designed**: loading, empty, error, market closed and data, each an `EmptyState` or real content.
- **1440, 820 and 390 px, dark and light**, no sideways page scroll (`e2e/mobile.spec.ts`). Layout follows the panel's width with container queries (`.tx-scr` is the `scr` container), not the window's.
- **Keyboard**: every control reachable with a visible focus ring; icon-only buttons through `IconButton`. Keep accessible names stable: e2e tests find controls by role and name.
- Pure helpers (layout maths, formatting, roving focus) go in a `.ts` file with a vitest test next to it, as `kit/logic.ts` does; the components stay thin.

## The chart: defaults, overlays, look and feel (`src/chart`, `ChartCell.tsx`, issue #160)

- **A clean chart by default:** candles, one moving average (EMA 20), volume in the bottom 16% of the price pane (the price range sits above most of it), and the **nearest support and resistance zone** on each side of the last close: a thin band (half the zone's clustering tolerance each side) with a hairline at the level and no text. The touch count is in a tooltip drawn beside the pointer over the band ("Resistance · 4 touches"; `AnnBox.tooltip`, hit-tested by `annotationTipAt` in `annotations.ts`). Chart patterns are off until switched on.
- **The Overlays menu** (`ChartOverlays.tsx`, model `overlayModel.ts`, styles `chart.css`): one button in the legend, after the symbol and interval, opens switches for S/R zones, moving averages, volume, plan levels (with the stock's setup count), dip supports (when a dip was opened on the chart), chart patterns and expected move (disabled with the reason when there are no cones). They are kept in `uiPrefs` (`chartLevels`, `chartPatterns`, `showMAs`, `showPlans`, `showSupports`, `showCones`; volume in the layout cell). The moving-averages switch hides SMA/EMA/WMA/HMA/VWMA indicators without removing them; their legend rows read as hidden and their eye turns the switch back on. S/R zones and patterns are the two halves of the virtual `auto-patterns` indicator (`autoPatternsLayer`), which a user-added "Auto chart patterns" indicator replaces. The chart toolbar keeps only the snapshot (plus link and sync with several charts). Flow order blocks are not drawn on the main chart yet; a switch belongs here when they are.
- **Sharp rendering** (`pixels.ts`): candle bodies, wicks, OHLC bars and volume bars are laid out in device pixels (`candleWidths`, `candleLeft`): whole-pixel edges, the wick centred on the body, a gap between neighbours. Grid lines and the last-price line sit on device-pixel boundaries (`crispLine`). Horizontal grid lines are faint, vertical ones fainter (`grid`, `gridVertical`).
- **Text and price:** axis labels use the kit's UI font (`withFontFamily`: `ChartCell` reads the family from the page, since next/font names Inter itself, and repaints once fonts load). The last price is a dotted line and an axis tag in the theme accent (`lastPrice`, mirrors `--accent`). The legend's readout follows the crosshair: O H L C, change against the previous close and volume; on a phone-width chart it keeps the close and the change in %.
- **Motion:** a mouse wheel's notches ease the zoom to its target around the pointer (`ZOOM_EASE_MS`); trackpads (pinch, small pixel deltas) follow directly. A released drag pan glides and slows (`INERTIA_DECAY_MS`, speed from `releaseVelocity`), stopping at either end, on any new pointer, wheel or keyboard move, or a reset. Double-click the time axis to reset the view, the price axis to fit the prices (both axes say so in a tooltip).

## The shell: top bar, dock, right rail, command palette (issues #146, #159)

The frame around the panels, on the kit. **Top bar** (`TopBar.tsx`): the symbol and intervals, then two labelled groups: *Chart* (chart type, indicators, layout, saved layouts) and *App* (the ⌘K button, the **Live / Replay pill** `ReplayPill.tsx`, the hub's status dot, the icon-only theme button, the account menu with links to `/brief` and `/health`). **Command palette** (`CommandPalette.tsx`, ⌘K / Ctrl+K, also from inside a field): symbols as you type, every dock sub-view, every side panel and Market sub-tab, and actions (new alert, replay a day / back to live, toggle theme, indicators, next / previous idea, maximize or close the panel, brief, health, keyboard shortcuts, sign out), with intervals and layouts once you type. `?` opens the **keyboard shortcuts** list (`ShortcutsDialog`). **Dock** (`Dock.tsx`, #159): three tabs, **Trade** (what to do today), **Scan** (finding ideas) and **Research** (testing), each with one quiet badge ("2 open · 5 ideas", "27 setups"; a red dot when an open trade needs action). The open tab's sub-views follow in the same row as kit `Tabs` with counts: Trade › Today (the plan's ideas), Positions (open trades; the replay's paper trades in the Time Machine), Intraday (the Flow board), Journal (with the coach); Scan › Setups (Explore), Compare, Day high/low; Research › Value, Backtest, Lab. A tab reopens on its last sub-view (`screener.lastViews`); clicking the open tab closes the panel. `screener.view` stores the sub-view, keeping the old tab ids where a sub-view is an old tab (`plan` = Today, `screener` = Setups, `flow` = Intraday); a stored `paper` moves to Positions on load (`migrateView`). Today, Positions and Journal are one `PlanPanel` with a `part`. When the row doesn't fit (phones, iPad, a small laptop with the sidebar open; measured from the items' own widths) the sub-views take a row of their own above the tabs, and on a phone the tabs show an icon instead of their badge. The previous / next idea arrows show only while Today or Setups is open or the chart is on an idea (`[` `]` work everywhere). **Right rail** (`WidgetBar` in `Dock.tsx`, the panels in `Watchlist.tsx`, #159): five side panels, **Watchlist**, **Market** (Movers, Sectors and the Results calendar as sub-tabs in its header; `marketTab`), **Options**, **Alerts** and **Setup** (the charted stock's setup card and its day, `SymbolDetails.tsx`, with the last price in the header; a badge on the rail when the stock has a setup). A stored `movers`, `sectors` or `results` panel opens Market on that tab (`migrateSidePanel`). ⌘K reaches every sub-view ("Scan › Day high/low"; the old names such as "plan", "explore" and "flow" still find theirs), every panel and each Market sub-tab. **Pages** (`PageBar.tsx`): `/brief` and `/health` share the terminal's top-bar pattern with a "← Terminal" link, and are built from kit Sections, Stats, Pills, rings and DataTables. Pure helpers (palette matching, quick replay days, feed and hub tones, the dock's tabs and sub-views, the badges, and the migrations of stored views and panels) are in `shellModel.ts` with tests; styles in `shell.css` and `pages.css`.

## Market data: the Market Data Hub

Tradex fetches no market data itself. Everything — candles, quotes, live prices, daily bars with delivery %, open interest, the F&O list, lot sizes, the ban list, results dates, futures contracts, daily option summaries — comes from a [Market Data Hub](https://github.com/ice-009/market-data-hub): a separate service that owns the one broker login, its request budget and live socket, and NSE's daily files, and serves them to every app over HTTP with an API key (`HUB_URL`, `HUB_KEY`). Tradex's key needs only the read scopes `history`, `live` and `fo`; backfills and downloads are run on the hub.

`src/hubOnly.test.ts` keeps it that way: no code under `src/` may mention Fyers or NSE's download hosts, and on the server only the hub client may call `fetch()` for data (the only other callers, `server/notify/telegram.ts` and `webPush.ts`, send the user's own alerts out; see [Server-side alerts](#server-side-alerts-and-the-morning-brief-srccorealerts-issue-35)).

```
 Market Data Hub
   /v1/candles (1m … 1d), /v1/quotes ─────────▶ providers/hub/client.ts ─▶ sources/hub.ts ─▶ DataEngine ─▶ /api/chart, /api/quotes
   /v1/stream (one SSE) ──────────────────────▶ providers/hub/stream.ts ─▶ HubLiveFeed ──▶ MarketStream ─▶ /api/broker/stream ─▶ browser
   /v1/candles/batch (300 symbols, 5 years) ──▶ providers/dailyBars.ts (dailyStore) ─▶ screener, backtests, plan evidence, journal
   /v1/fo/oi/day ─────────────────────────────▶ providers/foData.ts ─▶ the screener's OI tag
   /v1/fo/members?from&to ────────────────────▶ providers/foData.ts ─▶ point-in-time F&O list for backtests and evidence
   /v1/fo/contracts ──────────────────────────▶ providers/futures.ts ─▶ order ticket, Day High/Low futures segment
   /v1/options/summary, /v1/options/day ──────▶ providers/options.ts ─▶ /api/options(/day): Options panel; the screener's IV chip
   /v1/options/summary + /v1/calendar + /v1/results-calendar?symbol ─▶ services/optionCone.ts ─▶ /api/options/cone: the chart's expected-move cones
   /v1/lots, /v1/fo/ban, /v1/results-calendar ▶ providers/reference.ts ─┐
   /v1/lots/history, /v1/fo/ban/history,                                ├▶ providers/asOf.ts ─▶ screener, plan, backtests
   /v1/adjustments/batch, /v1/symbols/changes ▶ providers/referenceHistory.ts ┘   (the only door to reference data for them)
   /v1/universe/fno ──────────────────────────▶ providers/universe.ts (index lists are snapshots in data/universe)
   /v1/fundamentals/latest, /v1/market/liquidity,
   /v1/indices/valuations, /v1/corporate-actions ▶ services/valueScreen.ts ─▶ /api/value (the value screen)
   /v1/status ────────────────────────────────▶ providers/hub/index.ts ─▶ budget pacing, top bar, "Market data" panel
```

Without `HUB_URL`/`HUB_KEY`, or while the hub is unreachable, charts draw clearly labelled **sample data**, a banner says **Connect a Market Data Hub** (with a link to the hub's README), the screener and backtests wait, and `/api/broker/status` reports the hub's state. There is no other fallback.

### Data engine (`src/server/data`)

| Piece | Job |
|---|---|
| `types.ts` | The `DataSource` interface: `history` (which intervals, how far back, whether downloads are cached), `quotes` and `stream`. |
| `engine.ts` | `DataEngine.history()` and `.quotes()`: try sources in order, skip ones that can't serve, fall back on failure. A source is rested for 30 s after network, auth, 5xx or rate-limit errors; an error about one symbol doesn't rest it. History is kept on disk incrementally (`market.db`, `candleDb.ts`), so a chart opened before asks only for its newest candles. Quotes are cached with per-caller freshness; a quote the source marks `delayed` (the hub's stored last price) is answered but never cached as live. |
| `stream.ts` | `MarketStream`: one live pipeline. Symbols go on the hub's stream (up to 100), highest priority first; the rest are polled through the engine and sent as identical `Tick` events marked `polled`. A watchdog restarts a silent stream. |
| `sources/hub.ts` | The `hub` source (kind `broker`). Symbols are hub tickers: `SBIN`, `NIFTY`, and stock futures like `SBIN26NOVFUT`; `NSE:SBIN-EQ`, `NSE:NIFTY50-INDEX` and `NSE:SBIN26NOVFUT` (names older layouts saved) are mapped to them, and only plain tickers are sent. Intervals: 1m, 5m, 15m, 1h and 1d as served; 3m from 1m, 10m from 5m, 30m from 15m, 2h/4h from 1h, resampled from 09:15 IST (`resampleIntraday`). Windows: daily back to NSE's first session (3 Nov 1994: the broker's ~5 years, NSE's archive before them — market-data-hub#22), 1 year intraday, 30 days of 1-minute bars. A 503 that still carries stored candles is shown but not stored as complete; nor is an answer reaching before the broker's window that the hub doesn't call complete (its archive may still be downloading). |
| `sources/sample.ts` | Generated candles: the offline / demo fallback, always labelled "Sample data", never used by the screener or backtests. |
| `selectSources.ts`, `index.ts` | Wiring: `hub, sample` with a hub, `sample` alone without one. Sources are built from factories, so the hub source isn't constructed without its settings. `DATA_SOURCES` from earlier versions is ignored with a warning. |
| `seriesKey.ts` | Keys of stored candle series (`NSE:SBIN-EQ:D`, `NSE:SBIN26NOVFUT:1`): unchanged from earlier versions, so their stored candles are reused. |

**What the app sees:** charts get `source` (`broker` or `sample`), `sourceId` and a `sourceReason` when sample data answered; quotes carry `source` and `delayed`; ticks carry `source` and `polled`; the top bar's Live / Replay pill shows **Live**, **Delayed**, **End-of-day** or **Offline**, next to the hub's status dot.

### Hub client (`src/server/providers/hub`)

| Piece | Job |
|---|---|
| `config.ts` | Reads `HUB_URL`, `HUB_KEY`, `HUB_TIMEOUT_MS`. `hubMode()` is the one switch. |
| `client.ts` | Typed `GET`s with a timeout. 429, 502–504 and network errors are retried with doubling back-off, waiting the hub's `Retry-After` but never more than 10 s. Batch candles are asked 300 symbols at a time and F&O membership 400 days at a time. The key is a private field and is scrubbed from every error message. |
| `sse.ts`, `stream.ts` | One SSE connection for every live symbol (at most 100): reopened when the symbol set changes (coalesced over 250 ms), reconnected with back-off and `Last-Event-ID`, and treated as dead after 45 s of silence. |
| `index.ts` | The app's one client and stream, and the hub's `/v1/status` cached for 30 s (`hubHealth`). |
| `budget.ts` | The hub's broker budget as services see it (`planLimits`, `budgetFor`), from `/v1/status`, for pacing the screener's live quotes and the high/low sweep (`sweepIntervalMs`, `shareOfCaps` in `src/core/ratelimit/budget.ts`). The hub enforces the broker's limits itself; Tradex only avoids spending more than its share of the day. |

### Daily bars (`providers/dailyBars.ts`, `dailyStore.ts`)

The screener, backtests, the plan's evidence and the trade journal read one store of daily bars per symbol:

- A new symbol is read in full — 5 years — with every other new symbol of the universe in one `/v1/candles/batch` request. After that only the last week is asked for; the overlap replaces provisional bars and fills in delivery %.
- A stored close that moved (the hub re-downloaded adjusted history after a split or bonus) triggers a full re-read of that symbol.
- Symbols the hub doesn't hold in full come back in `queued`: the hub downloads them in the background. What it has is used meanwhile (not saved), the screener and backtest panel say "the hub is downloading N symbols", and the store asks again after 30 s. When the hub's broker can't be used, the answer carries a `warning` instead and the store asks again in 5 minutes. Between ~16:00 and ~18:00 IST a stock missing only the day's bar (filled by NSE's evening file) is not queued and counts as held.
- Bars are kept in memory and in `.cache/screener/daily/` with the range they cover; files from earlier versions (about a year, no coverage) are read in full once.
- During the session, today's forming bar is laid over the stored ones: the hub's live quotes, refreshed at a pace its broker budget allows (`livePaceMs`), with newer stream ticks on top. A stored last price (`delayed`) is never used as today's bar.

### Decades of daily history (`providers/longBars.ts`, `core/backtest/phases.ts`, `core/market/olderBars.ts`)

The hub serves daily history back to 1994 (market-data-hub#22): NSE's archive before the broker's ~5-year window, the broker's bars inside it, one series per company across ticker renames (INFY includes INFOSYSTCH before June 2011), with `sources` saying which stretch came from where. Tradex uses it in three places, all opt-in, so the defaults cost what they did:

- **Charts.** A daily, weekly or monthly chart opens with 5 years. Scrolled or zoomed to within 20 bars of its oldest bar (`ChartEngine` `onNeedOlder`), it asks `/api/chart?…&from&to` for the stretch before: ten more years of daily bars, or weekly/monthly ones back to 1994 at once, put in front with `prependBars` (the view is anchored to the newest bar, so nothing on screen moves). The answer's `hasOlder` says whether to keep going.
- **Backtests.** A period starting before the store's 5 years — a custom date back to 1994, or a **market phase** (2008 crash, 2010–13 sideways, 2020 Covid crash, 2021–26) — is a long run: its bars are read from the hub for that run (`LongBars`, 40 symbols a request, the newest set kept in memory, nothing on disk because the hub lines the archive up with the broker's level at a seam that moves daily), from 440 days before the period (the features' 260-session look-back) to its end, and only that stretch is scanned. The F&O list is point-in-time over the period. Before 2012 NSE's index file has no NIFTY: the hub's equal-weight NIFTY 50 basket stands in for it (`spliceBenchmark`), and the result says so. Cost grows with length: ~6 s for the 2008 crash, ~25 s per decade, ~90 s and ~0.8 GB for 1994–2026 (220 stocks, Apple-silicon laptop), so it stays out of the CI budgets; the default 5-year run and its run stamps are unchanged.
- **Evidence.** The plan keeps its 5-year evidence. "Show the evidence" can also replay a market phase (`/api/plan/evidence?from&to`), computed in the background the same way and counting only the period's own sessions.

Each long run's warnings name the stocks joined across renames, those the hub doesn't hold whole yet, and those with sessions missing inside their own history (`historyGaps`: across a rename, that would be the join failing — ice-009/tradex-public#16).

### F&O data (`providers/foData.ts`, `futures.ts`)

- **Open interest** for the screener's tag: `/v1/fo/oi/day` (the newest stored trade day), cached 30 minutes and shown when it's at most a week old. Each row becomes a `FoDayRecord` and `oiFact` (`src/core/market/openInterest.ts`) gives the buildup class (sign of the near-month future's change × sign of the combined OI change) and OI change %. It is **information only and never scored**: over Oct 2025 – Nov 2026 neither the buildup classes nor the futures basis showed a tradeable edge after costs.
- **Point-in-time F&O membership** for backtests and the plan's evidence: `/v1/fo/members?from&to` over the stored span (400 days per request), cached 6 hours, read through `asOf` (below). A day without a file uses the file before it, up to a week back (holidays); further gaps are unknown and fall back to today's list (`src/core/backtest/universe.ts`).
- **Futures contracts**: `/v1/fo/contracts?symbol=` lists the near and next month as hub tickers with their real expiries and the lot, cached until the near month expires. The order ticket picks the contract (`pickContract`: the near month unless it expires inside the holding period) and reads the basis from one quote of the stock and its future. The Day High/Low sweep loads the F&O list's contracts in the background, two at a time, and sweeps each stock's near-month future once its ticker is known. Right after an expiry the hub may list only one contract (as near) until the evening's file. Tradex never builds a contract name itself.

### Option summaries (`providers/options.ts`, `services/options.ts`, `src/core/options`, issue #36)

The hub reads every option row of NSE's F&O bhavcopy (back to 4 Jun 2001) and stores **one summary per underlying per day** (market-data-hub#30): call/put OI, its change and volume, put–call ratios, and for the near and next expiry the forward, ATM strike and straddle, ATM/call/put IV (Black-76), 25-delta put and call IV, the OI-weighted call–put IV spread, max pain and the OI walls; plus a constant-30-day ATM IV (`iv30`), option-to-stock volume and flags (`LOT_ESTIMATED`, `FORWARD_PARITY`, `ATM_UNTRADED`…). Tradex recomputes none of it.

- `/v1/options/summary?symbol&from&to` → `/api/options?symbol&range` (1y, 5y, all): the newest day in full and the IV history. A future's chart asks for its underlying. `src/core/options/summary.ts` turns the day into what the **Options** side panel shows: term structure (near vs next ATM IV, `iv30`), skew, the move the near straddle prices (forward ∓ straddle; one standard deviation ≈ straddle / 0.8), max pain and walls against the spot, and the flags in words. The IV rank (min–max) and percentile are computed from the history over the 365 days up to the day, with the number of days (null under 60, as the hub's own `ivPercentile`).
- `/v1/options/day?date` → `/api/options/day`: every underlying on the newest stored day on or before the date (the panel's **Market** view), and the screener's **IV chip** (`row.options`: iv30, the hub's percentile, the straddle's move). It is information only and never scored: option signals go through the Signal Lab first (#38). Live, the chip is shown when the option day is at most a week old, like the OI tag.
- Cached in memory: 30 minutes for a range ending today, 6 hours for one ending on a past day; a failure for a minute. The hub's answers: `404` from a hub before #30 → "update the hub"; `503 not_ready` (nothing stored yet; not retried) → "run `hub data nse-history --only options`"; `404` from `/v1/options/day` with "No option summaries stored on or before…" → nothing that early.
- Prices in a summary (spot, forward, strikes, straddle, levels) are as traded that day; a later split or bonus isn't applied, and the panel says so.

### Expected-move cones and the results move (`src/core/options/expectedMove.ts`, `resultsMove.ts`, `services/optionCone.ts`, issue #37)

The chart toolbar's **Expected move** toggle (first button; `uiPrefs.showCones`, off by default) draws, from the chart's last bar, a cone to each expiry the newest option summary lists (the hub's near and next; for indices the weeklies): ±1σ = S · IV · √(T/365) (solid edges, darker fill) and ±2σ (dashed, lighter), with a label per expiry (date, ±%, ₹ at the last close, 2σ) and a legend row. T is in **calendar days, ACT/365, close to close**, as the hub's Black-76 IVs: a weekend or holiday adds its variance although it has no bar, so a cone steps wider across one. The IV is the expiry's ATM IV, else the one its ATM straddle implies (σ = straddle / (F·√(2/π)·√(T/365))). Bands are linear in S.

```
 GET /api/options/cone?symbol[&asOf] ── services/optionCone.ts
   /v1/options/summary (3 weeks up to the day) → expiryVols(newest day)            core/options/expectedMove.ts
   /v1/calendar (option day → last expiry)     → sessions (weekdays when it can't)  providers/referenceHistory.calendarBetween
   /v1/results-calendar?symbol (3 y → last expiry) + daily closes (LongBars)
                                               → resultsMoveView                    core/options/resultsMove.ts
 browser: optionsFeed.useOptionCone → terminal/coneOverlay.ts coneChart(answer, last bar)
          → coneGeometry (bar offsets) → ChartEngine.setExpectedMove → drawExpectedMoveFills / drawExpectedMove
```

- **Time axis.** `coneGeometry` turns sessions into bar offsets after the last bar: one per trading day on a daily chart; intraday, the last bar's session's remaining bars and ⌈375 / minutes⌉ bars per later session (the hub's candles start at 09:15). An expiry on a non-trading day ends on the session before it. The engine draws at `indexToX(anchor + offset)`, never extrapolating time linearly, and anchors to the last bar's close at paint time (`onLastBar` rebuilds the cones when a new bar begins). Long intraday cones are thinned to 400 points. Only daily and intraday charts; weekly and monthly ones get the toggle disabled with the reason, as do symbols without options, a hub that can't answer, and an option day after the last bar or more than a week before it.
- **Legible, never over the candles.** Fills sit behind the series and only from the previous expiry on (so cones don't stack); labels go right of the last bar, find the nearest free spot (the legend, toolbar and results card are reserved), and are skipped rather than overlap; an expiry off the right edge gets an "→" label on its 1σ edge. When the view hasn't been scrolled, the right margin grows to show the expiries that fit in 40% of the plot. The 1σ edges count in the price autoscale, the 2σ ones may run off the pane. Colours: the chart theme's `cone` (light and dark).
- **Results move** (`resultsMove.ts`; a card under the chart toolbar while the cones are on). For a stock with results after the option day and before the last expiry (and not before the chart's last bar): the move options price — results add a jump variance e² to every expiry that settles after them, so with results between the near and next expiry e² = (σ_next² − σ_near²)·T_next, and with both spanning them the two equations are solved for the ordinary rate and e² — falling back, when the term structure prices no jump, to the spanning expiry's straddle (its whole move, an upper bound, said). Next to it, the last 8 results' close-before → close-after moves (last session before the board-meeting day → first after it, so in-session and after-close announcements both count; dates under three weeks apart are one moved meeting, kept on the later date; split-adjusted closes) as bars against the implied ±1σ band, and a sentence: "Options imply ±6.2% for results on 12 Jan; the last 8 results moved 2.1–9.8% (median 4.5%)."

### Point in time: `asOf` (`providers/asOf.ts`, `src/core/reference/pointInTime.ts`)

The screener, the plan and the backtester read reference data only through one API, so every number can be asked "as it was known on day D":

```ts
const known = await asOf(day);                       // one day (today by default)
const span = await asOfSpan(from, to, { symbols });  // every day of a span, one set of hub requests
span.at(day)                                         // the same answer asOf(day) gives
```

Each answer is a `Known<T>`: `{ known: true, value, asOf, source }` or `{ known: false, reason, knownFrom }`. Where the hub keeps no history the answer is **unknown, with the reason** — never today's value passed off as that day's. A caller that wants today's value as a stand-in says so with `orElse(fact, fallback)` and says so in its output (the backtest and evidence notes count the sessions).

| Field | Known on day D when | Otherwise |
|---|---|---|
| `foList` | the hub has NSE's F&O bhavcopy for D, or for a day up to a week before (holidays) | unknown (before the hub's archive, gaps) |
| `lots` (as traded that day), `lotInTodayShares(s)` | D is on or after 8 Jul 2024 (NSE's F&O files carry the lot column from then; `/v1/lots/history`); today: NSE's lot file | unknown before 8 Jul 2024 — the backtest and evidence use today's lot there and say on how many sessions |
| `ban` | the hub stored that trade date's list (`/v1/fo/ban/history`, from when the hub started downloading it); today: the newest list | unknown |
| `results.reported` | results dated D−7…D, from the hub's calendar | unknown outside the span read |
| `results.upcoming` | today only | unknown for past days: the hub doesn't store when a date was first announced |
| `sectors` | indices with stored history by D (their first session ≤ D); the industry → index map is the hub's current one | — |
| `industries`, `universe("nifty…")` | today only (snapshots) | unknown for past days; `universe("fno")` of a past day is that day's F&O list |
| `ticker(s)` | today's ticker as named on D, from NSE's ticker changes (`/v1/symbols/changes`) | unknown if the hub can't answer |
| `priceScale(s)` | split/bonus factors loaded (`/v1/adjustments/batch`): what a today-adjusted price is multiplied by to be adjusted only for actions with an ex-date on or before D (`adjustAsOf` re-expresses bars) | unknown |

Lots and prices meet in `lotInTodayShares`: the daily bars are adjusted to today, so a lot of 250 before RELIANCE's 1:1 bonus (28 Oct 2024) is 500 of the bars' shares — the same notional as 250 shares at the price then.

**The lint rule.** `src/core/screener`, `src/core/plan`, `src/core/backtest` and the services `screener`, `evidence`, `backtest`, `btstRecord`, `analyze`, `trades` and `coach` may not import `providers/reference`, `providers/referenceHistory`, `foMembership`, `getUniverse`, `hubClient` or `HubClient` (ESLint `no-restricted-imports`, matched by regex so relative paths are caught too; `src/asOfOnly.test.ts` proves it). Other features (the results panel, the lots endpoint, the high/low sweep) may still read today's data directly.

### The Time Machine (`?asOf=YYYY-MM-DD`, issue #31)

The whole terminal as it was at a past day's close, with nothing from after it. The day lives in the URL (`/?asOf=2020-03-23`; the top bar's **Live / Replay** pill sets it: a calendar popover with quick picks, and while replaying an amber "Replaying 13 Jun · Back to live" chip) and in `src/client/timeMachine.ts`; `src/client/api.ts` adds it to every endpoint that answers as of a day, so no caller can forget it. The server decides what was known: `services/timeMachine.ts` (`pastDay`) snaps the day to the last session on or before it from the hub's calendar (`/v1/calendar`, through `asOf.tradingDays`; without it weekends are skipped and the answer says holidays weren't checked). Today or later is the live terminal.

| What | As of day D | How it can't see later |
|---|---|---|
| Charts (`/api/chart`) | daily bars read from the hub up to D (`dailyCandlesThrough`), intraday ones up to 15:30 IST that day (the hub keeps a year of them; older days switch charts to D/W/M); weekly/monthly built from those; split/bonus markers up to D | `barsThrough` cuts every bar after D's close; no live bar: the browser's stream is closed and `liveHub.getLatest` answers nothing |
| Prices | adjusted only for the splits and bonuses with an ex-date ≤ D: today's adjusted price × `asOf.priceScales(D)` (RELIANCE before its 2017 bonus shows the price it traded at) | the factors after D are undone; a stock whose factors the hub can't give is said in the notes |
| Watchlist (`/api/quotes`) | D's close and its change on the session before | read from the hub up to D; marked `delayed`, so no alert fires |
| Screener, track record | `runScreener(…, past)`: bars up to D (the store when it covers the 640-day look-back, else read from the hub for that day, `pastBars`), that day's F&O list, ban list and sector indices (`asOf(D)`); no live bar, OI tag, first-seen times or BTST record | index lists and industries are today's snapshots and the notes say so (survivorship); the track record counts only signals whose holding period ended by D |
| Plan evidence (`/api/plan/evidence`) | the same five years the live plan uses, ending D, on bars up to D adjusted as of D; F&O list and lots of each session, with D's own as the stand-in (never today's); kept in memory per day | a signal needs its whole holding period inside the bars (`replaySignals`), so only trades closed by D count (`evidenceAsOf.test.ts`); market state from NIFTY up to D; no live record |
| Options (`/api/options`, `/api/options/day`), the screener's IV chip | the hub is asked for summaries up to D (`to`, `date` = D); its iv30 percentile ranks against the year up to each day only | `throughDay` cuts whatever comes back at D, and a cross-section dated after D is refused (`services/options.test.ts`: two hubs differing after D, one ignoring `to`, give the same answer); the hub's newest stored day isn't said |
| Expected-move cones (`/api/options/cone`) | that day's option summary (asked and cut at D), the bars up to D; past results moves from results dates and bars up to D; no upcoming results | the trading calendar after D is today's (NSE lists holidays a year ahead; an unscheduled closure would show); `services/optionCone.test.ts`: two hubs differing after D, one leaking later days, results and bars, give the same answer |
| Lots (`/api/lots`), results (`/api/results`) | lots as traded on D (NSE's files have them from 8 Jul 2024; before, ≈ ₹5 lakh at D's close stands in, said); results dated D−7…D | upcoming dates aren't stored with when they were announced, so none are shown |
| Live-only | Day High/Low, Compare, Backtest and Lab panels, price alerts, the order ticket, the BTST alerts, the journal, the trade coach and Lab receipts are off or labelled; "I took it" becomes "Paper take" (below) | — |

`src/server/services/timeMachine.test.ts` is the guard: it computes everything for a past day from a fake hub twice, with two different futures after the day (rewritten bars, a stock joining and one leaving F&O, a bonus that rescales the hub's earlier bars, a ban, a lot change, a results date), and with a hub that ignores `to` — the answers must be identical.

Measured on the live hub (Apple-silicon laptop): 23 Mar 2020's screener (143 F&O stocks, bars read from the hub) ~0.7–1.3 s the first time, ~40 ms after; its evidence ~8 s in the background (bars ~1.3 s, replay ~6–7 s over 234 stocks × 1,528 sessions).

#### Replay and paper trading (issue #32)

The **replay bar** under the Time Machine banner (`ReplayBar` in `terminal/TimeMachine.tsx`, state in `src/client/replay.ts`) steps the day a session back or forward (Alt+[ / Alt+]), plays it forward at ½–4 sessions a second (Alt+P), jumps to a date (Alt+J), and on an intraday chart reveals the next session one bar at a time (Alt+Shift+]). The sessions around the day come with the Time Machine's answer (`sessions.before/after`, from the hub's calendar). A step replaces the URL's day instead of adding a history entry. Play steps again only once the feeds that matter have answered for the day it is on (`replayBusy`).

- **Replay blocks** (`src/core/reference/replay.ts`). Once a replay has started, requests carry `replay=1`: the server reads each dataset once for a block of days around the day (3 weeks back, ~3 months ahead, never across the start of the hub's broker window) and cuts it at each day. A day's answer is still computed from data up to its close only. Evidence uses one block scan cut per day (`core/backtest/scanCut.ts`); `cutScan` returns null and the caller scans from scratch whenever the cut can't be proven identical. `evidenceReplay.test.ts` checks the cut table equals the from-scratch one. A Time Machine day opened on its own, without stepping, reads nothing after it.
- **Paper trades** (`core/plan/paper.ts`, `services/paper.ts`, Prisma `PaperSession` / `PaperTrade`). In the Time Machine the plan's "I took it" becomes **Paper take**: the idea is stored with its plan levels, the day and the size, in its own store (never the real journal). Nothing about the fill is stored. Every `GET /api/paper?asOf=` grades each trade from scratch on the daily bars up to the day shown, in the prices of the day it was taken, by the plan's own rules: a close entry buys at that close, a buy-stop fills only if the next session trades through it, BTST sells at the next open; exits at the stop (at the open on a gap), the target, a trailing low, or the close after the holding period; costs as in the evidence. So stepping back un-does an exit. **Trade › Positions** in a replay (the Paper dock tab before #159) lists the session (working, open with the mark, closed with how) and its summary: trades, hit rate, net R next to what the evidence expected, ₹ after charges, max drawdown; CSV/JSON export; **New session** keeps the old one.

### Broker budget

The hub enforces the broker's limits (Fyers' Standard plan: 5 calls a second, 50 a minute, 5,000 a day; Prime is 100× the day) for every app connected to it. Tradex reads the hub's counters from `/v1/status` and paces its own background work from them:

| Priority | Used for | Share of the hub's minute | Share of its day |
|---|---|---|---|
| `user` | charts, search, order ticket | all | all |
| `refresh` | watchlist, alerts, the screener's live quotes | 75% | 85% |
| `background` | high/low sweep | 50% | 70% |

- The Day High/Low scan runs only while its panel is open, about every 1½ minutes on Standard (`sweepIntervalMs`); symbols on the live stream are checked on every tick.
- Watchlist quotes may be up to 5 minutes old on Standard; on-screen rows and charts stream live.
- Screener quotes are refreshed during market hours at a pace worked out from the `refresh` budget left for the session (~35 s for the F&O list on Standard, never under 15 s).

The top bar's hub dot (`/api/broker/usage`) is green, amber past 70 % of the day's broker budget, or red (hub down, rate-limited, past 90 %), with a ring for the share used and the numbers in its tooltip; clicking it opens the read-only **Market data** panel (`/api/data/hub`): the hub's health, problems and warnings, and how fresh each dataset is.

## Health, logs and metrics

The **`/health`** page answers "why is this number old?". It reads `GET /api/health/details` (signed in) every 15 s:

| Section | From |
|---|---|
| Why might a number be old? | `assessHealth` in `services/healthRules.ts`: the hub's own `problems`/`warnings`, plus what only Tradex knows: a resting data source, its stream from the hub failing, no ticks while the market is open, the hub's day budget nearly spent, its own copies behind the hub, failed jobs, and the market being closed. Verdict `ok` / `degraded` / `down`. |
| Market Data Hub, broker, budget | The hub's `/v1/status` (cached 30 s, `providers/hub/index.ts`). |
| Live prices | Three links: broker → hub (`live.feed` in `/v1/status`), hub → Tradex (`HubStream.diagnostics()`), Tradex → browsers (`MarketStream.diagnostics()`), and any source resting after errors. |
| Data freshness | Each hub dataset (`hubDatasetHealth`): **stale** when the hub's health check says so (it knows exchange holidays), **late** for its "fine if a holiday" warning, **refresh failed** when its newest attempt failed but an older copy is used, **waiting** during a weekday before the evening NSE file is due (20:00 IST). Then Tradex's own copies: the screener's daily bars (behind the hub's newest session?), the OI tag, the plan evidence; and the hub's stored candles for information. Each row says what in Tradex uses it. |
| Data quality | The hub's data-quality checks (`quality` in `/v1/status`, mapped by `src/core/quality/findings.ts`), run on the hub after every evening import and archive download: missing sessions, files for the wrong date, repeated files, candle gaps, price outliers no corporate action explains, stored (broker) closes against NSE's, lot-size and F&O-list changes. The last 30 days' open findings, worst checks first. Recent problems make the verdict `degraded`; warnings are grouped per check in the issues list. |
| Background jobs | The hub's backfills and live gap repair; Tradex's daily-bar sync, plan evidence and Day High/Low sweep. |
| AI (in the Tradex server card) | `aiHealth` in `src/server/ai/usage.ts`: on or off (`ANTHROPIC_API_KEY`), today's tokens and calls for all users, the per-user cap and the last error (#161). |
| Recent warnings and errors | The newest 30 warn/error lines of the server log, with their request ids. |

**Logs** (`src/server/log.ts`): one JSON object per line on stdout (warn/error on stderr), threshold `LOG_LEVEL`. Every API route goes through `authed()` (`src/server/http.ts`), which gives the request an id (the caller's `X-Request-Id` if sane, else a UUID), returns it as `X-Request-Id`, puts it on every log line written while handling the request (AsyncLocalStorage), and includes it in a 500's body. Requests are logged at `debug`, or `info` when slow (≥ 1 s) or 4xx, `warn` when 5xx. The hub key, `METRICS_TOKEN`, `NEXTAUTH_SECRET`, `VAPID_PRIVATE_KEY`, hub API keys, bearer tokens and Telegram bot tokens are scrubbed from every line. `src/instrumentation.ts` logs server start and errors Next.js catches itself. Use `log` instead of `console` on the server.

**Metrics** (`GET /api/metrics`, Prometheus text format, no client library): a signed-in session or `Authorization: Bearer $METRICS_TOKEN`. Request counts and a duration histogram per route (`tradex_http_*`), log lines per level, and the health page as gauges: `tradex_hub_reachable`, `tradex_hub_budget_*`, `tradex_hub_feed_*`, `tradex_hub_stream_*`, `tradex_dataset_stale{dataset}`, `tradex_dataset_as_of_timestamp_seconds{dataset}`, `tradex_job_failed{job}`, the hub's data-quality findings (`tradex_data_quality_findings{severity}`, `tradex_data_quality_recent_findings{severity}`, `…_by_check{check,severity}`, `tradex_data_quality_pending_days`) and more (`services/metrics.ts`).

**Data-quality alerts**: new problems, warnings and lot-size / F&O-list changes from the hub's checks flash as terminal toasts (`src/terminal/QualityAlerts.tsx`, polling `GET /api/health/quality` every 5 minutes; what flashed is remembered in the browser), one per check and trade date, and go to the server log (`hub data-quality finding`) when Tradex reads the hub's status.

## AI: Claude on Tradex's numbers (`src/server/ai`, issue #161)

Server-side only; the browser never sees the key, the model or a raw response. Ground rules (#158): Claude sees only Tradex's own numbers, the research verdicts are in every request, answers are labelled AI with their as-of time and "Not advice", and AI never acts.

| Piece | Job |
|---|---|
| `client.ts` | The one door to Claude (`@anthropic-ai/sdk`): the client exists only when `ANTHROPIC_API_KEY` is set; the model (`claude-opus-5-5`, adaptive thinking), effort and `max_tokens` per feature; requests stream and are collected with `finalMessage()`; `aiErrorMessage` turns each SDK error class (auth, permission, rate limit, bad request, overloaded, server, timeout, connection) into one sentence. Features take an `AiCall` so tests pass a fake. |
| `prompt.ts` | "Explain this trade": the system prompt (rules + `RESEARCH_VERDICTS`: plan screens' PASS rule, the Flow gate's inconclusive verdict from `core/flow/gate.ts`, value dips' no proven edge), byte-identical on every request and the prompt-cache breakpoint; the trade in the user turn; the JSON schema for structured outputs (`output_config.format`); `sanitizeFacts` (core fields checked, everything else bounded: sorted keys, short strings, ≤ 12 items, depth ≤ 4); `readExplanation` (refusal and `max_tokens` are errors, then the schema checked again); `ungroundedNumbers` (any number in the answer not in the facts or verdicts, allowing for rounding and percents). Pure, tested. |
| `usage.ts` | Tokens per user and IST day in the Prisma model `AiUsage` (uncached input, cache writes, cache reads, output); the `AI_DAILY_TOKENS` cap (default 200k); the last call and error in memory for `/health`. |
| `explain.ts` | `POST /api/ai/explain` and `GET /api/ai/status`: off without a key; cap checked before the call; usage recorded whatever the answer; one answer per (kind, as-of, facts) for the IST day in memory; two clicks at once share one request. |
| `chatTools.ts` | Ask anything (#165): the eleven read-only tools (`get_plan`, `get_positions`, `get_journal`, `get_flow_board`, `get_quote`, `get_setup`, `get_screener`, `get_value`, `get_evidence`, `get_market_regime`, `get_results_calendar`), `strict: true`, every property required, built once in a fixed order (they render first, so they are part of the cached prefix). Handlers read through a `ChatSources` interface and answer compact JSON: snake_case keys, rounded numbers, dates as text, never trade notes; every trade, setup, board and value row carries its research verdict; a missing or failing source is `{ available: false, reason }`. Pure, tested on fixtures. |
| `chatData.ts` | The production `ChatSources`: the same read-only services the routes use (the sealed plan via `planForToday`, `listTrades`, `liveBoard`, `getQuotes`, `runScreener("fno")`, `strategyEvidence`, `valueScreen`, `getResultsWindow`), each called at most once per answer. |
| `chatPrompt.ts` | The chat's frozen system prompt (rules: numbers only from tool results, "I don't have that data" instead of guessing, name the source, no advice beyond restating Tradex's plan with its verdict, `RESEARCH_VERDICTS`), with the cache breakpoint; a top-level automatic breakpoint for the growing conversation; the clock as a mid-conversation `role: "system"` message after the question; `parseChatRequest` (alternating turns, ≤ 20 questions, ≤ 1,000 characters each). |
| `chat.ts` | `POST /api/ai/chat`: a manual, streamed Messages API tool loop (effort low, adaptive thinking). Text deltas go to the browser as SSE (`AiChatEvent`: `tool`, `text`, then one of `done`, `off`, `capped`, `error`). At most 8 tool calls per answer: extra calls get an error result and the next request sends `tool_choice: none`, so Claude must answer with what it has; the same happens once the daily cap is reached mid-answer. Usage is recorded after every request. Assistant turns go back exactly as returned (thinking blocks included); earlier questions come from the browser as plain text. `done` lists the sources read and any number in the answer found in none of the tool results (`strayNumbers` in `prompt.ts`). Nothing about the conversation is stored. |

Ask anything in the browser: `src/client/aiChat.ts` keeps the conversation in the tab (memory, mirrored to `sessionStorage`) and reads the SSE answer (`parseSse`, `applyEvent`, `requestTurns`, tested); `src/terminal/AiChat.tsx` is the ✦ button in the top bar's App group and the side sheet it opens (three suggested questions when empty; each answer streams with what it is reading, then one line "✦ AI · from Tradex data as of … · <sources> · Not advice", and a warning pill for unverified numbers); "Ask AI…" in ⌘K opens it. Both appear only when AI is on. Formatting helpers in `aiChatModel.ts` (paragraphs, bullets and bold as React blocks, never HTML; tested); styles in `aiChat.css`.

In the browser, `src/client/aiFeed.ts` asks `/api/ai/status` once per page (`useAiEnabled`, false until it answers); `src/terminal/AiExplain.tsx` is the ✦ button and its popover (the kit's InfoTip popover, every state an `EmptyState`), rendered only when AI is on; `src/terminal/aiFacts.ts` builds each trade's facts (plan idea, open position, Flow setup sheet, trade setup card) and the verdict pill (tested). e2e: `e2e/ai.spec.ts` checks that without a key no AI control appears (no ✦ Explain, no ✦ Ask AI, no "Ask AI…" in ⌘K; `/api/ai/chat` streams one `off` event) (`e2e/serve-app.mjs` starts the server with an empty key).

## Daily trade plan (`src/core/plan`)

The **Plan** (the bottom panel's default; since #159 the Trade tab's Today, Positions and Journal sub-views) turns the screener into a short list: which trades to take today, how many lots, how to get in and out, plus your open trades and a journal.

```
 dailyStore: 5 years of daily bars + delivery %, from the hub's batch candles
        │  + point-in-time F&O list (providers/foData.ts, /v1/fo/members)
        ▼
 scanSignals → evidence.ts replaySignals → summarizeEvidence   services/evidence.ts: background,
        per screen × NIFTY above / below its 200-day             cached in .cache/plan-evidence.json
        │                                                         by last stored session
        ▼  GET /api/plan/evidence
 builder.ts buildPlan(screener matches, evidence, market state, open trades, ban list, lots, settings)
        │                                                         in the browser (terminal/usePlan.ts)
        ▼
 PlanPanel.tsx ── "I took it" → POST /api/trades (Prisma `Trade`) ── tracker.ts / journal.ts
```

**The Plan tab's files** (`src/terminal`, on the [UI kit](#ui-kit-srcterminalkit-issue-145) since #147): `PlanPanel.tsx` is the shell, drawing one Trade sub-view (`part`: today, positions or journal; #159) under a `PanelHeader` whose one line carries the market: trend pill, NIFTY against its 200-day as a bar, the regime badge, the risk per trade, freshness, the gear and refresh); `PlanSettings.tsx` the sizing settings; `PlanIdeas.tsx` today's plan and its no-plan states; `PlanIdeaCard.tsx` one idea as a `TradeCard` (#162) and the take form; `PlanNotInPlan.tsx` everything that matched but isn't a trade, in one disclosure; `PlanTrades.tsx` open trades as `TradeCard`s (the day of the hold in the status, R now, Close; Edit behind the chevron) with their close and edit forms; `PlanJournal.tsx` the journal (its closed trades as `TradeCard`s); `Coach.tsx`; `PlanRecord.tsx` the closed "Record & risk" disclosure holding `Exposure.tsx` (with `StressTest.tsx`), `PlanLedger.tsx` and `PlanGrades.tsx`; `PlanEvidence.tsx` the closed "How setups are picked" disclosure; `planFormat.ts` the shared pure helpers (tested). Styles: `plan.css`, `coach.css`, `exposure.css`, `ledger.css`, `grades.css`, all token-only (checked by `kit/logic.test.ts`).

| Piece | Job |
|---|---|
| `evidence.ts` | Replays every screen over the stored history (`scanSignals`, no look-ahead) and walks each signal with `simulatePlan`: bought at the signal close or on the buy-stop, out at the stop, target, next open (BTST) or the close after `HOLD_BARS`. R is on the planned risk, net of the `futures-2026` cost preset (slippage both legs + charges, one lot). Per screen and market state (NIFTY close vs its 200-day average on the signal day): n, mean, t-stat over days (each day's trades averaged first), first 60% / last 40% of that bucket's signals in date order, last 12 months, and top vs bottom third by score. **PASS = mean > 0 in both parts and t > 2** (and ≥ 30 trades). |
| `builder.ts` | Candidates = today's matches of screens that pass in the current state; one per stock (highest expected R); ranked by expected R, with the score as a tie-break only where it ranks trades; F&O-ban and held stocks left out; sized at risk % ÷ (entry − stop) in whole lots under a leverage cap; fills the free slots. Ideas whose one lot risks more than the budget are listed separately as "too big". |
| `instructions.ts` | Entry and exit wording, and the stored exit rule (`next-open`, `stop-target`, `time`, `trail-low:10`). |
| `tracker.ts` | Today's action for an open trade from the stored daily bars (server) with the live price laid over it (browser). |
| `journal.ts` | Realised R, net R after charges, and slippage of your fills against the plan. |
| `coach.ts` | The trade coach (below): MAE / MFE, exit efficiency, hold and exit against the plan's own exit, rule breaks, and findings with their samples. |
| `seal.ts`, `sealSchedule.ts` | The sealed plan (below): what is sealed, the hash chain and its verification, the live plan against the seal, and when seals are due. |
| `grade.ts`, `drift.ts` | Grading the sealed plan and drift detection (below): every sealed idea settled at its exit, and each setup's live record against its evidence, with demotion. |

The split is per bucket because NIFTY spent most of 2022–24 above its 200-day average and most of 2025–26 below it; a calendar split would leave one part of each state nearly empty. The evidence covers the 5 years of daily bars the hub serves. Point-in-time F&O membership is used on the sessions the hub has an F&O list for, and each trade's costs use its session's lot where known (both through `asOf`).

The trade journal is the Prisma model `Trade` (per user), with `TradeChange` keeping every stop and lot edit. Plan trades are long futures. A Flow board setup can be logged from its setup sheet (#131): `source` "flow", screenId "flow", `setupId` naming the pick, `side` long or short, `instrument` cash (lots = shares, lot size 1) or futures, and the "intraday" exit rule (stop, target, else out by 3:15 PM). R, slippage, charges, the tracker and the stop/target alerts mirror every price difference for a short; the trade coach reads plan trades only. Routes: `GET/POST /api/trades`, `PATCH/DELETE /api/trades/:id`, `POST /api/trades/:id/close`, `GET /api/trades/coach`.

### The trade coach (`coach.ts`, issue #42)

What your own journal says about how you trade, in the Plan tab's journal column under the journal (`terminal/Coach.tsx`; live only, hidden with the journal in the Time Machine, where the route answers `past`).

```
 Prisma Trade + TradeChange ─┐
 dailyStore bars × asOf.priceScales(entry day) ─┤ services/coach.ts ─▶ core/plan/coach.ts coachReport(trades, bars, now)
 hub 15-minute candles (data engine, ≤ 1 year) ─┘   (kept 10 min per user, or until a trade changes)
```

- **Per closed trade.** R on the planned risk: planned entry − the stop *when you took the trade* (the first `TradeChange` of the stop, else the stop), before charges. **MAE / MFE** in R: on 15-minute candles when the hub has them for every session of the trade (its year of intraday candles), exact except inside the entry and exit candles; otherwise daily-bar **bounds**: `low` counts only the sessions strictly between entry and exit plus the two fills, `high` also the whole entry and exit days (partly before the entry, after the exit). Each trade says which it used and why. Fills are clamped into the stock's range in their candle or day, so a future's basis isn't an excursion; a fill >10% outside the stock's range that day (a split the factors miss, a wrong price) or a split during the trade is not measured. **Exit efficiency** = your exit's move ÷ MFE, shown when the MFE was ≥ 0.5R. **The plan's own exit** is replayed from your entry on daily bars as the tracker tells you each day: the stop as taken (gaps fill at the open), the target, a close below the trailing low, the close of the last session of the hold, or the next open for BTST; a bar touching both counts as the stop. **vs plan** = your R − the plan's exit R; **held** = sessions after the entry session to your exit, against the plan's exit session.
- **Rule breaks**, each with the trades it could check and why not the rest: an entry outside the plan (close and BTST entries outside **3:15–3:25 PM IST** on a weekday; a buy-stop filled more than 0.1% below its level, or outside the session); a **stop moved** after entry (`TradeChange`); **more lots than the plan sized** (the largest size the trade had); **held past the plan's exit**. For these, "I took it" now stores the entry kind, the plan's lots (0 when it sized none) and whether the time of day was given (the form has a time field; a date alone is stored at 3:25 PM and marked untimed). Trades recorded before this change have none of it, nor a stop history: the coach counts them as unchecked rather than guessing (a BTST's entry kind follows from its exit rule).
- **Findings** are sentences with their sample and a 95% t interval, and none is stated below **8 trades** (`MIN_SAMPLE`): winners' and losers' R against the plan's exit ("you exit winners 0.40R short of the plan's own exit on average (12 winners, 95% interval …)"), profit given back from the best price (MFE `low` − your exit's move: "at least"), and trades with a rule break against trades checked on every rule without one (Welch interval, ≥ 5 in each group). An interval that includes zero says "this could be chance". The intervals treat trades as independent, which they aren't quite (shared days and markets); the UI says so.
- **No look-ahead**: a report as of `now` sees only trades entered by then, counts a trade closed only if it closed by then, and reads no daily bar or candle not finished by then; bars after a trade's exit never change its MAE / MFE (`coach.test.ts`). The plan's exit may come after yours: that is the counterfactual the "vs plan" numbers are about, read only from bars up to `now`, and a plan exit not reached yet leaves the trade out of them.

**Risk model and exposure (`src/core/risk`, issue #40).** `GET /api/plan/returns?symbols=` (services/riskReturns.ts) sends the last 120 sessions of daily log returns of your open trades and the plan's ideas, on NIFTY's sessions, from the screener's stored bars (Time Machine: bars up to that day only). In the browser, `model.ts` builds a covariance shrunk toward constant correlation (Ledoit–Wolf intensity, `covariance.ts`), each stock's daily σ and OLS beta to NIFTY. `exposure.ts` adds up open + planned positions: notional, ₹ at the stops (gross) and correlated (√(rᵀCr)), effective bets, ₹ beta, 1-day σ, the historical worst-5% day, sectors, and single-linkage clusters (ρ ≥ the threshold, or same industry and ρ ≥ 0.3). `sizing.ts` is the plan's optional step 6: with **correlation sizing** on (plan settings; off by default), an idea whose cluster would carry more than `maxCorrelatedRisk` × the risk per trade gets fewer lots, or is set aside in `plan.correlated` without taking a slot, with the reason on it. The Plan tab's **Exposure** section (terminal/Exposure.tsx, in its "Record & risk" disclosure) shows all of it, with a what-if tick per idea and a small correlation map.

**Crash stress test (`src/core/risk/stress.ts`, issue #41).** `GET /api/plan/stress?symbols=` (services/stressPaths.ts) reads twelve past crash windows (May 2006, Jan 2008, Lehman, the 2008 bear market, the 2013 taper tantrum, 2015–16, demonetisation, IL&FS, COVID, 2022, election day 2024, the 2024–25 FPI exodus) from the hub's long history: NIFTY (its equal-weight basket before 2012), each stock that traded then, and its industry's sector series, all relative to the window's first close. Kept per set of stocks; the first read is polled ("syncing"). In the browser `stressTest` replays the exposure view's positions through each window as if it started today: own bars, else the sector's, else NIFTY × the stock's beta; a session trading through the stop exits at the stop, a gap below it at the open; the rest are marked at the last close. It reports ₹ and R with stops, and held without stops at the worst close. The Exposure section's **Crash test** shows it; in the Time Machine only crashes that had ended by that day count.

### The sealed plan: a tamper-evident ledger (`seal.ts`, `sealSchedule.ts`, issue #33)

A backtest can be tuned after the fact; a live record can't. The server seals each trading day's plan at fixed times into an append-only hash chain, so the record of what the plan said can't be edited later without it showing.

```
 instrumentationNode.ts → services/planLedger.ts: a 60 s timer in the Next.js server process
        │  dueSeals(now, NSE calendar, already sealed)          core/plan/sealSchedule.ts
        ▼
 runScreener("fno", live) + strategyEvidence() + asOf() lots    the same inputs the browser's plan reads
        │  sealablePlan(): rankCandidates, no trades open      core/plan/seal.ts
        ▼
 makeStamp(kind "plan")  →  chainEntry(head, …)  →  appendSeal (one write transaction)
        │                                                       providers/planLedger.ts → .cache/market.db
        ▼
 GET /api/plan/ledger · GET /api/plan/ledger/verify · npm run ledger -- verify · PLAN_LEDGER_PUBLISH_CMD (opt-in)
```

- **When.** `close` at 3:15–3:25 PM IST: the plan is final at 3:10 PM (`preview.ts`) and the buy window is 3:15–3:25 PM, so this is the plan when the first entry could be taken; it needs live prices from the hub (without them the screens would be on yesterday's close, so the seal is skipped and the reason shown). A server that is down for the whole window makes no close seal that day: a seal written later wouldn't be "before the trade". `final` from 7:30 PM until the next session opens, once the store holds the day's final daily bar (NSE's evening files, through the hub): the plan of record before the next open, on final prices; retried every 10 minutes until the bar is there. Holidays come from the hub's calendar (`/v1/calendar` through `asOf.tradingDays`); without it only weekends are skipped and the job says so.
- **What is sealed: the plan before sizing.** (seal/2, #34: also the setups the live record demoted, with why, and the ideas held back from them.) Every candidate the rules rank (`rankCandidates`, steps 1–4 of `builder.ts`) with its screen, entry kind and price, stop, target, exit rule, hold, expected R and sample, lot and the price the screens saw; matches no longer valid; banned and lot-less stocks; the market state and the eligible screens. Not anyone's sized plan: capital, risk %, slots and open trades are per-user preferences kept in the browser, and the proof must not depend on them (nor on whose trades are open: nothing is left out as "held"). A **reference book** is sealed with it — what the default sizing (₹5 lakh, 1% risk, 5 slots, 4× leverage) would take with no trades open — so grading (#34) has a fixed portfolio to follow as well as every idea.
- **The stamp.** Each seal carries a run stamp (kind `plan`, engine `seal/1`): the data hash covers the F&O list's stored daily bars and NIFTY, lots and the list (as for any run), plus `matches` (the screener's rows, which carry the live price), `ban`, `state` and `evidence` (the evidence table's own stamp hash and result hash); the params are the day, kind and reference sizing; `resultHash` is the sealed plan's hash.
- **The chain.** An entry is `{schema, seq, day, kind, sealedAt, prevHash, plan, stamp}`; its `hash` is SHA-256 over its canonical JSON (`src/core/repro`), and `prevHash` is the previous entry's hash (64 zeros for the first). `verifyLedger` checks every hash against its content, every link, the sequence (1, 2, 3, … with no gaps or repeats), that each stamp's result hash is its plan's, one seal per day and kind, in time order. An edited entry fails its hash; an edited entry with a recomputed hash breaks the next link; a removed or inserted one breaks the sequence and the links. What a chain can't catch by itself is a rewritten *tail* (the newest entries redone and re-chained) or a cut-short ledger — that is what publishing each hash outside closes (`checkAnchors`).
- **Storage.** `plan_ledger` in `.cache/market.db` (like the BTST live record and the Lab's trial record, not Prisma: the seal is the same for every user, and like those records it can't be rebuilt — it is only as long as the server has been writing it). `body` holds the record's canonical JSON and is the source of truth; `(day, kind)` is unique, so a restart, a second tick or a second server on the same file seals each day once (the head is read and the row inserted in one `IMMEDIATE` transaction). SQLite triggers refuse `UPDATE` and `DELETE` on the table: the app can't rewrite history; someone with the file and a SQLite shell can, and the chain shows it.
- **Never in the Time Machine.** The job takes no day from a request and calls the screener and evidence without `past`; the ledger routes answer `status: "past"` with `?asOf` (a seal made after a past day isn't something that day knew), and the Plan tab shows a note instead.
- **Publishing (opt-in, off by default).** With `PLAN_LEDGER_PUBLISH_CMD` set, the server runs that shell command after each new seal with `SEAL_SEQ`, `SEAL_DAY`, `SEAL_KIND`, `SEAL_HASH`, `SEAL_PREV_HASH` and `SEAL_LINE` (one JSON line) in its environment, and records whether it worked (`plan_ledger_anchors`). `scripts/ledger-anchor.sh` is an example: append the line to `ledger.jsonl` in a separate checkout of a `ledger` branch (or a gist), commit and push — the remote's record of each push is the outside timestamp. `npm run ledger -- verify --anchors <checkout>/ledger.jsonl` checks the ledger against it.
- **Reading and checking.** `GET /api/plan/ledger?from&to` (YYYY-MM-DD; default the last 30 days) returns the records and `after`, the record before the first one, so a slice verifies on its own (`verifyLedger(entries, after)`); `?from=2000-01-01` is a whole-ledger export. `GET /api/plan/ledger/verify` checks the whole chain, the published hashes, and lists trading days with no seal (gaps: the server was down or had no live prices — a gap, never a removed seal, which breaks the chain). `npm run ledger -- verify` does the same from the command line on `.cache/market.db`, or `--file <export.json>` on an export anywhere; `show` and `export` print and save it.
- **In the Plan tab** (`terminal/PlanLedger.tsx`): today's seal (time, hash, ideas, the default book), how the live plan differs from it since (`compareToSeal`: added, dropped and why, changed levels, market state — both sides ranked by the same rules with no trades open), the last 30 days with each seal's hash and its ideas, **Verify the chain** and **Export**.

What #35 builds on: the 08:45 brief reads the newest `final` seal as "today's plan" before the open.

### Grading and drift detection (`grade.ts`, `drift.ts`, issue #34)

The ledger says what the plan said; grading says how it did, and drift detection asks whether each setup is still doing what its backtest promised.

```
 plan_ledger (.cache/market.db)  ──►  services/planGrades.ts  ◄── screenerStore daily bars (≤ the day graded) × asOf.priceScales(seal day)
                                          │  gradeLedger(): every idea of every seal (plan + held back), settled on the bars
                                          │  driftReport(): per setup, live days against the evidence bucket it was sealed in
                                          ▼
          GET /api/plan/grades  ──►  planFeed (browser): demotions → buildPlan(…, demoted)  ·  PlanGrades.tsx (Plan tab)
          planDemotions(day)    ──►  the seal job: the sealed plan holds back the same setups (stamped as data part "demoted")
```

- **Grading (`grade.ts`).** Each sealed idea is walked forward on the stored daily bars with the evidence's own code (`walkPlan`, the function under `simulatePlan` in `screener/backtest.ts`, now also returning where the trade filled and ended), so a live result and the backtest measure the same thing: bought at the signal day's close (`close`, `btst`) or on the next session's buy-stop; out at the stop, the target, the next open (BTST) or the close after the hold; gaps fill at the open. The Turtle screen's trailing exit isn't in the 5-year test, so it isn't graded either (said on its rows). R is on the planned risk (sealed entry − stop), net of the `futures-2026` costs for one lot, as in the evidence. A close below the stop on the signal day itself (possible when the seal saw the 3:15 PM price) counts as stopped at the stop.
- **Slippage vs plan** = (the rule's fill − the price the seal recorded) ÷ planned risk: for a close seal's buy at the close, how far the last 15 minutes moved; for a buy-stop, how far the next session opened above the level; ~0 for final seals (they record the close). It is already in the net R; it is shown by seal kind. Real fills (the journal, Prisma `Trade`) aren't read: that is #43.
- **What counts.** One seal per day is the live record (the close seal, else the final one), so a stock isn't counted twice; final seals are graded and shown by kind. The default book (`plan.reference.take`) is followed trade by trade in ₹ (`summarizeBook`).
- **Prices.** Sealed levels are as adjusted on their day; the store's bars are adjusted to today. `priceScales(seal day)` brings the bars back to the seal's units (uniform, so R and the book's ₹ are right across a later split or bonus); where the factors can't be loaded the grades use today-adjusted bars and say so.
- **No look-ahead.** Grading as of day D drops every bar after D first; a stop or target is final the day it is hit, a time exit or a BTST's open only once the whole hold is inside the bars. The drift test for the plan of day D reads only observations completed before D and ideas sealed before D. In the Time Machine (`?asOf=D`) the service reads only seals made by D's close (15:30 IST) and the evidence table as of D. `planGrades.test.ts` checks that a different future after D gives an identical answer; `grade.test.ts` and `drift.test.ts` do the same on the pure functions.
- **The drift test (`drift.ts`).** Observations are a setup's signal days (each day's trades averaged, as the evidence's t-stat does), in the order they completed. Each is standardized against the evidence bucket of the state it was sealed in — per-trade mean μ, spread σ and same-day correlation ρ, new in the table (`EvidenceBucket.sd`, `.dayCorr`; evidence/4): z = (day mean − μ) / (σ·√(ρ + (1 − ρ)/m)) for m trades, clipped to ±3. A one-sided CUSUM S ← max(0, S − z − 0.25) demotes at S ≥ 12. k = 0.25 targets a fall of half a day's σ; h = 12 was chosen for the false-alarm rate: in 20,000 simulated records with no change, 3.5% (Gaussian days) and 2.5% (stop/target-shaped trades) are wrongly demoted within 250 judged days (the test suite checks < 5%; ARL₀ ≈ 5,700 days). Median judged days to a demotion: ~40 for a 0.5σ fall, ~16 for 1σ, ~15 when every trade is 1R worse, ~70 for an edge turned into its mirror image, ~280 for an edge that just fades to zero — a small edge can't be seen to vanish quickly.
- **Too few.** Under 10 judged days the verdict is "not enough live trades to judge"; no live trades is said as such. The CUSUM could still demote on five or more days each 3σ below the mean (a broken setup, not noise).
- **Demotion is explainable and reversible.** A demoted setup leaves `eligible` (builder.ts step 4b), and the Plan tab says why with the numbers ("Demoted on …: from … N live trades on M days averaged −0.62R against +0.21R expected (CUSUM ≥ 12)"). Its ideas — what the plan would have picked for it — are still sealed as `heldBack` and graded; the mirror test U ← max(0, U + z + 0.25) on them reinstates it at U ≥ 12 (same false rate). Nothing is stored: the state is recomputed from the ledger, the bars and the evidence on every ask, so every reader sees the same and a corrected evidence table re-judges the record.
- **In the Plan tab** (`terminal/PlanGrades.tsx`, under the sealed plan): closed / sealed ideas and mean net R against what the seals expected (with "too few to say anything" under 30), the default book in ₹, slippage vs plan by seal kind, each setup's live R against its backtest with the test's statistic and verdict, and the last 60 days' graded ideas. Demoted setups and their held-back ideas are listed in Today's plan, under "Not in the plan".

## Server-side alerts and the morning brief (`src/core/alerts`, issue #35)

Alerts are kept and checked on the server, so they fire with every browser closed; the terminal is their client. They go only to the user's own channels: Tradex never sends alerts, plans or signals to anyone else.

```
 instrumentationNode.ts → services/alertsJob.ts: a timer in the Next.js server process (every ALERTS_TICK_MS, 30 s)
        │  alertPhase(now, NSE calendar)                       core/alerts/schedule.ts
        │    alerts: 09:15–15:30 IST on a trading day · brief: 08:45–09:15 IST
        ▼
 Prisma AlertRule (price, % move) + open Trade (stop, target) + today's sealed buy-stop ideas (plan ledger, #33)
        │  one quote request for the symbols they need: DataEngine.quotes → the hub's /v1/quotes
        ▼
 evaluateAlerts(rules, ideas, trades, quotes, fired keys)       core/alerts/evaluate.ts (pure)
        │  each new trigger → AlertEvent (unique per user + key) → rule marked fired
        ▼
 services/alertDelivery.ts: groupForDelivery + rate limit (core/alerts/delivery.ts)
        ├─▶ Telegram Bot API sendMessage (server/notify/telegram.ts, the user's own bot)
        ├─▶ web push (server/notify/webPush.ts: RFC 8291 + VAPID, node:crypto only) → public/sw.js
        └─▶ GET /api/alerts ← client/alertsFeed.ts (every 15 s) → toasts, the panel's history, chart lines
```

| Piece | Job |
|---|---|
| `core/alerts/evaluate.ts` | Pure: quotes + rules → fired alerts. **price** (a level crossed in its direction; one shot until re-armed), **move** (% from the previous close, up/down/either; once a session), **plan-entry** (a buy-stop idea of today's sealed plan at or above its entry, not below its stop), **trade-stop** / **trade-target** (an open trade at its stop or target). Delayed quotes (the hub's stored price) never fire. |
| De-duplication | Every firing has a key naming the trigger: `price:<rule>:<armedAt>`, `move:<rule>:<day>`, `entry:<day>:<symbol>:<screen>`, `stop:<trade>:<level>`, `target:<trade>:<level>`, `brief:<day>`. Keys already stored are passed in and skipped, and `AlertEvent` is unique on (user, key), so a second tick, a restart or a second server can't fire one trigger twice. Re-arming a rule or moving a stop makes a new key. |
| `core/alerts/schedule.ts` | When: market hours on a trading day by the hub's holiday calendar (`asOf.tradingDays`; without it only weekends are skipped and the panel says so), and the brief window. `ALERTS_ANY_TIME=1` (e2e only) checks at any time; the brief keeps its window. |
| `core/alerts/delivery.ts` | Telegram MarkdownV2 text (escaped), and bursts held down: per user per tick the first 3 alerts one by one and the rest as one summary, at most 12 messages a minute per chat (sliding window); what doesn't fit stays in the app's history with "skipped: rate limit". |
| `core/alerts/brief.ts` | Pure: composes the brief — the newest sealed plan before today (the evening's `final` seal, else the close seal) with its top 5 ideas, open trades with today's action (`tracker.ts`) and stop/target vs the last close, results dated today for watchlist / plan / held stocks, today's F&O ban list against the previous session's (new, out, yours in it), and the `/health` verdict with its worst issues — and renders it for Telegram. It holds no secrets. |
| `services/brief.ts` | Gathers those pieces (plan ledger, Prisma trades, the screener's stored bars, the hub's ban list, ban history, results calendar and status). `GET /api/brief` builds it on demand for the `/brief` page; the job sends it once a trading day at 08:45 IST to users with a channel on. |
| `services/alerts.ts` | CRUD and settings per user: `GET/POST /api/alerts`, `POST /api/alerts/batch`, `PATCH/DELETE /api/alerts/:id` (re-arm, delete), `DELETE /api/alerts/history`, `GET/PUT /api/alerts/settings`, `POST /api/alerts/test`, `POST/DELETE /api/alerts/push`. |
| `server/notify/telegram.ts` | `sendMessage` over HTTPS with the user's own bot token and chat id; sorts failures into bad token, a chat the bot can't write to, a bad message, rate limits (with `retry_after`) and network errors, and scrubs the token from every message. |
| `server/notify/secretBox.ts` | The bot token is stored AES-256-GCM-encrypted under a key derived (HKDF) from `NEXTAUTH_SECRET`; the settings route only ever returns a hint (`123456789:…AbCd`). |
| `server/notify/webPush.ts`, `public/sw.js` | Web push without a library: the payload encrypted for the subscription (RFC 8291 aes128gcm) and the request signed with the server's VAPID key (RFC 8292). Keys are made locally (`node scripts/vapid-keys.mjs`) and kept in `.env`; without them push is off. Expired subscriptions (404/410) are deleted. The service worker only shows notifications and opens Tradex on a click; it caches nothing. |

**Storage** (Prisma, per user, `npm run db:setup`): `AlertRule`, `AlertEvent` (what fired, with each channel's delivery status, newest 100 shown), `AlertSettings` (Telegram on/off, the encrypted token, chat id, push on/off, plan and trade alerts, the brief, and the browser's watchlist symbols for the brief's results section, synced from the terminal), `PushSubscription`.

**In the terminal:** the **Alerts** side panel creates price and % move alerts, lists armed and fired ones (re-arm, delete), shows the history with each channel's status and the job's state ("Checking every 30 s", or why not), and opens **Delivery** (`AlertSettings.tsx`). **Alerts** on a trade setup or the order ticket makes the plan's breakout, stop and target alerts on the server. Alerts kept in the browser by earlier versions are moved to the server once. Toasts appear for events that fire while the terminal is open (`alertsFeed.ts` remembers which it has seen, so a reload doesn't replay them). `ALERTS=off` stops the job.

**Not covered:** the server checks every 30 s from quotes, so a spike shorter than that can be missed, and an alert reaches the browser on its next poll (≤ 15 s). Plan entry alerts watch buy-stop ideas only (close and BTST entries are the plan's 3:15 PM instructions). Short trades don't exist yet, so stops are long-only.

## Backtesting (`src/core/backtest`)

The **Backtest** tab in the bottom dock replays the screens over the stored daily history and trades their signals as one account. It answers "what would this set of screens have done with my sizing, my position limit and real costs", with enough detail to judge whether the result can be trusted.

```
 screenerStore (up to 5 years of daily bars from the hub's batch candles; opening the panel asks for any symbol not held)
        │
        ▼
 signals.ts  scanSignals()   every screen × every stock × every session  ── cached per universe + last session
        │                    (the slow part: ~10 s for ~220 stocks × 257 sessions)
        ▼
 portfolio.ts runPortfolio() one account: slots, sizing, fills, costs   ── milliseconds; cached per request
        │
        ▼
 metrics.ts   trade + equity statistics, monthly returns, IS/OOS split
```

- Service: `src/server/services/backtest.ts`. Routes: `GET /api/backtest?universe=` (stored history: sessions, dates) and `POST /api/backtest` (a `BacktestRequest`, see `src/contracts/api.ts`). The scan yields to the event loop between sessions, and the response reports its runtime.
- UI: `src/terminal/BacktestPanel.tsx` (form `BacktestForm.tsx`, results `BacktestResults.tsx`, SVG chart `BacktestChart.tsx`, styles `backtest.css`).
- The screener's **Track** column (`runTrackRecord` in `src/core/screener/backtest.ts`) is separate: it scores each screen's signals one by one, with no account, sizing or costs.

### Reproducible runs (`src/core/repro`)

Every backtest result and the plan's evidence table carry a **run stamp** (`RunStamp` in `stamp.ts`):

- **Data:** a content hash of the inputs the run actually read. It has one part for each input: `bars` (every symbol's and NIFTY's daily bars, hashed per series), `membership` (the point-in-time F&O lists up to the last session), `lots` (today's lot sizes of the symbols used), `lotHistory` (their lot changes and split/bonus factors, when sized point in time) and `universe` (today's list). It also records the symbols, the first and last session, and, for reading only, the hub's version and bhavcopy dates.
- **Code:** the git commit (`TRADEX_COMMIT`, set by `next.config.ts` at build time; `-dirty` with uncommitted changes, `dev` without git) and the engine version (`backtest/7`, `evidence/3`).
- **Parameters:** the validated request.
- **Hashes:** `hash` covers the inputs and `resultHash` covers the result. Both are SHA-256 (`sha256.ts`, plain TypeScript) over canonical JSON (`canonical.ts`: sorted keys, integers exact, other numbers to 12 significant digits).

**Re-run this** under a result posts the stamp to `/api/backtest/replay` or `/api/plan/evidence/replay`. The server runs it again from scratch, with no cached scan or result, using the stamp's parameters, its symbols and the bars up to its last session. `compareRuns` then reports the outcome. If the stamp and result hashes match, the run reproduced. If not, it shows which input changed (commit, a data part, a parameter) and which result fields differ. Symbols are scanned in sorted order, so a run doesn't depend on the order of the universe list.

`golden.test.ts` is the guard. It builds a fixed synthetic dataset and runs a backtest and the evidence twice. Both runs must give byte-identical canonical results, and the hashes must match `golden.json` in CI and locally. If a change is meant to alter results, bump the engine version and update `golden.json` from the values the failing test prints.

### How a session is simulated

1. **Signals.** Each screen's rules run on features computed from that stock's bars **up to and including** the session (`computeFeatures` on `bars.slice(…, i + 1)`), with relative strength ranked across stocks on the same session. `signals.test.ts` checks that rewriting every bar after a date leaves the signals before it unchanged. A stock needs 60 sessions of warm-up; screens that use the 200-day average or the 52-week high fire only once that much history exists.
2. **Entries.** A signal is decided on the session's close. By default it is bought at the **signal session's close**, as the screens are meant to be run at 3:15–3:25 PM; that is slightly optimistic because the real close isn't known yet. "Next open" buys at the next session's open instead (skipped if that open is already beyond the stop or the target). A plan whose entry is above the close is a **buy-stop**: it must trade through on the next session, filling at the higher of the open and the trigger, or it is dropped.
3. **Exits**, the same rules as the track record's `simulatePlan`:
   - a bar that touches both the stop and the target counts as the stop;
   - a gap through a level fills at the open (worse than the level), except on a buy-stop's fill bar;
   - otherwise the position is closed at the close after the holding period: each screen's `HOLD_BARS` (BTST 1, swing 10, 15–30 days 25, results 10) or the override. The time exit is never the entry session itself, so a BTST bought at the next open is sold at the following close;
   - anything still open on the period's last session is closed at its close ("Period end").
4. **Slots.** At most *max positions* open (pending next-open orders count), one position per stock across all screens. When more signals fire than there are free slots, they are taken by the screen's `score`, highest first. Scores of different screens are on different scales, so with several screens they are interleaved: each screen's best signal, then each screen's second best, and so on.
5. **Sizing.** Risk per trade = *risk %* × current equity (marked to market at the signal close). Quantity = risk ÷ (planned entry − stop), rounded down to **whole futures lots** (the hub's lot sizes, `getLotSizes`) or to whole shares when lots are off or unknown; the result says which. A signal whose single lot risks more than the budget is skipped and counted. Total open notional is capped at equity × *max leverage* (default 4×; stock-futures margin is roughly 20–25% of notional).
6. **Equity** is cash plus open positions marked to the close. R = net P&L ÷ the ₹ risk the trade was sized for.

### Costs (`costs.ts`)

Defaults for NSE stock futures carried overnight (NRML), as of November 2026. Each rate is cited in the file; check your contract note.

| Charge | Rate | Side |
|---|---|---|
| Brokerage | ₹20 per order, or 0.03% if lower | both |
| STT | 0.05% (raised from 0.02% on 1 Apr 2026, Budget 2026-27) | sell |
| NSE transaction + IPFT | ₹183 per crore (0.00183%) | both |
| SEBI fee | ₹10 per crore | both |
| Stamp duty | 0.002% | buy |
| GST | 18% of brokerage + transaction + SEBI | both |
| Slippage | 0.05% of price a leg by default (or N ticks) | both, against you |

Presets: "Stock futures, 2026 rates", "cautious fills" (0.15% slippage) and "No costs" (to see what costs take). Costs matter most for short holds: on a trade with a stop 1% below entry, STT alone is 0.05R and the default slippage another 0.1R.

### Statistics (`metrics.ts`)

- Daily returns are close-to-close changes of marked-to-market equity.
- **Sharpe** = mean ÷ standard deviation of daily returns × √252, risk-free rate 0. A futures account's margin cash usually earns nothing; against a ~6.5% T-bill rate the ratio would be lower.
- **Sortino** uses the downside deviation √(mean of min(r, 0)²) instead.
- **CAGR** annualises over the calendar length of the period. Under a year it is an extrapolation, and the UI says so.
- **Max drawdown** is the largest fall from a running equity peak. Its duration is the longest run of sessions below a previous peak.
- **Exposure** is the share of sessions with at least one open position.
- **Win rate** counts trades with net P&L > 0. **Profit factor** = gross profit ÷ gross loss.
- The benchmark is NIFTY bought at the close before the period on the same capital, without costs.

### Reading in-sample vs out-of-sample

The period is split by signal date: the first 70% is in-sample, the last 30% out-of-sample (20/30/40% selectable). The screens' thresholds weren't fitted to this data, so the split is not a re-optimisation check. It shows whether the result is **stable over time**:

- Similar R, win rate and profit factor in both columns is the reassuring case.
- A positive in-sample and a flat or negative out-of-sample column means the overall result leans on one stretch of the market. The panel warns when out-of-sample R is below half of in-sample, or turns negative.
- With fewer than ~30 trades overall, or ~10 out-of-sample, the numbers are anecdotes; the panel says so.

Further warnings flag one trade making most of the profit, most signals being skipped for lack of slots, many signals too small to size, and short history.

### Known limitations

- **Survivorship bias.** The Nifty universes are today's lists. Stocks that were dropped, delisted or merged during the period are missing, and stocks added after strong runs are included. That flatters results. The **F&O universe is point-in-time** on every session the hub has NSE's F&O bhavcopy for (see "F&O data" above): on those sessions only stocks that had stock futures that day can signal; other sessions use today's list, and every result says how many sessions used which. Former members without stored daily bars still can't be replayed (the note names them). In testing this moved a BTST backtest by only ~0.015 pp a day, so it is a correctness fix, not an edge.
- **Cash prices stand in for futures.** The futures basis (usually a small premium that decays to expiry) is ignored, as are rollover costs and slippage at monthly expiry. Positions held over an expiry would really be rolled: two more orders and a calendar spread.
- **Daily bars only.** Inside a session the order of high and low is unknown; that's why a bar touching both stop and target counts as the stop. Intraday entries and trailing stops can't be modelled.
- **Five years by default, back to 1994 on request.** The store holds the broker's ~5 years; a period before them (a custom date or a market phase) is read from the hub's NSE archive for that run (see "Decades of daily history"), with NIFTY's equal-weight stand-in before 2012. Most screens need 60–250 sessions of warm-up. The panel shows the sessions, signals and trades behind every result.
- **Lot sizes before 8 Jul 2024 are today's.** From then each signal is sized with its session's lot (`src/core/backtest/lots.ts`, through `asOf`); NSE's older F&O files don't carry lot sizes, so earlier sessions use today's lot, and the notes say on how many sessions.
- **Delivery-based screens** need NSE delivery data, which exists only for completed sessions in the bhavcopy.

The daily bars come from the hub's `/v1/candles/batch`; a symbol the hub doesn't hold yet is downloaded by the hub in the background, and the panel says so until it arrives.

## Value screen (`src/core/value`, issue #105)

A full-market, long-term shortlist — NSE companies cheap against their profits, cash flows, peers and their own history while still good businesses — with a model portfolio. [docs/value-screen.md](docs/value-screen.md) is the contract (the hub's endpoints, the engine's rules); `src/core/value/types.ts` holds the shapes the panel shows. The rules are a port of a Python research run (6 Dec 2026), checked against its output.

- **Data** (`services/valueScreen.ts`, `GET /api/value`): the hub's liquidity list (`/v1/market/liquidity`; its `asOf` is the session), statements public by that day (`/v1/fundamentals/latest`, market-data-hub#65; each period has an `availableFrom`), 5 years of daily bars of the liquid companies with statements and NIFTY 500 — read as traded (`adjust=none`: the stored bhavcopies, nothing queued for the broker) in 40-symbol batches through `LongBars`, and adjusted here with the hub's split/bonus/demerger factors (prices × the factors, volume ÷ them) — demergers and mergers of the last ~20 months (`/v1/corporate-actions`, the `restructured` flag), index P/E history (`/v1/indices/valuations`) and the factor indices' closes. A hub without the fundamentals endpoints answers 404: the route says `unavailable`, with what to run.
- **Engine** (pure, ~0.2 s for ~1,100 companies): `priceFactors` (returns, volatility, beta, distance from the high and the 200-day average, drawdown, residual momentum, on one session calendar), `metrics` (TTM, EV, normalised yields, ROCE, F-score, M-score, P/E vs its own fiscal year-ends), `scoring` (red flags; percentile composites for non-financials and financials apart), `strategies` (six published screens), `lists` (six shortlists, the Dip finder's among them), `dip` (issue #113: each row's support levels — the 200/50-day averages, clustered swing lows, the old breakout high — its dip state and a one-line note, from the stock's adjusted highs, lows, closes and volumes), `portfolio` (five buckets chosen by rule — passes the flags, ≥ 2 strategies first, ≤ 2 per industry, no sector over 25% in any profile — three profiles, basket statistics), `indices` (index P/E percentiles, factor returns), and `screen` tying them together.
- **Dip finder** (issue #113): every scored row carries `dip` (null near the high); the `dip` list takes quality businesses 10–35% under the high in an uptrend, at or turning off a support. The rules are in [docs/value-screen.md](docs/value-screen.md); the evidence ([docs/research/dips.md](docs/research/dips.md)) is that neither price-only dips nor the quality-filtered list showed an edge (May 2025 – Nov 2026), so the panel presents it as where a stock stands, not a timing signal.
- **Builds**: one per session day and per Time Machine day, in the background (the route answers `syncing` with progress); finished screens are kept in memory (4) and in `.cache/value/<day>.json` (bump `VALUE_ENGINE_VERSION` when the output changes); the live one is re-checked every 2 hours for a newer session.
- **Time Machine**: `?asOf=` → statements with `availableFrom` ≤ the day, bars through its close, the liquidity list of that session. Prices stay adjusted to today and market caps use today's share count (equivalent for splits and bonuses, not for issues since).
- **Checks**: `golden.test.ts` runs the engine on 10 real companies (`src/test/fixtures/valueGolden.json`: seed statements in the hub's shape, closes from the hub's bhavcopies) and matches the research run's metrics and price factors to 0.1%. On the full market (offline) the composite's rank correlation with the run's is 0.99 and its core list is identical; the differences are where the port fixes the run (see the PR for #105).

## Jump check (`src/core/screener/jumpCheck.ts`, issue #121)

What kind of move a stock's latest completed session was. `classifyJump` labels it, first match wins: **breakout** (up 4–10%, within 5% of the 52-week closing high, above the 200-session average, volume ≥ 3× the median of the 20 sessions before, close location ≥ 0.8), **results jump** (up ≥ 4% with a results board meeting 0–3 days before, volume ≥ 3×), **bounce** (up ≥ 4% below the 200-day, volume < 1.5×), **low-volume pop** (up ≥ 4%, volume < 1.5×), **faded** (up ≥ 4%, close location < 0.5), **big drop** (down ≥ 4%) or none. Each check carries its numbers, a one-line reason and the line from the 2010–26 cash-market study (dips.md on PR #116); `jumpTooltip` adds the Lab's result for breakouts and bounces. Liquidity (60-session median traded value ≥ ₹5 cr, price ≥ ₹20) is the study's universe: outside it the label stands with a caveat, and `breakoutRule` / `bounceRule` (the study's portfolio rules exactly) require it.

```
 features.ts (volMedian20, valueMedian60Cr, closeHigh252Prev; featureCursor.ts the same, bit for bit)
     │  jumpInputsFrom(f)                         jumpInputsAt(bars, i)  ◀─ Lab signals (jumpSignals.ts)
     ▼
 run.ts jumpChecks(eod features, results days) ─▶ ScreenerResponse.jumps (symbol → check, labelled only)
     ▼
 screenerFeed useJump(symbol) ─▶ JumpChip: screener rows, watchlist rows, chart legend
```

- **Server side, end of day.** The screener service computes the checks on each covered stock's stored (completed) sessions, like the study: a forming bar's volume is only part of the day's. Results days come from `asOf().results.reported` (the Time Machine: as of that day). Stocks outside the screener's universe get no chip.
- **The chip** (`src/terminal/JumpChip.tsx`, `.tx-jump` in globals.css): positive tone (`--pos`) for breakout and results jump, cautious (`--warn`) for bounce, faded and big drop, neutral (dashed border) for low-volume pop; the tooltip has the session, the numbers, the evidence. Information only: it is not part of the setup score.
- **The "Breakout on volume" screen** (`pos-breakout-volume`, 15–30 days group, basis `eod`) is `breakoutRule` as named rules; `jumpCheck.test.ts` checks that the screen matches exactly when the rule does. It gets a receipt (#29) and evidence like every screen.

## Signal Lab (`src/core/lab`)

The **Lab** tab in the bottom dock (and `npm run lab`) is a test bench for any signal: one number per stock per day. Every idea has to show an edge on Tradex's own data, net of costs and after counting how many variants were tried, before it reaches the score.

```
 researchData (services/backtest.ts)   the bars a backtest of the period reads: the store's 5 years, or the hub's
        │                              archive back to 1994 (opt-in); point-in-time F&O list, former members included;
        │                              the data stamp; for screen signals, the backtester's cached signal scan
        ▼
 signals.ts   the signal's value per (day, stock)       built-ins + every screen as "matched vs the rest" and "score among matches"
        ▼
 engine.ts runLab()   rank → forward returns → spreads, splits, decay, turnover      ~0.5 s for 220 stocks × 5 years
        ▼
 LabReport ── run stamp (kind "lab") ── trial record (#24: trialInputs.ts → services/labTrials.ts)
        ▼
 POST /api/lab/run → LabPanel.tsx / LabResults.tsx          scripts/lab.ts → the same report as text (format.ts)
```

| Step | Rule |
|---|---|
| Universe | Each formation day: stocks on that day's F&O list (via `asOf`), traded that day, with a value. Days with fewer than 20 are skipped. |
| Ranking | Into quintiles by value (Q1 lowest, Q5 highest; `quantiles.ts`). Ties share a bucket; a signal with no more distinct values than buckets (a screen's 1/0) is spread by value, so "matched" is always Q5 and "the rest" Q1. `reverse` (`--reverse`) ranks by minus the value, which is how you test the long side of a signal whose expected sign is negative (MAX, volatility). It is part of the variant key. |
| Forward returns | close(t + h) / close(t) − 1 on the stock's own bars, h = 1, 5, 10, 21 (any of 1–63). With `forward: "close-open"` (`--forward close-open`) it is open(t + h) / close(t) − 1 instead: sold at the open h sessions later, so h = 1 is the BTST trade. This is also part of the variant key. A stock whose bars stop before the data's (delisted, merged) is closed at its last close. A window holding a session that moved more than ±50% close to close is a data error (a missed split or bonus) and is left out; in close → open mode so is one holding an open that gapped more than ±50%. The report counts them. |
| Costs | A futures round trip per position (`costs.ts` presets, ~₹5 lakh position): ~0.17% with the 2026 rates. The long–short spread pays two. "Net @ turnover" charges only the stocks replaced at each h-session rebalance (not reported for close → open, where every position is sold at the open). |
| Spread and t | Q5 − Q1 mean per day; t-stats are Newey–West with lag h − 1, because a new h-session window starts every day. IC: daily rank correlation of value and return. |
| Splits | NIFTY above / below its 200-day average on the formation day (`marketStates`), and the evidence's first 60% / last 40% of days (`splitDay`). **Edge** = the evidence's PASS rule on the net spread: > 0 in both parts and t > 2. |
| Decay | The spread at every horizon 1–21, and of each session alone. |
| Turnover | Share of each bucket (and the long and short legs) not in it h sessions earlier. |
| Trials | Each run records one trial per horizon (idea = the signal, variant = its parameters): the net spread's Sharpe on every h-th day (non-overlapping, 252 ÷ h a year), its length, skewness and kurtosis, for the deflated Sharpe ratio. |

**Adding a signal** is one entry in `BUILT_IN_SIGNALS` (`src/core/lab/signals.ts`); the API, CLI, panel and report cards list it automatically.

**Sector signals** (`src/core/lab/sectorSignals.ts`, issue #30) give each stock its sector's value: sector momentum (relative strength vs NIFTY 500), sector reversal and RRG quadrant membership. They declare `usesSectors`; the service (`services/labSectors.ts`) then reads each industry's long series — its NSE index from 2012 with the hub's synthetic equal-weight basket spliced in front (`src/core/sector/series.ts`) — and NIFTY 500 over the run's span, and adds their hashes and the industry map to the data stamp. The RRG maths (`src/core/sector/rrg.ts`: a documented approximation, not RRG Research's formula) also feeds the Sectors panel's rotation graph. Results: [docs/research/sector-rotation.md](docs/research/sector-rotation.md).

### Report cards (`/lab`, `/lab/<signal>`)

Every run (panel, CLI, card; not a replay of an old stamp) is saved as its variant's latest report (`lab_reports` in `.cache/market.db`, `providers/labReports.ts`, next to the trial record), so a card opens without running the Lab again. `/lab` lists every signal with its latest verdict, period and DSR; `/lab/<signal>[?variant=…]` is one signal's card: the verdict and its reasons, the long–short spread's equity curve (net, summed over non-overlapping h-session holds), decay with a ±2 Newey–West se band, bucket returns, regime and 60/40 tables, costs and turnover, sample sizes, data errors, notes, the trial record and the run stamp ("Re-run this", "Run again on the latest data"). The Lab tab links to it ("Open report card").

The verdict (`src/core/lab/verdict.ts`, rules in its header) is worked out when the card is read, against the trial record as it stands then, at the horizon with the highest net t (or the one picked on the card):

| Verdict | When |
|---|---|
| too little data | fewer than 30 days with a spread, or fewer than 20 non-overlapping h-session spreads |
| works | net spread > 0 with t > 2 over the period, > 0 in both the first 60% and last 40%, and the variant's deflated Sharpe ratio ≥ 0.95 |
| works in uptrends / downtrends only | one regime (NIFTY vs its 200-day average) has an edge on its own (> 0, t > 2, 30+ days) and the other is ≤ 0; deflated on that regime's days |
| no edge | anything else — including an edge that fails the deflated Sharpe ratio, which the card calls "looks good, but likely luck after N trials" |

```bash
npm run lab -- --list
npm run lab -- --signal momentum-12-1 --from 2021-01-01
npm run lab -- --signal screen:pos-52w-high --horizons 1,5,10,21 --json out.json
npm run lab -- --signal max-21d --param top=5 --reverse --from 2010-01-01          # issue #26
npm run lab -- --signal overnight-return --forward close-open --horizons 1 --from 2010-01-01   # issue #28
```

Results so far: [lottery-max-volatility.md](docs/research/lottery-max-volatility.md) (#26) and [overnight-intraday.md](docs/research/overnight-intraday.md) (#28).

**Jump signals** (`src/core/lab/jumpSignals.ts`, issue #121) are the jump check's two rules as binary signals: `jump-breakout` (a liquid stock up 4–10% within 5% of its 52-week closing high, above its 200-day average, on ≥ 3× its 20-session median volume, closing in the top 20% of its range) and `jump-bounce` (up 4–10% below the 200-day on < 1.5× volume; run reversed). On the F&O list, 2010–26, both kept the cash-market study's sign net of futures costs but failed the deflated-Sharpe guard: [jump-check.md](docs/research/jump-check.md).

## The Value panel (`src/terminal/Value*.tsx`, issue #105)

The **Value** tab in the bottom dock is a long-term research screen, not a trading one: which NSE companies are cheap against their profits, cash flows, peers and own history while still being good businesses, and a model portfolio to buy them with. The engine and the hub contract are in [docs/value-screen.md](docs/value-screen.md).

```
 GET /api/value[?asOf] ─────────────── src/client/valueFeed.ts: useValueScreen (polls every 2 s while "syncing", re-reads after 30 min)
 GET /api/value/company?symbol[&asOf] ─ src/client/valueFeed.ts: useValueCompany (kept per day and symbol for the session)
        │
        ▼
 ValuePanel.tsx ── Overview (ValueOverview.tsx) · Plan (ValuePlan.tsx) · Shortlists / Explore / Market (ValueTabs.tsx, ValueTable.tsx)
        │          · Dips (ValueDips.tsx; groups, ladder, chart lines: valueDipModel.ts, pure, tested)
        │          · Map (ValueMap.tsx) · Themes (ValueThemes.tsx) · Compare (ValueCompare.tsx)
        │          · stock side panel (ValueDrawer.tsx, statement history: ValueHistory.tsx)
        │            charts: ValueCharts.tsx (SVG)   words, sorting, filters: valueModel.ts; derived views: valueInsights.ts (pure, tested)
        ▼
 src/core/value/entryPlan.ts: the three tranches (40% now, 30% after each of the next two results seasons), whole shares filled
                              cumulatively; the tranche order list (clipboard) and the holdings CSV
```

- **Overview** (the opening tab): today's best ideas (passing, listed, strategy-backed, best composite first, one per industry; each led by its first thesis line), the market's temperature (Nifty 50, Nifty Bank and Smallcap 250 P/E percentiles of 10 years), how the screen narrows the market, each shortlist's leaders and the strongest themes.
- **Plan**: capital and risk profile (kept in `uiPrefs` as `valueCapital` / `valueProfile`, apart from the trading capital), basket stats, an allocation mosaic (every holding, grouped by bucket), sector exposure against the 25% cap, the entry-plan timeline (each tranche's orders copy to the clipboard, or show in a box to copy by hand when the browser refuses), holdings with each tranche's shares (CSV download, as the Paper panel does) and the hindsight chart of today's picks against NIFTY 500. Its caption is written from the numbers (beat or lagged, fell harder or less) and always says it is not a backtest.
- **Map**: value score against quality score for every scored company (bubble area = market cap; three validated hues for the large, mid & small and financials lists plus a recessive grey; hover or arrow keys for a company, click or Enter to open it), and each sector's medians as a shaded grid that leads to Explore. **Themes**: a card per investment theme (its NSE index's P/E percentile, median score and P/E, best three) that opens Explore filtered to it. **Compare**: up to four pinned stocks side by side, the best of each row marked.
- **Dips** (issue #113): good businesses pulled back to a support level. It opens with the evidence (collapsible, open by default): on price alone, buying dips didn't beat random picks from 2010 to 2026, breakouts on volume did better and falling knives lost money ([docs/research/dips.md](docs/research/dips.md)), so fundamentals lead. Groups by `row.dip.state`: *Turning up at support* and *At support* are exactly the engine's `dip` list (other rows in those states are counted and lead to Explore, where they are marked "not on the list"); *Pullbacks*, *Broken support: wait* and *Falling knives: avoid* take rows in that state over a quality bar (`meetsDipQuality`: quality score in the top half, no weak-business red flag), the last two collapsed and with no primary button. A card shows the score and quality, % off the high and sessions in the dip, a support "ladder" (price, supports and the 52-week high on one scale, the nearest support bolder), volume dry-up, P/E against its own history, the engine's note, and Open on chart / Watchlist / Compare. The drawer has the same as a "Dip" section with every support in a table; Explore has a "Dip state" filter and a "Support" column (distance to the nearest support); the Overview has a "Dips at support" card. The empty state says that no dips at support is normal in strong markets.
- **Supports on the chart**: "Open on chart" from a dip card or the drawer puts the stock on the active chart (`chartSupports.ts`, which also un-maximizes the panel so the chart shows) with its supports; the chart cell showing that symbol hands them to the engine (`ChartEngine.setSupportLines`: full-width lines in the theme's `support` colour, the nearest solid and bolder, labels such as "200-day" or "Swing low ×3" laid out by `src/chart/supportLines.ts` so close levels share a label, and price-axis tags). They are never saved, are cleared when another symbol is opened in that cell, and a toolbar button on the chart hides them (`uiPrefs.showSupports`). `--support` in `supports.css` mirrors the chart colour for the panel's ladders.
- **Results seasons** end on SEBI's LODR deadlines (45 days after a quarter, 60 after March); a season that ends within 3 weeks of the screen is skipped. The early-buy level is 8% under NIFTY 50's close on the screen day, read from the NIFTY daily chart (left out when the chart has no bar that day).
- A stock's side panel shows why the screen likes it and what to check, its year, scores, latest signals, five years of statements (revenue, profit, free cash flow, ROCE, quarterly profit against a year earlier, point-in-time P/E against its median; its own loading, unavailable and error states) and its peers; it opens the stock on the active chart (`openIdea`), adds it to the open watchlist or pins it to Compare. Escape closes it and focus returns to its row; ↑/↓ in a table move it along.
- Keyboard: the tabs follow the ARIA tabs pattern (←/→/Home/End); table rows take Enter/Space and ↑/↓/Home/End. Stock tables hide their least useful columns as the panel or an open drawer narrows them, so they don't scroll sideways.
- Colours: the panel's series colours are tokens (`--val-s1`…`--val-s5`, `--val-bench`, `--val-other` in `value.css`, with light steps under `:root[data-theme="light"]`); everything else uses the terminal's tokens.
- In the Time Machine the screen is the one for that day (`asOf` is added by `api.ts`); the panel says so in its header and status line.
- States: loading, `syncing` (progress), `unavailable` (the hub has no fundamentals: update it and run `hub data fundamentals import`) and `error` (Retry).
