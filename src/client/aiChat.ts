import { useSyncExternalStore } from "react";
import type { AiChatEvent, AiChatSource, AiChatTurn } from "@/contracts/api";
import { api } from "@/client/api";

// Ask anything (#165): the conversation, kept in this browser tab only
// (memory, mirrored to sessionStorage so a reload keeps it; the server stores
// nothing), and the reader for the streamed answer (Server-Sent Events from
// POST /api/ai/chat, one AiChatEvent per `data:` line).

export type ChatAnswerState = "streaming" | "done" | "error" | "capped" | "off";

export interface ChatQuestion {
  role: "user";
  text: string;
}

export interface ChatAnswer {
  role: "assistant";
  text: string;
  state: ChatAnswerState;
  /** While streaming: what Claude is reading now ("Reading today's plan"). */
  reading: string | null;
  sources: AiChatSource[];
  asOf: number | null;
  unverified: string[];
  cutOff: boolean;
  error: string | null;
}

export type ChatEntry = ChatQuestion | ChatAnswer;

// ── Server-Sent Events ──────────────────────────────────────────────────────

/** Complete events in `buffer` (frames end with a blank line), and what is left over for the next chunk. */
export function parseSse(buffer: string): { events: AiChatEvent[]; rest: string } {
  const frames = buffer.replace(/\r\n/g, "\n").split("\n\n");
  const rest = frames.pop() ?? "";
  const events: AiChatEvent[] = [];
  for (const frame of frames) {
    const data = frame
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).replace(/^ /, ""))
      .join("\n");
    if (!data) continue;
    try {
      const event = JSON.parse(data) as AiChatEvent;
      if (event && typeof event.type === "string") events.push(event);
    } catch {
      // a malformed frame is skipped
    }
  }
  return { events, rest };
}

/** Read a streamed answer to the end, calling `onEvent` for each event. */
export async function readChatStream(stream: ReadableStream<Uint8Array>, onEvent: (event: AiChatEvent) => void): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const parsed = parseSse(done ? buffer + "\n\n" : buffer);
    parsed.events.forEach(onEvent);
    buffer = parsed.rest;
    if (done) return;
  }
}

/** Apply one event to the answer being written. */
export function applyEvent(answer: ChatAnswer, event: AiChatEvent): ChatAnswer {
  switch (event.type) {
    case "tool":
      return { ...answer, reading: event.label };
    case "text":
      return { ...answer, reading: null, text: answer.text + event.text };
    case "done":
      return { ...answer, state: "done", reading: null, text: answer.text.trim(), sources: event.sources, asOf: event.asOf, unverified: event.unverified, cutOff: event.cutOff };
    case "off":
      return { ...answer, state: "off", reading: null };
    case "capped":
      return { ...answer, state: "capped", reading: null, error: `${event.usedToday.toLocaleString("en-IN")} of ${event.cap.toLocaleString("en-IN")} tokens used today.` };
    case "error":
      return { ...answer, state: "error", reading: null, error: event.error };
  }
}

/** The request for a new question: every answered question before it (unanswered ones are left out), then the question. */
export function requestTurns(entries: readonly ChatEntry[], question: string): AiChatTurn[] {
  const turns: AiChatTurn[] = [];
  entries.forEach((entry, i) => {
    const next = entries[i + 1];
    if (entry.role === "user" && next?.role === "assistant" && next.state === "done" && next.text) turns.push({ role: "user", text: entry.text }, { role: "assistant", text: next.text });
  });
  return [...turns, { role: "user", text: question }];
}

/** At most this many questions in one chat (the server's limit). */
export const MAX_QUESTIONS = 20;

// ── The store ───────────────────────────────────────────────────────────────

const STORAGE_KEY = "tradex.aiChat";

let entries: ChatEntry[] | null = null;
let controller: AbortController | null = null;
const listeners = new Set<() => void>();

function load(): ChatEntry[] {
  if (entries) return entries;
  entries = [];
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "[]") as ChatEntry[];
    // Only finished answers are kept; a reload mid-answer drops that question.
    if (Array.isArray(saved)) entries = saved.filter((entry, i) => (entry.role === "user" ? saved[i + 1]?.role === "assistant" : entry.state !== "streaming"));
  } catch {
    // private mode or blocked storage: the chat lives in memory only
  }
  return entries;
}

function set(next: ChatEntry[]) {
  entries = next;
  if (!next.some((entry) => entry.role === "assistant" && entry.state === "streaming")) {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  }
  listeners.forEach((listener) => listener());
}

const EMPTY: ChatEntry[] = [];
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The conversation, newest last. */
export function useChat(): ChatEntry[] {
  return useSyncExternalStore(subscribe, load, () => EMPTY);
}

const blankAnswer = (): ChatAnswer => ({ role: "assistant", text: "", state: "streaming", reading: null, sources: [], asOf: null, unverified: [], cutOff: false, error: null });

/** Ask a question; the answer streams into the conversation. */
export async function askAi(question: string): Promise<void> {
  const text = question.trim();
  if (!text || controller) return;
  const before = load();
  const turns = requestTurns(before, text);
  set([...before, { role: "user", text }, blankAnswer()]);
  const update = (change: (answer: ChatAnswer) => ChatAnswer) => {
    const list = load();
    const last = list.at(-1);
    if (last?.role === "assistant") set([...list.slice(0, -1), change(last)]);
  };
  const abort = new AbortController();
  controller = abort;
  try {
    const stream = await api.aiChat({ messages: turns }, abort.signal);
    await readChatStream(stream, (event) => update((answer) => applyEvent(answer, event)));
    // The stream ended without a final event (the server went away).
    update((answer) => (answer.state === "streaming" ? { ...answer, state: "error", reading: null, error: "The answer stopped before it finished." } : answer));
  } catch (error) {
    update((answer) =>
      abort.signal.aborted
        ? { ...answer, state: answer.text ? "done" : "error", reading: null, text: answer.text.trim(), cutOff: Boolean(answer.text), error: answer.text ? null : "Stopped." }
        : { ...answer, state: "error", reading: null, error: error instanceof Error ? error.message : "Couldn't reach the server." },
    );
  } finally {
    if (controller === abort) controller = null;
  }
}

/** Stop the answer being written. */
export function stopAi() {
  controller?.abort();
}

/** Start a new chat. */
export function clearAi() {
  stopAi();
  set([]);
}

/** Ask the last question again (after an error). */
export function retryAi() {
  const list = load();
  const question = list.at(-2);
  if (question?.role !== "user" || controller) return;
  set(list.slice(0, -2));
  void askAi(question.text);
}
