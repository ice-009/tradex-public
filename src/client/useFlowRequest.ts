import { useEffect, useState } from "react";

/** Results belong to the exact request. A late live response must never replace a replay minute. */
export function useFlowRequest<T>(request: (signal: AbortSignal) => Promise<T>, pollMs = 0) {
  const [result, setResult] = useState<{ request: typeof request; data: T | null; error: string | null } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      try {
        const data = await request(controller.signal);
        if (!controller.signal.aborted) setResult({ request, data, error: null });
      } catch (error) {
        if (!controller.signal.aborted) setResult({ request, data: null, error: error instanceof Error ? error.message : "Flow request failed" });
      } finally {
        if (pollMs && !controller.signal.aborted) timer = setTimeout(load, pollMs);
      }
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [request, pollMs]);
  return result?.request === request ? result : { data: null, error: null };
}
