import type { SupportLineOverlay } from "./types";

// Layout for the support levels the Dip finder draws over the price pane
// (issue #113). Pure, so the canvas code in engine.ts only paints what this
// returns (tested in supportLines.test.ts): lines outside the pane are
// dropped, and lines too close to label apart share one label ("200-day ·
// Swing low ×2"), so a cluster of supports reads as one zone instead of a
// pile of overlapping text.

export interface SupportLineLayout {
  /** Pixel row of the line (already snapped to the half pixel). */
  y: number;
  price: number;
  /** The label to paint, with the price; null when a neighbour carries it. */
  label: string | null;
  nearest: boolean;
}

/** Lines closer than this (px) share a label. */
export const SUPPORT_LABEL_GAP = 15;

export function layoutSupportLines(
  lines: readonly SupportLineOverlay[],
  toY: (price: number) => number,
  top: number,
  bottom: number,
  formatPrice: (price: number) => string,
  gap = SUPPORT_LABEL_GAP,
): SupportLineLayout[] {
  const placed = lines
    .filter((line) => Number.isFinite(line.price) && line.price > 0)
    .map((line) => ({ ...line, y: Math.round(toY(line.price)) + 0.5 }))
    .filter((line) => Number.isFinite(line.y) && line.y >= top && line.y <= bottom)
    .sort((a, b) => a.y - b.y);

  // Group neighbours top-down; each group is labelled once, on its nearest support (else its first line).
  const out: SupportLineLayout[] = [];
  let group: typeof placed = [];
  const flush = () => {
    if (!group.length) return;
    const carrier = group.find((line) => line.nearest) ?? group[0];
    const label = `${group.map((line) => line.label).join(" · ")} ${formatPrice(carrier.price)}`;
    for (const line of group) out.push({ y: line.y, price: line.price, label: line === carrier ? label : null, nearest: line.nearest });
    group = [];
  };
  for (const line of placed) {
    if (group.length && line.y - group[group.length - 1].y >= gap) flush();
    group.push(line);
  }
  flush();
  return out;
}
