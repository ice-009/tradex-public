import { describe, expect, it } from "vitest";
import type { Annotations } from "@/core/indicators/smc";
import { annotationTipAt } from "./annotations";

const coords = { x: (index: number) => index * 10, y: (price: number) => 1000 - price, right: 500, from: 0 };
const zone = (top: number, bottom: number, tooltip?: string): Annotations => ({
  boxes: [{ x1: 5, x2: null, top, bottom, color: "#f23645", alpha: 0.05, tooltip }],
  lines: [],
  segments: [],
  labels: [],
});

describe("annotationTipAt", () => {
  it("answers inside a zone with a tooltip, from its left edge to the right of the plot", () => {
    const list = [zone(110, 90, "Resistance · 4 touches")];
    expect(annotationTipAt(list, coords, 200, 900)).toEqual({ text: "Resistance · 4 touches", color: "#f23645" });
    expect(annotationTipAt(list, coords, 499, 895)?.text).toBe("Resistance · 4 touches");
    expect(annotationTipAt(list, coords, 40, 900)).toBeNull(); // left of x1
    expect(annotationTipAt(list, coords, 200, 850)).toBeNull(); // above the zone
  });

  it("ignores boxes without a tooltip (SMC order blocks)", () => {
    expect(annotationTipAt([zone(110, 90)], coords, 200, 900)).toBeNull();
  });

  it("gives a very thin zone a few pixels of slack, and the last zone drawn wins", () => {
    expect(annotationTipAt([zone(100.5, 99.5, "thin")], coords, 200, 902)?.text).toBe("thin");
    const list = [zone(110, 90, "below"), zone(105, 95, "on top")];
    expect(annotationTipAt(list, coords, 200, 900)?.text).toBe("on top");
  });
});
