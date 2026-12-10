"use client";

import { useMemo, useState } from "react";
import "./ledger.css";
import type { PlanLedgerResponse, PlanLedgerVerifyResponse } from "@/contracts/api";
import { formatPrice } from "@/core/format";
import { istParts } from "@/core/market/session";
import { exitShort } from "@/core/plan/instructions";
import { compareToSeal, type LedgerRecord, type SealDrift, type SealKind } from "@/core/plan/seal";
import { SEAL_WINDOWS } from "@/core/plan/sealSchedule";
import { shortHash } from "@/core/repro/stamp";
import { SCREEN_MAP } from "@/core/screener/screens";
import { useLedgerFeed } from "@/client/ledgerFeed";
import { useTimeMachine } from "@/client/timeMachine";
import { useTerminal } from "./store";
import { useLiveRanking } from "./usePlan";
import { Button, Callout, DataTable, Disclosure, EmptyState, Glyph, InfoTip, Pill, Section, cx } from "./kit";

// The sealed plan (#33) in the Plan tab: today's plan as the server sealed it
// at 3:15 PM (and on the evening's final bars), how the live plan has moved
// since, and the ledger of past days with each seal's hash and a "Verify"
// button that checks the whole chain on the server. The rules are in
// src/core/plan/seal.ts; this file only shows them. On the UI kit (#147): the
// last 30 days as a chain of links, Verify and Export as secondary actions,
// the day-by-day table behind a disclosure.

const time = (at: number) => new Date(at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
const dayLabel = (day: number) => new Date(day).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const windowLabel = (minutes: number) => `${Math.floor(minutes / 60) - 12}:${String(minutes % 60).padStart(2, "0")} PM`;
const screenName = (id: string) => SCREEN_MAP[id]?.name ?? id;
const EMPTY: string[] = [];

export function PlanLedger() {
  const pastDay = useTimeMachine((state) => state.info?.label ?? state.asOf);
  // Its own line (not LiveOnlyNote): the journal column already shows that one in the Time Machine.
  if (pastDay)
    return (
      <Section className="tx-plan-section tx-ledger" title="Sealed plan">
        <EmptyState inline className="tx-ledger-past" icon={<Glyph.clock size={14} />} title="Live record only">
          Not shown as of {pastDay}.
        </EmptyState>
      </Section>
    );
  return <LedgerSection />;
}

function LedgerSection() {
  const { ledger, error, verification, verifying, verify } = useLedgerFeed();
  const ready = ledger?.status === "ready" ? ledger : null;
  const today = ready ? ready.entries.filter((record) => record.day === ready.today) : [];
  const close = today.find((record) => record.kind === "close") ?? null;
  const final = today.find((record) => record.kind === "final") ?? null;
  const verified = verification?.status === "ready" ? (verification.verification.ok && verification.anchors.ok ? "ok" : "bad") : null;
  return (
    <Section
      className="tx-plan-section tx-ledger"
      title="Sealed plan"
      info={`A tamper-evident record: the server seals today's plan at ${windowLabel(SEAL_WINDOWS.close.from)} (and again on the evening's final bars), each seal hashed and linked to the one before. Verify checks the whole chain on the server; Export downloads every seal as JSON, and \`npm run ledger -- verify --file <it>\` checks it anywhere.`}
      meta={
        ready?.head ? (
          <span title={`Newest seal #${ready.head.seq}: ${ready.head.hash}`}>
            {ready.total} seal{ready.total === 1 ? "" : "s"} · <code>{shortHash(ready.head.hash)}</code>
          </span>
        ) : undefined
      }
      actions={
        ready ? (
          <>
            <Button size="sm" icon={<Glyph.check size={14} />} onClick={verify} busy={verifying} disabled={!ready.total} title="Check every seal's hash and link on the server, from the first to the newest">
              Verify the chain
            </Button>
            <a className="tx-btn tx-btn-ghost tx-btn-sm" href="/api/plan/ledger?from=2000-01-01" download="tradex-plan-ledger.json" title="Every seal as JSON: `npm run ledger -- verify --file <it>` checks it anywhere">
              Export
            </a>
          </>
        ) : undefined
      }
    >
      {!ledger ? (
        error ? (
          <EmptyState inline kind="error" title="Couldn't read the ledger">
            {error}
          </EmptyState>
        ) : (
          <EmptyState inline kind="loading" title="Reading the ledger" />
        )
      ) : ledger.status !== "ready" ? (
        <EmptyState inline kind="error" title="No ledger">
          {ledger.error}
        </EmptyState>
      ) : (
        <div className="tx-stack">
          <Chain ledger={ledger} verified={verified} />
          <TodaySeal ledger={ledger} close={close} final={final} />
          {verification && <VerifyResult result={verification} />}
          {ledger.entries.length > 0 && (
            <Disclosure summary={`Ledger · ${ledger.entries.length} seal${ledger.entries.length === 1 ? "" : "s"}, 30 days`}>
              <LedgerTable ledger={ledger} />
            </Disclosure>
          )}
        </div>
      )}
    </Section>
  );
}

/** The last 30 days of seals as a chain of links, oldest first: a filled link per day sealed, a ring when it also has a final seal. */
function Chain({ ledger, verified }: { ledger: Extract<PlanLedgerResponse, { status: "ready" }>; verified: "ok" | "bad" | null }) {
  const days = useMemo(() => {
    const byDay = new Map<number, Partial<Record<SealKind, LedgerRecord>>>();
    for (const record of ledger.entries) byDay.set(record.day, { ...byDay.get(record.day), [record.kind]: record });
    return [...byDay].sort((a, b) => a[0] - b[0]);
  }, [ledger.entries]);
  if (!days.length) return null;
  return (
    <ol className={cx("tx-ledger-chain", verified && `is-${verified}`)} aria-label={`Seal chain: ${days.length} day${days.length === 1 ? "" : "s"}${verified === "ok" ? ", verified" : verified === "bad" ? ", broken" : ""}`}>
      {days.map(([day, seals]) => {
        const shown = seals.final ?? seals.close!;
        return (
          <li
            key={day}
            className={cx(seals.close && "has-close", seals.final && "has-final")}
            title={`${dayLabel(day)} · ${[seals.close && `sealed ${shortHash(seals.close.hash)}`, seals.final && `final ${shortHash(seals.final.hash)}`].filter(Boolean).join(" · ")} · ${shown.plan.ideas.length} idea${shown.plan.ideas.length === 1 ? "" : "s"}`}
          >
            <span>{shown.plan.ideas.length}</span>
          </li>
        );
      })}
    </ol>
  );
}

function TodaySeal({ ledger, close, final }: { ledger: Extract<PlanLedgerResponse, { status: "ready" }>; close: LedgerRecord | null; final: LedgerRecord | null }) {
  const { job } = ledger;
  const { minutes } = istParts();
  const attempt = job.recent.find((item) => item.day === ledger.today && item.kind === "close" && item.outcome !== "sealed");
  if (!close) {
    let title = "No seal today";
    let text: string;
    if (!job.enabled) text = job.reason ?? "Sealing is off.";
    else if (attempt) {
      title = "Not sealed today";
      text = attempt.reason ?? "";
    } else if (job.nextCloseAt && istParts(job.nextCloseAt).day === ledger.today) {
      title = `Sealed at ${time(job.nextCloseAt)}`;
      text = "Then the live plan is compared with it.";
    } else if (minutes >= SEAL_WINDOWS.close.to) text = job.nextCloseAt ? `Next ${dayLabel(istParts(job.nextCloseAt).day)} ${time(job.nextCloseAt)}.` : "";
    else text = `Not a trading day${job.calendar ? "" : " (weekends only: no hub calendar)"}${job.nextCloseAt ? `; next ${dayLabel(istParts(job.nextCloseAt).day)} ${time(job.nextCloseAt)}` : ""}.`;
    return (
      <EmptyState inline icon={<Glyph.clock size={14} />} title={title}>
        {text}
      </EmptyState>
    );
  }
  return (
    <div className="tx-ledger-today">
      <SealLine record={close} />
      <Drift record={final ?? close} />
      {final && <SealLine record={final} />}
    </div>
  );
}

const KIND_LABEL: Record<SealKind, string> = { close: "Sealed", final: "Final" };

function SealLine({ record }: { record: LedgerRecord }) {
  const ideas = record.plan.ideas;
  return (
    <p className="tx-ledger-line" title={`#${record.seq} · ${record.hash}\nPrevious: ${record.prevHash}\nInputs: ${record.stamp.hash}`}>
      <Pill tone="accent" icon={<Glyph.check size={11} />}>
        {KIND_LABEL[record.kind]} {time(record.sealedAt)}
      </Pill>
      <code>{shortHash(record.hash)}</code>
      {ideas.length ? (
        <span>
          {ideas.slice(0, 8).map((idea) => idea.symbol).join(" · ")}
          {ideas.length > 8 ? ` +${ideas.length - 8}` : ""}
        </span>
      ) : (
        <span className="tx-plan-quiet">No ideas</span>
      )}
      {record.plan.reference.take.length > 0 && <span className="tx-plan-quiet" title="The default book's takes">book {record.plan.reference.take.map((take) => take.symbol).join(", ")}</span>}
    </p>
  );
}

/** The live plan against the newest seal of today. */
function Drift({ record }: { record: LedgerRecord }) {
  const universe = useTerminal((state) => state.screener.universe);
  const watch = useMemo(() => (record ? record.plan.ideas.map((idea) => idea.symbol) : EMPTY), [record]);
  const live = useLiveRanking(watch);
  const drift: SealDrift | null = useMemo(() => (live ? compareToSeal(record.plan, live) : null), [record, live]);
  if (universe !== "fno") return <p className="tx-ledger-drift tx-plan-quiet">Switch Explore to F&amp;O to compare with the seal.</p>;
  if (!drift) return null;
  if (drift.same)
    return (
      <p className="tx-ledger-drift">
        <Pill tone="pos">Live = sealed</Pill>
      </p>
    );
  return (
    <p className="tx-ledger-drift" title="The live plan since the seal. The seal is what counts for the record.">
      <span className="tx-plan-quiet">Live since</span>
      {drift.stateChanged && <Pill tone="warn">market {live?.state ?? "unknown"}</Pill>}
      {drift.added.map((item) => (
        <Pill key={`+${item.symbol}`} tone="pos" title={`${item.symbol} (${screenName(item.screenId)})`}>
          +{item.symbol}
        </Pill>
      ))}
      {drift.dropped.map((item) => (
        <Pill key={`-${item.symbol}`} tone="neg" title={`${item.symbol}: ${item.why}`}>
          −{item.symbol}
        </Pill>
      ))}
      {drift.changed.map((item) => (
        <Pill key={`~${item.symbol}`} title={item.what}>
          {item.symbol} {item.what}
        </Pill>
      ))}
    </p>
  );
}

function VerifyResult({ result }: { result: PlanLedgerVerifyResponse }) {
  if (result.status !== "ready")
    return (
      <Callout kind="danger" className="tx-ledger-verify" title="Couldn't verify" role="status">
        {result.error}
      </Callout>
    );
  const { verification, anchors, gaps } = result;
  const ok = verification.ok && anchors.ok;
  const gapText =
    gaps.close.length > 0 || gaps.final.length > 0
      ? `Trading days with no seal${gaps.calendar ? "" : " (weekends only; no calendar)"}: ${gaps.close.length ? `close ${gaps.close.slice(-6).map(dayLabel).join(", ")}${gaps.close.length > 6 ? ` and ${gaps.close.length - 6} more` : ""}` : ""}${gaps.close.length && gaps.final.length ? "; " : ""}${gaps.final.length ? `final ${gaps.final.slice(-6).map(dayLabel).join(", ")}${gaps.final.length > 6 ? ` and ${gaps.final.length - 6} more` : ""}` : ""}. A missing day is a gap, never a removed seal (that breaks the chain).`
      : null;
  return (
    <Callout
      kind={ok ? "info" : "danger"}
      role="status"
      className={cx("tx-ledger-verify", ok ? "is-ok" : "is-bad")}
      title={
        verification.ok
          ? `✓ All ${verification.count} seal${verification.count === 1 ? "" : "s"} verify end to end${verification.head ? ` (newest #${verification.head.seq} ${shortHash(verification.head.hash)})` : ""}.`
          : `✗ The chain breaks at #${verification.firstBad}: ${verification.problems.length} problem${verification.problems.length === 1 ? "" : "s"}.`
      }
    >
      {!verification.ok && verification.problems.slice(0, 8).map((problem) => <span key={`${problem.index}-${problem.kind}`} className="tx-plan-tip-line">{problem.message}</span>)}
      {anchors.checked > 0 && <span>{anchors.ok ? `${anchors.checked} published hash${anchors.checked === 1 ? "" : "es"} match.` : anchors.problems.slice(0, 3).join(" ")}</span>}
      {gapText && <InfoTip label="Days with no seal">{gapText}</InfoTip>}
    </Callout>
  );
}

function LedgerTable({ ledger }: { ledger: Extract<PlanLedgerResponse, { status: "ready" }> }) {
  const [openDay, setOpenDay] = useState<number | null>(null);
  const days = useMemo(() => {
    const byDay = new Map<number, Partial<Record<SealKind, LedgerRecord>>>();
    for (const record of ledger.entries) byDay.set(record.day, { ...byDay.get(record.day), [record.kind]: record });
    return [...byDay].sort((a, b) => b[0] - a[0]);
  }, [ledger.entries]);
  if (!days.length) return <EmptyState inline title="No seals in 30 days" />;
  return (
    <DataTable dense caption="Seals by day" className="tx-ledger-table">
      <thead>
        <tr>
          <th>Day</th>
          <th>Sealed {windowLabel(SEAL_WINDOWS.close.from)}</th>
          <th>Final</th>
        </tr>
      </thead>
      <tbody>
        {days.map(([day, seals]) => (
          <DayRows key={day} day={day} seals={seals} open={openDay === day} onToggle={() => setOpenDay(openDay === day ? null : day)} />
        ))}
      </tbody>
    </DataTable>
  );
}

function DayRows({ day, seals, open, onToggle }: { day: number; seals: Partial<Record<SealKind, LedgerRecord>>; open: boolean; onToggle: () => void }) {
  const shown = seals.final ?? seals.close!;
  const cell = (record: LedgerRecord | undefined) =>
    record ? (
      <span title={`#${record.seq} ${record.hash}`}>
        <code>{shortHash(record.hash)}</code> · {record.plan.ideas.length} idea{record.plan.ideas.length === 1 ? "" : "s"}
      </span>
    ) : (
      <span className="tx-plan-quiet">—</span>
    );
  return (
    <>
      <tr className={cx("tx-ledger-row is-clickable", open && "is-active")} tabIndex={0} aria-expanded={open} onClick={onToggle} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onToggle(); } }}>
        <td>{dayLabel(day)}</td>
        <td>{cell(seals.close)}</td>
        <td>{cell(seals.final)}</td>
      </tr>
      {open && (
        <tr>
          <td colSpan={3} className="is-wrap">
            {shown.plan.ideas.length ? (
              <ol className="tx-ledger-ideas">
                {shown.plan.ideas.map((idea) => (
                  <li key={idea.symbol}>
                    <b>{idea.symbol}</b> <span className="tx-plan-quiet">{screenName(idea.screenId)}</span> · {idea.entry.kind === "buy-stop" ? "buy-stop" : "buy"} {formatPrice(idea.entry.price)} · stop {formatPrice(idea.stop)} · {exitShort(idea.exitRule, idea, idea.holdSessions)} ·{" "}
                    {idea.expectedR >= 0 ? "+" : ""}
                    {idea.expectedR.toFixed(2)}R
                  </li>
                ))}
              </ol>
            ) : (
              <span className="tx-plan-quiet">No ideas that day.</span>
            )}
            <div className="tx-plan-quiet tx-ledger-stamp">
              {shown.kind === "final" ? "Final" : "Close"} seal #{shown.seq}: {shown.hash} · inputs {shortHash(shown.stamp.hash)} (commit {shown.stamp.code.commit.slice(0, 7)}) · market {shown.plan.state ?? "unknown"}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
