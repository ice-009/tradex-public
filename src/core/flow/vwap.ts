import type { Bar } from "../types";
import type { IntradaySetup } from "./types";

export function flowVwap(bars: readonly Bar[]): IntradaySetup["vwap"] {
  let volume = 0, mean = 0, m2 = 0;
  for (const b of bars) {
    if (!(b.volume > 0)) continue;
    const price = (b.high + b.low + b.close) / 3;
    const delta = price - mean;
    volume += b.volume;
    mean += delta * b.volume / volume;
    m2 += b.volume * delta * (price - mean);
  }
  if (!volume) return null;
  const sd = Math.sqrt(Math.max(0, m2 / volume));
  return { value: mean, upper: mean + sd, lower: mean - sd };
}
