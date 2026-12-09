import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { classifyJump, type JumpInputs } from "@/core/screener/jumpCheck";
import { JumpChip } from "./JumpChip";

// The jump check's chip (#121): its text, tone class and tooltip.

const BASE: JumpInputs = { date: Date.UTC(2026, 10, 13), close: 106, changePct: 6, volRatio: 4, closeLocation: 0.9, high52Close: 100, sma200: 80, medianValueCr: 20, onResults: false };
const html = (inputs: Partial<JumpInputs>, compact = false) => renderToStaticMarkup(createElement(JumpChip, { check: classifyJump({ ...BASE, ...inputs }), compact }));

describe("JumpChip", () => {
  it("a breakout: positive tone, its title, the reason and the evidence in the tooltip", () => {
    const out = html({});
    expect(out).toContain('class="tx-jump is-positive"');
    expect(out).toContain('data-jump="breakout"');
    expect(out).toContain(">Breakout</span>");
    expect(out).toContain("Breakout · session of 13 Nov 2026");
    expect(out).toContain("+2.7% over 60 sessions");
  });

  it("tones: cautious for bounce, faded and big drop; neutral for a low-volume pop", () => {
    expect(html({ sma200: 200, volRatio: 1 })).toContain("tx-jump is-caution");
    expect(html({ volRatio: 2, closeLocation: 0.2 })).toContain(">Faded<");
    expect(html({ changePct: -5 })).toContain(">Big drop<");
    expect(html({ volRatio: 1 })).toContain("tx-jump is-neutral");
    expect(html({ volRatio: 3.2, high52Close: 200, onResults: true })).toContain(">Results jump<");
  });

  it("compact adds its class; a session with no label renders nothing", () => {
    expect(html({}, true)).toContain("tx-jump is-positive is-compact");
    expect(html({ changePct: 1 })).toBe("");
    expect(renderToStaticMarkup(createElement(JumpChip, { check: null }))).toBe("");
  });
});
