import { RequestError } from "@/server/http";
export function flowInstrument(params: URLSearchParams) {
  const instrument = params.get("instrument") ?? "cash";
  if (instrument !== "cash" && instrument !== "futures")
    throw new RequestError("Choose cash or futures.");
  return instrument;
}
export function flowDate(value: string | null) {
  if (value === null) return undefined;
  const day = Date.parse(value);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(day) ||
    new Date(day).toISOString().slice(0, 10) !== value
  )
    throw new RequestError("Use a valid YYYY-MM-DD date.");
  return day;
}
export function flowAt(value: string | null) {
  if (value === null) return undefined;
  const at = Number(value);
  if (!Number.isSafeInteger(at) || at <= 0 || at > 8.64e15)
    throw new RequestError("Use an epoch timestamp in milliseconds.");
  return at;
}
