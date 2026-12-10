"use client";

import { useState } from "react";
import "./plan.css";
import type { EvidenceResponse, ScreenerResponse } from "@/contracts/api";
import { formatPrice } from "@/core/format";
import type { MarketState } from "@/core/plan/evidence";
import type { RegimeState } from "@/core/screener/regime";
import { usePlanFeed } from "@/client/planFeed";
import { refreshScreener, useScreenerFeed } from "@/client/screenerFeed";
import { DivergingBar, Glyph, IconButton, InfoTip, PanelHeader, Pill, type Tone } from "./kit";
import { useTerminal } from "./store";
import { usePrefs } from "./uiPrefs";
import { useMarketState, usePlanWithRisk } from "./usePlan";
import { Icons } from "./icons";
import { PlanSettings } from "./PlanSettings";
import { TodaysPlan } from "./PlanIdeas";
import { JournalColumn } from "./PlanTrades";
import { PlanRecord } from "./PlanRecord";
import { PlanEvidence } from "./PlanEvidence";
import { day, gapPct, rupees, signedPct } from "./planFormat";

// The Plan panel (#147, on the UI kit): one header line with the market (its
// state as a pill and NIFTY against its 200-day average as a bar), the risk
// per trade and how fresh the matches are. Since #159 it draws three of the
// Trade tab's sub-views: Today (today's plan, PlanIdeas, with two closed
// disclosures at the foot, "Record & risk" and "How setups are picked"),
// Positions (your open trades, PlanTrades) and Journal (PlanJournal, Coach).
// The rules are in src/core/plan; these files only show them.

/** The Trade tab's sub-views drawn by this panel (#159): Today (the plan), Positions (open trades), Journal (with the coach). */
export type PlanPart = "today" | "positions" | "journal";
const PART_TITLE: Record<PlanPart, string> = { today: "Today", positions: "Positions", journal: "Journal" };

export function PlanPanel({ part = "today" }: { part?: PlanPart }) {
  const height = useTerminal((state) => state.screener.height);
  const maximized = useTerminal((state) => state.screener.maximized);
  const data = useScreenerFeed((feed) => feed.data);
  const loading = useScreenerFeed((feed) => feed.loading);
  const evidence = usePlanFeed((feed) => feed.evidence);
  const trades = usePlanFeed((feed) => feed.trades);
  const tradesError = usePlanFeed((feed) => feed.tradesError);
  const { plan, risk } = usePlanWithRisk();
  const state = useMarketState();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const ready = evidence?.status === "ready" ? evidence : null;

  return (
    <section className="tx-scr tx-plan" aria-label="Trade plan" style={{ height: maximized ? undefined : `min(${height}px, 42vh)` }}>
      <PanelHeader
        title={PART_TITLE[part]}
        tabs={<MarketStrip state={state} data={data} />}
        actions={
          <>
            <Freshness data={data} evidence={evidence} />
            <IconButton size="sm" label="Capital, risk per trade, most open trades" icon={<Icons.gear size={15} />} pressed={settingsOpen} onClick={() => setSettingsOpen(!settingsOpen)} />
            <IconButton size="sm" label="Re-check the screens now" icon={<Glyph.refresh size={15} />} disabled={loading} onClick={refreshScreener} />
          </>
        }
      />
      {settingsOpen && <PlanSettings />}

      <div className="tx-plan-body">
        {part === "today" ? (
          <>
            <div className="tx-plan-col">
              <TodaysPlan plan={plan} state={state} evidence={ready} trades={trades} live={Boolean(data?.asOf?.live)} onSizing={() => setSettingsOpen(true)} />
            </div>
            <div className="tx-plan-foot">
              <PlanRecord plan={plan} risk={risk} />
              {ready && <PlanEvidence evidence={ready} />}
              <p className="tx-plan-disclaimer">Planning aid, not advice. Orders go through your broker.</p>
            </div>
          </>
        ) : (
          <div className="tx-plan-col tx-plan-part">
            <JournalColumn trades={trades} error={tradesError} part={part} />
          </div>
        )}
      </div>
    </section>
  );
}

const STATE_PILL: Record<MarketState | "unknown", { tone: Tone; text: string }> = {
  up: { tone: "pos", text: "Uptrend" },
  down: { tone: "neg", text: "Downtrend" },
  unknown: { tone: "warn", text: "Trend unknown" },
};
const REGIME_TONE: Record<RegimeState, Tone> = { healthy: "pos", caution: "warn", "risk-off": "neg" };

/** The header's one line: the market gate as a pill and a bar, the regime badge, and the risk per trade. */
function MarketStrip({ state, data }: { state: MarketState | null; data: ScreenerResponse | null }) {
  const capital = usePrefs((prefs) => prefs.capital);
  const riskPct = usePrefs((prefs) => prefs.riskPct);
  const maxOpen = usePrefs((prefs) => prefs.maxOpen);
  const regime = data?.regime;
  const gap = gapPct(regime?.niftyClose, regime?.niftySma200);
  const pill = STATE_PILL[state ?? "unknown"];
  const values = regime?.niftyClose && regime.niftySma200 ? `NIFTY ${formatPrice(regime.niftyClose, 0)} vs its 200-day average ${formatPrice(regime.niftySma200, 0)}` : "NIFTY vs its 200-day average";
  return (
    <div className="tx-plan-strip" role="group" aria-label="Market">
      <Pill tone={pill.tone} dot title={`${values}. The plan uses only setups that held up in this market state over the last five years.`}>
        {pill.text}
      </Pill>
      {gap !== null && <DivergingBar className="tx-plan-gap" value={gap} max={Math.max(5, Math.abs(gap))} valueText={signedPct(gap)} label={`${values}: ${signedPct(gap)}`} />}
      {regime && (
        <Pill tone={REGIME_TONE[regime.state]} title={[`Market regime: ${regime.label}`, ...regime.reasons].join("\n")}>
          {regime.label}
        </Pill>
      )}
      <span className="tx-plan-risk" title={`${riskPct}% of ${rupees(capital)} capital, at most ${maxOpen} trades open`}>
        Risk <b>{rupees((capital * riskPct) / 100)}</b>
      </span>
      <InfoTip label="About the market">
        {values}. Above it is an uptrend, below a downtrend: the plan uses only setups that held up in that market state over the last five years. The regime badge adds breadth: a caution
        lowers long scores. Risk is what each trade loses at its stop ({riskPct}% of {rupees(capital)}).
      </InfoTip>
    </div>
  );
}

/** How fresh the plan's matches are, or what it is waiting for, as one pill. */
function Freshness({ data, evidence }: { data: ScreenerResponse | null; evidence: EvidenceResponse | null }) {
  if (evidence?.status === "computing") {
    const { done, total } = evidence.progress;
    return (
      <Pill tone="info" icon={<span className="tx-spinner tx-spinner-sm" aria-hidden="true" />} title="Testing every screen on the stored history">
        Testing{total ? ` ${Math.round((done / total) * 100)}%` : ""}
      </Pill>
    );
  }
  if (evidence?.status === "error")
    return (
      <Pill tone="neg" title={`Evidence unavailable: ${evidence.error}`}>
        No evidence
      </Pill>
    );
  if (!data)
    return (
      <Pill icon={<span className="tx-spinner tx-spinner-sm" aria-hidden="true" />} title="Loading the screener">
        Loading
      </Pill>
    );
  if (data.status === "syncing")
    return (
      <Pill tone="info" icon={<span className="tx-spinner tx-spinner-sm" aria-hidden="true" />} title="The screener is building its history">
        Building
      </Pill>
    );
  if (data.status === "error")
    return (
      <Pill tone="neg" title={data.error ?? "The screener has no data."}>
        No data
      </Pill>
    );
  if (!data.asOf) return null;
  if (data.asOf.stale)
    return (
      <Pill tone="warn" dot title="No live prices: matches use the last close">
        Last close
      </Pill>
    );
  if (data.asOf.live) {
    const at = new Date(data.asOf.computedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false });
    return (
      <Pill tone="pos" dot title={`Live prices, checked ${at}`}>
        Live {at}
      </Pill>
    );
  }
  return (
    <Pill dot title={`These matched at the close of ${day(data.asOf.eodDate)}. During the session they are re-checked on live prices: take what still matches at 3:15–3:25 PM.`}>
      Close {day(data.asOf.eodDate)}
    </Pill>
  );
}
