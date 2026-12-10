"use client";

import { useEffect, useState } from "react";
import type { EvidenceResponse, TradesResponse } from "@/contracts/api";
import type { Plan } from "@/core/plan/builder";
import type { MarketState } from "@/core/plan/evidence";
import { MAX_RISK_PCT, excludedScreens, lakhs, sizeHint } from "@/core/plan/explain";
import { isPlanPreview } from "@/core/plan/preview";
import { BTST_WINDOW } from "@/core/screener/btstAlerts";
import { SCREEN_MAP } from "@/core/screener/screens";
import { usePlanFeed } from "@/client/planFeed";
import { Button, Callout, EmptyState, Glyph, InfoTip, Pill, ProgressRing, Section } from "./kit";
import { updateScreener, useTerminal } from "./store";
import { usePrefs } from "./uiPrefs";
import { Icons } from "./icons";
import { IdeaCard } from "./PlanIdeaCard";
import { NotInPlan } from "./PlanNotInPlan";
import { clockLabel, rupees } from "./planFormat";

// Today's plan (the Plan tab's left column): the trades to take as idea cards
// (PlanIdeaCard), every no-plan state as an EmptyState, warnings as Callouts
// with their detail behind an ⓘ, and everything that matched but isn't in the
// plan in one "Not in the plan" disclosure (PlanNotInPlan).

type Ready = Extract<EvidenceResponse, { status: "ready" }>;

/** The time now, re-read every 30 s (the plan's wording changes at the close window). */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const BUY_WINDOW = "3:15–3:25 PM";

export function TodaysPlan({
  plan,
  state,
  evidence,
  trades,
  live,
  onSizing,
}: {
  plan: Plan | null;
  state: MarketState | null;
  evidence: Ready | null;
  trades: TradesResponse | null;
  live: boolean;
  /** Opens the sizing settings (capital, risk %). */
  onSizing: () => void;
}) {
  const universe = useTerminal((s) => s.screener.universe);
  const evidenceStatus = usePlanFeed((feed) => feed.evidence?.status);
  const now = useNow();
  const inSession = isPlanPreview(live, now);
  const preview = inSession && Boolean(plan && (plan.ideas.length || plan.unsized.length));
  const excluded = evidence && plan ? excludedScreens(evidence.table.screens, state, [...plan.eligible, ...plan.demoted.map((entry) => entry.screenId)]) : [];
  const btstEligible = Boolean(plan?.eligible.some((id) => SCREEN_MAP[id]?.group === "btst"));
  const total = plan ? plan.freeSlots + plan.openCount : 0;
  const sized = plan?.ideas.length ?? 0;
  const finalAt = clockLabel(BTST_WINDOW.from);

  return (
    <Section
      className="tx-plan-section tx-plan-today"
      variant="plain"
      title="Today's plan"
      info={
        <>
          The trades to take today, from screens with a tested edge in this market, sized to your risk per trade. Buy {BUY_WINDOW}; place orders in your broker&apos;s app.
          {plan && sized > 0 && sized < plan.freeSlots ? ` ${sized} idea${sized === 1 ? "" : "s"} for ${plan.freeSlots} free slots: leave the rest empty rather than take setups without an edge.` : ""}
        </>
      }
      meta={
        plan ? (
          <span className="tx-plan-slots">
            <ProgressRing value={plan.freeSlots} max={total} text={String(plan.freeSlots)} label={`${plan.freeSlots} of ${total} slots free`} tone={plan.freeSlots ? "accent" : "warn"} />
            of {total} slots free
          </span>
        ) : undefined
      }
      actions={
        <Pill icon={<Glyph.clock size={12} />} title="The setups were tested buying at the close: buy in the last ten minutes">
          Buy {BUY_WINDOW}
        </Pill>
      }
    >
      {state === "down" && (
        <Callout kind="warning" title="Downtrend market" className="tx-plan-callout">
          {plan && !plan.eligible.length ? "No long setup held up in it." : "Only setups that held up in it."}
          <InfoTip label="About the downtrend">NIFTY is below its 200-day average. In this market most long setups lost money over the last five years, so only the ones that held up in it are listed.</InfoTip>
        </Callout>
      )}
      {preview && (
        <Callout kind="info" title="Preview at live prices" className="tx-plan-callout">
          Final at {finalAt}: take what still matches.
          <InfoTip label="About the preview">
            These setups were tested on closing prices, so the plan is final at {finalAt}: take an idea only if it still matches then. A stock already up a lot today can fade by the close and drop out.
          </InfoTip>
        </Callout>
      )}
      {!evidence ? (
        evidenceStatus === "error" ? (
          <EmptyState kind="error" compact title="No evidence, no plan">
            It needs daily history from the Market Data Hub.
          </EmptyState>
        ) : (
          <EmptyState kind="loading" compact title="Testing the screens">
            About 10 seconds, the first time each day.
          </EmptyState>
        )
      ) : !plan ? (
        <EmptyState kind="loading" compact title="Waiting for matches" />
      ) : !plan.eligible.length ? (
        <EmptyState compact icon={<Glyph.moon size={22} />} title="Not trading today">
          No setup passed the test in this market.
        </EmptyState>
      ) : plan.freeSlots === 0 ? (
        <EmptyState compact icon={<Glyph.check size={22} />} title="All slots in use">
          New ideas appear when a trade closes.
        </EmptyState>
      ) : !plan.ideas.length && !plan.unsized.length && plan.correlated.length > 0 ? (
        <EmptyState compact title="Cluster at its risk budget">
          Every match moves with what you hold.
        </EmptyState>
      ) : !plan.ideas.length && !plan.unsized.length ? (
        <EmptyState compact title="No matches right now">
          The screener re-checks during the session.
          <InfoTip label="Setups in play">
            Setups that work in this market: {plan.eligible.map((id) => SCREEN_MAP[id]?.name).join(", ")}.
            {inSession && btstEligible ? ` The BTST setups judge the day's close, so most of their matches appear only in the last hour: the plan is final at ${finalAt}.` : ""}
          </InfoTip>
        </EmptyState>
      ) : !plan.ideas.length ? (
        <TooBig plan={plan} onSizing={onSizing} />
      ) : (
        <ol className="tx-plan-ideas" aria-label="Ideas to take">
          {plan.ideas.map((idea, i) => (
            <IdeaCard key={idea.symbol} idea={idea} rank={i + 1} evidence={evidence} trades={trades} />
          ))}
        </ol>
      )}
      {plan && evidence && <NotInPlan plan={plan} excluded={excluded} evidence={evidence} trades={trades} />}
      {universe !== "fno" && plan && (
        <Callout
          kind="warning"
          title="Explore isn't on F&O"
          className="tx-plan-callout"
          action={
            <Button size="sm" onClick={() => updateScreener({ universe: "fno" })}>
              Use the F&amp;O list
            </Button>
          }
        >
          Stocks without futures are left out.
        </Callout>
      )}
    </Section>
  );
}

/** Every match is too big for the risk per trade: what would fit the closest one, and a way to the sizing settings. */
function TooBig({ plan, onSizing }: { plan: Plan; onSizing: () => void }) {
  const capital = usePrefs((prefs) => prefs.capital);
  const riskPct = usePrefs((prefs) => prefs.riskPct);
  const maxOpen = usePrefs((prefs) => prefs.maxOpen);
  const maxLeverage = usePrefs((prefs) => prefs.maxLeverage);
  const hint = sizeHint(plan, { capital, riskPct, maxOpen, maxLeverage });
  const count = plan.unsized.length;
  const leverageBound = Boolean(hint && hint.lotNotional + plan.openNotional > capital * maxLeverage);
  return (
    <EmptyState
      compact
      className="tx-plan-toobig"
      icon={<Glyph.warning size={22} />}
      title="Too big for your risk"
      action={
        <Button size="sm" icon={<Icons.gear size={14} />} onClick={onSizing}>
          Sizing settings
        </Button>
      }
    >
      {hint ? (
        <>
          Closest: one lot of <b>{hint.symbol}</b> risks <b>{rupees(hint.oneLotRisk)}</b> — needs ≥ <b>{lakhs(hint.capital)}</b> capital at {riskPct}% risk
          {hint.riskPct !== null ? <>, or {hint.riskPct}% risk</> : ""}.
        </>
      ) : (
        <>No match fits a {rupees(plan.riskBudget)} risk.</>
      )}
      <InfoTip label="Why no idea fits">
        None of today&apos;s {count} match{count === 1 ? "" : "es"} fits a {rupees(plan.riskBudget)} risk per trade ({riskPct}% of {lakhs(capital)}): one futures lot of {count === 1 ? "it" : "each"} loses more
        than that at its stop{plan.unsized.some((idea) => idea.size.status === "no-room") ? ", or doesn't fit under the leverage cap" : ""}.
        {hint && ` One lot of ${hint.symbol} is ${hint.lot} shares, ${lakhs(hint.lotNotional)}.`}
        {hint && hint.riskPct === null ? (leverageBound ? ` One lot is more than your ${maxLeverage}× leverage cap allows on ${lakhs(capital)}.` : ` On ${lakhs(capital)} it would take over ${MAX_RISK_PCT}% risk.`) : ""} Leave the
        slots empty, or change your sizing if that really is your size.
      </InfoTip>
    </EmptyState>
  );
}
