import type Anthropic from "@anthropic-ai/sdk";
import type { AiChatSource, EvidenceResponse, FlowBoardResponse, QuotesResponse, ResultsResponse, ScreenerResponse, TradeDto, TradesResponse, ValueScreenResponse } from "@/contracts/api";
import { COST_PRESETS } from "@/core/backtest/costs";
import { FLOW_GATE } from "@/core/flow/gate";
import type { FlowRow } from "@/core/flow/types";
import { DAY_MS, istParts } from "@/core/market/session";
import type { EvidenceBucket, EvidenceTable, MarketState, ScreenEvidence } from "@/core/plan/evidence";
import { exitText } from "@/core/plan/instructions";
import { journalSummary, netRealisedR, type ClosedTrade } from "@/core/plan/journal";
import type { LedgerRecord } from "@/core/plan/seal";
import { SCREEN_MAP, SCREENS, type ScreenerRow } from "@/core/screener/screens";
import type { ValueRow } from "@/core/value/types";

// Ask anything (#165): the read-only tools Claude may call, and their handlers.
//
// Every tool reads Tradex's own data through `ChatSources` (the server's
// services in production, src/server/ai/chatData.ts; fixtures in tests) and
// answers with compact JSON: short snake_case keys, rounded numbers, dates as
// text ("2026-12-11", "11 Dec 2026, 14:35 IST") so Claude never works a date
// out of epoch milliseconds. Notes, names and account details never leave.
// Every result that carries a trade or a setup carries its research verdict.
//
// Caching: CHAT_TOOLS is built once, in a fixed order, from constants only,
// and renders before the system prompt; never make it depend on the request.
// Strict tools: every schema lists all its properties as required and sets
// additionalProperties false, so Claude's input always matches the schema.

/** Where the tools read from. Each call may hit the hub or the database; the production sources memoize per answer. */
export interface ChatSources {
  now(): number;
  /** The sealed plan for `day` (the newest seal of an earlier session), or null. */
  sealedPlan(day: number): LedgerRecord | null;
  trades(): Promise<TradesResponse>;
  flowBoard(instrument: "cash" | "futures"): Promise<FlowBoardResponse>;
  quotes(symbols: string[]): Promise<QuotesResponse>;
  /** The screener over the F&O universe (the terminal's default). */
  screener(): Promise<ScreenerResponse>;
  evidence(): Promise<EvidenceResponse>;
  value(): Promise<ValueScreenResponse>;
  results(): Promise<ResultsResponse>;
}

/** At most this many tool calls per answer (the issue's limit). */
export const AI_CHAT_MAX_TOOL_CALLS = 8;
/** Symbols per get_quote call. */
export const MAX_QUOTE_SYMBOLS = 10;

// ── Formatting ──────────────────────────────────────────────────────────────

const round = (value: number | null | undefined, digits = 2): number | null => (value === null || value === undefined || !Number.isFinite(value) ? null : Math.round(value * 10 ** digits) / 10 ** digits);
/** A fraction as a percent (0.123 → 12.3). */
const pct = (value: number | null | undefined, digits = 1) => round(value === null || value === undefined ? null : value * 100, digits);

/** "2026-12-11" for a day key (UTC midnight of the IST date). */
export const dayText = (day: number) => new Date(day).toISOString().slice(0, 10);

const IST = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
/** "11 Dec 2026, 14:35 IST". */
export const timeText = (at: number) => `${IST.format(at)} IST`;

const screenName = (id: string) => (id === "flow" ? "Flow intraday" : (SCREEN_MAP[id]?.name ?? id));
const SYMBOL = /^[A-Z0-9&_.-]{1,24}$/;
const cleanSymbol = (value: unknown) => (typeof value === "string" ? value.trim().toUpperCase().replace(/^NSE:|-EQ$/g, "") : "");

const STATE_TEXT: Record<MarketState, string> = { up: "NIFTY above its 200-day average", down: "NIFTY below its 200-day average" };
const VERDICT_TEXT: Record<ScreenEvidence["verdict"], string> = {
  any: "passes in both market states",
  uptrend: "passes only when NIFTY is above its 200-day average",
  downtrend: "passes only when NIFTY is below its 200-day average",
  none: "no proven edge in either market state",
  few: "too few signals to judge",
};

export const FLOW_VERDICT = FLOW_GATE
  ? `Flow board research gate: ${FLOW_GATE.verdict}${FLOW_GATE.verdict === "pass" ? "" : ". No proven edge: the board is a watch list, not a list of picks"}.`
  : "Flow board: no research gate verdict yet. The board is a watch list, not a list of picks.";
export const VALUE_VERDICT = "Value screen and its dips: no proven edge (no price-only dip rule beat random picks on NSE 2010-2026; the 2025-26 quality dip list was not significant). A ranking, not a forecast.";
const PLAN_NOTE = "Ideas come only from screens whose 5-year replay passed in this market state. A passed replay is a past record, not a promise.";

function bucketJson(bucket: EvidenceBucket) {
  return { trades: bucket.n, net_r_per_trade: round(bucket.mean), t: round(bucket.t, 1), first_60pct_r: round(bucket.first.mean), last_40pct_r: round(bucket.last.mean), last_12m_r: round(bucket.recent.mean), last_12m_trades: bucket.recent.n, passes: bucket.eligible };
}

/** One screen's verdict in the current market state, as a sentence. */
function screenVerdict(table: EvidenceTable | null, screenId: string, state: MarketState | null): string {
  const screen = table?.screens[screenId];
  if (!screen) return table ? "Not in the plan's 5-year test." : "Evidence table not ready.";
  const bucket = state ? screen[state] : screen.all;
  return `${bucket.eligible ? "Passes" : "Fails"} the 5-year test in this market (${VERDICT_TEXT[screen.verdict]}; ${bucket.n} trades, ${round(bucket.mean) ?? "n/a"}R net per trade).`;
}

const evidenceTable = (response: EvidenceResponse | null) => (response?.status === "ready" ? response.table : null);
const stateOf = (screener: ScreenerResponse | null, table: EvidenceTable | null): MarketState | null => {
  const above = screener?.regime?.niftyAbove200;
  return above === true ? "up" : above === false ? "down" : (table?.lastState ?? null);
};

/** A service that failed or isn't ready, as data Claude can repeat. */
const missing = (reason: string) => ({ available: false, reason });

async function settle<T>(promise: Promise<T>): Promise<T | null> {
  try {
    return await promise;
  } catch {
    return null;
  }
}

// ── The tools ───────────────────────────────────────────────────────────────

type Input = Record<string, unknown>;

interface ChatTool {
  name: string;
  source: AiChatSource;
  /** What the sheet shows while it runs. */
  label: string;
  description: string;
  properties: Record<string, unknown>;
  run(input: Input, sources: ChatSources): Promise<unknown>;
}

const SCREEN_IDS = SCREENS.map((screen) => screen.id);

const TOOLS: readonly ChatTool[] = [
  {
    name: "get_plan",
    source: "plan",
    label: "Reading today's plan",
    description: "Today's daily plan: the ranked trade ideas the server sealed (entry, stop, target, exit rule, expected R from the 5-year replay), the market state, and which setups are eligible. Use for 'what should I look at today', 'strongest idea'.",
    properties: {},
    async run(_input, sources) {
      const today = istParts(sources.now()).day;
      const record = sources.sealedPlan(today);
      if (!record) return missing("No sealed plan yet: the server seals the plan at 3:15 PM and after the evening's NSE files.");
      const plan = record.plan;
      return {
        plan_for: dayText(today),
        sealed_at: timeText(record.sealedAt),
        seal: record.kind === "final" ? "evening final (daily bars)" : "3:15 PM close (live prices)",
        market_state: plan.state ? STATE_TEXT[plan.state] : "unknown",
        eligible_setups: plan.eligible.map(screenName),
        ideas_total: plan.ideas.length,
        ideas: plan.ideas.slice(0, 10).map((idea) => ({
          rank: idea.rank,
          symbol: idea.symbol,
          setup: screenName(idea.screenId),
          entry_kind: idea.entry.kind,
          entry: round(idea.entry.price),
          stop: round(idea.stop),
          target: round(idea.target),
          exit: exitText(idea.exitRule, { stop: idea.stop, target: idea.target }, idea.holdSessions),
          expected_r_per_trade: round(idea.expectedR),
          replay_trades: idea.sampleN,
          last_12m_r: round(idea.recentR),
          last_12m_trades: idea.recentN,
          score: round(idea.score, 0),
          also_matched: idea.alsoMatched.map(screenName),
        })),
        default_book: plan.reference.take.map((take) => ({ symbol: take.symbol, lots: take.lots, risk_rupees: round(take.risk, 0) })),
        too_big_for_default_risk: plan.reference.tooBig,
        demoted_setups: (plan.demoted ?? []).map((item) => ({ setup: screenName(item.screenId), reason: item.reason })),
        evidence_note: PLAN_NOTE,
      };
    },
  },
  {
    name: "get_positions",
    source: "positions",
    label: "Reading your open positions",
    description: "The user's open trades from their journal: fill, stop, target, exit rule, the day of the hold, the price and R now, and today's action from Tradex's tracker.",
    properties: {},
    async run(_input, sources) {
      const response = await sources.trades();
      const open = response.trades.filter((trade) => trade.status === "open");
      return {
        open_positions: open.length,
        positions: open.map((trade) => {
          const track = response.tracks[trade.id];
          return {
            symbol: trade.symbol,
            side: trade.side,
            instrument: trade.instrument,
            setup: screenName(trade.screenId),
            entered: dayText(trade.entryDay),
            fill: round(trade.entryPrice),
            planned_entry: round(trade.plannedEntry),
            stop: round(trade.stop),
            target: round(trade.target),
            exit_rule: trade.exitRule,
            quantity: trade.quantity,
            session_of_hold: track ? `${track.session} of ${track.holdSessions}` : null,
            price_now: round(track?.price),
            price_is_live: track?.live ?? null,
            r_now: round(track?.r),
            todays_action: track?.text ?? null,
            needs_action: track?.urgent ?? null,
          };
        }),
        verdict_note: "Plan trades come from screens that passed the 5-year test when taken; Flow trades have no proven edge (research gate inconclusive).",
      };
    },
  },
  {
    name: "get_journal",
    source: "journal",
    label: "Reading your journal",
    description: "The user's closed trades in a period, with the summary Tradex computes: trades, wins, average and total R after charges, rupee P&L, slippage against the plan, and results per setup.",
    properties: { range: { type: "string", enum: ["week", "month", "quarter", "year", "all"], description: "Closed in the last 7, 30, 91 or 365 days, or all." } },
    async run(input, sources) {
      const range = typeof input.range === "string" && input.range in RANGE_DAYS ? (input.range as keyof typeof RANGE_DAYS) : "month";
      const now = sources.now();
      const days = RANGE_DAYS[range];
      const from = days === null ? null : now - days * DAY_MS;
      const response = await sources.trades();
      const closed = response.trades.filter((trade) => trade.status === "closed" && trade.exitPrice !== null && trade.exitAt !== null && (from === null || trade.exitAt >= from));
      const costs = COST_PRESETS["futures-2026"].model;
      const rows = closed.map((trade) => ({ trade, closed: closedTrade(trade) }));
      const summary = journalSummary(
        rows.map((row) => row.closed),
        costs,
      );
      return {
        range,
        from: from === null ? "all time" : dayText(istParts(from).day),
        to: dayText(istParts(now).day),
        closed_trades: summary.trades,
        wins: summary.wins,
        win_rate_pct: summary.trades ? round((summary.wins / summary.trades) * 100, 0) : null,
        avg_net_r: round(summary.avgNetR),
        total_net_r: round(summary.totalNetR),
        pnl_rupees_gross: round(summary.pnl, 0),
        entry_slippage_r: round(summary.entrySlipR),
        exit_slippage_r: round(summary.exitSlipR),
        by_setup: Object.entries(summary.byScreen).map(([id, entry]) => ({ setup: screenName(id), trades: entry.trades, wins: entry.wins, avg_net_r: round(entry.avgNetR) })),
        recent_trades: rows.slice(0, 15).map(({ trade, closed }) => ({
          symbol: trade.symbol,
          side: trade.side,
          setup: screenName(trade.screenId),
          entered: dayText(trade.entryDay),
          exited: dayText(istParts(trade.exitAt!).day),
          entry: round(trade.entryPrice),
          exit: round(trade.exitPrice),
          exit_reason: trade.exitReason,
          net_r: round(netRealisedR(closed, costs)),
        })),
        note: "R after charges (futures cost preset); fills include the user's own slippage.",
      };
    },
  },
  {
    name: "get_flow_board",
    source: "flow",
    label: "Reading the Flow board",
    description: "The intraday Flow board: the strongest one-sided movers on each side, their 5-minute order-block ladder (entry Z, stop S1, target T1, R:R) and status, NIFTY and breadth, and the research gate's verdict. A watch list, not picks.",
    properties: { instrument: { type: "string", enum: ["cash", "futures"], description: "Cash stocks (default) or stock futures." } },
    async run(input, sources) {
      const instrument = input.instrument === "futures" ? "futures" : "cash";
      const response = await sources.flowBoard(instrument);
      if (response.status === "unavailable") return { ...missing(response.reason), verdict: FLOW_VERDICT };
      if (response.status === "error") return { ...missing(response.error), verdict: FLOW_VERDICT };
      const board = response.board;
      if (!board) return { ...missing("Market closed and no board stored for the last session."), verdict: FLOW_VERDICT };
      const row = (item: FlowRow) => ({
        symbol: item.symbol,
        sector: item.sector,
        move_pct: pct(item.strength.movePct, 2),
        strength: round(item.strength.strength),
        percentile: round(item.strength.percentile, 0),
        status: item.status.kind === "pick" ? `pick #${item.status.rank}` : `watch: ${item.status.reasons.map((reason) => reason.text).join("; ")}`,
        entry_z: round(item.setup?.ladder?.z),
        stop_s1: round(item.setup?.ladder?.s1),
        target_t1: round(item.setup?.ladder?.targets[0]?.price),
        rr_t1_after_costs: round(item.setup?.ladder?.rr1),
      });
      return {
        board: response.status === "closed" ? "market closed: the last board of the most recent session" : "live",
        as_of: timeText(board.asOf),
        instrument: board.instrument,
        phase: board.market.phase,
        nifty_move_pct: pct(board.market.nifty?.movePct, 2),
        breadth: { up: board.market.breadth.up, down: board.market.breadth.down },
        vix: round(board.market.vix),
        bull: board.bull.slice(0, 5).map(row),
        bear: board.bear.slice(0, 5).map(row),
        strongest_sectors: [...board.sectors]
          .sort((a, b) => Math.abs(b.strength) - Math.abs(a.strength))
          .slice(0, 4)
          .map((sector) => ({ sector: sector.sector, strength: round(sector.strength), up: sector.up, down: sector.down })),
        verdict: FLOW_VERDICT,
      };
    },
  },
  {
    name: "get_quote",
    source: "quotes",
    label: "Reading prices",
    description: `Last price, change and day range for up to ${MAX_QUOTE_SYMBOLS} NSE symbols (e.g. RELIANCE, TCS, NIFTY50). Prices may be delayed: the result says so.`,
    properties: { symbols: { type: "array", items: { type: "string" }, description: `NSE symbols, at most ${MAX_QUOTE_SYMBOLS}.` } },
    async run(input, sources) {
      const symbols = [...new Set((Array.isArray(input.symbols) ? input.symbols : []).map(cleanSymbol).filter((symbol) => SYMBOL.test(symbol)))].slice(0, MAX_QUOTE_SYMBOLS);
      if (!symbols.length) return missing("No valid symbol given.");
      const response = await sources.quotes(symbols);
      const found = new Set(response.quotes.map((quote) => quote.symbol));
      return {
        read_at: timeText(sources.now()),
        quotes: response.quotes.map((quote) => ({ symbol: quote.symbol, ltp: round(quote.ltp), change_pct: round(quote.chp), open: round(quote.open), high: round(quote.high), low: round(quote.low), prev_close: round(quote.prevClose), volume: quote.volume, delayed: quote.delayed ?? false })),
        not_found: symbols.filter((symbol) => !found.has(symbol)),
      };
    },
  },
  {
    name: "get_setup",
    source: "setup",
    label: "Reading the stock's setups",
    description: "Every screener setup one stock matches today (F&O universe): its plan (entry, stop, target, exit), score, tags, warnings, RSI, relative strength, volume and delivery, and each setup's research verdict.",
    properties: { symbol: { type: "string", description: "One NSE symbol, e.g. TCS." } },
    async run(input, sources) {
      const symbol = cleanSymbol(input.symbol);
      if (!SYMBOL.test(symbol)) return missing("Not a symbol.");
      const [screener, evidence] = await Promise.all([settle(sources.screener()), settle(sources.evidence())]);
      if (screener?.status !== "ready" || !screener.results) return missing(screener?.error ?? (screener?.status === "syncing" ? "The screener is still building its history." : "The screener is unavailable."));
      const table = evidenceTable(evidence);
      const state = stateOf(screener, table);
      const hits = Object.entries(screener.results).flatMap(([screenId, rows]) => rows.filter((row) => row.symbol === symbol).map((row) => ({ screenId, row })));
      const jump = screener.jumps?.[symbol];
      return {
        symbol,
        as_of: screener.asOf ? (screener.asOf.live ? `live, ${timeText(screener.asOf.computedAt)}` : `close of ${dayText(screener.asOf.eodDate)}`) : null,
        matched: hits.length > 0,
        note: hits.length ? undefined : `${symbol} matches no screen today (or is outside the F&O universe).`,
        day_label: jump?.label ?? null,
        setups: hits.map(({ screenId, row }) => ({ setup: screenName(screenId), horizon: SCREEN_MAP[screenId]?.horizon ?? null, ...setupRow(row), research_verdict: screenVerdict(table, screenId, state) })),
      };
    },
  },
  {
    name: "get_screener",
    source: "screener",
    label: "Running the screener",
    description: "Today's screener matches over the F&O universe: per setup, how many stocks match, the research verdict, and the best by score with their plans. Optionally one setup and/or one sector.",
    properties: {
      screen: { type: "string", enum: ["all", ...SCREEN_IDS], description: "A setup id, or all." },
      sector: { type: "string", description: "Only stocks whose industry contains this text (case-insensitive); empty for any." },
    },
    async run(input, sources) {
      const screen = typeof input.screen === "string" && SCREEN_MAP[input.screen] ? input.screen : "all";
      const sector = typeof input.sector === "string" ? input.sector.trim().toLowerCase().slice(0, 40) : "";
      const [screener, evidence] = await Promise.all([settle(sources.screener()), settle(sources.evidence())]);
      if (screener?.status !== "ready" || !screener.results) return missing(screener?.error ?? (screener?.status === "syncing" ? "The screener is still building its history." : "The screener is unavailable."));
      const table = evidenceTable(evidence);
      const state = stateOf(screener, table);
      const entries = Object.entries(screener.results)
        .filter(([id]) => screen === "all" || id === screen)
        .map(([id, rows]) => [id, rows.filter((row) => !sector || row.industry.toLowerCase().includes(sector))] as const)
        .filter(([, rows]) => rows.length > 0);
      const top = screen === "all" ? 4 : 10;
      return {
        universe: screener.universe?.label ?? "F&O stocks",
        as_of: screener.asOf ? (screener.asOf.live ? `live, ${timeText(screener.asOf.computedAt)}` : `close of ${dayText(screener.asOf.eodDate)}`) : null,
        market_state: state ? STATE_TEXT[state] : "unknown",
        setups: entries.map(([id, rows]) => ({
          setup: screenName(id),
          id,
          matches: rows.length,
          research_verdict: screenVerdict(table, id, state),
          best_by_score: [...rows]
            .sort((a, b) => b.score - a.score)
            .slice(0, top)
            .map((row) => ({ symbol: row.symbol, industry: row.industry, score: round(row.score, 0), close: round(row.close), change_pct: round(row.changePct), entry: round(row.plan.entry), stop: round(row.plan.stop), target: round(row.plan.target) })),
        })),
        note: "A screener match is not a plan idea: only setups that pass the 5-year test in this market make the plan.",
      };
    },
  },
  {
    name: "get_value",
    source: "value",
    label: "Reading the value screen",
    description: "One company on Tradex's value screen: valuation (P/E, P/B, earnings and FCF yield), quality (ROCE, ROE, debt, F-score), growth, price trend, red flags, the lists and published strategies it is picked by, and its dip state.",
    properties: { symbol: { type: "string", description: "One NSE symbol." } },
    async run(input, sources) {
      const symbol = cleanSymbol(input.symbol);
      if (!SYMBOL.test(symbol)) return missing("Not a symbol.");
      const response = await sources.value();
      if (response.status === "syncing") return { ...missing(`The value screen is still building (${response.stage}).`), verdict: VALUE_VERDICT };
      if (response.status === "unavailable") return { ...missing(response.reason), verdict: VALUE_VERDICT };
      if (response.status === "error") return { ...missing(response.error), verdict: VALUE_VERDICT };
      const row = response.screen.rows.find((item) => item.symbol === symbol);
      if (!row) return { ...missing(`${symbol} isn't on the value screen (not scored: too new, illiquid or no statements).`), verdict: VALUE_VERDICT };
      return { prices_as_of: dayText(response.screen.asOf), ...valueRow(row), verdict: VALUE_VERDICT };
    },
  },
  {
    name: "get_evidence",
    source: "evidence",
    label: "Reading the research evidence",
    description: "Tradex's research verdicts: the plan screens' 5-year replay (net R per trade after costs, t-stat, first 60% vs last 40%, last 12 months, per market state), the Flow board's research gate, or the value screen's verdict.",
    properties: { screen: { type: "string", enum: ["all", "flow", "value", ...SCREEN_IDS], description: "A setup id, all (every setup in one line each), flow or value." } },
    async run(input, sources) {
      const screen = typeof input.screen === "string" ? input.screen : "all";
      if (screen === "flow")
        return FLOW_GATE
          ? { verdict: FLOW_VERDICT, decided: FLOW_GATE.decidedOn, summary: FLOW_GATE.summary, hypotheses: FLOW_GATE.hypotheses.map((h) => ({ question: h.question, avg_r: round(h.avgR, 3), t: round(h.t, 2), pass: h.pass })) }
          : { verdict: FLOW_VERDICT };
      if (screen === "value") return { verdict: VALUE_VERDICT };
      const [evidence, screener] = await Promise.all([settle(sources.evidence()), settle(sources.screener())]);
      if (!evidence || evidence.status === "error") return missing(evidence?.error ?? "The evidence table is unavailable.");
      if (evidence.status === "computing") return missing("The 5-year replay is still computing.");
      const table = evidence.table;
      const state = stateOf(screener, table);
      const base = { history: `${dayText(table.from)} to ${dayText(table.to)}`, market_state_now: state ? STATE_TEXT[state] : "unknown", costs: evidence.costs.label, rule: "PASS = net R > 0 in both the first 60% and last 40% of signals, t > 2, at least 30 trades, in the market state." };
      if (screen !== "all" && table.screens[screen]) {
        const item = table.screens[screen];
        return { ...base, setup: screenName(screen), verdict: VERDICT_TEXT[item.verdict], nifty_above_200d: bucketJson(item.up), nifty_below_200d: bucketJson(item.down), all: bucketJson(item.all), now: screenVerdict(table, screen, state) };
      }
      return { ...base, setups: Object.values(table.screens).map((item) => ({ setup: screenName(item.screenId), id: item.screenId, verdict: VERDICT_TEXT[item.verdict], now: screenVerdict(table, item.screenId, state) })) };
    },
  },
  {
    name: "get_market_regime",
    source: "regime",
    label: "Reading the market regime",
    description: "The market regime Tradex uses: NIFTY against its 50- and 200-day averages, breadth (share of stocks above their 50-day average), the plan's market state, and the strongest and weakest sectors today.",
    properties: {},
    async run(_input, sources) {
      const screener = await settle(sources.screener());
      const regime = screener?.regime;
      if (!screener || screener.status !== "ready" || !regime) return missing(screener?.error ?? "The market regime isn't available yet (the screener hasn't run).");
      const sectors = [...(screener.market?.sectors ?? [])].sort((a, b) => b.change - a.change);
      const sector = (item: (typeof sectors)[number]) => ({ sector: item.sector, change_pct: round(item.change), ret_1m_pct: round(item.ret21), breadth_up_pct: pct(item.breadth, 0) });
      return {
        as_of: screener.asOf ? (screener.asOf.live ? `live, ${timeText(screener.asOf.computedAt)}` : `close of ${dayText(screener.asOf.eodDate)}`) : null,
        regime: regime.label,
        state: regime.state,
        reasons: regime.reasons,
        nifty_close: round(regime.niftyClose),
        nifty_200d_average: round(regime.niftySma200),
        plan_market_state: regime.niftyAbove200 === null ? "unknown" : STATE_TEXT[regime.niftyAbove200 ? "up" : "down"],
        breadth_above_50d_pct: pct(regime.breadth50, 0),
        strongest_sectors_today: sectors.slice(0, 3).map(sector),
        weakest_sectors_today: sectors.slice(-3).reverse().map(sector),
      };
    },
  },
  {
    name: "get_results_calendar",
    source: "results",
    label: "Reading the results calendar",
    description: "Company results dates from a week ago to five weeks ahead (NSE event calendar, best-effort), soonest first. Optionally only some symbols.",
    properties: { symbols: { type: "array", items: { type: "string" }, description: "Only these NSE symbols; empty for every company (the 40 soonest)." } },
    async run(input, sources) {
      const wanted = new Set((Array.isArray(input.symbols) ? input.symbols : []).map(cleanSymbol).filter((symbol) => SYMBOL.test(symbol)));
      const response = await sources.results();
      if (!response.available) return missing("The results calendar hasn't loaded from the Market Data Hub.");
      const today = istParts(sources.now()).day;
      const events = response.events.filter((event) => (wanted.size ? wanted.has(event.symbol) : event.date >= today)).sort((a, b) => a.date - b.date);
      return {
        today: dayText(today),
        events: events.slice(0, 40).map((event) => ({ symbol: event.symbol, company: event.company, date: dayText(event.date), purpose: event.purpose })),
        more: Math.max(0, events.length - 40),
        not_listed: [...wanted].filter((symbol) => !events.some((event) => event.symbol === symbol)),
      };
    },
  },
];

const RANGE_DAYS = { week: 7, month: 30, quarter: 91, year: 365, all: null } as const;

function closedTrade(trade: TradeDto): ClosedTrade {
  return { screenId: trade.screenId, side: trade.side, plannedEntry: trade.plannedEntry, stop: trade.stop, entryPrice: trade.entryPrice, exitPrice: trade.exitPrice!, plannedExit: trade.plannedExit, quantity: trade.quantity };
}

function setupRow(row: ScreenerRow) {
  return {
    close: round(row.close),
    change_pct: round(row.changePct),
    score: round(row.score, 0),
    tags: row.tags,
    warnings: row.warnings ?? [],
    entry: round(row.plan.entry),
    stop: round(row.plan.stop),
    target: round(row.plan.target),
    exit: row.plan.exit,
    rsi14: round(row.rsi14, 0),
    rs_rank: round(row.rsRank, 0),
    volume_vs_avg: round(row.volRatio),
    delivery_pct: round(row.deliveryPct, 0),
  };
}

function valueRow(row: ValueRow) {
  return {
    symbol: row.symbol,
    name: row.name,
    sector: row.sector,
    industry: row.industry,
    financial: row.financial,
    price: round(row.price),
    market_cap_cr: round(row.marketCap, 0),
    pe: round(row.pe, 1),
    pe_vs_own_history: round(row.peVsHistory),
    pb: round(row.pb),
    ebit_ev_pct: pct(row.ebitEv),
    earnings_yield_norm_pct: pct(row.earningsYieldNorm),
    fcf_yield_pct: pct(row.fcfYield),
    dividend_yield_pct: pct(row.dividendYield),
    roce_3y_pct: pct(row.roce3y),
    roe_3y_pct: pct(row.roe3y),
    debt_equity: round(row.debtEquity),
    piotroski_f: row.fscore,
    revenue_cagr_pct: pct(row.revenueCagr),
    profit_cagr_pct: pct(row.profitCagr),
    ttm_profit_growth_pct: pct(row.ttmGrowth),
    return_1y_pct: pct(row.ret1y),
    off_52w_high_pct: pct(row.offHigh),
    vs_200d_pct: pct(row.vs200d),
    scores_0_to_1: { total: round(row.scores.total), value: round(row.scores.value), quality: round(row.scores.quality), trend: round(row.scores.trend), growth: round(row.scores.growth) },
    strategies: row.strategies,
    lists: row.lists,
    red_flags: row.flags,
    passes_red_flag_filter: row.passes,
    why_it_screens: row.thesis,
    what_to_check: row.risks,
    dip: row.dip ? { state: row.dip.state, off_high_pct: pct(row.dip.offHigh), note: row.dip.note } : null,
  };
}

/** The tools as the Messages API takes them: fixed order, strict, every property required. */
export const CHAT_TOOLS: Anthropic.Tool[] = TOOLS.map((tool) => ({
  name: tool.name,
  description: tool.description,
  strict: true,
  input_schema: { type: "object", properties: tool.properties, required: Object.keys(tool.properties), additionalProperties: false },
}));

const BY_NAME = new Map(TOOLS.map((tool) => [tool.name, tool]));

/** The tool's source and label for the sheet ("Reading today's plan"), or null for an unknown name. */
export function chatToolInfo(name: string): { source: AiChatSource; label: string } | null {
  const tool = BY_NAME.get(name);
  return tool ? { source: tool.source, label: tool.label } : null;
}

/** Longest tool result sent back to Claude. */
const MAX_RESULT = 12_000;

/** Run one tool: compact JSON, or an error result (an unknown tool or a failing service) that Claude must report as missing data. */
export async function runChatTool(name: string, input: unknown, sources: ChatSources): Promise<{ content: string; isError: boolean; data: unknown }> {
  const tool = BY_NAME.get(name);
  if (!tool) return { content: JSON.stringify(missing(`No tool named ${name}.`)), isError: true, data: null };
  try {
    const data = await tool.run(input && typeof input === "object" ? (input as Input) : {}, sources);
    let content = JSON.stringify(data);
    if (content.length > MAX_RESULT) content = JSON.stringify({ truncated: true, part: content.slice(0, MAX_RESULT) });
    return { content, isError: false, data };
  } catch (error) {
    const reason = error instanceof Error ? error.message.slice(0, 200) : "unknown error";
    return { content: JSON.stringify(missing(`Couldn't read the data: ${reason}`)), isError: true, data: null };
  }
}
