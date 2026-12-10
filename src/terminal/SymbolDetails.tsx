"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { formatCompact, formatPrice } from "@/core/format";
import { getSymbolInfo, type Quote, type SymbolInfo } from "@/client/marketData";
import { useScreenerFeed } from "@/client/screenerFeed";
import { Glyph, Pill, cx, signed, toneOf } from "./kit";
import "./shell.css";

// The right rail's symbol card (#146). Collapsed by default to one strip (symbol,
// last price, change, the day's range as a bar, a pill when the stock has a
// setup), so the side panel above it gets the sidebar's full height. A click
// opens the setup card (passed in as children) and the day's numbers. Open or
// closed is remembered per device (localStorage).

const OPEN_KEY = "tradex.symbolCardOpen";
const listeners = new Set<() => void>();

function readOpen(): boolean {
  try {
    return window.localStorage.getItem(OPEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function setSymbolCardOpen(open: boolean) {
  try {
    window.localStorage.setItem(OPEN_KEY, open ? "1" : "0");
  } catch {
    // private window: open for this page only
  }
  memo = open;
  for (const listener of listeners) listener();
}

let memo: boolean | null = null;
export function useSymbolCardOpen(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => (memo ??= readOpen()),
    () => false,
  );
}

/** Where the last price sits in the day's range, 0–100, or null without a range. */
const rangeShare = (quote: Quote) => (quote.high > quote.low ? Math.min(100, Math.max(0, ((quote.ltp - quote.low) / (quote.high - quote.low)) * 100)) : null);

/** The strip: always shown; a button that opens or closes the card. */
export function SymbolStrip({ symbol, quote, open }: { symbol: string; quote?: Quote; open: boolean }) {
  const idea = useScreenerFeed((feed) => feed.ideas.get(symbol));
  const tone = quote ? toneOf(quote.ch) : "neutral";
  const share = quote ? rangeShare(quote) : null;
  return (
    <button
      type="button"
      className={cx("tx-symstrip", open && "is-open")}
      aria-expanded={open}
      aria-controls="tx-symcard"
      title={open ? "Hide details" : "Show details"}
      onClick={() => setSymbolCardOpen(!open)}
    >
      <span className="tx-symstrip-symbol">{symbol}</span>
      {idea && !open && (
        <Pill tone="accent" className="tx-symstrip-setup">
          {idea.hits.length === 1 ? "Setup" : `${idea.hits.length} setups`}
        </Pill>
      )}
      <span className="tx-symstrip-price">{quote ? formatPrice(quote.ltp) : "—"}</span>
      {quote && <span className={cx("tx-symstrip-chg tx-tone", `tone-${tone}`)}>{`${signed(quote.chp, 2)}%`}</span>}
      {!open && share !== null && (
        <span className="tx-symstrip-range" role="img" aria-label={`Day range ${formatPrice(quote!.low)} to ${formatPrice(quote!.high)}`}>
          <i style={{ left: `${share}%` }} />
        </span>
      )}
      <Glyph.chevronDown size={14} className="tx-symstrip-chevron" />
    </button>
  );
}

/** The card's body under the strip (which shows the price): name and type, the day's range and its numbers. */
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
