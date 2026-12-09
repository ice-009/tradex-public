"use client";

import { jumpTooltip, type JumpCheck } from "@/core/screener/jumpCheck";
import { useJump } from "@/client/screenerFeed";

// The jump check (#121): a small chip next to a stock's price saying what kind
// of move its latest completed session was — a breakout or a results jump
// (positive tone), a downtrend bounce, a faded spike or a big drop (cautious),
// a low-volume pop (neutral). The tooltip gives the numbers and the study's
// line. Colours are theme tokens (globals.css, .tx-jump), so it reads in both
// themes. Nothing is fetched: the screener feed already carries the checks.

/** The chip for a check; nothing for "none". */
export function JumpChip({ check, compact = false }: { check: JumpCheck | null | undefined; compact?: boolean }) {
  if (!check || check.label === "none") return null;
  const tip = jumpTooltip(check);
  return (
    <span className={`tx-jump is-${check.tone}${compact ? " is-compact" : ""}`} title={tip} aria-label={tip} data-jump={check.label}>
      {check.title}
    </span>
  );
}

/** The chip for a symbol, from the screener feed (nothing when the stock isn't in its universe or had no labelled move). */
export function SymbolJumpChip({ symbol, compact }: { symbol: string; compact?: boolean }) {
  const check = useJump(symbol);
  return <JumpChip check={check} compact={compact} />;
}
