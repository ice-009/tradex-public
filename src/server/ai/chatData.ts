import "server-only";

import { getQuotes } from "@/server/services/quotes";
import { planForToday } from "@/server/services/brief";
import { strategyEvidence } from "@/server/services/evidence";
import { liveBoard } from "@/server/services/flow";
import { getResultsWindow } from "@/server/services/results";
import { runScreener } from "@/server/services/screener";
import { listTrades } from "@/server/services/trades";
import { valueScreen } from "@/server/services/valueScreen";
import type { ChatSources } from "./chatTools";

// Ask anything (#165): the chat tools' data, from the same read-only services
// the terminal's routes use. One instance per answer: each service is called
// at most once per answer (the screener and the evidence table serve several
// tools), and never written to.

/** Call `load` once; later calls share the first promise. */
function once<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
  return () => (pending ??= load());
}

/** The data sources for one answer, for the signed-in `email`. */
export function chatSources(email: string): ChatSources {
  const trades = once(() => listTrades(email));
  const screener = once(() => runScreener("fno", true, null));
  const evidence = once(() => strategyEvidence(null, null));
  const value = once(() => valueScreen(null));
  const results = once(() => getResultsWindow());
  const boards = new Map<string, ReturnType<typeof liveBoard>>();
  return {
    now: () => Date.now(),
    sealedPlan: (day) => planForToday(day),
    trades,
    flowBoard: (instrument) => {
      if (!boards.has(instrument)) boards.set(instrument, liveBoard(instrument));
      return boards.get(instrument)!;
    },
    quotes: (symbols) => getQuotes(symbols),
    screener,
    evidence,
    value,
    results,
  };
}
