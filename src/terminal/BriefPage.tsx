"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { useEffect, useState } from "react";
import type { Brief, BriefReason } from "@/core/alerts/brief";
import { briefDate } from "@/core/alerts/brief";
import { formatPrice } from "@/core/format";
import { api } from "@/client/api";
import { DataTable, EmptyState, Glyph, InfoTip, Pill, Section, cx, signed, toneOf, type Tone } from "./kit";
import { PageBar } from "./PageBar";

// /brief: today's pre-market brief (issue #35), built by the server when the
// page opens — the same content the 08:45 IST Telegram / push brief carries:
// the sealed plan's ideas, open trades and what to do with them, results today
// for your stocks, F&O ban-list changes and data health. On the kit (#146):
// the terminal's page bar, one Section per part, numbers in tables and pills,
// the explanations behind ⓘ.

const ENTRY_WORDS = { close: "Near the close", "buy-stop": "Buy-stop", btst: "BTST at the close" } as const;
const REASON_WORDS: Record<BriefReason, string> = { watchlist: "Watchlist", plan: "In the plan", trade: "Held" };
const VERDICT: Record<NonNullable<Brief["health"]>["verdict"], { text: string; tone: Tone }> = {
  ok: { text: "Data is current", tone: "pos" },
  degraded: { text: "Something is stale or failing", tone: "warn" },
  down: { text: "No market data", tone: "neg" },
};
const time = (at: number) => new Date(at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });
const pct = (value: number | null) => (value === null ? null : `${signed(value, 1)}%`);

/** "No sealed plan yet: the server seals…" → a short title and the rest for an ⓘ. */
function splitReason(reason: string): [string, string] {
  const at = reason.indexOf(":");
  return at > 0 && at < 60 ? [reason.slice(0, at), reason.slice(at + 1).trim()] : [reason, ""];
}

export function BriefPage() {
  const { status: session } = useSession();
  const router = useRouter();
  const [brief, setBrief] = useState<Brief | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (session === "unauthenticated") router.push("/auth/signin");
  }, [router, session]);

  useEffect(() => {
    if (session !== "authenticated") return;
    let cancelled = false;
    api
      .brief()
      .then(({ brief: value }) => !cancelled && setBrief(value))
      .catch((cause: Error) => !cancelled && setError(cause.message));
    return () => {
      cancelled = true;
    };
  }, [session, attempt]);

  return (
    <main className="tx-page">
      <PageBar
        title={<>Today&rsquo;s brief{brief ? ` · ${briefDate(brief.day)}` : ""}</>}
        status={brief && !brief.tradingDay ? <Pill tone="info" title={brief.calendarKnown ? "NSE holiday or weekend" : "Weekend; the hub's holiday calendar isn't available"}>Market closed</Pill> : null}
        meta={
          <>
            {brief && <>Built {time(brief.generatedAt)}</>}
            <InfoTip label="About the brief">
              Sent at 08:45 IST on trading days to your Telegram and push, if you turned them on (Alerts panel → Delivery). Built now from the sealed plan, your journal and the Market Data Hub. Private to this install.
            </InfoTip>
          </>
        }
      />
      <div className="tx-page-body is-narrow">
        {error ? (
          <EmptyState kind="error" title="Couldn't build the brief" onRetry={() => {
              setError(null);
              setAttempt((n) => n + 1);
            }}>
            {error}
          </EmptyState>
        ) : !brief ? (
          <EmptyState kind="loading" title="Building the brief" />
        ) : (
          <BriefBody brief={brief} />
        )}
      </div>
    </main>
  );
}

function BriefBody({ brief }: { brief: Brief }) {
  const plan = brief.plan;
  const [missingTitle, missingWhy] = plan.status === "missing" ? splitReason(plan.reason) : ["", ""];
  return (
    <>
      <Section
        title="Plan"
        meta={
          plan.status === "ok" ? (
            <>
              <Pill tone={plan.current ? "neutral" : "warn"} title={plan.current ? undefined : "Not the latest session: is the server sealing?"}>
                {plan.kind} · {briefDate(plan.day)} · {time(plan.sealedAt)}
              </Pill>
              {plan.state && (
                <Pill tone={plan.state === "up" ? "pos" : "neg"} title={`NIFTY ${plan.state === "up" ? "above" : "below"} its 200-day average`}>
                  NIFTY {plan.state === "up" ? "▲" : "▼"} 200d
                </Pill>
              )}
              <code title="The sealed record's hash">{plan.hash.slice(0, 12)}</code>
            </>
          ) : null
        }
      >
        {plan.status === "missing" ? (
          <EmptyState compact icon={<Glyph.clock size={20} />} title={missingTitle}>
            {missingWhy && <InfoTip label="Why it's missing">{missingWhy}</InfoTip>}
          </EmptyState>
        ) : plan.ideas.length ? (
          <>
            <DataTable caption="The sealed ideas">
              <thead>
                <tr>
                  <th className="is-num">#</th>
                  <th>Stock</th>
                  <th>Entry</th>
                  <th className="is-num">Price</th>
                  <th className="is-num">Stop</th>
                  <th className="is-num">Target</th>
                  <th className="is-num">Exp. R</th>
                  <th>Screen</th>
                </tr>
              </thead>
              <tbody>
                {plan.ideas.map((idea) => (
                  <tr key={`${idea.symbol}-${idea.rank}`}>
                    <td className="is-num">{idea.rank}</td>
                    <td>
                      <strong>{idea.symbol}</strong>
                    </td>
                    <td>{ENTRY_WORDS[idea.entryKind]}</td>
                    <td className="is-num">{formatPrice(idea.entry)}</td>
                    <td className="is-num">{formatPrice(idea.stop)}</td>
                    <td className="is-num">{idea.target === null ? "—" : formatPrice(idea.target)}</td>
                    <td className={cx("is-num tx-tone", `tone-${toneOf(idea.expectedR)}`)}>{signed(idea.expectedR, 2)}</td>
                    <td>{idea.screenName}</td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
            {plan.more > 0 && <p className="tx-page-small">+{plan.more} more in the Plan tab</p>}
          </>
        ) : (
          <EmptyState compact title="No ideas today" />
        )}
      </Section>

      <Section title="Open trades" meta={brief.trades.length ? <Pill>{brief.trades.length}</Pill> : null}>
        {!brief.trades.length ? (
          <EmptyState compact title="No open trades" />
        ) : (
          <DataTable caption="Open trades">
            <thead>
              <tr>
                <th>Stock</th>
                <th className="is-num">R</th>
                <th className="is-num">Last close</th>
                <th className="is-num">Stop</th>
                <th className="is-num">Target</th>
                <th>Today</th>
              </tr>
            </thead>
            <tbody>
              {brief.trades.map((trade) => (
                <tr key={`${trade.symbol}-${trade.entryPrice}`}>
                  <td>
                    <strong>{trade.symbol}</strong>
                  </td>
                  <td className={cx("is-num tx-tone", `tone-${toneOf(trade.r)}`)}>{signed(trade.r, 2)}</td>
                  <td className="is-num">{trade.lastClose === null ? "—" : formatPrice(trade.lastClose)}</td>
                  <td className="is-num">
                    {formatPrice(trade.stop)}
                    {pct(trade.toStopPct) && <span className="tx-page-sub">{pct(trade.toStopPct)}</span>}
                  </td>
                  <td className="is-num">
                    {trade.target === null ? "—" : formatPrice(trade.target)}
                    {pct(trade.toTargetPct) && <span className="tx-page-sub">{pct(trade.toTargetPct)}</span>}
                  </td>
                  <td className="is-wrap">{trade.urgent ? <Pill tone="warn">{trade.action}</Pill> : trade.action}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        )}
      </Section>

      <Section title="Results today" className="is-half" meta={brief.results?.length ? <Pill tone="accent">{brief.results.length}</Pill> : null}>
        {brief.results === null ? (
          <EmptyState compact title="Calendar unavailable" />
        ) : !brief.results.length ? (
          <EmptyState compact title="None of your stocks report">
            <InfoTip label="Whose results">Your watchlist, plan and open trades.</InfoTip>
          </EmptyState>
        ) : (
          <ul className="tx-page-issues">
            {brief.results.map((result) => (
              <li key={result.symbol}>
                <span className="tx-page-dot tone-info" aria-hidden="true" />
                <span>
                  <strong>{result.symbol}</strong>
                  {result.company && <span className="tx-page-sub">{result.company}</span>}
                  <span className="tx-page-pills">
                    {result.why.map((why) => (
                      <Pill key={why}>{REASON_WORDS[why]}</Pill>
                    ))}
                    {result.purpose && <span className="tx-page-sub">{result.purpose}</span>}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section
        title="F&O ban list"
        className="is-half"
        meta={
          brief.ban.known ? (
            brief.ban.added.length || brief.ban.removed.length ? (
              <>
                {brief.ban.added.length > 0 && <Pill tone="neg">+{brief.ban.added.length} new</Pill>}
                {brief.ban.removed.length > 0 && <Pill tone="pos">−{brief.ban.removed.length} out</Pill>}
              </>
            ) : (
              <span title="No change from the previous session (or its list isn't known)">No change</span>
            )
          ) : null
        }
      >
        {!brief.ban.known ? (
          <EmptyState compact title="Ban list unavailable" />
        ) : (
          <>
            <div className="tx-page-ban">
              {brief.ban.current.length ? (
                brief.ban.current.map((symbol) => (
                  <Pill key={symbol} tone={brief.ban.yours.includes(symbol) ? "neg" : brief.ban.added.includes(symbol) ? "warn" : "neutral"} title={brief.ban.yours.includes(symbol) ? "In your plan or trades" : brief.ban.added.includes(symbol) ? "New today" : undefined}>
                    {symbol}
                  </Pill>
                ))
              ) : (
                <span className="tx-page-small">Empty</span>
              )}
            </div>
            {brief.ban.removed.length > 0 && <p className="tx-page-small">Out: {brief.ban.removed.join(", ")}</p>}
            {brief.ban.yours.length > 0 && (
              <p className="tx-page-error">
                <Glyph.warning size={13} /> Yours: {brief.ban.yours.join(", ")}
              </p>
            )}
          </>
        )}
      </Section>

      {brief.flow && (
        <Section title="Flow, previous session">
          <p className="tx-page-small">{brief.flow}</p>
        </Section>
      )}

      <Section
        title="Data health"
        meta={brief.health ? <Pill tone={VERDICT[brief.health.verdict].tone} dot>{VERDICT[brief.health.verdict].text}</Pill> : null}
        actions={
          <Link href="/health" className="tx-btn tx-btn-sm">
            Open Health
          </Link>
        }
      >
        {!brief.health ? (
          <EmptyState compact title="Health unknown" />
        ) : brief.health.issues.length > 0 ? (
          <ul className="tx-page-issues">
            {brief.health.issues.map((issue) => (
              <li key={issue}>
                <span className={cx("tx-page-dot", `tone-${VERDICT[brief.health!.verdict].tone}`)} aria-hidden="true" />
                <span>{issue}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </Section>
    </>
  );
}
