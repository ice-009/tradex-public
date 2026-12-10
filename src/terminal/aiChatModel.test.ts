import { describe, expect, it } from "vitest";
import { CHAT_SUGGESTIONS, chatBlocks, sourcesLabel, spans } from "./aiChatModel";

// Ask anything (#165): the answer's light formatting and the sources line.

describe("spans", () => {
  it("bolds **pairs** and leaves an unpaired ** as text", () => {
    expect(spans("a **b** c")).toEqual([
      { text: "a ", bold: false },
      { text: "b", bold: true },
      { text: " c", bold: false },
    ]);
    expect(spans("a **b")).toEqual([{ text: "a **b", bold: false }]);
  });
});

describe("chatBlocks", () => {
  it("turns paragraphs and bullets into blocks; headings lose their #", () => {
    expect(chatBlocks("## Today\nTCS leads.\nIt passes.\n\n- one\n* **two**\n1. three\n\nEnd")).toEqual([
      { kind: "p", spans: [{ text: "Today TCS leads. It passes.", bold: false }] },
      { kind: "ul", items: [[{ text: "one", bold: false }], [{ text: "two", bold: true }], [{ text: "three", bold: false }]] },
      { kind: "p", spans: [{ text: "End", bold: false }] },
    ]);
    expect(chatBlocks("")).toEqual([]);
  });

  it("never produces markup from the text", () => {
    expect(chatBlocks("<img src=x onerror=alert(1)>")).toEqual([{ kind: "p", spans: [{ text: "<img src=x onerror=alert(1)>", bold: false }] }]);
  });
});

describe("sourcesLabel", () => {
  it("names each source once, in order", () => {
    expect(sourcesLabel(["plan", "quotes", "plan"])).toBe("today's plan, prices");
    expect(sourcesLabel([])).toBeNull();
  });

  it("has the issue's three suggestions", () => {
    expect(CHAT_SUGGESTIONS).toEqual(["Strongest idea today and why?", "How did my trades do this month?", "What's the market regime?"]);
  });
});
