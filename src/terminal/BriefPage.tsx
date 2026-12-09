"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { useEffect, useState } from "react";
import type { Brief, BriefReason } from "@/core/alerts/brief";
import { briefDate } from "@/core/alerts/brief";
import { formatPrice } from "@/core/format";
import { api } from "@/client/api";
import "./alerts.css";

// /brief: today's pre-market brief (issue #35), built by the server when the
// page opens — the same content the 08:45 IST Telegram / push brief carries:
// the sealed plan's ideas, open trades and what to do with them, results today
// for your stocks, F&O ban-list changes and data health.

const ENTRY_WORDS = { close: "Buy near the close", "buy-stop": "Buy-stop", btst: "BTST at the close" } as const;
const REASON_WORDS: Record<BriefReason, string> = { watchlist: "Watchlist", plan: "In the plan", trade: "Held" };
const VERDICT_WORDS = { ok: "Data is current", degraded: "Something is stale or failing", down: "No market data" } as const;
const signed = (value: number, digits = 1) => `${value >= 0 ? "+" : ""}${value.toFixed(digits)}`;
const time = (at: number) => new Date(at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function BriefPage() {
  const { status: session } = useSession();
  const router = useRouter();
  const [brief, setBrief] = useState<Brief | null>(null);
  const [error, setError] = useState<string | null>(null);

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
  }, [session]);

  return (
    <main className="tx-brief">
      <div className="tx-brief-inner">
        <header className="tx-brief-head">
          <h1>Today&rsquo;s brief{brief ? ` · ${briefDate(brief.day)}` : ""}</h1>
          <Link href="/">Back to the terminal</Link>
        </header>
        <p className="tx-brief-note">
          Sent at 08:45 IST on trading days to your Telegram and push, if you turned them on (Alerts panel → Delivery). Built now from the sealed plan, your journal and the Market Data Hub. Private to this install.
        </p>
        {error && <p className="tx-alert-error">Couldn&rsquo;t build the brief: {error}</p>}
        {!brief && !error && <p className="tx-brief-note">Building…</p>}
        {brief && <BriefBody brief={brief} />}
      </div>
    </main>
  );
}

function BriefBody({ brief }: { brief: Brief }) {
  const plan = brief.plan;
  return (
    <>
      {!brief.tradingDay && <p className="tx-brief-note">Not a trading day{brief.calendarKnown ? " (NSE holiday or weekend)" : " (weekend; the hub's holiday calendar isn't available)"}.</p>}

      <section className="tx-brief-card" aria-label="Plan">
        <h2>Plan</h2>
        {plan.status === "missing" ? (
          <p>{plan.reason}</p>
        ) : (
          <>
            <p>
              Sealed {plan.kind} plan of {briefDate(plan.day)} at {time(plan.sealedAt)}
              {plan.state ? ` · NIFTY ${plan.state === "up" ? "above" : "below"} its 200-day average` : ""} · hash <code>{plan.hash.slice(0, 12)}</code>
              {!plan.current && " · not the latest session: is the server sealing?"}
            </p>
            {plan.ideas.length ? (
              <div className="tx-brief-table-wrap">
                <table className="tx-brief-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Stock</th>
                      <th>Entry</th>
                      <th className="num">Price</th>
                      <th className="num">Stop</th>
                      <th className="num">Target</th>
                      <th className="num">Exp. R</th>
                      <th>Screen</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plan.ideas.map((idea) => (
                      <tr key={`${idea.symbol}-${idea.rank}`}>
                        <td>{idea.rank}</td>
                        <td>
                          <strong>{idea.symbol}</strong>
                        </td>
                        <td>{ENTRY_WORDS[idea.entryKind]}</td>
                        <td className="num">{formatPrice(idea.entry)}</td>
                        <td className="num">{formatPrice(idea.stop)}</td>
                        <td className="num">{idea.target === null ? "—" : formatPrice(idea.target)}</td>
                        <td className="num">{signed(idea.expectedR, 2)}</td>
                        <td>{idea.screenName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p>No ideas today.</p>
            )}
            {plan.more > 0 && <p>+{plan.more} more in the Plan tab.</p>}
          </>
        )}
      </section>

      <section className="tx-brief-card" aria-label="Open trades">
        <h2>Open trades</h2>
        {!brief.trades.length ? (
          <p>None.</p>
        ) : (
          <div className="tx-brief-table-wrap">
            <table className="tx-brief-table">
              <thead>
                <tr>
                  <th>Stock</th>
                  <th className="num">R</th>
                  <th className="num">Last close</th>
                  <th className="num">Stop</th>
                  <th className="num">Target</th>
                  <th>Today</th>
                </tr>
              </thead>
              <tbody>
                {brief.trades.map((trade) => (
                  <tr key={`${trade.symbol}-${trade.entryPrice}`}>
                    <td>
                      <strong>{trade.symbol}</strong>
                    </td>
                    <td className="num">{signed(trade.r, 2)}</td>
                    <td className="num">{trade.lastClose === null ? "—" : formatPrice(trade.lastClose)}</td>
                    <td className="num">
                      {formatPrice(trade.stop)}
                      {trade.toStopPct !== null && ` (${signed(trade.toStopPct)}%)`}
                    </td>
                    <td className="num">
                      {trade.target === null ? "—" : formatPrice(trade.target)}
                      {trade.toTargetPct !== null && ` (${signed(trade.toTargetPct)}%)`}
                    </td>
                    <td className={trade.urgent ? "tx-brief-urgent" : ""}>{trade.action}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="tx-brief-card" aria-label="Results today">
        <h2>Results today</h2>
        {brief.results === null ? (
          <p>The results calendar isn&rsquo;t available.</p>
        ) : !brief.results.length ? (
          <p>None of your stocks (watchlist, plan or open trades) report today.</p>
        ) : (
          <ul>
            {brief.results.map((result) => (
              <li key={result.symbol}>
                <strong>{result.symbol}</strong> {result.company && `· ${result.company} `}
                {result.why.map((why) => (
                  <span key={why} className="tx-brief-tag">
                    {REASON_WORDS[why]}
                  </span>
                ))}
                {result.purpose}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="tx-brief-card" aria-label="F&O ban list">
        <h2>F&amp;O ban list</h2>
        {!brief.ban.known ? (
          <p>The ban list isn&rsquo;t available.</p>
        ) : (
          <>
            <p>{brief.ban.current.length ? brief.ban.current.join(", ") : "Empty."}</p>
            <p>
              {brief.ban.added.length || brief.ban.removed.length
                ? [brief.ban.added.length ? `New: ${brief.ban.added.join(", ")}` : "", brief.ban.removed.length ? `Out: ${brief.ban.removed.join(", ")}` : ""].filter(Boolean).join(" · ")
                : "No change from the previous session (or its list isn't known)."}
            </p>
            {brief.ban.yours.length > 0 && <p className="tx-brief-urgent">In your plan or trades: {brief.ban.yours.join(", ")}</p>}
          </>
        )}
      </section>

      {brief.flow && (
        <section className="tx-brief-card" aria-label="Flow">
          <h2>Flow, previous session</h2>
          <p>{brief.flow}</p>
        </section>
      )}

      <section className="tx-brief-card" aria-label="Data health">
        <h2>Data health</h2>
        {!brief.health ? (
          <p>Unknown.</p>
        ) : (
          <>
            <p className={`tx-brief-verdict is-${brief.health.verdict}`}>{VERDICT_WORDS[brief.health.verdict]}</p>
            {brief.health.issues.length > 0 && (
              <ul>
                {brief.health.issues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            )}
            <p>
              <Link href="/health">Open the health page</Link>
            </p>
          </>
        )}
      </section>
      <p className="tx-brief-note">Built {time(brief.generatedAt)}.</p>
    </>
  );
}
