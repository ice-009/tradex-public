import { cx, divergingBar, ringShare, sparkPoints, type Tone } from "./logic";

// Small inline graphics (#145) that replace a sentence about a number:
// DivergingBar  a bar from a centre line, right for positive (pos), left for negative (neg): strength, sector flow, R
// Sparkline     a day path or a short history
// ProgressRing  "3 of 5" as a ring (slots used, checks passed)
// SplitBar      up against down (breadth, advancers / decliners)
// Each takes an accessible label: the graphic is an image to assistive tech.

export interface DivergingBarProps {
  value: number;
  /** The |value| that fills half the track; share one max across rows so they compare. */
  max: number;
  /** What the bar says, e.g. "Strength 1.10×, 98th percentile". */
  label: string;
  /** Text after the bar (the number itself), quiet. */
  valueText?: string;
  className?: string;
}

export function DivergingBar({ value, max, label, valueText, className }: DivergingBarProps) {
  const bar = divergingBar(value, max);
  return (
    <span className={cx("tx-dbar", className)} role="img" aria-label={label} title={label}>
      <span className="tx-dbar-track">
        <span className={cx("tx-dbar-fill", `tone-${bar.tone}`)} style={{ left: `${bar.left}%`, width: `${bar.width}%` }} />
      </span>
      {valueText && <span className={cx("tx-dbar-value", `tone-${bar.tone}`)}>{valueText}</span>}
    </span>
  );
}

export interface SparklineProps {
  values: readonly number[];
  label: string;
  width?: number;
  height?: number;
  /** pos / neg for a directional line; neutral follows the text colour. */
  tone?: Tone;
  className?: string;
}

export function Sparkline({ values, label, width = 64, height = 22, tone = "neutral", className }: SparklineProps) {
  const points = sparkPoints(values, width, height);
  if (!points) return <span className="tx-spark-none">–</span>;
  return (
    <svg className={cx("tx-spark", `tone-${tone}`, className)} width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export interface ProgressRingProps {
  value: number;
  max: number;
  /** e.g. "3 of 5 slots used". */
  label: string;
  /** Text in the middle; defaults to the value. */
  text?: string;
  size?: number;
  tone?: Tone;
  className?: string;
}

export function ProgressRing({ value, max, label, text, size = 28, tone = "accent", className }: ProgressRingProps) {
  const r = 10;
  const length = 2 * Math.PI * r;
  const share = ringShare(value, max);
  return (
    <span className={cx("tx-ring", `tone-${tone}`, className)} role="img" aria-label={label} title={label} style={{ width: size, height: size }}>
      <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
        <circle cx="12" cy="12" r={r} className="tx-ring-track" />
        <circle cx="12" cy="12" r={r} className="tx-ring-fill" strokeDasharray={`${share * length} ${length}`} transform="rotate(-90 12 12)" />
      </svg>
      <span className="tx-ring-text">{text ?? value}</span>
    </span>
  );
}

export interface SplitBarProps {
  up: number;
  down: number;
  /** e.g. "Breadth: 34 up, 12 down". */
  label: string;
  className?: string;
}

export function SplitBar({ up, down, label, className }: SplitBarProps) {
  const total = up + down;
  return (
    <span className={cx("tx-split", className)} role="img" aria-label={label} title={label}>
      <span className="tx-split-up">{up}</span>
      <span className="tx-split-track" aria-hidden="true">
        {total > 0 ? (
          <>
            {up > 0 && <span className="is-up" style={{ flex: up }} />}
            {down > 0 && <span className="is-down" style={{ flex: down }} />}
          </>
        ) : (
          <span className="is-none" />
        )}
      </span>
      <span className="tx-split-down">{down}</span>
    </span>
  );
}
