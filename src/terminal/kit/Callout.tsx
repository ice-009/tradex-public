import type { ReactNode } from "react";
import { Glyph } from "./glyphs";
import { cx } from "./logic";

// Callout (#145): a short boxed message that must be seen, not hidden behind an
// ⓘ: a title and one or two lines. info for context, warning for "read this
// before acting", danger for something wrong. A note to assistive tech by
// default (role="note"); pass role="alert" only for something that just happened.

export type CalloutKind = "info" | "warning" | "danger";

export interface CalloutProps {
  kind?: CalloutKind;
  title?: ReactNode;
  /** One or two lines. */
  children?: ReactNode;
  /** One action on the right, e.g. a small Button. */
  action?: ReactNode;
  role?: "note" | "alert" | "status";
  className?: string;
}

const ICON = { info: Glyph.info, warning: Glyph.warning, danger: Glyph.danger };

export function Callout({ kind = "info", title, children, action, role = "note", className }: CalloutProps) {
  const Icon = ICON[kind];
  return (
    <div role={role} className={cx("tx-callout", `is-${kind}`, className)}>
      <Icon size={16} className="tx-callout-icon" />
      <div className="tx-callout-body">
        {title && <strong className="tx-callout-title">{title}</strong>}
        {children && <span className="tx-callout-text">{children}</span>}
      </div>
      {action && <div className="tx-callout-action">{action}</div>}
    </div>
  );
}
