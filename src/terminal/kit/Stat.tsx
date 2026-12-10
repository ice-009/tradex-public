import type { ReactNode } from "react";
import { cx, signed, toneOf, type Tone } from "./logic";

// Stat, StatRow and Pill (#145): numbers carry the meaning.
// Stat: a small label over a value, with an optional signed change (coloured
// by direction) or a quiet sub-line. StatRow lays several out in a row that wraps.
// Pill: a coloured word for a state (Unproven, Fresh, Pass, Market closed);
// colour only for direction or state, never for decoration.

export interface StatProps {
  label: string;
  value: ReactNode;
  /** A signed change shown after the value: coloured, with an arrow. */
  change?: number | null;
  /** The change's text; defaults to the signed number. */
  changeText?: string;
  /** A quiet line under the value. */
  sub?: ReactNode;
  /** Colours the value itself for a state (e.g. pos for a gain). */
  tone?: Tone;
  size?: "sm" | "md" | "lg";
  title?: string;
  className?: string;
}

export function Stat({ label, value, change, changeText, sub, tone, size = "md", title, className }: StatProps) {
  const changeTone = toneOf(change);
  return (
    <div className={cx("tx-stat", `is-${size}`, className)} title={title}>
      <span className="tx-stat-label">{label}</span>
      <span className={cx("tx-stat-value", tone && `tone-${tone}`)}>
        {value}
        {change !== undefined && change !== null && Number.isFinite(change) && (
          <span className={cx("tx-stat-change", `tone-${changeTone}`)}>
            {changeTone === "pos" ? "▲" : changeTone === "neg" ? "▼" : ""}
            {changeText ?? signed(change)}
          </span>
        )}
      </span>
      {sub && <span className="tx-stat-sub">{sub}</span>}
    </div>
  );
}

export function StatRow({ children, label, className }: { children: ReactNode; label?: string; className?: string }) {
  return (
    <div className={cx("tx-statrow", className)} role={label ? "group" : undefined} aria-label={label}>
      {children}
    </div>
  );
}

export interface PillProps {
  tone?: Tone;
  children: ReactNode;
  /** A glyph before the text. */
  icon?: ReactNode;
  /** A small coloured dot before the text (live, stale…). */
  dot?: boolean;
  /** Solid fill for the strongest states (a pick); default is a soft tint. */
  solid?: boolean;
  title?: string;
  className?: string;
}

export function Pill({ tone = "neutral", children, icon, dot, solid, title, className }: PillProps) {
  return (
    <span className={cx("tx-pill", `tone-${tone}`, solid && "is-solid", className)} title={title}>
      {dot && <span className="tx-pill-dot" aria-hidden="true" />}
      {icon}
      {children}
    </span>
  );
}
