import { describe, expect, it } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import type { AiTradeFacts } from "@/contracts/api";
import { RequestError } from "@/server/requestError";
import { AI_MODEL } from "./client";
import { EXPLAIN_SCHEMA, RESEARCH_VERDICTS, SYSTEM_PROMPT, explainParams, explainUserMessage, istStamp, parseExplainRequest, readExplanation, sanitizeFacts, ungroundedNumbers, validateExplanation } from "./prompt";

// "Explain this trade" (#161): what Claude is sent and how its answer is checked. No network.

const facts = (over: Partial<AiTradeFacts> = {}): AiTradeFacts => ({
  symbol: "TCS",
  side: "long",
  instrument: "futures",
  setup: "Strong close",
  entry: 4012.5,
  stop: 3950,
  target: 4137.5,
  rr: 2,
  size: { lots: 2, lotSize: 175, quantity: 350, riskRupees: 21875 },
  evidence: { verdict: "Passes the 5-year test in this market (Works in any market)", trades: 412, netRPerTrade: 0.18, last12mR: 0.09, t: 2.6 },
  regime: "NIFTY below its 200-day average",
  ...over,
});

const AS_OF = Date.UTC(2026, 11, 10, 9, 5); // 14:35 IST

const message = (text: string, stop: Anthropic.Message["stop_reason"] = "end_turn") => ({ stop_reason: stop, content: [{ type: "text", text, citations: null }] as Anthropic.ContentBlock[] });

describe("the system prompt", () => {
  it("states the research verdicts honestly: Flow gate inconclusive, value dips no proven edge, plan screens' test", () => {
    expect(SYSTEM_PROMPT).toContain("inconclusive");
    expect(SYSTEM_PROMPT).toMatch(/Value screen and its dips: no proven edge/);
    expect(SYSTEM_PROMPT).toMatch(/t-statistic above 2 and at least 30 trades/);
    for (const line of RESEARCH_VERDICTS) expect(SYSTEM_PROMPT).toContain(line);
  });

  it("forbids invented numbers and advice", () => {
    expect(SYSTEM_PROMPT).toMatch(/Use only numbers that appear in the trade JSON or in the research verdicts/);
    expect(SYSTEM_PROMPT).toMatch(/Don't tell the reader to buy, sell, hold/);
  });

  it("is the same bytes on every request (cacheable): nothing per-request in it", () => {
    const a = explainParams("plan", AS_OF, facts());
    const b = explainParams("flow", AS_OF + 60_000, facts({ symbol: "INFY" }));
    expect(a.system).toEqual(b.system);
    expect(SYSTEM_PROMPT).not.toMatch(/TCS|INFY|14:35/);
  });

  it("is long enough to cache (the model's minimum is 512 tokens, ~4 characters each)", () => {
    expect(SYSTEM_PROMPT.length).toBeGreaterThan(512 * 4);
  });
});

describe("explainParams", () => {
  const params = explainParams("plan", AS_OF, facts());

  it("uses the model, low effort, adaptive thinking and the JSON schema", () => {
    expect(params.model).toBe(AI_MODEL);
    expect(params.output_config).toEqual({ effort: "low", format: { type: "json_schema", schema: EXPLAIN_SCHEMA } });
    expect(params.thinking).toEqual({ type: "adaptive" });
    expect(params.max_tokens).toBeGreaterThanOrEqual(4000);
  });

  it("puts the cache breakpoint on the system prompt and the trade in the user turn", () => {
    expect(params.system).toEqual([{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }]);
    expect(params.messages).toHaveLength(1);
    const content = params.messages[0].content as string;
    expect(content).toContain("an idea in today's daily plan");
    expect(content).toContain(`Tradex data as of ${istStamp(AS_OF)}`);
    expect(content).toContain(JSON.stringify(facts()));
  });

  it("asks for exactly four fields, no others", () => {
    expect(EXPLAIN_SCHEMA.required).toEqual(["thesis", "risks", "watch", "evidence"]);
    expect(EXPLAIN_SCHEMA.additionalProperties).toBe(false);
  });

  it("formats the as-of time in IST", () => {
    expect(istStamp(AS_OF)).toMatch(/10 Dec 2026, 14:35 IST/);
    expect(istStamp(Date.UTC(2026, 11, 9))).toBe("the close of 9 Dec 2026");
    expect(explainUserMessage("flow", AS_OF, facts())).toContain("a setup on the intraday Flow board");
  });
});

describe("sanitizeFacts / parseExplainRequest", () => {
  it("keeps a valid trade, keys sorted (a stable cache key)", () => {
    const clean = sanitizeFacts(facts());
    expect(clean.symbol).toBe("TCS");
    expect(Object.keys(clean)).toEqual([...Object.keys(clean)].sort());
  });

  it("refuses a trade without its research verdict", () => {
    expect(() => sanitizeFacts({ ...facts(), evidence: {} })).toThrow(RequestError);
    expect(() => sanitizeFacts({ ...facts(), evidence: undefined })).toThrow(/verdict/);
  });

  it("refuses malformed core fields", () => {
    expect(() => sanitizeFacts({ ...facts(), symbol: "TCS; DROP" })).toThrow(/symbol/);
    expect(() => sanitizeFacts({ ...facts(), side: "both" })).toThrow(/side/);
    expect(() => sanitizeFacts({ ...facts(), entry: -1 })).toThrow(/entry/);
    expect(() => sanitizeFacts({ ...facts(), target: "high" })).toThrow(/target/);
    expect(() => sanitizeFacts(null)).toThrow(RequestError);
  });

  it("bounds everything else: long text, long lists, deep nesting, odd keys, non-finite numbers", () => {
    const clean = sanitizeFacts({
      ...facts(),
      warnings: Array.from({ length: 30 }, (_, i) => `w${i}`),
      exit: "x".repeat(1000),
      deep: { a: { b: { c: { d: { e: 1 } } } } },
      "bad key": 1,
      rr: Number.NaN,
      setup: "Strong\nclose\u0007",
    } as unknown as AiTradeFacts) as unknown as Record<string, unknown>;
    expect((clean.warnings as string[]).length).toBe(12);
    expect((clean.exit as string).length).toBe(160);
    expect(JSON.stringify(clean.deep)).toBe('{"a":{"b":{}}}');
    expect(clean["bad key"]).toBeUndefined();
    expect(clean.rr).toBeUndefined();
    expect(clean.setup).toBe("Strong close");
  });

  it("checks the request's kind and as-of time", () => {
    expect(parseExplainRequest({ kind: "plan", asOf: AS_OF, facts: facts() }).kind).toBe("plan");
    expect(() => parseExplainRequest({ kind: "chat", asOf: AS_OF, facts: facts() })).toThrow(/kind/);
    expect(() => parseExplainRequest({ kind: "plan", asOf: "today", facts: facts() })).toThrow(/asOf/);
  });
});

describe("validateExplanation / readExplanation", () => {
  const good = { thesis: "A close near the high.", risks: ["a", "b", "c", "d"], watch: ["x"], evidence: "It passed the 5-year test." };

  it("accepts the four fields and keeps at most three items", () => {
    expect(validateExplanation(good)).toEqual({ ...good, risks: ["a", "b", "c"] });
  });

  it("rejects missing or wrongly typed fields", () => {
    expect(validateExplanation({ ...good, thesis: "" })).toBeNull();
    expect(validateExplanation({ ...good, risks: "a" })).toBeNull();
    expect(validateExplanation({ thesis: "x", evidence: "y" })).toBeNull();
    expect(validateExplanation([])).toBeNull();
  });

  it("reads the text block as JSON", () => {
    expect(readExplanation(message(JSON.stringify(good)))).toEqual({ ok: true, explanation: validateExplanation(good) });
    expect(readExplanation(message("not json"))).toEqual({ ok: false, error: expect.stringMatching(/valid JSON/) });
    expect(readExplanation(message(JSON.stringify({ thesis: "x" })))).toEqual({ ok: false, error: expect.stringMatching(/expected fields/) });
  });

  it("treats a refusal and a cut-off answer as errors, whatever the text", () => {
    expect(readExplanation(message(JSON.stringify(good), "refusal"))).toEqual({ ok: false, error: "Claude declined to explain this trade." });
    expect(readExplanation(message(JSON.stringify(good), "max_tokens"))).toEqual({ ok: false, error: expect.stringMatching(/cut off/) });
  });
});

describe("ungroundedNumbers", () => {
  const answer = (text: string) => ({ thesis: text, risks: [], watch: [], evidence: "" });

  it("accepts numbers from the facts, rounded as shown, as percents, and from the verdicts", () => {
    expect(ungroundedNumbers(answer("Buy-stop ₹4,012.5, stop 3950, target 4,137.50 for 2R; +0.18R over 412 trades; t 2.6."), facts())).toEqual([]);
    expect(ungroundedNumbers(answer("Loses ₹21,875 at the stop; 0.2R net."), facts())).toEqual([]);
    expect(ungroundedNumbers(answer("The Flow picks lost 0.30R per trade (t −10.9) over 245 sessions."), facts())).toEqual([]);
  });

  it("allows small counts but flags any other number", () => {
    expect(ungroundedNumbers(answer("Two sentences, T1 and 3 lots."), facts())).toEqual([]);
    expect(ungroundedNumbers(answer("A 62% win rate and a target of ₹4,300."), facts())).toEqual(["62", "4,300"]);
  });
});
