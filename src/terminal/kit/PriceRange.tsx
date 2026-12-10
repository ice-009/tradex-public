import { cx } from "./logic";
import { priceRangeLayout } from "./rangeLayout";

// PriceRange (#147): a trade's stop, entry and target as one small horizontal
// bar instead of a sentence: the risk band (stop → entry) and the reward band
// (entry → target, faded and open-ended for a trailing or time exit), with an
// optional marker at the last price. Long or short, the stop is on the left.
// The numbers themselves sit next to it; the bar is an image to assistive tech.

export interface PriceRangeProps {
  stop: number;
  entry: number;
  target: number | null;
  last?: number | null;
  /** What the bar says, e.g. "Stop 923.30, entry 958.05, target 1,020". */
  label: string;
  className?: string;
}

export function PriceRange({ stop, entry, target, last = null, label, className }: PriceRangeProps) {
  const layout = priceRangeLayout({ stop, entry, target, last });
  if (!layout) return <span className="tx-spark-none">–</span>;
  const pct = (x: number) => `${x * 100}%`;
  return (
    <span className={cx("tx-prange", className)} role="img" aria-label={label} title={label}>
      <span className="tx-prange-track">
        <span className="tx-prange-risk" style={{ left: pct(layout.stop), width: pct(layout.entry - layout.stop) }} />
        <span className={cx("tx-prange-reward", layout.target === null && "is-open")} style={{ left: pct(layout.entry), width: pct(layout.rewardEnd - layout.entry) }} />
        <span className="tx-prange-mark is-stop" style={{ left: pct(layout.stop) }} />
        <span className="tx-prange-mark is-entry" style={{ left: pct(layout.entry) }} />
        {layout.target !== null && <span className="tx-prange-mark is-target" style={{ left: pct(layout.target) }} />}
        {layout.last !== null && <span className="tx-prange-now" style={{ left: pct(layout.last) }} />}
      </span>
    </span>
  );
}
