import { describe, expect, it } from "vitest";
import { gateVerdict, hypotheses, QUARTER_SUFFICIENCY, retestAdvice, retestWindowProblem, V1_SUFFICIENCY, type GateRow } from "./retest";

const m = (mean: number | null, t: number | null, n = 50) => ({ n, mean, t });
const row = (over: Partial<GateRow> = {}): GateRow => ({
  sessions: 62, filled: 150,
  net10: m(0.15, 2.5, 150), net15: m(0.1, 2, 150), twin: { advantage: m(0.12, 2.1, 150) },
  halves: { first: m(0.1, 1, 75), second: m(0.2, 2, 75) }, longs: m(0.1, 1, 70), shorts: m(0.2, 2, 80),
  dailySharpe: { dsr: 0.97 },
  ...over,
});

describe("gate decision", () => {
  it("passes only when sufficient and H1–H4 all hold", () => {
    expect(hypotheses(row())).toEqual({ H1: true, H2: true, H3: true, H4: true });
    expect(gateVerdict(row(), QUARTER_SUFFICIENCY)).toBe("pass");
    // A quarter is too short for the v1 study's 120-session floor.
    expect(gateVerdict(row(), V1_SUFFICIENCY)).toBe("inconclusive");
    expect(gateVerdict(row({ shorts: m(-0.1, -1, 80) }), QUARTER_SUFFICIENCY)).toBe("fail");
    expect(gateVerdict(row({ twin: { advantage: m(0.12, 1.9) } }), QUARTER_SUFFICIENCY)).toBe("fail");
    expect(gateVerdict(row({ dailySharpe: null }), QUARTER_SUFFICIENCY)).toBe("fail");
    expect(gateVerdict(row({ filled: 99 }), QUARTER_SUFFICIENCY)).toBe("inconclusive");
    expect(gateVerdict(row({ longs: m(0.1, 1, 29) }), QUARTER_SUFFICIENCY)).toBe("inconclusive");
  });
});

describe("re-test window", () => {
  const used = [{ from: "2025-12-11", to: "2026-12-09" }];
  it("takes only completed windows after every window already used", () => {
    expect(retestWindowProblem("2026-12-10", "2027-03-31", used, "2027-04-01")).toBeNull();
    expect(retestWindowProblem("2026-12-09", "2027-03-31", used, "2027-04-01")).toMatch(/must start after 2026-12-09/);
    expect(retestWindowProblem("2026-12-10", "2027-04-01", used, "2027-04-01")).toMatch(/completed session/);
    expect(retestWindowProblem("2027-03-31", "2027-01-01", used, "2027-04-01")).toMatch(/after --to/);
    expect(retestWindowProblem("2027-02-30", "2027-03-31", used, "2027-04-01")).toMatch(/YYYY-MM-DD/);
    expect(retestWindowProblem("2027-04-01", "2027-06-30", [...used, { from: "2026-12-10", to: "2027-03-31" }], "2027-07-01")).toBeNull();
  });

  it("only a failing quarter under a pass changes the gate", () => {
    expect(retestAdvice("fail", "pass")).toMatch(/drops the board to watch mode/);
    expect(retestAdvice("inconclusive", "pass")).toMatch(/drops the board to watch mode/);
    expect(retestAdvice("pass", "pass")).toMatch(/stays at pass/);
    expect(retestAdvice("pass", "inconclusive")).toMatch(/cannot turn picks on/);
    expect(retestAdvice("fail", "inconclusive")).toMatch(/nothing changes/);
  });
});
