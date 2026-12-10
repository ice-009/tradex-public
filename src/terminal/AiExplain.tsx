"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { AiExplainResponse, AiTradeFacts, AiTradeKind } from "@/contracts/api";
import { explainTrade, useAiEnabled } from "@/client/aiFeed";
import { usePlanFeed } from "@/client/planFeed";
import { resultsNote, useScreenerFeed } from "@/client/screenerFeed";
import { EmptyState, Glyph, IconButton, Pill, cx, placePopover } from "./kit";
import { isDayKey, verdictPill, type FactsContext } from "./aiFacts";
import "./ai.css";

// ✦ Explain (#161): a small button on a trade that opens a popover with
// Claude's reading of that trade's own Tradex numbers: a two-sentence thesis,
// up to three risks and three things to watch, and one sentence on the
// evidence with the research verdict as a pill beside it. Labelled "AI" with
// the data's as-of time, and "Not advice". Renders nothing unless the server
// has an API key (useAiEnabled). The popover is a native popover placed like
// the kit's InfoTip; the request runs the first time it opens.

type Answer = AiExplainResponse | { status: "loading" } | null;

const LIVE_STEP_MS = 15 * 60_000;

const TIME = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
const DATE = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", day: "numeric", month: "short" });

/** "10 Dec, 14:35 IST", or "the 10 Dec close" for a day key. */
export const asOfLabel = (at: number) => (isDayKey(at) ? `the ${DATE.format(at)} close` : `${TIME.format(at)} IST`);

export interface ExplainButtonProps {
  symbol: string;
  kind: AiTradeKind;
  /** When the numbers were true (a day key = that day's close); left out for live numbers, which are as of the moment you ask. */
  asOf?: number;
  /** The trade's facts, built when the popover opens (src/terminal/aiFacts.ts). */
  facts: (context: FactsContext) => AiTradeFacts;
  className?: string;
}

/** The ✦ button and its popover; nothing at all when AI is off. */
export function ExplainButton(props: ExplainButtonProps) {
  return useAiEnabled() ? <Explain {...props} /> : null;
}

function Explain({ symbol, kind, asOf, facts, className }: ExplainButtonProps) {
  const id = "ai-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // The answer is for one trade and as-of time; a new one shows nothing until asked.
  const key = `${kind}|${symbol}|${asOf ?? "live"}`;
  const [result, setResult] = useState<{ key: string; verdict: string; answer: Answer } | null>(null);
  const current = result?.key === key ? result : null;
  const abort = useRef<AbortController | null>(null);
  const evidence = usePlanFeed((feed) => (feed.evidence?.status === "ready" ? feed.evidence.table : null));
  const resultsEvent = useScreenerFeed((feed) => feed.results?.bySymbol.get(symbol));

  const ask = useCallback(() => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    const built = facts({ evidence, results: resultsNote(resultsEvent)?.text ?? null });
    const verdict = built.evidence.verdict;
    setResult({ key, verdict, answer: { status: "loading" } });
    // Live numbers: as of now, to the quarter hour, so asking again soon reuses the server's answer.
    const at = asOf ?? Math.floor(Date.now() / LIVE_STEP_MS) * LIVE_STEP_MS;
    explainTrade({ kind, asOf: at, facts: built }, controller.signal)
      .then((json) => {
        if (!controller.signal.aborted) setResult({ key, verdict, answer: json });
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) setResult({ key, verdict, answer: { status: "error", error: error.message } });
      });
  }, [asOf, evidence, facts, key, kind, resultsEvent]);

  // Opening asks the first time (or again after an error); the toggle listener reads the latest state through this ref.
  const onOpen = useRef<() => void>(() => {});
  useEffect(() => {
    onOpen.current = () => {
      if (!current || current.answer?.status === "error") ask();
    };
  });
  useEffect(() => () => abort.current?.abort(), []);

  const place = useCallback(() => {
    const el = pop.current;
    const anchor = button.current?.getBoundingClientRect();
    if (!el || !anchor) return;
    const at = placePopover(anchor, { width: el.offsetWidth, height: el.offsetHeight }, { width: window.innerWidth, height: window.innerHeight });
    el.style.left = at.left + "px";
    el.style.top = at.top + "px";
    el.dataset.side = at.side;
  }, []);

  useEffect(() => {
    const el = pop.current;
    if (!el) return;
    const hide = (event?: Event) => {
      if (event?.target instanceof Node && el.contains(event.target)) return;
      if (el.matches(":popover-open")) el.hidePopover();
    };
    const onToggle = (event: Event) => {
      const isOpen = (event as ToggleEvent).newState === "open";
      setOpen(isOpen);
      if (isOpen) {
        onOpen.current();
        place();
        // A fixed popover would drift from its button: close on scroll or resize instead.
        window.addEventListener("scroll", hide, true);
        window.addEventListener("resize", hide);
      } else {
        delete el.dataset.side;
        window.removeEventListener("scroll", hide, true);
        window.removeEventListener("resize", hide);
      }
    };
    el.addEventListener("toggle", onToggle);
    return () => {
      el.removeEventListener("toggle", onToggle);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [place]);

  // The content changes size (loading → answer): keep it next to its button.
  useLayoutEffect(() => {
    if (open) place();
  }, [current, open, place]);

  return (
    <>
      <IconButton
        ref={button}
        size="sm"
        label={`Explain ${symbol} with AI`}
        title="✦ Explain this trade (AI)"
        icon={
          <span className="tx-ai-spark" aria-hidden="true">
            ✦
          </span>
        }
        pressed={open}
        aria-expanded={open}
        popoverTarget={id}
        className={cx("tx-ai-btn", className)}
      />
      <div ref={pop} id={id} popover="auto" role="dialog" aria-label={`AI explanation of ${symbol}`} className="tx-infotip-pop tx-ai-pop">
        {open && <Body answer={current?.answer ?? null} verdict={current?.verdict ?? null} onRetry={ask} />}
      </div>
    </>
  );
}

function Body({ answer, verdict, onRetry }: { answer: Answer; verdict: string | null; onRetry: () => void }) {
  const head = (asOf?: number, cached?: boolean) => (
    <div className="tx-ai-head">
      <Pill tone="accent" icon={<span aria-hidden="true">✦</span>}>
        AI
      </Pill>
      <small>{asOf ? `from Tradex data as of ${asOfLabel(asOf)}${cached ? " · saved answer" : ""}` : "from Tradex data"}</small>
    </div>
  );
  const foot = <small className="tx-ai-foot">Not advice. Claude can be wrong: check the numbers.</small>;
  if (!answer || answer.status === "loading")
    return (
      <>
        {head()}
        <EmptyState compact kind="loading" title="Asking Claude" />
      </>
    );
  if (answer.status === "off")
    return (
      <>
        {head()}
        <EmptyState compact title="AI is off">
          The server has no Anthropic API key.
        </EmptyState>
      </>
    );
  if (answer.status === "capped")
    return (
      <>
        {head()}
        <EmptyState compact kind="closed" title="Daily AI limit reached">
          {answer.usedToday.toLocaleString("en-IN")} of {answer.cap.toLocaleString("en-IN")} tokens used today.
        </EmptyState>
      </>
    );
  if (answer.status === "error")
    return (
      <>
        {head()}
        <EmptyState compact kind="error" title="Couldn't explain" onRetry={onRetry}>
          {answer.error}
        </EmptyState>
      </>
    );
  const { explanation, unverified } = answer;
  const pill = verdict ? verdictPill(verdict) : null;
  return (
    <>
      {head(answer.asOf, answer.cached)}
      <p className="tx-ai-thesis">{explanation.thesis}</p>
      {explanation.risks.length > 0 && <List title="Risks" items={explanation.risks} />}
      {explanation.watch.length > 0 && <List title="Watch" items={explanation.watch} />}
      <p className="tx-ai-evidence">
        {pill && (
          <Pill tone={pill.tone} title={verdict ?? undefined}>
            {pill.label}
          </Pill>
        )}{" "}
        {explanation.evidence}
      </p>
      {unverified.length > 0 && (
        <Pill tone="warn" icon={<Glyph.warning size={12} />} title="These numbers aren't in Tradex's data for this trade: Claude may have made them up.">
          Unverified: {unverified.join(", ")}
        </Pill>
      )}
      {foot}
    </>
  );
}

function List({ title, items }: { title: string; items: string[] }) {
  return (
    <div className="tx-ai-list">
      <b>{title}</b>
      <ul>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}
