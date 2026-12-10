"use client";

import { useId, useState, type ReactNode, type Ref } from "react";
import { formatPrice } from "@/core/format";
import { Button, Glyph, IconButton, Pill, PriceRange, cx, type Tone } from "../kit";
import { STATUS, ladderLabel, sideText, sideTone, type LadderLevels, type TradeInstrument, type TradeSide, type TradeStatus } from "./tradeModel";
import "./trade.css";

// One TradeCard for every trade in the terminal (#162): a plan idea, an open
// position, a paper trade, a Flow setup and a journal entry all read the same.
// Line 1: the symbol, the side and instrument, the status, at most a pill or
// two that must stay one glance away (the evidence, an urgent exit), and one
// primary action (I took it · Close · Log). Line 2: the kit PriceRange from
// the stop to the target with the price now, the three levels in columns, R
// (planned, so far or final) and the size. Everything else (the evidence's
// detail, notes, ✦ Explain, "Show on chart", secondary actions) sits behind
// the chevron. A form the action opens (take, close, edit) goes under the card.
// The helpers are pure, in tradeModel.ts.

export interface TradeCardProps {
  symbol: string;
  side: TradeSide;
  instrument: TradeInstrument;
  status: TradeStatus;
  /** Replaces the status word ("Open · day 3/10", "Awaiting 15:35"). */
  statusText?: string;
  statusTitle?: string;
  /** The idea's place in today's plan. */
  rank?: number;
  /** Quiet text after the pills: the setup, a time. Hidden when the card is narrow. */
  meta?: ReactNode;
  /** Pills that stay one glance away: the evidence verdict, a correlation cut, an urgent exit. */
  flags?: ReactNode;
  /** The stop, entry and target; null when there are none yet (a Flow row without a ladder). */
  levels: LadderLevels | null;
  r: { label: string; value: string; tone?: Tone; title?: string } | null;
  /** The lots or shares; null hides the column (nothing is sized there: Explore, a Flow pick). */
  size: { value: string; title?: string; warn?: boolean } | null;
  /** The one primary action. */
  action?: ReactNode;
  /** The symbol opens the chart. */
  onOpen?: () => void;
  openTitle?: string;
  /** "Show on chart" in the expand area. */
  onShowOnChart?: () => void;
  showOnChartLabel?: string;
  /** Detail lines behind the chevron: the evidence, the notes, the plan against the fill. */
  details?: ReactNode;
  /** ✦ Explain (AiExplain's ExplainButton): renders nothing when AI is off. */
  explain?: ReactNode;
  /** Secondary actions behind the chevron (edit, remove, alert). */
  more?: ReactNode;
  /** A form the primary action opens, under the card. */
  children?: ReactNode;
  active?: boolean;
  urgent?: boolean;
  muted?: boolean;
  defaultExpanded?: boolean;
  as?: "li" | "div";
  ref?: Ref<HTMLElement>;
  className?: string;
  "data-testid"?: string;
}

export function TradeCard({
  symbol,
  side,
  instrument,
  status,
  statusText,
  statusTitle,
  rank,
  meta,
  flags,
  levels,
  r,
  size,
  action,
  onOpen,
  openTitle,
  onShowOnChart,
  showOnChartLabel = "Show on chart",
  details,
  explain,
  more,
  children,
  active,
  urgent,
  muted,
  defaultExpanded = false,
  as = "li",
  ref,
  className,
  "data-testid": testId,
}: TradeCardProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const moreId = useId();
  const hasMore = Boolean(details || explain || more || onShowOnChart);
  const state = STATUS[status];
  const Tag = as;
  return (
    <Tag
      ref={ref as Ref<HTMLLIElement & HTMLDivElement>}
      className={cx("tx-trade", active && "is-active", urgent && "is-urgent", muted && "is-muted", className)}
      data-status={status}
      data-testid={testId}
    >
      <div className="tx-trade-head">
        {rank !== undefined && (
          <span className="tx-trade-rank" aria-hidden="true">
            {rank}
          </span>
        )}
        {onOpen ? (
          <button type="button" className="tx-trade-symbol" onClick={onOpen} title={openTitle ?? `Open ${symbol} on the chart`}>
            {symbol}
          </button>
        ) : (
          <b className="tx-trade-symbol">{symbol}</b>
        )}
        <Pill tone={sideTone(side)} className="tx-trade-side">
          {sideText(side, instrument)}
        </Pill>
        <Pill tone={state.tone} dot={status === "open" || status === "working"} title={statusTitle} className="tx-trade-status">
          {statusText ?? state.label}
        </Pill>
        {flags}
        {meta && <span className="tx-trade-meta">{meta}</span>}
      </div>
      <div className="tx-trade-act">
        {action}
        {hasMore && (
          <IconButton
            size="sm"
            label={`${expanded ? "Less" : "More"} about ${symbol}`}
            icon={<Glyph.chevronDown size={14} className="tx-trade-chevron" />}
            aria-expanded={expanded}
            aria-controls={moreId}
            className={cx("tx-trade-expand", expanded && "is-open")}
            onClick={() => setExpanded(!expanded)}
          />
        )}
      </div>
      {levels && <Ladder levels={levels} r={r} size={size} />}
      {hasMore && expanded && (
        <div className="tx-trade-more" id={moreId}>
          {details && <div className="tx-trade-details">{details}</div>}
          <div className="tx-trade-tools">
            {onShowOnChart && (
              <Button size="sm" variant="ghost" icon={<Glyph.chart size={14} />} onClick={onShowOnChart}>
                {showOnChartLabel}
              </Button>
            )}
            {explain}
            {more}
          </div>
        </div>
      )}
      {children && <div className="tx-trade-form">{children}</div>}
    </Tag>
  );
}

/** Line 2: the bar, then stop, entry and target as columns (left to right like the bar), R and the size. */
function Ladder({ levels, r, size }: { levels: LadderLevels } & Pick<TradeCardProps, "r" | "size">) {
  return (
    <div className={cx("tx-trade-ladder", !size && "no-size")}>
      <PriceRange stop={levels.stop} entry={levels.entry} target={levels.target} last={levels.last ?? null} label={ladderLabel(levels)} className="tx-trade-range" />
      <Level label="Stop" value={formatPrice(levels.stop)} tone="neg" />
      <Level label={levels.entryName ?? "Entry"} value={formatPrice(levels.entry)} />
      {levels.target !== null ? <Level label="Target" value={formatPrice(levels.target)} tone="pos" /> : <Level label="Exit" value={levels.exitText ?? "—"} tone="pos" />}
      <Level label={r?.label ?? "R"} value={r?.value ?? "—"} valueTone={r?.tone} title={r?.title} className="tx-trade-r" />
      {size && <Level label="Size" value={size.value} title={size.title} className={cx("tx-trade-size", size.warn && "is-warn")} />}
    </div>
  );
}

function Level({ label, value, tone, valueTone, title, className }: { label: string; value: string; tone?: "pos" | "neg"; valueTone?: Tone; title?: string; className?: string }) {
  return (
    <span className={cx("tx-trade-level", className)} title={title}>
      <small className={tone && `is-${tone}`}>{label}</small>
      <b className={valueTone && valueTone !== "neutral" ? `tx-tone tone-${valueTone}` : undefined}>{value}</b>
    </span>
  );
}

/** A detail line behind the chevron: a quiet label and its text. */
export function TradeDetail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <p className="tx-trade-detail">
      <span>{label}</span>
      <span>{children}</span>
    </p>
  );
}
