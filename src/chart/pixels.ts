// Pixel maths for a sharp chart (#160). The engine lays candles, volume bars and
// hairlines out in device pixels, so they never straddle two pixels and blur, and
// measures how fast a drag pan was released for its glide. Pure; tested in pixels.test.ts.

/**
 * Candle body and wick widths in device pixels for a bar spacing (CSS px) and DPR:
 * the body is about ¾ of the spacing, leaves at least one device pixel between
 * neighbours, and differs from the wick by an even number of pixels so the wick
 * sits exactly in its middle. At tight zooms the body shrinks to the wick.
 */
export function candleWidths(barSpacing: number, dpr: number): { body: number; wick: number } {
  const wick = Math.max(1, Math.floor(dpr));
  const spacing = barSpacing * dpr;
  let body = Math.floor(spacing * 0.75);
  if (spacing >= 3) body = Math.min(body, Math.floor(spacing) - 1);
  if ((body - wick) % 2 !== 0) body -= 1;
  return { body: Math.max(wick, body), wick };
}

/** Left edge, in device pixels, of a candle body of `body` device pixels centred on the bar's x (CSS px). */
export function candleLeft(x: number, body: number, dpr: number): number {
  return Math.round(x * dpr - body / 2);
}

/**
 * Release speed of a drag (px/ms, positive = moving right) from its recent samples:
 * the distance over the last ~100 ms, or 0 when the pointer had stopped before release.
 */
export function releaseVelocity(samples: ReadonlyArray<{ x: number; t: number }>, releasedAt: number): number {
  if (samples.length < 2) return 0;
  const last = samples[samples.length - 1];
  if (releasedAt - last.t > 50) return 0;
  const first = samples.find((sample) => last.t - sample.t <= 100) ?? samples[0];
  const dt = last.t - first.t;
  return dt > 0 ? (last.x - first.x) / dt : 0;
}

/** A CSS-pixel coordinate on which a `width` CSS-px line is sharp (it covers whole device pixels). */
export function crispLine(value: number, dpr: number, width = 1): number {
  const w = Math.max(1, Math.round(width * dpr));
  return (Math.round(value * dpr - w / 2) + w / 2) / dpr;
}
