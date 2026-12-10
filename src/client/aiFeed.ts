import { useSyncExternalStore } from "react";
import type { AiExplainRequest, AiExplainResponse, AiStatusResponse } from "@/contracts/api";
import { api } from "@/client/api";

// Is AI on? (#161) One GET /api/ai/status per page load, shared by every AI
// control. Until it answers, and when it fails, AI counts as off: without a
// key on the server the terminal shows no AI control at all.

let status: AiStatusResponse | null = null;
let asked = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

function load() {
  if (asked) return;
  asked = true;
  api
    .aiStatus()
    .then((json) => {
      status = json;
    })
    .catch(() => {
      // Keep what we knew; on the first load that is "off".
    })
    .finally(notify);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  load();
  return () => listeners.delete(listener);
}

/** True only once the server says AI is on. */
export function useAiEnabled(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => status?.enabled === true,
    () => false,
  );
}

/** Ask Claude to explain a trade (the answer is a status; AI errors don't throw). */
export const explainTrade = (request: AiExplainRequest, signal?: AbortSignal): Promise<AiExplainResponse> => api.aiExplain(request, signal);
