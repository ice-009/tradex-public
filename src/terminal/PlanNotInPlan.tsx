"use client";

import type { ReactNode } from "react";
import type { EvidenceResponse, TradesResponse } from "@/contracts/api";
import type { Plan, PlanIdea } from "@/core/plan/builder";
import { MIN_T, MIN_TRADES, signedR } from "@/core/plan/evidence";
import { EXCLUSION_ORDER, type Exclusion, type ExclusionReason } from "@/core/plan/explain";
import { SCREEN_MAP } from "@/core/screener/screens";
import { Button, Disclosure, InfoTip, Pill } from "./kit";
import { openIdea } from "./ideaActions";
import { IdeaCard } from "./PlanIdeaCard";
import { monthYear, rupees } from "./planFormat";

// "Not in the plan": everything that matched today but isn't a trade to take,
// in one disclosure under the ideas (closed while the plan has ideas): more
// matches once the slots are full, ideas too big for the risk per trade, plans
// the live price has left behind, ideas set aside by correlation sizing,
// setups demoted by their live record, setups the evidence rule leaves out in
// this market, and stocks skipped (F&O ban, already held, no lot size).
// The summary counts each group, so a glance says what's there.

type Ready = Extract<EvidenceResponse, { status: "ready" }>;

const RULE_TEXT = `A setup joins the plan only while, in this market state, it has at least ${MIN_TRADES} tested trades, made money in both the first 60% and the last 40% of them, and has a t-stat over ${MIN_T}.`;

const EXCLUSION_LABEL: Record<ExclusionReason, string> = {
  "lost-lately": "Lost lately",
  noisy: "Too uneven",
  "lost-early": "Lost early",
  few: "Too few trades",
  "one-state": "Market unknown",
  lost: "Lost money",
};

const EXCLUSION_TEXT: Record<ExclusionReason, string> = {
  "lost-lately": "Made money, then lost it in their last 40% of signals. They come back once their recent trades recover.",
  noisy: `Made money, but too unevenly to trust (t-stat not over ${MIN_T}).`,
  "lost-early": "Lost money in their first 60% of signals (they must make money in both parts).",
  few: `Too few signals in this market to judge (under ${MIN_TRADES}).`,
  "one-state": "Work in one market state only, and the state is unknown.",
  lost: "Lost money over the test.",
};

function exclusionShort(entry: Exclusion): string {
  switch (entry.reason) {
    case "lost-lately":
      return `${entry.name} ${signedR(entry.last)}${entry.splitDate ? ` since ${monthYear(entry.splitDate)}` : ""}`;
    case "noisy":
      return `${entry.name} t ${entry.t === null ? "—" : entry.t.toFixed(1)}`;
    case "lost-early":
      return `${entry.name} ${signedR(entry.first)}`;
    case "few":
      return `${entry.name} (${entry.n})`;
    case "lost":
      return `${entry.name} ${signedR(entry.mean)}`;
    default:
      return entry.name;
  }
}

const exclusionTitle = (entry: Exclusion) =>
  `${entry.n} trades · mean ${signedR(entry.mean)} · first 60% ${signedR(entry.first)} · last 40% ${signedR(entry.last)}${entry.splitDate ? ` (from ${monthYear(entry.splitDate)})` : ""} · last 12 months ${signedR(entry.recent)} · t ${entry.t === null ? "—" : entry.t.toFixed(1)}`;

export function NotInPlan({ plan, excluded, evidence, trades }: { plan: Plan; excluded: Exclusion[]; evidence: Ready; trades: TradesResponse | null }) {
  const skipped = plan.skipped.banned.length + plan.skipped.held.length + plan.skipped.noLot.length;
  const counts: Array<[number, string]> = [
    [plan.more.length, "slots full"],
    [plan.unsized.length, "too big"],
    [plan.invalid.length, "not valid"],
    [plan.correlated.length, "correlated"],
    [plan.demoted.length, "demoted"],
    [excluded.length, "left out"],
    [skipped, "skipped"],
  ];
  if (!counts.some(([n]) => n > 0)) return null;
  const groups = EXCLUSION_ORDER.map((reason) => [reason, excluded.filter((entry) => entry.reason === reason)] as const).filter(([, list]) => list.length > 0);
  return (
    <Disclosure
      className="tx-plan-notin"
      defaultOpen={!plan.ideas.length}
      summary={
        <span className="tx-plan-notin-summary">
          Not in the plan
          {counts
            .filter(([n]) => n > 0)
            .map(([n, label]) => (
              <Pill key={label}>
                {n} {label}
              </Pill>
            ))}
        </span>
      }
    >
      <div className="tx-plan-groups">
        {plan.more.length > 0 && (
          <Group label="Slots full" info="Sizeable matches left over once the slots were full, ranked after the plan's ideas.">
            <ol className="tx-plan-more-ideas" aria-label="More matches">
              {plan.more.map((idea, i) => (
                <IdeaCard key={idea.symbol} idea={idea} rank={plan.ideas.length + i + 1} evidence={evidence} trades={trades} />
              ))}
            </ol>
          </Group>
        )}
        {plan.unsized.length > 0 && (
          <Group label={`Too big for ${rupees(plan.riskBudget)}`} info="One lot loses more than your risk per trade at its stop (or your open trades already use the leverage cap). Shown so you know they matched; the plan doesn't size them.">
            <Chips ideas={plan.unsized} sub={(idea) => (idea.size.status === "too-big" ? `${rupees(idea.size.oneLotRisk)}/lot` : "no room")} title={(idea) => (idea.size.status === "too-big" ? `One lot (${idea.size.lot}) loses ${rupees(idea.size.oneLotRisk)} at the stop` : "No room under the leverage cap")} />
          </Group>
        )}
        {plan.invalid.length > 0 && (
          <Group label="Not valid now" info="Their plan was made at the last screener scan and no longer holds at the live price. They come back if the next scan makes a fresh plan.">
            <Chips ideas={plan.invalid} sub={(idea) => (idea.status.kind !== "ok" ? idea.status.label : "")} title={(idea) => (idea.status.kind !== "ok" ? idea.status.detail : "")} />
          </Group>
        )}
        {plan.correlated.length > 0 && (
          <Group label="Skipped, correlated" info="Correlation-aware sizing (plan settings): these move with your open trades or the ideas above them, and their cluster already carries its correlated-risk budget. They don't take a slot.">
            <Chips ideas={plan.correlated} sub={(idea) => `ρ ${idea.correlation?.peers[0]?.rho.toFixed(2)} ${idea.correlation?.peers[0]?.symbol ?? ""}`} title={(idea) => idea.correlation?.text ?? ""} />
          </Group>
        )}
        {plan.demoted.length > 0 && (
          <Group label="Demoted by live record" info="They pass the 5-year test, but their sealed ideas since have fallen short of it. Their ideas are held back, still sealed and graded.">
            <ul className="tx-plan-reasons tx-plan-demoted">
              {plan.demoted.map((entry) => {
                const held = plan.heldBack.filter((idea) => idea.screenId === entry.screenId);
                return (
                  <li key={entry.screenId}>
                    <Pill tone="neg">{SCREEN_MAP[entry.screenId]?.name ?? entry.screenId}</Pill>
                    <span>{entry.reason}</span>
                    {held.length > 0 && <span className="tx-plan-quiet">Held back: {held.map((idea) => idea.symbol).join(", ")}</span>}
                  </li>
                );
              })}
            </ul>
          </Group>
        )}
        {excluded.length > 0 && (
          <Group label={`Left out in this market (${excluded.length})`} info={RULE_TEXT}>
            <ul className="tx-plan-reasons tx-plan-leftout">
              {groups.map(([reason, list]) => (
                <li key={reason}>
                  <Pill tone={reason === "lost-lately" ? "warn" : "neutral"} title={EXCLUSION_TEXT[reason]}>
                    {EXCLUSION_LABEL[reason]}
                  </Pill>
                  <span>
                    {list.map((entry, i) => (
                      <span key={entry.id} title={exclusionTitle(entry)}>
                        {i ? ", " : ""}
                        {exclusionShort(entry)}
                      </span>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </Group>
        )}
        {skipped > 0 && (
          <Group label="Skipped">
            <ul className="tx-plan-reasons">
              {plan.skipped.banned.length > 0 && (
                <li>
                  <Pill tone="neg">F&amp;O ban</Pill>
                  <span>{plan.skipped.banned.join(", ")}</span>
                </li>
              )}
              {plan.skipped.held.length > 0 && (
                <li>
                  <Pill>Already held</Pill>
                  <span>{plan.skipped.held.join(", ")}</span>
                </li>
              )}
              {plan.skipped.noLot.length > 0 && (
                <li>
                  <Pill>No lot size</Pill>
                  <span>
                    {plan.skipped.noLot.slice(0, 8).join(", ")}
                    {plan.skipped.noLot.length > 8 ? ` +${plan.skipped.noLot.length - 8} more` : ""}
                  </span>
                </li>
              )}
            </ul>
          </Group>
        )}
      </div>
    </Disclosure>
  );
}

function Group({ label, info, children }: { label: string; info?: string; children: ReactNode }) {
  return (
    <div className="tx-plan-group">
      <span className="tx-plan-group-label">
        {label}
        {info && <InfoTip label={`About ${label.toLowerCase()}`}>{info}</InfoTip>}
      </span>
      {children}
    </div>
  );
}

/** One small button per idea (opens its chart), with a quiet reason. */
function Chips({ ideas, sub, title }: { ideas: PlanIdea[]; sub: (idea: PlanIdea) => string; title: (idea: PlanIdea) => string }) {
  return (
    <div className="tx-plan-chips">
      {ideas.map((idea) => (
        <Button key={idea.symbol} size="sm" variant="ghost" className="tx-plan-chip" onClick={() => openIdea(idea.symbol, idea.screenId)} title={`${SCREEN_MAP[idea.screenId]?.name} · ${idea.entry.text}\n${title(idea)}`}>
          {idea.symbol}
          <span className="tx-plan-chip-sub">{sub(idea)}</span>
        </Button>
      ))}
    </div>
  );
}
