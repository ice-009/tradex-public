// The UI kit's pure helpers (#145): class names, keyboard roving for tabs,
// popover placement, bar geometry and tones. No React and no DOM, so they are
// unit-tested in node (logic.test.ts); the components in this folder call them.

/** Join class names, skipping empty ones: cx("a", on && "b") → "a b". */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

/** The colour role of a state: direction (pos/neg), attention (warn), plain information. */
export type Tone = "neutral" | "pos" | "neg" | "warn" | "info" | "accent";

/** Up is pos, down is neg, zero or unknown is neutral. */
export function toneOf(value: number | null | undefined): Tone {
  if (value === null || value === undefined || !Number.isFinite(value) || value === 0) return "neutral";
  return value > 0 ? "pos" : "neg";
}

/** A signed number with a real minus sign and a plus for gains: 1.2 → "+1.20", −0.5 → "−0.50". */
export function signed(value: number, digits = 2): string {
  const text = Math.abs(value).toFixed(digits);
  if (Number(text) === 0) return (0).toFixed(digits);
  return (value < 0 ? "−" : "+") + text;
}

// ------------------------------------------------------------------ tabs

/**
 * Which tab a key moves to (WAI-ARIA tabs: arrows wrap, Home/End jump), skipping
 * disabled tabs; null when the key isn't a tab key or nothing is enabled.
 */
export function nextTab(current: number, key: string, enabled: readonly boolean[]): number | null {
  const count = enabled.length;
  if (!enabled.some(Boolean)) return null;
  const scan = (from: number, step: 1 | -1) => {
    for (let i = 1; i <= count; i++) {
      const at = (((from + step * i) % count) + count) % count;
      if (enabled[at]) return at;
    }
    return null;
  };
  switch (key) {
    case "ArrowRight":
      return scan(current, 1);
    case "ArrowLeft":
      return scan(current, -1);
    case "Home":
      return scan(-1, 1);
    case "End":
      return scan(count, -1);
    default:
      return null;
  }
}

/**
 * The scroll offset that brings an item wholly into a horizontally scrolling
 * strip, moving as little as possible (the strip's own scroll, never the page's:
 * scrollIntoView can scroll the whole terminal sideways on a phone, see #139).
 */
export function revealOffset(scrollLeft: number, stripWidth: number, itemLeft: number, itemWidth: number, pad = 16): number {
  if (itemLeft - pad < scrollLeft) return Math.max(0, itemLeft - pad);
  if (itemLeft + itemWidth + pad > scrollLeft + stripWidth) return Math.max(0, itemLeft + itemWidth + pad - stripWidth);
  return scrollLeft;
}

// ------------------------------------------------------------------ popovers

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Where an InfoTip's popover goes: under its button, else above when there is
 * more room there, aligned to the button's left edge and kept inside the window.
 */
export function placePopover(anchor: Box, tip: { width: number; height: number }, view: { width: number; height: number }, gap = 6, margin = 8): { left: number; top: number; side: "below" | "above" } {
  const below = anchor.top + anchor.height + gap;
  const roomBelow = view.height - below - margin;
  const roomAbove = anchor.top - gap - margin;
  const side = tip.height <= roomBelow || roomBelow >= roomAbove ? "below" : "above";
  const top = side === "below" ? below : anchor.top - gap - tip.height;
  const maxLeft = view.width - margin - tip.width;
  const left = Math.max(margin, Math.min(anchor.left - 4, maxLeft));
  return { left: Math.round(left), top: Math.round(Math.max(margin, top)), side };
}

// ------------------------------------------------------------------ bars

/**
 * A bar growing from a centre line: positive values to the right, negative to
 * the left, |value| / max of the half-width. Percentages of the track.
 */
export function divergingBar(value: number, max: number): { left: number; width: number; tone: Tone } {
  if (!Number.isFinite(value) || !(max > 0) || value === 0) return { left: 50, width: 0, tone: "neutral" };
  const width = Math.min(50, (50 * Math.abs(value)) / max);
  return value > 0 ? { left: 50, width, tone: "pos" } : { left: 50 - width, width, tone: "neg" };
}

/** A 0..1 share of a ring's circumference for value of max, clamped. */
export function ringShare(value: number, max: number): number {
  if (!(max > 0) || !Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value / max));
}

/** SVG polyline points for a sparkline in a width × height box (1 px inset); "" for fewer than 2 points. */
export function sparkPoints(values: readonly number[], width: number, height: number): string {
  const finite = values.filter(Number.isFinite);
  if (finite.length < 2) return "";
  const min = Math.min(...finite);
  const extent = Math.max(...finite) - min;
  return finite
    .map((v, i) => {
      const x = 1 + (i * (width - 2)) / (finite.length - 1);
      const y = extent ? height - 1 - ((height - 2) * (v - min)) / extent : height / 2;
      return `${round1(x)},${round1(y)}`;
    })
    .join(" ");
}

const round1 = (n: number) => Math.round(n * 10) / 10;

// ------------------------------------------------------------------ checks

export type CheckState = "pass" | "hold" | "fail" | "unknown";

export interface CheckItem {
  label: string;
  state: CheckState;
  /** Why, when it isn't a pass (the hover text). */
  detail?: string;
}

/** How many checks pass, for a "5 of 7" ring. */
export const passedCount = (items: readonly CheckItem[]) => items.filter((item) => item.state === "pass").length;

/** Consecutive options with the same `group` as one run (an <optgroup> when grouped). */
export function groupRuns<O extends { group?: string }>(options: readonly O[]): Array<{ group: string | undefined; options: O[] }> {
  const runs: Array<{ group: string | undefined; options: O[] }> = [];
  for (const option of options) {
    const last = runs.at(-1);
    if (last && last.group === option.group) last.options.push(option);
    else runs.push({ group: option.group, options: [option] });
  }
  return runs;
}
