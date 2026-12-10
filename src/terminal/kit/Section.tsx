"use client";

import { useId, type ReactNode } from "react";
import { Glyph } from "./glyphs";
import { InfoTip } from "./InfoTip";
import { cx, type Tone } from "./logic";

// Section and Disclosure (#145).
// Section: a block inside a panel with one small heading style (sentence case,
// no ad-hoc uppercase labels), an optional ⓘ for its explanation, quiet meta
// text and actions on the right. It is a labelled region, so tests and screen
// readers find it by its title. `card` draws it as a bordered card.
// Disclosure: a native <details> for secondary controls or a "How this works".

export interface SectionProps {
  title: string;
  /** Explanation behind an ⓘ next to the title (closed by default). */
  info?: ReactNode;
  /** Quiet text or a Pill after the title: a count, a date, a verdict. */
  meta?: ReactNode;
  /** Controls on the right of the heading. */
  actions?: ReactNode;
  children?: ReactNode;
  /** Bordered card (default) or plain, for a section inside a card. */
  variant?: "card" | "plain";
  /** A coloured edge for a directional section (bull / bear boards). */
  tone?: Extract<Tone, "pos" | "neg" | "warn" | "accent">;
  level?: 2 | 3 | 4;
  className?: string;
}

export function Section({ title, info, meta, actions, children, variant = "card", tone, level = 3, className }: SectionProps) {
  const id = useId();
  const Heading = `h${level}` as const;
  return (
    <section aria-labelledby={id} className={cx("tx-section", variant === "card" && "is-card", tone && `tone-${tone}`, className)}>
      <header className="tx-section-head">
        <Heading id={id} className="tx-section-title">
          {title}
        </Heading>
        {info && <InfoTip label={`About ${title.toLowerCase()}`}>{info}</InfoTip>}
        {meta && <span className="tx-section-meta">{meta}</span>}
        {actions && <span className="tx-section-actions">{actions}</span>}
      </header>
      {children}
    </section>
  );
}

export interface DisclosureProps {
  summary: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  className?: string;
}

export function Disclosure({ summary, children, defaultOpen, className }: DisclosureProps) {
  return (
    <details className={cx("tx-disclosure", className)} open={defaultOpen}>
      <summary>
        <Glyph.chevronDown size={14} className="tx-disclosure-chevron" />
        {summary}
      </summary>
      <div className="tx-disclosure-body">{children}</div>
    </details>
  );
}
