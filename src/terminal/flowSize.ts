import type { FlowLadder } from "@/core/flow/types";

// The setup sheet's size at Plan risk (#131): shares for cash, whole lots for
// futures, or, when none fit, why — the risk of one share or lot against the
// budget, or one lot's exposure against capital × leverage. Pure.

/** ₹ amount without paise, Indian grouping. */
const rupees = (value: number) => "₹" + Math.round(value).toLocaleString("en-IN");

/** The size at Plan risk: shares for cash, whole lots for futures (or why none fit). */
export function flowSize(input: {
  instrument: "cash" | "futures";
  ladder: Pick<FlowLadder, "z" | "s1" | "costPct"> | null;
  budget: number;
  capital: number;
  leverage: number;
  lot: number | null;
}): { quantity: number | null; text: string } {
  const { ladder, budget, lot } = input;
  const loss = ladder ? Math.abs(ladder.z - ladder.s1) + ladder.z * ladder.costPct : 0;
  if (!ladder || !(loss > 0) || !(ladder.z > 0)) return { quantity: null, text: "—" };
  const cap = input.instrument === "cash" ? input.capital : input.capital * input.leverage;
  const units = Math.floor(Math.min(budget / loss, cap / ladder.z));
  if (input.instrument === "cash") return units > 0 ? { quantity: units, text: units + " share" + (units === 1 ? "" : "s") } : { quantity: 0, text: "1 share risks " + rupees(loss) + ", above your " + rupees(budget) + " budget" };
  if (!lot) return { quantity: null, text: "Lot size unavailable" };
  const lots = Math.floor(units / lot);
  if (lots > 0) return { quantity: lots, text: lots + " lot" + (lots === 1 ? "" : "s") + " of " + lot };
  if (lot * loss > budget) return { quantity: 0, text: "1 lot risks " + rupees(lot * loss) + ", above your " + rupees(budget) + " budget" };
  return { quantity: 0, text: "1 lot is " + rupees(lot * ladder.z) + " of exposure, above your " + rupees(cap) + " limit (capital × leverage)" };
}
