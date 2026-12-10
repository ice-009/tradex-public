"use client";

import { useEffect, useState } from "react";
import { formatCompact, formatPrice } from "@/core/format";
import { getSymbolInfo, type Quote, type SymbolInfo } from "@/client/marketData";
import { Pill, cx, signed, toneOf } from "./kit";
import "./shell.css";

// The Setup side panel's day card (#146, #159): the stock's name and type, the
// day's range as a bar and its numbers. The panel's header shows the symbol,
// last price and change; the setup card sits above this.

/** Where the last price sits in the day's range, 0–100, or null without a range. */
const rangeShare = (quote: Quote) => (quote.high > quote.low ? Math.min(100, Math.max(0, ((quote.ltp - quote.low) / (quote.high - quote.low)) * 100)) : null);

/** The day card (the panel's header shows the price): name and type, the day's range and its numbers. */
export function SymbolDetails({ symbol, quote }: { symbol: string; quote?: Quote }) {
  const [info, setInfo] = useState<SymbolInfo | null>(null);

  useEffect(() => {
    let cancelled = false;
    getSymbolInfo(symbol)
      .then((result) => !cancelled && setInfo(result))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [symbol]);

  const share = quote ? rangeShare(quote) : null;
  return (
    <div className="tx-symcard">
      <div className="tx-symcard-name">
        <span>{info?.name && info.symbol === symbol ? info.name : symbol}</span>
        <Pill>{info?.type ?? "stock"}</Pill>
      </div>
      {quote ? (
        <>
          <div className="tx-range">
            <div className="tx-range-labels">
              <span>{formatPrice(quote.low)}</span>
              <span>Day range</span>
              <span>{formatPrice(quote.high)}</span>
            </div>
            <div className="tx-range-track">{share !== null && <div className="tx-range-marker" style={{ left: `${share}%` }} />}</div>
          </div>
          <dl className="tx-stats">
            <div><dt>Open</dt><dd>{formatPrice(quote.open)}</dd></div>
            <div><dt>Prev</dt><dd>{formatPrice(quote.prevClose)}</dd></div>
            <div><dt>High</dt><dd>{formatPrice(quote.high)}</dd></div>
            <div><dt>Low</dt><dd>{formatPrice(quote.low)}</dd></div>
            <div><dt>Change</dt><dd className={cx("tx-tone", `tone-${toneOf(quote.ch)}`)}>{signed(quote.ch, 2)}</dd></div>
            <div><dt>Volume</dt><dd>{quote.volume > 0 ? formatCompact(quote.volume) : "—"}</dd></div>
          </dl>
        </>
      ) : (
        <p className="tx-symcard-wait">Waiting for a price…</p>
      )}
    </div>
  );
}
