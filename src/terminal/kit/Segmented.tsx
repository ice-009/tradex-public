import type { ReactNode } from "react";
import { cx } from "./logic";

// Segmented (#145): pick one of 2–5 short options that are all worth seeing at
// once (Cash / Futures, 1D 1W 1M, All / Highs / Lows). One style for the whole
// terminal, replacing .tx-bt-seg and the per-panel variants. More options, or
// long labels: use Select.

export interface SegmentedOption<T extends string | number> {
  value: T;
  label: ReactNode;
  /** Accessible name when the label is a glyph or an abbreviation. */
  ariaLabel?: string;
  title?: string;
  disabled?: boolean;
}

export interface SegmentedProps<T extends string | number> {
  /** What is being picked, e.g. "Instrument" (the group's accessible name). */
  label: string;
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: "sm" | "md";
  className?: string;
}

export function Segmented<T extends string | number>({ label, options, value, onChange, size = "md", className }: SegmentedProps<T>) {
  return (
    <div role="group" aria-label={label} className={cx("tx-segmented", size === "sm" && "is-sm", className)}>
      {options.map((option) => {
        const on = option.value === value;
        return (
          <button
            key={String(option.value)}
            type="button"
            aria-pressed={on}
            aria-label={option.ariaLabel}
            title={option.title}
            disabled={option.disabled}
            className={cx(on && "is-active")}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
