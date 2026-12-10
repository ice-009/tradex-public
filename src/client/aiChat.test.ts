import { describe, expect, it } from "vitest";
import { applyEvent, parseSse, readChatStream, requestTurns, type ChatAnswer, type ChatEntry } from "./aiChat";

// Ask anything (#165): reading the streamed answer and building the next request.

const blank: ChatAnswer = { role: "assistant", text: "", state: "streaming", reading: null, sources: [], asOf: null, unverified: [], cutOff: false, error: null };

describe("parseSse", () => {
  it("returns complete frames and keeps a partial one for the next chunk", () => {
    const { events, rest } = parseSse('data: {"type":"text","text":"Hi"}\n\ndata: {"type":"tool","source":"plan","label":"Reading"}\n\ndata: {"type":"te');
    expect(events).toEqual([
      { type: "text", text: "Hi" },
      { type: "tool", source: "plan", label: "Reading" },
    ]);
    expect(rest).toBe('data: {"type":"te');
  });

  it("skips malformed frames and comments", () => {
    expect(parseSse(": ping\n\ndata: nope\n\ndata: {\"type\":\"off\"}\n\n").events).toEqual([{ type: "off" }]);
  });

  it("reads a whole stream split at awkward places", async () => {
    const body = 'data: {"type":"text","text":"₹4,012.5"}\n\ndata: {"type":"done","asOf":1,"sources":["plan"],"unverified":[],"cutOff":false,"usedToday":5,"cap":10}\n\n';
    const bytes = new TextEncoder().encode(body);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7));
        controller.close();
      },
    });
    const events: unknown[] = [];
    await readChatStream(stream, (event) => events.push(event));
    expect(events).toEqual([
      { type: "text", text: "₹4,012.5" },
      { type: "done", asOf: 1, sources: ["plan"], unverified: [], cutOff: false, usedToday: 5, cap: 10 },
    ]);
  });
});

describe("applyEvent", () => {
  it("builds the answer: reading, text, then done", () => {
    let answer = applyEvent(blank, { type: "tool", source: "plan", label: "Reading today's plan" });
    expect(answer.reading).toBe("Reading today's plan");
    answer = applyEvent(answer, { type: "text", text: "Two ideas. " });
    expect(answer).toMatchObject({ reading: null, text: "Two ideas. " });
    answer = applyEvent(answer, { type: "done", asOf: 9, sources: ["plan"], unverified: ["99"], cutOff: false, usedToday: 1, cap: 2 });
    expect(answer).toMatchObject({ state: "done", text: "Two ideas.", sources: ["plan"], asOf: 9, unverified: ["99"] });
  });

  it("ends in off, capped or error", () => {
    expect(applyEvent(blank, { type: "off" }).state).toBe("off");
    expect(applyEvent(blank, { type: "capped", usedToday: 200000, cap: 200000 })).toMatchObject({ state: "capped", error: "2,00,000 of 2,00,000 tokens used today." });
    expect(applyEvent(blank, { type: "error", error: "x" })).toMatchObject({ state: "error", error: "x" });
  });
});

describe("requestTurns", () => {
  it("sends only answered questions, then the new one", () => {
    const entries: ChatEntry[] = [
      { role: "user", text: "Q1" },
      { ...blank, state: "done", text: "A1" },
      { role: "user", text: "Q2" },
      { ...blank, state: "error", error: "boom" },
    ];
    expect(requestTurns(entries, "Q3")).toEqual([
      { role: "user", text: "Q1" },
      { role: "assistant", text: "A1" },
      { role: "user", text: "Q3" },
    ]);
    expect(requestTurns([], "Hi")).toEqual([{ role: "user", text: "Hi" }]);
  });
});
