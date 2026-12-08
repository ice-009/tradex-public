// Small numeric helpers for the value screen (issue #105), written to behave
// like the pandas/numpy calls of the Python reference they replace, so the
// port can be checked against its CSVs:
//
//  - Missing is NaN inside the engine (as in pandas) and becomes null only on
//    the way out (`nullable`): a formula can then be written once, the way the
//    reference wrote it, and NaN propagates exactly as it did there.
//  - `percentRank` is pandas' `rank(pct=True)`: average rank for ties, NaN
//    stays NaN, divided by the number of values present.
//  - `quantile` is pandas' default (linear interpolation, NaN skipped).
//  - `std` takes the degrees of freedom: pandas' default is 1, numpy's 0.

export const isNum = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);

/** null/undefined/±Infinity → NaN. */
export const num = (value: number | null | undefined): number => (isNum(value) ? value : NaN);

/** NaN/±Infinity → null, rounded to `digits` decimals when given. */
export function nullable(value: number, digits?: number): number | null {
  if (!Number.isFinite(value)) return null;
  if (digits === undefined) return value;
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

const present = (values: readonly number[]) => values.filter((value) => Number.isFinite(value));

/** Mean of the values present (NaN when none): pandas' `mean(skipna=True)`, numpy's `nanmean`. */
export function mean(values: readonly number[]): number {
  const list = present(values);
  if (!list.length) return NaN;
  let sum = 0;
  for (const value of list) sum += value;
  return sum / list.length;
}

/** Sum of the values present (0 when none): numpy's `nansum`. */
export function nansum(values: readonly number[]): number {
  let sum = 0;
  for (const value of values) if (Number.isFinite(value)) sum += value;
  return sum;
}

export function median(values: readonly number[]): number {
  const list = present(values).sort((a, b) => a - b);
  if (!list.length) return NaN;
  const mid = list.length >> 1;
  return list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2;
}

/** Standard deviation of the values present; `ddof` 1 is pandas' default, 0 numpy's. */
export function std(values: readonly number[], ddof: 0 | 1 = 1): number {
  const list = present(values);
  if (list.length - ddof <= 0) return NaN;
  const m = mean(list);
  let sum = 0;
  for (const value of list) sum += (value - m) ** 2;
  return Math.sqrt(sum / (list.length - ddof));
}

/** Sample covariance (ddof 1) of paired values; pairs with a NaN are skipped. */
export function covariance(a: readonly number[], b: readonly number[]): number {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < a.length; i += 1) {
    if (Number.isFinite(a[i]) && Number.isFinite(b[i])) {
      xs.push(a[i]);
      ys.push(b[i]);
    }
  }
  if (xs.length < 2) return NaN;
  const mx = mean(xs);
  const my = mean(ys);
  let sum = 0;
  for (let i = 0; i < xs.length; i += 1) sum += (xs[i] - mx) * (ys[i] - my);
  return sum / (xs.length - 1);
}

/** pandas' `Series.quantile(q)`: linear interpolation between the sorted values present. */
export function quantile(values: readonly number[], q: number): number {
  const list = present(values).sort((a, b) => a - b);
  if (!list.length) return NaN;
  const position = (list.length - 1) * q;
  const low = Math.floor(position);
  const high = Math.ceil(position);
  return list[low] + (list[high] - list[low]) * (position - low);
}

/** pandas' `rank(ascending)`: each value's average rank (1-based; ties share the average) among the values present. NaN in, NaN out. */
export function rank(values: readonly number[], ascending = true): number[] {
  const order = values
    .map((value, index) => ({ value, index }))
    .filter((entry) => Number.isFinite(entry.value))
    .sort((a, b) => (ascending ? a.value - b.value : b.value - a.value));
  const out = values.map(() => NaN);
  for (let start = 0; start < order.length; ) {
    let end = start;
    while (end + 1 < order.length && order[end + 1].value === order[start].value) end += 1;
    const average = (start + end + 2) / 2;
    for (let i = start; i <= end; i += 1) out[order[i].index] = average;
    start = end + 1;
  }
  return out;
}

/** pandas' `rank(pct=True, ascending)`: the average rank ÷ how many values are present. */
export function percentRank(values: readonly number[], ascending = true): number[] {
  const count = values.filter((value) => Number.isFinite(value)).length;
  return rank(values, ascending).map((value) => value / count);
}

/** numpy's `fmin`: the smaller of two values, or the one present. */
export const fmin = (a: number, b: number): number => (Number.isNaN(a) ? b : Number.isNaN(b) ? a : Math.min(a, b));

/** Compounded return of daily returns, NaN skipped: exp(Σ log1p r) − 1. */
export function compound(returns: readonly number[]): number {
  let sum = 0;
  for (const value of returns) if (Number.isFinite(value)) sum += Math.log1p(value);
  return Math.expm1(sum);
}
