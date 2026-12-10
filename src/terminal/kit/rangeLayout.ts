// The layout maths of PriceRange (#147): stop, entry, target and the last
// price on one horizontal scale measured in R (the entry-to-stop distance), so
// a long and a short draw the same way: the stop on the left, the reward to the
// right. Pure, tested in rangeLayout.test.ts.

export interface PriceRangeInput {
  stop: number;
  entry: number;
  /** None for a trailing or time exit: the reward side is drawn open-ended. */
  target: number | null;
  last?: number | null;
}

export interface PriceRangeLayout {
  /** Positions from 0 (left) to 1 (right). */
  stop: number;
  entry: number;
  target: number | null;
  last: number | null;
  /** Where the reward band ends: the target, or the right edge when open-ended. */
  rewardEnd: number;
  /** Reward ÷ risk to the target; null without a target. */
  rr: number | null;
}

/** Open-ended reward is drawn to 2R; the scale widens to fit a last price beyond the stop or the target. */
const OPEN_REWARD = 2;

export function priceRangeLayout({ stop, entry, target, last = null }: PriceRangeInput): PriceRangeLayout | null {
  const risk = entry - stop;
  if (!Number.isFinite(risk) || risk === 0) return null;
  const inR = (price: number) => (price - entry) / risk;
  const rr = target !== null && Number.isFinite(target) ? inR(target) : null;
  const lastR = last !== null && Number.isFinite(last) ? inR(last) : null;
  const lo = Math.min(-1, lastR ?? -1);
  const hi = Math.max(rr !== null && rr > 0 ? rr : OPEN_REWARD, lastR ?? 0);
  const at = (r: number) => Math.round(((r - lo) / (hi - lo)) * 1000) / 1000;
  return {
    stop: at(-1),
    entry: at(0),
    target: rr !== null ? at(rr) : null,
    last: lastR !== null ? at(lastR) : null,
    rewardEnd: rr !== null && rr > 0 ? at(rr) : 1,
    rr,
  };
}
