"use client";

import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { Fragment, useCallback, useEffect, useState, type ReactNode } from "react";
import type { DataQualityFinding, DatasetHealth, FreshnessState, HealthReport, JobHealth } from "@/contracts/api";
import { api } from "@/client/api";
import { groupFindings } from "@/core/quality/findings";
import { HUB_DOCS_URL } from "./MarketDataDialog";
import { Button, DataTable, EmptyState, Glyph, Pill, ProgressRing, Section, Stat, StatRow, cx, type Tone } from "./kit";
import { PageBar } from "./PageBar";

// /health: answers "why is this number old?" — the hub connection, how fresh
// each dataset is (the hub's and Tradex's own copies), the broker budget, every
// socket between the broker and this browser, background jobs and the
// server's recent warnings and errors, and the hub's data-quality findings.
// Read-only; refreshes every 15 s. On the kit (#146): the terminal's page bar,
// Sections, Stats, rings for the budget and DataTables; long explanations
// behind ⓘ.

const EVERY_MS = 15_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const IST_MS = 5.5 * 60 * 60 * 1000;

const thousands = (value: number) => value.toLocaleString("en-IN");
const day = (iso: string) => {
  const [year, month, date] = iso.slice(0, 10).split("-").map(Number);
  return year && month && date ? `${date} ${MONTHS[month - 1]} ${year}` : iso;
};
/** "14:05" IST, with the date when it isn't the same IST day as `now`. */
function clock(at: number, now: number) {
  const ist = new Date(at + IST_MS);
  const time = `${String(ist.getUTCHours()).padStart(2, "0")}:${String(ist.getUTCMinutes()).padStart(2, "0")}`;
  const sameDay = new Date(now + IST_MS).toISOString().slice(0, 10) === ist.toISOString().slice(0, 10);
  return sameDay ? time : `${ist.getUTCDate()} ${MONTHS[ist.getUTCMonth()]} ${time}`;
}
function span(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 120) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 36 ? `${hours} h` : `${Math.round(hours / 24)} days`;
}
const ago = (at: number | null | undefined, now: number) => (at ? `${span(now - at)} ago` : "—");
const yesNo = (value: boolean | null, yes: string, no: string) => (value === null ? "—" : value ? yes : no);

const VERDICT: Record<HealthReport["verdict"], { text: string; tone: Tone }> = {
  ok: { text: "Everything is current", tone: "pos" },
  degraded: { text: "Something is stale or failing", tone: "warn" },
  down: { text: "No market data", tone: "neg" },
};
const STATE_LABEL: Record<FreshnessState, string> = { ok: "Fresh", waiting: "Waiting", late: "Late", stale: "Stale", error: "Refresh failed", missing: "Missing", info: "—" };
const STATE_TONE: Record<FreshnessState, Tone> = { ok: "pos", waiting: "info", late: "warn", stale: "neg", error: "warn", missing: "neg", info: "neutral" };
const JOB_TONE: Record<string, Tone> = { running: "pos", queued: "info", paused: "warn", failed: "neg", done: "neutral", idle: "neutral", cancelled: "neutral" };

export function HealthPage() {
  const { status: session } = useSession();
  const router = useRouter();
  const [report, setReport] = useState<HealthReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (session === "unauthenticated") router.push("/auth/signin");
  }, [router, session]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setReport(await api.health());
      setError(null);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (session !== "authenticated") return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    const tick = async () => {
      await load();
      if (!cancelled) timer = setTimeout(tick, EVERY_MS);
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [load, session]);

  if (session !== "authenticated") {
    return (
      <div className="tx-boot">
        <span className="tx-spinner" />
      </div>
    );
  }

  const now = report?.checkedAt ?? 0;
  return (
    <main className="tx-page">
      <PageBar
        title="Health"
        status={report ? <Pill tone={VERDICT[report.verdict].tone} dot>{VERDICT[report.verdict].text}</Pill> : null}
        meta={report ? <span title={`Refreshes every ${EVERY_MS / 1000} s`}>Checked {clock(report.checkedAt, report.checkedAt)} IST</span> : null}
        actions={
          <Button size="sm" icon={<Glyph.refresh size={14} />} busy={loading} onClick={() => void load()}>
            Check now
          </Button>
        }
      />
      <div className="tx-page-body">
        {error && (
          <p className="tx-page-error" role="alert">
            Couldn&apos;t read the server&apos;s health: {error}
          </p>
        )}
        {!report ? (
          !error && <EmptyState kind="loading" title="Checking" />
        ) : (
          <>
            <Issues report={report} />
            <HubCard report={report} now={now} />
            <BudgetCard report={report} now={now} />
            <LiveCard report={report} now={now} />
            <Datasets datasets={report.datasets} now={now} />
            <Quality report={report} now={now} />
            <Jobs jobs={report.jobs} now={now} />
            <ServerCard report={report} now={now} />
            <Errors report={report} now={now} />
          </>
        )}
      </div>
    </main>
  );
}

const toneOfClass = (tone?: string): Tone | undefined => (tone === "is-ok" ? "pos" : tone === "is-bad" ? "neg" : tone === "is-warn" ? "warn" : undefined);

function Facts({ rows }: { rows: Array<[string, ReactNode, string?]> }) {
  return (
    <StatRow>
      {rows.map(([name, value, tone]) => (
        <Stat key={name} label={name} value={value} size="sm" tone={toneOfClass(tone)} />
      ))}
    </StatRow>
  );
}

function Issues({ report }: { report: HealthReport }) {
  return (
    <Section title="Why might a number be old?">
      {report.issues.length === 0 ? (
        <EmptyState compact icon={<Glyph.check size={20} />} title="Nothing is stale">
          Every dataset is current and prices are flowing.
        </EmptyState>
      ) : (
        <ul className="tx-page-issues">
          {report.issues.map((issue) => (
            <li key={issue.text}>
              <span className={cx("tx-page-dot", issue.severity === "problem" ? "tone-neg" : issue.severity === "warning" ? "tone-warn" : undefined)} aria-hidden="true" />
              <span>{issue.text}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function HubCard({ report, now }: { report: HealthReport; now: number }) {
  const { hub, broker } = report;
  if (!hub.configured) {
    return (
      <Section title="Market Data Hub" className="is-third">
        <EmptyState
          compact
          kind="error"
          title="No hub configured"
          action={
            <a className="tx-btn tx-btn-sm" href={HUB_DOCS_URL} target="_blank" rel="noreferrer">
              How to run one
            </a>
          }
        >
          Set <code>HUB_URL</code> and <code>HUB_KEY</code> in <code>.env</code>, then restart.
        </EmptyState>
      </Section>
    );
  }
  return (
    <Section
      title="Market Data Hub"
      className="is-third"
      info={
        <>
          {hub.url}
          {hub.keyName ? ` · key “${hub.keyName}”` : ""}
          {hub.scopes.length ? ` (${hub.scopes.join(", ")})` : ""}
          {broker.lastLoginAt ? ` · broker login ${clock(broker.lastLoginAt, now)}` : ""}
        </>
      }
    >
      <Facts
        rows={[
          ["Connection", hub.reachable ? "Reachable" : "Unreachable", hub.reachable ? "is-ok" : "is-bad"],
          ["Hub health", hub.healthy === null ? "—" : hub.healthy ? "Healthy" : `${hub.problems.length} problem${hub.problems.length === 1 ? "" : "s"}`, hub.healthy === false ? "is-bad" : hub.healthy ? "is-ok" : ""],
          ["Version", hub.version ? `v${hub.version}` : "—"],
          ["Up for", hub.uptimeSec !== null ? span(hub.uptimeSec * 1000) : "—"],
          ["Status read", ago(hub.checkedAt, now)],
          ["Mode", hub.endOfDay ? "End-of-day" : "Full"],
          ["Broker login", broker.configured === false ? "Not configured" : yesNo(broker.connected, "Connected", "Not connected"), broker.connected ? "is-ok" : broker.connected === false && !hub.endOfDay ? "is-bad" : ""],
          ["Owns broker", yesNo(broker.ownsConnection, "Yes", "No (stored data only)"), broker.ownsConnection === false ? "is-warn" : ""],
        ]}
      />
      {hub.error && <p className="tx-page-error">{hub.error}</p>}
      {broker.lastLoginError && (
        <p className="tx-page-error">
          Broker login failed: {broker.lastLoginError}
          {broker.loginRetryAfter ? ` (retrying ${clock(broker.loginRetryAfter, now)} IST)` : ""}
        </p>
      )}
      <p className="tx-page-small">
        <code>{hub.url}</code>
      </p>
    </Section>
  );
}

function Meter({ label, used, cap }: { label: string; used: number; cap: number }) {
  const share = cap > 0 ? used / cap : 0;
  const tone: Tone = share >= 0.95 ? "neg" : share >= 0.75 ? "warn" : "accent";
  return (
    <div className="tx-page-ring">
      <ProgressRing value={used} max={cap} size={44} tone={tone} text={`${Math.round(share * 100)}%`} label={`${label}: ${thousands(used)} of ${thousands(cap)}`} />
      <Stat label={label} size="sm" value={thousands(used)} sub={`of ${thousands(cap)}`} />
    </div>
  );
}

function BudgetCard({ report }: { report: HealthReport; now: number }) {
  const budget = report.budget;
  if (!budget) {
    return (
      <Section title="Broker request budget" className="is-third">
        <EmptyState compact title={report.hub.configured ? "No budget reported" : "No hub"} />
      </Section>
    );
  }
  const flags = [budget.stoppedForToday && "Stopped for today", budget.coolingDown && "Cooling down after a 429", budget.slowed && "Slowed"].filter(Boolean) as string[];
  return (
    <Section
      title="Broker request budget"
      className="is-third"
      meta={<Pill>{budget.plan === "prime" ? "Prime" : "Standard"}</Pill>}
      info="Shared by every app on the hub. Tradex paces the screener's live quotes and the Day High/Low sweep from what's left of the day."
    >
      <div className="tx-page-rings">
        <Meter label="Today" used={budget.usedToday} cap={budget.dayCap} />
        <Meter label="This minute" used={budget.usedThisMinute} cap={budget.minuteCap} />
      </div>
      <Facts
        rows={[
          ...Object.entries(budget.byPriority).map(([priority, count]): [string, ReactNode] => [priority.charAt(0).toUpperCase() + priority.slice(1), thousands(count)]),
          ["429 strikes", String(budget.strikes), budget.strikes ? "is-warn" : ""],
        ]}
      />
      {flags.length > 0 && <p className="tx-page-error">{flags.join(" · ")}</p>}
    </Section>
  );
}

function LiveCard({ report, now }: { report: HealthReport; now: number }) {
  const { hubFeed, hubStream, market, sources } = report.live;
  const resting = sources.filter((source) => source.restingUntil && source.restingUntil > now);
  const feedTone: Tone = !hubFeed ? "neutral" : hubFeed.mode === "socket" ? "pos" : hubFeed.mode === "idle" ? "neutral" : "warn";
  const streamTone: Tone = !hubStream ? "neutral" : hubStream.open ? "pos" : hubStream.failures ? "neg" : "warn";
  const marketTone: Tone = market.mode === "offline" && market.subscribers ? "neg" : market.mode === "polling" ? "warn" : market.live ? "pos" : "neutral";
  return (
    <Section title="Live prices" className="is-third" meta={<Pill tone={report.market.open ? "pos" : "info"} dot>{report.market.open ? "Market open" : "Market closed"}</Pill>}>
      <ol className="tx-page-chain">
        <li>
          <span className={cx("tx-page-dot", `tone-${feedTone}`)} aria-hidden="true" />
          <strong>Broker → hub</strong>
          <span className="tx-page-sub">
            {hubFeed ? (
              <>
                {hubFeed.mode}
                {hubFeed.socket ? ` · socket ${hubFeed.socket}` : ""} · {hubFeed.socketSymbols} on socket{hubFeed.polledSymbols ? `, ${hubFeed.polledSymbols} polled` : ""}
                {hubFeed.capacity ? ` (of ${hubFeed.capacity})` : ""} · last tick {ago(hubFeed.lastTickAt, now)} · {hubFeed.reconnects} reconnects
                {hubFeed.pollingStopped ? ` · polling stopped: ${hubFeed.pollingStopped}` : ""}
              </>
            ) : (
              "unknown"
            )}
          </span>
        </li>
        <li>
          <span className={cx("tx-page-dot", `tone-${streamTone}`)} aria-hidden="true" />
          <strong>Hub → Tradex</strong>
          <span className="tx-page-sub">
            {hubStream ? (
              <>
                {hubStream.open ? `open since ${clock(hubStream.openedAt ?? now, now)}` : hubStream.running ? "reconnecting" : "not started (no live symbols yet)"} · {hubStream.symbols} symbols · last heard {ago(hubStream.lastHeardAt, now)} · {hubStream.connects} connects
                {hubStream.failures ? ` · ${hubStream.failures} failures in a row` : ""}
              </>
            ) : (
              "no hub"
            )}
          </span>
        </li>
        <li>
          <span className={cx("tx-page-dot", `tone-${marketTone}`)} aria-hidden="true" />
          <strong>Tradex → browsers</strong>
          <span className="tx-page-sub">
            {market.mode}
            {market.source ? ` via ${market.source}` : ""} · {market.subscribers} open stream{market.subscribers === 1 ? "" : "s"} · {market.live} live, {market.polled} polled · last tick {ago(market.lastTickAt, now)}
          </span>
        </li>
      </ol>
      {hubStream?.lastError && (
        <p className="tx-page-error">
          Stream error {hubStream.lastErrorAt ? `at ${clock(hubStream.lastErrorAt, now)}` : ""}: {hubStream.lastError}
        </p>
      )}
      {resting.map((source) => (
        <p key={source.id} className="tx-page-error">
          {source.label} resting until {clock(source.restingUntil!, now)}
          {source.lastError ? `: ${source.lastError}` : ""}
        </p>
      ))}
    </Section>
  );
}

function Datasets({ datasets, now }: { datasets: DatasetHealth[]; now: number }) {
  const bad = datasets.filter((dataset) => STATE_TONE[dataset.state] === "neg").length;
  return (
    <Section title="Data freshness" meta={datasets.length ? <Pill tone={bad ? "neg" : "pos"}>{bad ? `${bad} need attention` : "All fresh"}</Pill> : null}>
      {datasets.length === 0 ? (
        <EmptyState compact kind="loading" title="Waiting for the hub" />
      ) : (
        <DataTable caption="Data freshness">
          <thead>
            <tr>
              <th className="is-wrap">Dataset</th>
              <th>Holds</th>
              <th>Refreshed</th>
              <th>State</th>
            </tr>
          </thead>
          <tbody>
            {datasets.map((dataset) => {
              const note = dataset.message || dataset.error;
              return (
                <Fragment key={dataset.id}>
                  <tr className={note ? "has-note" : undefined}>
                    <td className="is-wrap">
                      <strong>{dataset.label}</strong>
                      <span className="tx-page-sub">
                        {dataset.owner === "hub" ? "Hub" : "Tradex"} · {dataset.usedBy}
                      </span>
                    </td>
                    <td>
                      {dataset.asOf ? `through ${day(dataset.asOf)}` : "—"}
                      {dataset.detail && <span className="tx-page-sub">{dataset.detail}</span>}
                    </td>
                    <td>{ago(dataset.updatedAt, now)}</td>
                    <td>{dataset.state === "info" ? "—" : <Pill tone={STATE_TONE[dataset.state]} dot>{STATE_LABEL[dataset.state]}</Pill>}</td>
                  </tr>
                  {note && (
                    <tr className="is-note">
                      <td colSpan={4}>
                        {dataset.message}
                        {dataset.error && <span className="tx-tone tone-warn"> Last error: {dataset.error}</span>}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </DataTable>
      )}
    </Section>
  );
}

const SEVERITY_TONE: Record<DataQualityFinding["severity"], Tone> = { problem: "neg", warning: "warn", info: "neutral" };
const SEVERITY_LABEL: Record<DataQualityFinding["severity"], string> = { problem: "Problem", warning: "Warning", info: "Note" };
/** Findings listed before "Show all". */
const QUALITY_ROWS = 12;

/** The hub's data-quality checks: what they found in the last 30 days' data, worst checks first. */
function Quality({ report, now }: { report: HealthReport; now: number }) {
  const [all, setAll] = useState(false);
  const quality = report.quality;
  if (!quality) {
    return (
      <Section title="Data quality">
        <EmptyState compact title={report.hub.configured ? (report.hub.reachable ? "No quality checks yet" : "The hub hasn't answered") : "No hub"}>
          {report.hub.configured && report.hub.reachable ? "Update the Market Data Hub to run them." : null}
        </EmptyState>
      </Section>
    );
  }
  const rows = groupFindings(quality.recent);
  const shown = all ? rows : rows.slice(0, QUALITY_ROWS);
  return (
    <Section
      title="Data quality"
      info={
        <>
          The hub checks its NSE files after every evening import: missing sessions, files for the wrong date, price outliers no corporate action explains, stored candles against NSE&apos;s closes, and lot-size and F&amp;O-list changes. Older findings: the hub&apos;s <code>GET /v1/quality</code> or <code>hub data quality</code>. New problems, warnings and lot / F&amp;O changes also flash in the terminal.
        </>
      }
      meta={
        <>
          {(["problem", "warning", "info"] as const).map((severity) => (
            <Pill key={severity} tone={quality.open[severity] ? SEVERITY_TONE[severity] : "neutral"}>
              {thousands(quality.open[severity])} {SEVERITY_LABEL[severity].toLowerCase()}
              {quality.open[severity] === 1 ? "" : "s"}
            </Pill>
          ))}
          {quality.lastRunAt ? <span>checked {ago(quality.lastRunAt, now)}</span> : null}
          {quality.waitingDays ? <span title="Stored days that wait for the archive download">{thousands(quality.waitingDays)} days waiting</span> : null}
        </>
      }
    >
      {quality.checks.length > 0 && (
        <div className="tx-page-pills">
          {quality.checks.map((row) => (
            <Pill key={`${row.check}-${row.severity}`} tone={SEVERITY_TONE[row.severity]} dot title={`Newest: ${day(row.newestDate)}`}>
              {row.label} · {thousands(row.count)}
            </Pill>
          ))}
        </div>
      )}
      {quality.recent.length === 0 ? (
        <EmptyState compact icon={<Glyph.check size={20} />} title="Nothing found in 30 days" />
      ) : (
        <DataTable caption="Data-quality findings" dense>
          <thead>
            <tr>
              <th>Severity</th>
              <th>Finding</th>
              <th>Day</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((group) => {
              const [finding] = group;
              const many = group.length > 1;
              return (
                <tr key={finding.key}>
                  <td>
                    <Pill tone={SEVERITY_TONE[finding.severity]} dot>
                      {SEVERITY_LABEL[finding.severity]}
                    </Pill>
                  </td>
                  <td className="is-wrap">
                    <strong>
                      {many ? `${finding.label} · ${group.length}` : finding.label}
                      {!many && finding.symbol ? ` · ${finding.symbol}` : ""}
                    </strong>
                    <span className="tx-page-sub">{many ? `${group.map((entry) => entry.subject).join(", ")}. For example: ${finding.message}` : finding.message}</span>
                  </td>
                  <td>{day(finding.date)}</td>
                </tr>
              );
            })}
          </tbody>
        </DataTable>
      )}
      {rows.length > QUALITY_ROWS && (
        <div>
          <Button size="sm" variant="ghost" onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show all ${quality.recent.length}`}
          </Button>
        </div>
      )}
    </Section>
  );
}

function Jobs({ jobs, now }: { jobs: JobHealth[]; now: number }) {
  return (
    <Section title="Background jobs" className="is-half">
      {jobs.length === 0 ? (
        <EmptyState compact title="No jobs yet" />
      ) : (
        <DataTable caption="Background jobs" dense>
          <tbody>
            {jobs.map((job) => (
              <tr key={job.id}>
                <td>
                  <Pill tone={JOB_TONE[job.state] ?? "neutral"} dot>
                    {job.state}
                  </Pill>
                </td>
                <td className="is-wrap">
                  <strong>{job.label}</strong>
                  {(job.progress || job.message) && <span className="tx-page-sub">{[job.progress, job.message].filter(Boolean).join(" · ")}</span>}
                </td>
                <td className="is-num">{ago(job.updatedAt, now)}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
    </Section>
  );
}

function ServerCard({ report, now }: { report: HealthReport; now: number }) {
  const { tradex } = report;
  return (
    <Section
      title="Tradex server"
      className="is-half"
      info={
        <>
          Logs are JSON lines on the server&apos;s stdout/stderr; each API request has an id (the <code>X-Request-Id</code> header). Prometheus metrics: <code>/api/metrics</code>
          {tradex.metricsToken ? " (signed-in session or the METRICS_TOKEN bearer token)." : " (signed-in session; set METRICS_TOKEN for a scraper)."}
        </>
      }
    >
      <Facts
        rows={[
          ["Version", `v${tradex.version}`],
          ["Node", tradex.node.replace(/^v/, "")],
          ["Up for", span(tradex.uptimeSec * 1000)],
          ["Log level", tradex.logLevel],
          ["Warnings", thousands(tradex.logCounts.warn), tradex.logCounts.warn ? "is-warn" : ""],
          ["Errors", thousands(tradex.logCounts.error), tradex.logCounts.error ? "is-bad" : ""],
        ]}
      />
      {report.ai && <AiRow ai={report.ai} now={now} />}
    </Section>
  );
}

/** The Claude integration (#161): on or off, tokens today against each user's cap, and the last error. */
function AiRow({ ai, now }: { ai: NonNullable<HealthReport["ai"]>; now: number }) {
  return (
    <Facts
      rows={[
        ["AI", ai.enabled ? "On" : "Off", ai.enabled ? "is-ok" : ""],
        ...(ai.enabled
          ? ([
              ["AI tokens today", `${thousands(ai.tokensToday)} · ${thousands(ai.callsToday)} call${ai.callsToday === 1 ? "" : "s"}`],
              ["AI cap per user", thousands(ai.cap)],
              ["AI last error", ai.lastError ? `${clock(ai.lastError.at, now)} · ${ai.lastError.message}` : "None", ai.lastError ? "is-warn" : ""],
            ] satisfies Array<[string, ReactNode, string?]>)
          : []),
      ]}
    />
  );
}

function Errors({ report, now }: { report: HealthReport; now: number }) {
  return (
    <Section title="Recent warnings and errors" meta={report.errors.length ? <Pill tone="warn">{report.errors.length}</Pill> : null}>
      {report.errors.length === 0 ? (
        <EmptyState compact icon={<Glyph.check size={20} />} title="No warnings or errors">
          Since the server started {ago(report.tradex.startedAt, now)}.
        </EmptyState>
      ) : (
        <DataTable caption="Recent warnings and errors" dense>
          <tbody>
            {report.errors.map((entry, index) => (
              <tr key={`${entry.time}-${index}`}>
                <td>{clock(entry.time, now)}</td>
                <td>
                  <Pill tone={entry.level === "error" ? "neg" : "warn"}>{entry.level}</Pill>
                </td>
                <td className="is-wrap">
                  {entry.msg}
                  {entry.detail && <span className="tx-page-sub">{entry.detail}</span>}
                </td>
                <td className="is-num">
                  {entry.requestId && (
                    <code className="tx-page-small" title={`Request id ${entry.requestId} (X-Request-Id)`}>
                      {entry.requestId.slice(0, 8)}
                    </code>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
    </Section>
  );
}
