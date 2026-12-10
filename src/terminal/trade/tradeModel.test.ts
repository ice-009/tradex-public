import { describe, expect, it } from "vitest";
import { closedStatus, exitLabel, urgentLabel, flowOutcomeStatus, ladderLabel, paperStatus, plannedRR, rCell, rText, sideText, sizeText, STATUS } from "./tradeModel";

describe("trade status", () => {
  it("names a closed trade by why it closed", () => {
    expect(closedStatus("target")).toBe("target");
    expect(closedStatus("t1")).toBe("target");
    expect(closedStatus("stop")).toBe("stopped");
    expect(closedStatus("trail")).toBe("closed");
    expect(closedStatus("manual")).toBe("closed");
    expect(closedStatus(null)).toBe("closed");
  });

  it("maps a paper grade", () => {
    expect(paperStatus({ status: "pending", exitReason: null })).toBe("working");
    expect(paperStatus({ status: "open", exitReason: null })).toBe("open");
    expect(paperStatus({ status: "closed", exitReason: "stop" })).toBe("stopped");
    expect(paperStatus({ status: "closed", exitReason: "time" })).toBe("closed");
    expect(paperStatus({ status: "unfilled", exitReason: null })).toBe("unfilled");
    expect(paperStatus({ status: "later", exitReason: null })).toBe("later");
  });

  it("maps a Flow outcome; unscored is an idea", () => {
    expect(flowOutcomeStatus(null)).toBe("idea");
    expect(flowOutcomeStatus({ result: "no_fill" })).toBe("unfilled");
    expect(flowOutcomeStatus({ result: "t1" })).toBe("target");
    expect(flowOutcomeStatus({ result: "stop" })).toBe("stopped");
    expect(flowOutcomeStatus({ result: "time" })).toBe("closed");
  });

  it("labels every status in one or two words", () => {
    for (const { label } of Object.values(STATUS)) expect(label.split(" ").length).toBeLessThanOrEqual(2);
    expect(STATUS.target.label).toBe("Hit target");
  });
});

describe("side and size", () => {
  it("says side and instrument together", () => {
    expect(sideText("long", "futures")).toBe("Long · Futures");
    expect(sideText("short", "cash")).toBe("Short · Cash");
  });

  it("sizes futures in lots and cash in shares", () => {
    expect(sizeText({ instrument: "futures", lots: 2, lotSize: 175 })).toEqual({ value: "2 lots", title: "2 × 175 = 350 shares" });
    expect(sizeText({ instrument: "futures", lots: 1, lotSize: 400 }).value).toBe("1 lot");
    expect(sizeText({ instrument: "cash", lots: 40, lotSize: 1, quantity: 40 })).toEqual({ value: "40 sh", title: "40 shares" });
  });
});

describe("R", () => {
  it("signs R with a true minus and no sign at zero", () => {
    expect(rText(1.234)).toBe("+1.2R");
    expect(rText(-0.46)).toBe("−0.5R");
    expect(rText(0.01)).toBe("0.0R");
    expect(rText(null)).toBe("—");
    expect(rText(NaN)).toBe("—");
  });

  it("labels and tones the R column by kind", () => {
    expect(rCell("planned", 2.04)).toEqual({ label: "R:R", value: "2.0", tone: "neutral" });
    expect(rCell("planned", null).value).toBe("—");
    expect(rCell("now", 0.42)).toEqual({ label: "R now", value: "+0.4R", tone: "pos" });
    expect(rCell("final", -1)).toEqual({ label: "Result", value: "−1.0R", tone: "neg" });
    expect(rCell("final", 0.02).tone).toBe("neutral");
  });

  it("plans reward ÷ risk on either side", () => {
    expect(plannedRR(100, 95, 110)).toBe(2);
    expect(plannedRR(3400, 3412.6, 3370)).toBeCloseTo(30 / 12.6, 6);
    expect(plannedRR(100, 95, null)).toBeNull();
    expect(plannedRR(100, 100, 110)).toBeNull();
  });
});

describe("exit label", () => {
  it("says the exit in a word or two", () => {
    expect(exitLabel("next-open", 1)).toBe("Next open");
    expect(exitLabel("intraday", 1)).toBe("3:15 PM");
    expect(exitLabel("trail-low:10", 25)).toBe("Trail 10d");
    expect(exitLabel("stop-target", 25)).toBe("25 sessions");
  });
});

describe("urgent label", () => {
  it("names an urgent exit in at most three words", () => {
    expect(urgentLabel("sell-open", "next-open")).toBe("Exit at open");
    expect(urgentLabel("stop", "stop-target")).toBe("Stop hit");
    expect(urgentLabel("target", "stop-target")).toBe("Target hit");
    expect(urgentLabel("trail", "trail-low:10")).toBe("Trail exit");
    expect(urgentLabel("time", "intraday")).toBe("Exit intraday");
    expect(urgentLabel("time", "stop-target")).toBe("Time exit");
    for (const action of ["sell-open", "stop", "target", "trail", "time", "other"]) expect(urgentLabel(action, "x").split(" ").length).toBeLessThanOrEqual(3);
  });
});

describe("ladder label", () => {
  it("reads stop, entry, target and the price now", () => {
    expect(ladderLabel({ stop: 95, entry: 100, target: 110, last: 102 })).toBe("Stop 95.00, entry 100.00, target 110.00, now 102.00");
  });

  it("names the entry and the exit when there's no target", () => {
    expect(ladderLabel({ stop: 95, entry: 100, target: null, entryName: "Buy-stop", exitText: "Trail 10d" })).toBe("Stop 95.00, buy-stop 100.00, exit: Trail 10d");
    expect(ladderLabel({ stop: 95, entry: 100, target: 110, last: 108, lastName: "exit" })).toBe("Stop 95.00, entry 100.00, target 110.00, exit 108.00");
  });
});
