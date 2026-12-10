import type { ReactNode } from "react";
import { cx } from "./logic";

// DataTable (#145): the one table style. A wrapper that scrolls sideways inside
// its panel on a narrow screen (never the page), a sticky header, row hover,
// tabular numbers. Write the <thead>/<tbody> yourself and mark cells:
//   .is-num     right-aligned number (header and cells)
//   .is-wrap    a cell that may wrap (a question, a note)
//   .is-sticky  the first column stays put while the table scrolls sideways
//   tr.is-group a group heading row (<th colSpan scope="colgroup">)
//   tr.is-clickable / tr.is-active  rows that open something / the open one

export interface DataTableProps {
  children: ReactNode;
  /** Names the table for assistive tech (a <caption> only screen readers see). */
  caption?: string;
  /** Tighter rows for dense side panels. */
  dense?: boolean;
  /** Cap the height and scroll inside (the header stays put). */
  maxHeight?: number;
  className?: string;
}

export function DataTable({ children, caption, dense, maxHeight, className }: DataTableProps) {
  return (
    <div className={cx("tx-table-wrap", className)} style={maxHeight ? { maxHeight } : undefined}>
      <table className={cx("tx-table", dense && "is-dense")}>
        {caption && <caption className="tx-sr-only">{caption}</caption>}
        {children}
      </table>
    </div>
  );
}
