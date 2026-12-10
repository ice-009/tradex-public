import type { ReactNode } from "react";
import { cx } from "./logic";

// PanelHeader (#145): the one header for every dock panel and side panel.
// [Title · subtitle] [tabs …………] [actions]. One height (40 px), one padding.
// When the panel is narrow (it measures itself, not the window) the tabs drop
// to a second row of their own and the subtitle hides, so the title and the
// actions never get squeezed off a phone's screen.
//
//   <PanelHeader title="Flow" tabs={<Tabs … />} actions={<><Select … /><Button …>Replay</Button></>} />

export interface PanelHeaderProps {
  title: ReactNode;
  /** One short line of context (hidden when narrow). */
  subtitle?: ReactNode;
  /** A kit <Tabs> for the panel's own views. */
  tabs?: ReactNode;
  /** Controls on the right: at most one primary, the rest secondary or ghost. */
  actions?: ReactNode;
  /** Heading level of the title. */
  level?: 2 | 3;
  className?: string;
}

export function PanelHeader({ title, subtitle, tabs, actions, level = 2, className }: PanelHeaderProps) {
  const Heading = `h${level}` as const;
  return (
    <header className={cx("tx-panel-head", className)}>
      <div className={cx("tx-panel-head-row", tabs ? "has-tabs" : undefined)}>
        <div className="tx-panel-head-title">
          <Heading>{title}</Heading>
          {subtitle && <span className="tx-panel-head-sub">{subtitle}</span>}
        </div>
        {tabs && <div className="tx-panel-head-tabs">{tabs}</div>}
        {actions && <div className="tx-panel-head-actions">{actions}</div>}
      </div>
    </header>
  );
}
