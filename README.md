<div align="center">

# Tradex

**Shortlist stock-futures trades on NSE: charts, screeners, setup scores and backtests in one open-source terminal.**

[![CI](https://github.com/ice-009/tradex-public/actions/workflows/ci.yml/badge.svg)](https://github.com/ice-009/tradex-public/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node](https://img.shields.io/badge/node-%E2%89%A520.9-339933?logo=node.js&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=next.js)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)

[Features](#features) · [Getting started](#getting-started) · [Architecture](#architecture) · [Roadmap](#roadmap) · [Contributing](#contributing)

</div>

**An open-source trading terminal for Indian (NSE) stock futures, built to shortlist trades.** Tradex combines TradingView-style charts with screeners, a 100-point setup score, a portfolio backtester and live prices, so you can narrow 200+ F&O stocks down to the one or two worth taking. You place orders in your broker's app; Tradex never sends one.

![Terminal: chart with the trade plan, screener and setup card](docs/screenshots/terminal.png)

> **Not investment advice.** Tradex is a research tool. Its screens, scores and backtests describe what rules did on past data; they don't predict what a stock will do. Check every idea yourself and trade at your own risk.

## Features

**Charts**
- A fast canvas chart engine: candles, hollow candles, Heikin-Ashi, OHLC bars, line and area.
- Indicators, including Smart Money Concepts, plus automatic chart patterns (triangles, rectangles, bull flags, double bottoms, VCP, cup-and-handle) with support/resistance zones.
- Drawing tools, and multi-chart layouts with linked symbols and crosshairs.
- Prices adjusted for splits, bonuses and demergers (the hub's), so a 1:10 split isn't a 90% crash; daily, weekly and monthly charts mark each ex-date ("Split 10:1", "Bonus 2:1").
- Designed for iPad and 13–14" laptops; installable as a home-screen app.

**Daily trade plan** (the bottom panel's first tab)
- **Which trades to take today, how many lots, and how to get in and out.** Only setups that held up in a 5-year replay of the F&O list *in the current market* are used: NIFTY above or below its 200-day average decides which. A setup qualifies when it made money, net of costs, in both the first 60% and the last 40% of its signals with a t-stat over 2.
- Ideas are ranked by that tested expected R, one per stock, sized at your risk % of capital in whole futures lots under a leverage cap, and capped at your free slots (default 5 open trades). Lots that would risk more than your budget are shown as "too big for your risk", not hidden.
- Each idea says what to do ("buy 3:15–3:25 PM near ₹X", "buy-stop at ₹X next session", "sell at tomorrow's open") and shows its evidence: "5y +0.22R/trade · last 12m +0.13R · live 4/6".
- **Open trades and a journal:** press "I took it" with your fill; each open trade shows its session of the hold, R at the live price, and today's action (sell at the open, stop or target hit, time exit due, trailing level). Closed trades show realised R and your slippage against the plan.

**Exploring the screens**
- 17 screens in four horizons: **BTST** (overnight), **Swing** (3–10 sessions), **15–30 days** and **Results** (post-earnings drift and gaps). Each cites its sources.
- Screens with no edge in the 5-year test are hidden by default ("More filters" › "Show all screens" brings them back); each carries a mark for *works in any market*, *uptrends only* or *no edge in 5-year test*.
- Every match comes with a **trade plan** (entry, stop, target, exit rule) and a **100-point setup score** across eight factors: trend, relative strength, accumulation, pattern, reward:risk, stop distance, extension and track record. Penalties apply for results inside the holding period, gaps and falling days.
- **Live during the session:** setups are re-checked against fresh quotes every ~30–60 s (paced from the remaining API budget, with socket ticks laid over the top). Setups that appear after the opening scan get a **New** badge, and the **N new** button (under "More filters") sorts them to the top.
- **Market context:** a regime badge (NIFTY vs its 50/200-day averages plus breadth), sector strength (each sector index's 1-month return, from the hub's index history back to 2012; a clearly labelled synthetic equal-weight basket where no NSE index reaches back that far) and the NSE **F&O ban list** all feed the score. Relative strength is volatility-adjusted (6 and 12 months) with credit for trading near the 52-week high.
- **Track record** shows how often each screen's past signals hit target before stop. **Compare** ranks a whole watchlist side by side: the plans in columns, and each score factor as a row of dots on one scale.
- Live watchlists (every F&O stock, grouped by sector), market movers, sector strength and an NSE results calendar.
- **Alerts that fire with the browser closed:** price levels, % moves, today's sealed buy-stop ideas and your open trades' stops and targets, checked on the server during market hours. Delivered as terminal toasts, to your own Telegram bot and by web push, plus an **08:45 IST pre-market brief**. See [Alerts and the morning brief](#alerts-and-the-morning-brief).
- An **Options** panel (right sidebar): the charted stock's or index's implied volatility from NSE's F&O archive back to 2001 — near, next and 30-day ATM IV, its rank against the past year, 25-delta skew, the put–call ratio, max pain and the OI walls, the move the ATM straddle prices to expiry, and an IV history chart — plus every underlying that day, sortable by IV rank. Information only: option signals aren't scored until they pass the Signal Lab.
- A **Day High / Low** scanner for F&O cash and near-month futures.
- A futures **order ticket helper**: the right contract, basis-adjusted levels, lots sized from your max loss, and GTT OCO prices to copy into your broker.

**Backtesting**
- A portfolio backtest of any combination of screens. It uses risk-% sizing, position limits and full Indian futures costs: brokerage, STT, exchange and SEBI fees, stamp duty, GST and slippage.
- Results include an equity curve against NIFTY with drawdown, a monthly heatmap, a trade list and an **in-sample vs out-of-sample** split, with plain warnings when a result isn't robust.

![Backtest: equity vs NIFTY, drawdown and out-of-sample check](docs/screenshots/backtest.png)

**Data**
- All market data comes from a [Market Data Hub](https://github.com/ice-009/market-data-hub): a separate service that owns the one broker connection, its request budget and NSE's daily files, and serves every app on it. Tradex makes no broker or exchange requests itself.
- Charts from 1 minute to monthly, daily charts scrolling back to 1994; 5 years of daily bars (with NSE delivery %) for the screener, backtests and the daily plan, and backtests or evidence over any period back to 1994 (or a market phase: 2008 crash, 2010–13 sideways, 2020, 2021–26) from the hub's NSE archive; stock futures (`SBIN26NOVFUT`) charted and quoted like any symbol.
- Live prices stream from the hub, with polling as the fallback and a watchdog that reconnects silent feeds.
- Without a hub, Tradex still runs on clearly labelled sample data and says **Connect a Market Data Hub**.

![Compare: a watchlist ranked by setup score](docs/screenshots/compare.png)

## Getting started

### Try Tradex without a broker (start here)

You don't need a broker account to try Tradex. With Docker installed:

```bash
git clone https://github.com/ice-009/tradex-public.git
cd tradex-public
docker compose up -d        # first run builds Tradex and its Market Data Hub (a few minutes)
```

Open http://localhost:3000, create a local account and sign in. With no `.env` and no broker keys, the [Market Data Hub](https://github.com/ice-009/market-data-hub) runs in **end-of-day mode** on NSE's free daily files, and Tradex says **End-of-day data (no broker connected)** in a banner and in the top bar.

- **Works:** daily, weekly and monthly charts for every NSE stock (adjusted for splits and bonuses, with delivery %), the screener, backtests, F&O open interest, lot sizes, the ban list and the results calendar. Watchlist prices are the last daily close, marked delayed.
- **Off, with an explanation:** live quotes and intraday intervals (1m … 4h are greyed out in the top bar). Index charts (NIFTY, BANKNIFTY) and the daily plan's market filter need NIFTY's history, which end-of-day mode gets once the hub imports NSE's index closes ([market-data-hub#23](https://github.com/ice-009/market-data-hub/issues/23)).
- **History fills in by itself:** the hub has the last two weeks within a minute of starting, then downloads two years of NSE's archive in the background (about half an hour at NSE's pace, paused in market hours). Charts and screens get longer as it goes; backtests need a few months of it.
- **Later, with a broker:** add the hub's `FYERS_*` settings to `.env` (see below) and `docker compose up -d` again. Nothing is lost; live prices and intraday charts switch on.

### With Docker (one command)

**Requirements:** Docker Engine 25 or newer with Compose v2.24+ (Docker Desktop 4.27+).

```bash
git clone https://github.com/ice-009/tradex-public.git
cd tradex-public
docker compose up -d        # first run builds Tradex and the Market Data Hub (a few minutes)
```

Open http://localhost:3000, create a local account and sign in. Nothing has to be configured first: [`compose.yaml`](compose.yaml) runs Tradex with its own [Market Data Hub](https://github.com/ice-009/market-data-hub), built from the hub's repo. On first start a one-shot `hub-key` service creates Tradex's hub key (read-only scopes), and Tradex generates its `NEXTAUTH_SECRET`. Both stay in Docker volumes and are never printed.

- **Data** lives in three named volumes: `hub-data` (the hub's database and broker token), `hub-key` (Tradex's key) and `tradex-data` (accounts, candle cache, session secret). `docker compose down` keeps them; `docker compose down -v` deletes them.
- **Live prices and intraday charts** need the hub's broker login: copy `.env.example` to `.env`, fill in the `FYERS_*` lines in its *Docker Compose* section, and `docker compose up -d` again. Those values go to the hub container only. Without them the hub runs in end-of-day mode ([above](#try-tradex-without-a-broker-start-here)).
- **Port and address:** Tradex listens on `127.0.0.1:3000`. Set `TRADEX_PORT`, `TRADEX_BIND=0.0.0.0` (to open it to your network) and `TRADEX_URL` in `.env` to change that. The hub is not published on the host; only Tradex reaches it.
- **Updating:** `git pull && docker compose up -d --build` rebuilds Tradex and pulls the hub's latest `main` (`HUB_REF` pins a branch, tag or commit). The accounts database is brought up to the new schema on start.
- **Hub admin:** `docker compose exec hub node dist/cli.js keys list` (or `data status`, `data backfill --tf 1d --years 5`, …). See the [hub's README](https://github.com/ice-009/market-data-hub#readme).

**Release images.** Each version tag publishes a signed multi-arch image (`linux/amd64`, `linux/arm64`) to `ghcr.io/ice-009/tradex-public`, with an SBOM and build provenance. To run one instead of building from the checkout (`TRADEX_VERSION` in `.env` pins a release):

```bash
docker compose -f compose.yaml -f compose.release.yaml up -d
```

Images are signed with [cosign](https://docs.sigstore.dev/) keyless signing by the release workflow. Verify before running:

```bash
cosign verify ghcr.io/ice-009/tradex-public:latest \
  --certificate-identity-regexp '^https://github\.com/ice-009/tradex-public/\.github/workflows/release\.yml@refs/tags/v' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

### With Node.js

**Requirements:** Node.js 20.9 or newer, and npm.

```bash
git clone https://github.com/ice-009/tradex-public.git
cd tradex-public
npm install                 # also generates the Prisma client
cp .env.example .env        # then set NEXTAUTH_SECRET (openssl rand -base64 32), HUB_URL and HUB_KEY
npm run db:setup            # creates the local SQLite database
npm run dev
```

> **Updating an existing install?** Run `npm install` and then `npm run db:setup` again after pulling. The daily plan's trade journal adds a `Trade` table to `dev.db`; `db:setup` (`prisma db push`) adds it without touching your account. Restart `npm run dev` afterwards.

Open http://localhost:3000, create a local account (stored only in your `dev.db`) and sign in.

### Connect a Market Data Hub (required for real data)

Tradex gets all its market data from a [Market Data Hub](https://github.com/ice-009/market-data-hub). The hub logs in to the broker (Fyers today), keeps its request budget and live socket, downloads NSE's daily files, and serves several apps — Tradex, a backtester, notebooks — over HTTP with an API key, so they never trip the broker's rate limits together. Tradex only needs its URL and a key.

1. Run a hub: see its [README](https://github.com/ice-009/market-data-hub#readme) (a Mac, a small VM or Docker, optionally behind a Cloudflare Tunnel). For a full 5-year daily history, run its backfill once: `npm run hub -- data backfill --tf 1d --years 5`.
2. On the hub, create a key for Tradex. Read scopes are enough; Tradex never needs admin:
   ```bash
   npm run hub -- keys create tradex --scopes history,live,fo
   ```
3. In Tradex's `.env`, set:
   ```bash
   HUB_URL=http://127.0.0.1:8787      # or your hub's HTTPS address
   HUB_KEY=mdh_…
   ```
4. Restart Tradex. The top bar's hub dot turns green, with the hub's broker budget in its tooltip; click it for the read-only **Market data** panel: the hub's health and how fresh each dataset is.

Without `HUB_URL` and `HUB_KEY` (or while the hub is unreachable) Tradex shows a **Connect a Market Data Hub** banner, charts draw labelled sample data, and the screener, backtests and plan wait for real data. A hub without a broker login works too: Tradex detects its end-of-day mode (`/v1/status` → `mode`) and behaves as described in [Try Tradex without a broker](#try-tradex-without-a-broker-start-here).

**What comes from the hub:**

| Tradex feature | Hub endpoint |
|---|---|
| Charts (1m … monthly; 3m from 1m, 10m/30m/2h/4h resampled) | `GET /v1/candles` |
| Watchlist, order ticket and screener quotes | `GET /v1/quotes` |
| Live prices | `GET /v1/stream` (Server-Sent Events) |
| Screener, backtests, plan evidence: 5 years of daily bars with delivery % (older periods read per run, back to 1994) | `GET /v1/candles/batch` |
| OI buildup next to each F&O setup | `GET /v1/fo/oi/day` |
| Options panel, IV chip next to each F&O setup (hub with market-data-hub#30; history after `hub data nse-history --only options`) | `GET /v1/options/summary?symbol&from&to`, `GET /v1/options/day?date` |
| Point-in-time F&O list for backtests | `GET /v1/fo/members?from&to` |
| Futures contract, basis and lot in the order ticket; Day High/Low futures | `GET /v1/fo/contracts`, futures tickers like `SBIN26NOVFUT` |
| Lot sizes, F&O ban list, results calendar, F&O list | `/v1/lots`, `/v1/fo/ban`, `/v1/results-calendar`, `/v1/universe/fno` |
| Health, broker budget | `GET /v1/status` |

> **Upgrading from a version that talked to Fyers itself?** The Fyers login (`FYERS_*`), the **Download F&O history** and **F&O bhavcopy** buttons, and `DATA_SOURCES` are gone: the hub does all of that now. Remove the `FYERS_*` lines from `.env` and set `HUB_URL`/`HUB_KEY`. Candles already in `.cache/market.db` are still used as a chart cache, and the hub can import them (`npm run hub -- data import-tradex`). The screener's daily bars are read again from the hub once, for the full 5 years.

## Alerts and the morning brief

Alerts are kept and checked on the Tradex server, so they fire with the terminal closed. Set them in the **Alerts** side panel (the bell): a price level, a % move from the previous close, or **Alerts** on a trade setup (its breakout, stop and target). Two kinds run by themselves (switch them off under **Delivery**): today's sealed buy-stop ideas triggering, and your open trades reaching their stop or target. The server checks every 30 s during market hours (09:15–15:30 IST) on NSE trading days, from the Market Data Hub's quotes; each trigger fires once. **Today's brief** (`/brief`) shows the pre-market brief: the sealed plan's ideas, your open trades and what to do with them, results today for your stocks, F&O ban-list changes and data health.

**Private to your install.** Alerts and briefs go only to your own Telegram bot and your own browsers. Tradex never sends your alerts, plan or signals to anyone else.

**Telegram** (optional):

1. In Telegram, talk to [@BotFather](https://t.me/BotFather): `/newbot`, pick a name, and copy the token (`123456789:AA…`).
2. Open your new bot and send it `/start` (a bot can't write to you first).
3. Find your chat id: open `https://api.telegram.org/bot<token>/getUpdates` in a browser after step 2 and read `"chat":{"id": …}` (or ask @userinfobot).
4. In Tradex: **Alerts** panel → **Delivery** → paste the token and chat id → **Save** → **Send test message**. When it arrives, tick **Send alerts and the brief to Telegram**.

The token is stored on the server, encrypted with a key derived from `NEXTAUTH_SECRET`, and never sent back to the browser or written to the log (if you change `NEXTAUTH_SECRET`, enter it again). The 08:45 IST brief goes to Telegram on trading days once a channel is on.

**Web push** (optional): run `node scripts/vapid-keys.mjs`, paste its three lines into `.env` and restart Tradex; then **Delivery** → **Turn push on in this browser**. Push needs https (or `localhost`); on iPhone or iPad, add Tradex to the Home Screen first. Never commit the keys.

**Testing it:** **Send test message** checks Telegram without waiting for the market. Alerts are only checked during market hours; the e2e tests (`e2e/alerts.spec.ts`) fire one against the stub hub by setting `ALERTS_ANY_TIME=1`, which is for tests only. `ALERTS=off` stops the job.

## AI (optional)

With an Anthropic API key, a small **✦** button on a plan idea, an open trade, a Flow setup sheet and the trade setup card asks Claude (`claude-opus-5-5`, low effort) to explain that trade: what it bets on in two sentences, up to three risks and three things to watch, and one sentence on the evidence, with Tradex's research verdict as a pill beside it. Every answer is labelled **AI**, says the time of the data it read, and says **Not advice**. Any number in the answer that isn't in the trade's own data is flagged as unverified.

- **Set it up:** put `ANTHROPIC_API_KEY=sk-ant-…` in `.env` (never commit it; the repo is public) and restart. Without a key nothing AI shows and Tradex works exactly as before. `/health` shows AI on or off, today's tokens and the last error.
- **What is sent:** only that trade's numbers as the app shows them (setup, entry, stop, target, R:R, size, score parts, track record and evidence verdict, market regime, sector, results date, ban status; for Flow the strength, block, ladder and gate), plus Tradex's fixed research verdicts. Never your notes, name, email, other trades or account details. Claude is told to use no number that isn't in that data.
- **Cost:** about 1,500 input tokens (≈1,150 of them the system prompt, cached after the first call) and a few hundred output tokens per explanation: roughly 1–2 US cents at Opus 5.5 prices. The same trade and data time is answered from the server's cache for the rest of the day at no cost. `AI_DAILY_TOKENS` (default 200 000) caps each user's tokens per IST day; usage is stored per user and day.

## Architecture

Tradex is a Next.js 16 app (React 19, TypeScript). The server side runs in the same process: API routes, a disk cache and one connection to the Market Data Hub. The code is split into layers, and ESLint enforces the boundaries, so a wrong import fails the build.

```
            ┌──────────────────────────── browser ────────────────────────────┐
            │  src/terminal   React UI + UI state (store, prefs, layouts)     │
            │       │                     │                                   │
            │       ▼                     ▼                                   │
            │  src/client     data feeds  src/chart   canvas chart renderer   │
            │  (api.ts = the only fetch)                                      │
            └───────┼─────────────────────────────────────────────────────────┘
                    │  HTTP + Server-Sent Events, shapes in src/contracts/api.ts
            ┌───────▼──────────────────────── server ─────────────────────────┐
            │  src/app/api     thin route handlers: parse → service → JSON    │
            │       ▼                                                         │
            │  src/server/services    one use case per file                   │
            │       ▼                                                         │
            │  src/server/data        data engine: hub + sample, cache,       │
            │                         live market stream                      │
            │       ▼                                                         │
            │  src/server/providers   Market Data Hub client, daily bars,     │
            │                         reference and F&O data, caches          │
            └───────┼─────────────────────────────────────────────────────────┘
                    ▼  HTTP + SSE, API key
            Market Data Hub   (broker, NSE files — github.com/ice-009/market-data-hub)

            src/core   pure calculation engine — used by both sides
```

| Layer | Folder | What's in it |
|---|---|---|
| Engine | `src/core` | Indicators, patterns, screens, scoring, backtester, tick/futures maths, IST session rules, budget pacing. Pure functions, no I/O. |
| Contracts | `src/contracts/api.ts` | The JSON shape of every API response, shared by both ends. |
| Data engine | `src/server/data` | The `hub` and `sample` `DataSource`s, the `DataEngine` (fallback to labelled sample data, rests a failing hub, quote cache, incremental history in a local SQLite candle cache) and the `MarketStream` (one live price pipeline: the hub's stream or polling, with a watchdog). |
| Providers | `src/server/providers` | The Market Data Hub client, and what's built on it: the daily-bar store, lot sizes, ban list, results calendar, OI and F&O membership, futures contracts, universes. |
| Services and routes | `src/server/services`, `src/app/api` | One use case per service; routes only parse, call and return. |
| Client data | `src/client` | Typed API fetchers and feeds (market data, screener, high/low, lots, futures, the hub's health). |
| Renderer | `src/chart` | The canvas chart: drawing, annotations, theme. |
| UI | `src/terminal` | Panels, dialogs, layouts and UI state. |

**How data flows:**
1. A chart asks `/api/chart`. The chart service asks the data engine, which asks the hub (or reads its own cache of the hub's candles).
2. The screener, backtests and plan read one store of daily bars, filled from the hub's batch candles.
3. Live prices go through one Server-Sent Events stream: the hub's stream, relayed by the `MarketStream`.

`src/hubOnly.test.ts` fails the build if code under `src/` mentions Fyers or NSE's download hosts, or if anything on the server but the hub client calls `fetch()`.

**Broker rate limits** are the hub's job: it counts every broker call for every app connected to it. Tradex reads the hub's counters and paces its background work (the screener's live quotes, the Day High/Low sweep) to its share of the day; a meter in the top bar shows the hub's usage.

**[ARCHITECTURE.md](ARCHITECTURE.md)** has the details: where to add things, the data engine, the hub endpoints, the daily-bar store and the backtester's fill rules, costs and limitations.

## Project structure

```
src/
  app/            Next.js pages and API routes (thin)
  chart/          canvas chart renderer
  client/         browser data layer (api.ts + feeds)
  contracts/      API types shared by server and browser
  core/           pure engine: indicators, screener, backtest, market maths
  server/         data engine, Market Data Hub client and providers, services, auth
  terminal/       React UI
data/             index lists and a fallback F&O list (NSE snapshots)
docker/           the container's start script (Dockerfile, compose.yaml at the root)
docs/             screenshots and research notes
prisma/           database schema (users, sessions, trade journal)
```

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Development server on http://localhost:3000 |
| `npm run build` / `npm start` | Production build / serve it |
| `npm run check` | Typecheck + lint (including layer rules) + unit tests |
| `npm test` | Unit tests (Vitest) |
| `npm run perf` | Performance benchmarks against their budgets ([CONTRIBUTING.md](CONTRIBUTING.md#performance-budgets)) |
| `npm run db:setup` | Create or update the local SQLite database from the schema |

## Configuration

All settings live in `.env`. [`.env.example`](.env.example) documents each one.

| Variable | Purpose |
|---|---|
| `NEXTAUTH_SECRET`, `NEXTAUTH_URL` | Sign-in sessions (required) |
| `DATABASE_URL` | SQLite file (default `file:./dev.db`) |
| `HUB_URL`, `HUB_KEY` | The [Market Data Hub](https://github.com/ice-009/market-data-hub) all market data comes from (required for real data; `HUB_TIMEOUT_MS` sets the request timeout) |
| `MARKET_DB_PATH` | Where the local candle cache lives (default `.cache/market.db`) |
| `LOG_LEVEL` | Server log threshold: `debug`, `info` (default), `warn`, `error`. Logs are JSON lines with a request id |
| `PLAN_LEDGER`, `PLAN_LEDGER_PUBLISH_CMD` | The sealed daily plan: `PLAN_LEDGER=off` stops the server sealing the plan each day; the command (opt-in, off by default) publishes each seal's hash outside the ledger (`scripts/ledger-anchor.sh` is an example). `npm run ledger -- verify` checks the chain |
| `ALERTS`, `ALERTS_TICK_MS` | Server-side alerts and the morning brief: `ALERTS=off` stops the job; how often it checks during market hours (default 30 000 ms) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web push for alerts (optional; make them with `node scripts/vapid-keys.mjs`, never commit them) |
| `METRICS_TOKEN` | Bearer token a Prometheus scraper uses for `/api/metrics` (otherwise a signed-in session is needed) |
| `ANTHROPIC_API_KEY`, `AI_DAILY_TOKENS` | AI (optional): Claude's ✦ Explain on trades. Without the key every AI control is hidden. The cap is tokens per user per day (default 200 000). See [AI](#ai-optional) |
| `TRADEX_PORT`, `TRADEX_BIND`, `TRADEX_URL`, `HUB_REF`, `TRADEX_VERSION`, `FYERS_*` | Docker Compose only: where Tradex is published, which hub to build, which release image to run, and the hub's broker login |

**Why is a number old?** Open **`/health`** (also in the account menu, the ⌘K palette, and the top bar's hub dot → Market data panel). It shows the hub connection, how fresh each dataset is (the hub's NSE files and Tradex's own copies), the broker budget, every live socket between the broker and your browser, background jobs and the server's recent warnings and errors, with a plain-language list of what is stale and why. Its **Data quality** card lists what the hub's checks found after each evening import (missing sessions, files for the wrong date, price outliers, broker-vs-NSE closes, lot-size and F&O-list changes); new findings also flash in the terminal.

In the Docker image, `DATABASE_URL` is `file:/data/tradex.db` and `.cache/` points into the `/data` volume.

Runtime data is written to `.cache/`, which is git-ignored: the candle cache `market.db`, the screener's daily bars, the plan's evidence and the hub's last lot sizes.

## Roadmap

Tradex is young. These are the next things that would help most, and good places to contribute:

- [ ] **Backtest comparisons.** "Enter at close" vs "wait for strength", and parameter sweeps with walk-forward validation.
- [ ] **Futures-native data.** Continuous futures series with roll handling instead of cash prices as a proxy.
- [ ] **Alerts that run without the browser open** (server-side, with push notifications).
- [ ] **More brokers** — in the [Market Data Hub](https://github.com/ice-009/market-data-hub), so every app on it gets them.
- [ ] A light theme, and more indicators and drawing tools.

Have an idea? [Open an issue](https://github.com/ice-009/tradex-public/issues/new/choose).

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, the layer rules and what a good pull request includes. Please report security issues privately ([SECURITY.md](SECURITY.md)).

## Acknowledgements

- Screens, patterns and scoring cite their sources in code (`sources` on each screen) and in [docs/research](docs/research).
- Ideas from the MIT-licensed [Day Trader skill](https://github.com/jakeschincariol/day-trader-skill).
- Market data through the [Market Data Hub](https://github.com/ice-009/market-data-hub), from the broker's API and NSE's public files (bhavcopy, F&O bhavcopy, lot sizes, ban list, event calendar). Use of NSE data is subject to [NSE's terms](https://www.nseindia.com/).

## License

[MIT](LICENSE)
