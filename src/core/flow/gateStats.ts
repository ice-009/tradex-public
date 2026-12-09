// Statistics for the Flow research gate (docs/research/flow-gate.md). Pure.
//
//  - clusteredMean: a mean with a cluster-robust standard error, clusters = trading days. Picks on
//    the same day share the market's move, so treating them as independent overstates t.
//      se = √(G/(G−1) · Σ_g (Σ_{i∈g} (x_i − x̄))²) ÷ n
//    (the CR1-style small-sample factor; the same estimator as flowStats in score.ts).
//  - deflatedSharpe: Bailey & López de Prado (2014), "The Deflated Sharpe Ratio: Correcting for
//    Selection Bias, Backtest Overfitting and Non-Normality", Journal of Portfolio Management 40(5).
//    The probabilistic Sharpe ratio (Bailey & López de Prado 2012) of the observed SR against the
//    expected maximum SR of N unskilled trials:
//      SR₀ = √V · ((1 − γ)·Φ⁻¹(1 − 1/N) + γ·Φ⁻¹(1 − 1/(N·e))),  γ = Euler–Mascheroni
//      DSR = Φ((SR − SR₀)·√(T − 1) ÷ √(1 − γ₃·SR + (γ₄ − 1)/4 · SR²))
//    with SR non-annualized (per observation), γ₃ the skewness and γ₄ the (non-excess) kurtosis of
//    the T observations, and V the variance of the SR estimates across the N trials.

const EULER_GAMMA = 0.5772156649015329;

export interface ClusteredMean {
  n: number;
  clusters: number;
  mean: number | null;
  se: number | null;
  /** mean ÷ se; null without two clusters or with zero spread. */
  t: number | null;
}

export function clusteredMean(rows: ReadonlyArray<{ cluster: number | string; x: number }>): ClusteredMean {
  const n = rows.length;
  if (!n) return { n, clusters: 0, mean: null, se: null, t: null };
  const mean = rows.reduce((sum, row) => sum + row.x, 0) / n;
  const sums = new Map<number | string, number>();
  for (const row of rows) sums.set(row.cluster, (sums.get(row.cluster) ?? 0) + row.x - mean);
  const g = sums.size;
  if (g < 2) return { n, clusters: g, mean, se: null, t: null };
  let ss = 0;
  for (const v of sums.values()) ss += v * v;
  const se = Math.sqrt((g / (g - 1)) * ss) / n;
  return { n, clusters: g, mean, se, t: se > 0 ? mean / se : null };
}

export interface Moments {
  n: number;
  mean: number;
  /** Sample standard deviation (n − 1). */
  sd: number;
  /** Skewness m₃ ÷ m₂^1.5 and kurtosis m₄ ÷ m₂² from central moments (normal: 0 and 3). */
  skew: number;
  kurt: number;
}

export function moments(values: readonly number[]): Moments | null {
  const n = values.length;
  if (n < 2) return null;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  let m2 = 0, m3 = 0, m4 = 0;
  for (const v of values) {
    const d = v - mean;
    m2 += d * d;
    m3 += d * d * d;
    m4 += d * d * d * d;
  }
  const sd = Math.sqrt(m2 / (n - 1));
  m2 /= n; m3 /= n; m4 /= n;
  return { n, mean, sd, skew: m2 > 0 ? m3 / m2 ** 1.5 : 0, kurt: m2 > 0 ? m4 / (m2 * m2) : 3 };
}

/** Standard normal CDF (erfc by Chebyshev fit, |error| < 1.2e-7). */
export function normalCdf(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.5 * x);
  const erfc = t * Math.exp(-x * x - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 +
    t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return z >= 0 ? 1 - erfc / 2 : erfc / 2;
}

/** Standard normal quantile (Acklam's rational approximation, relative error < 1.2e-9). */
export function normalQuantile(p: number): number {
  if (!(p > 0 && p < 1)) return p === 0 ? -Infinity : p === 1 ? Infinity : NaN;
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const low = 0.02425;
  if (p < low) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - low) return -normalQuantile(1 - p);
  const q = p - 0.5, r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/** Expected maximum Sharpe ratio of `trials` unskilled strategies whose SR estimates have variance `variance` (SR₀). */
export function expectedMaxSharpe(variance: number, trials: number): number {
  if (trials < 2 || !(variance > 0)) return 0;
  return Math.sqrt(variance) * ((1 - EULER_GAMMA) * normalQuantile(1 - 1 / trials) + EULER_GAMMA * normalQuantile(1 - 1 / (trials * Math.E)));
}

/** Probability that the true Sharpe exceeds `benchmark` given T observations with this skew and kurtosis (PSR; DSR when benchmark = SR₀). */
export function probabilisticSharpe(sr: number, benchmark: number, observations: number, skew: number, kurt: number): number | null {
  const denominator = 1 - skew * sr + ((kurt - 1) / 4) * sr * sr;
  if (observations < 2 || !(denominator > 0)) return null;
  return normalCdf(((sr - benchmark) * Math.sqrt(observations - 1)) / Math.sqrt(denominator));
}

export interface DeflatedSharpe {
  sr: number;
  sr0: number;
  observations: number;
  skew: number;
  kurt: number;
  dsr: number | null;
}

/**
 * Deflated Sharpe for each trial's per-period returns, deflated by all of them: V is the variance
 * of the trials' SR estimates and N = `trials` (≥ the number of series given, to count trials whose
 * SR could not be estimated). Null for a series without spread.
 */
export function deflatedSharpes(series: ReadonlyArray<readonly number[]>, trials = series.length): Array<DeflatedSharpe | null> {
  const stats = series.map((returns) => {
    const m = moments(returns);
    return m && m.sd > 0 ? { m, sr: m.mean / m.sd } : null;
  });
  const srs = stats.flatMap((s) => (s ? [s.sr] : []));
  const mean = srs.reduce((a, b) => a + b, 0) / (srs.length || 1);
  const variance = srs.length > 1 ? srs.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (srs.length - 1) : 0;
  const sr0 = expectedMaxSharpe(variance, trials);
  return stats.map((s) => s && {
    sr: s.sr, sr0, observations: s.m.n, skew: s.m.skew, kurt: s.m.kurt,
    dsr: probabilisticSharpe(s.sr, sr0, s.m.n, s.m.skew, s.m.kurt),
  });
}
