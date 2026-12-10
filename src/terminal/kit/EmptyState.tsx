import type { ReactNode } from "react";
import { Button } from "./Button";
import { Glyph } from "./glyphs";
import { cx } from "./logic";

// EmptyState (#145): what a panel shows when it has nothing to show: empty,
// loading, market closed or an error. Centred in the space it is given (it
// grows to fill a flex column), an icon, a 3–6 word title, at most one short
// sentence and one action. `kind="error"` with `onRetry` adds the Retry button.
// `inline` (#147) makes it one quiet line for an empty block inside a panel.

export type EmptyKind = "empty" | "loading" | "closed" | "error";

export interface EmptyStateProps {
  kind?: EmptyKind;
  title: string;
  /** One sentence, ten words or so. */
  children?: ReactNode;
  /** Replaces the kind's default icon. */
  icon?: ReactNode;
  /** The one action (a kit Button, usually primary). */
  action?: ReactNode;
  /** A quiet second action, e.g. Refresh beside "Replay last session". */
  secondary?: ReactNode;
  /** Error only: shows a Retry button when no action is given. */
  onRetry?: () => void;
  /** Less padding, for a card or a table body rather than a whole panel. */
  compact?: boolean;
  /** One quiet left-aligned line (a small icon, the title, the sentence), for an empty block inside a busy panel. */
  inline?: boolean;
  className?: string;
}

const ICON: Record<EmptyKind, ReactNode> = {
  empty: <Glyph.inbox size={22} />,
  loading: <span className="tx-spinner" aria-hidden="true" />,
  closed: <Glyph.moon size={22} />,
  error: <Glyph.danger size={22} />,
};

export function EmptyState({ kind = "empty", title, children, icon, action, secondary, onRetry, compact = false, inline = false, className }: EmptyStateProps) {
  const retry =
    !action && kind === "error" && onRetry ? (
      <Button variant="secondary" size="sm" icon={<Glyph.refresh size={14} />} onClick={onRetry}>
        Retry
      </Button>
    ) : null;
  const main = action ?? retry;
  return (
    <div role={kind === "error" ? "alert" : "status"} aria-busy={kind === "loading" || undefined} className={cx("tx-empty-state", `is-${kind}`, compact && "is-compact", inline && "is-inline", className)}>
      <span className="tx-empty-state-icon">{icon ?? ICON[kind]}</span>
      <strong className="tx-empty-state-title">{title}</strong>
      {children && <p className="tx-empty-state-text">{children}</p>}
      {(main || secondary) && (
        <div className="tx-empty-state-actions">
          {main}
          {secondary}
        </div>
      )}
    </div>
  );
}
