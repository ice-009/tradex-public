// Pure layout and selection helpers shared by Backtest and Lab.

export interface Span {
  /** Percent of the track from the left. */
  left: number;
  /** Percent of the track. */
  width: number;
}

export interface PeriodTrack {
  /** The whole track: the union of the stored history and the selected period. */
  from: number;
  to: number;
  /** The stored history (null when nothing is stored yet). */
  stored: Span | null;
  /** The selected period. */
  selected: Span;
  /** The selected period reaches before the stored history (read from the hub's archive). */
  archive: boolean;
}

const clampPct = (value: number) => Math.min(100, Math.max(0, value));

/**
 * The period track: stored history and the selected period on one time axis.
 * `selected.from` / `selected.to` null mean "from the start" / "to the end" of
 * the stored history. Null when there is nothing to draw.
 */
export function periodTrack(stored: { from: number; to: number } | null, selected: { from: number | null; to: number | null }): PeriodTrack | null {
  const selFrom = selected.from ?? stored?.from ?? null;
  const selTo = selected.to ?? stored?.to ?? null;
  if (selFrom === null || selTo === null) return null;
  const from = Math.min(selFrom, stored?.from ?? selFrom);
  const to = Math.max(selTo, stored?.to ?? selTo);
  const span = to - from || 1;
  const at = (t: number) => clampPct(((t - from) / span) * 100);
  const piece = (a: number, b: number): Span => {
    const left = at(Math.min(a, b));
    return { left, width: Math.max(0, at(Math.max(a, b)) - left) };
  };
  return {
    from,
    to,
    stored: stored ? piece(stored.from, stored.to) : null,
    selected: piece(selFrom, selTo),
    archive: stored ? selFrom < stored.from : false,
  };
}

/**
 * The first clause of a description, for one line under a select: up to the
 * first parenthesis, full stop or semicolon. The whole text goes in an InfoTip.
 */
export function firstClause(text: string): string {
  const cut = text.search(/\s\(|\.\s|;\s|\.$/);
  const head = (cut > 0 ? text.slice(0, cut) : text).replace(/[,:\s]+$/, "").trim();
  const words = (head.length >= 12 ? head : text.trim()).split(/\s+/);
  return words.length > 10 ? `${words.slice(0, 9).join(" ")}…` : words.join(" ");
}

/** Toggle a number in a sorted list (the horizon chips); the list stays sorted. */
export function toggleSorted(list: readonly number[], value: number): number[] {
  return list.includes(value) ? list.filter((entry) => entry !== value) : [...list, value].sort((a, b) => a - b);
}

/** Each count as a share of the largest (0–1), for a row of small bars. */
export function shareOfMax(counts: readonly number[]): number[] {
  const max = Math.max(0, ...counts);
  return counts.map((count) => (max > 0 ? Math.max(0, count) / max : 0));
}

/** A colour class for a signed number: "is-up", "is-down" or "" (zero, missing). */
export function upDown(value: number | null | undefined): string {
  return value === null || value === undefined || !Number.isFinite(value) || value === 0 ? "" : value > 0 ? "is-up" : "is-down";
}
