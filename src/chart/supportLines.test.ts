import { describe, expect, it } from "vitest";
import { layoutSupportLines } from "./supportLines";

// y = 1000 − price: higher prices draw higher up, as on the chart.
const toY = (price: number) => 1000 - price;
const fmt = (price: number) => price.toFixed(1);

describe("layoutSupportLines", () => {
  it("drops lines outside the pane and bad prices, top to bottom", () => {
    const laid = layoutSupportLines(
      [
        { price: 900, label: "200-day", nearest: false },
        { price: 950, label: "50-day", nearest: true },
        { price: 10, label: "Way below", nearest: false },
        { price: Number.NaN, label: "Bad", nearest: false },
      ],
      toY,
      0,
      500,
      fmt,
    );
    expect(laid.map((line) => line.y)).toEqual([50.5, 100.5]);
    expect(laid.map((line) => line.label)).toEqual(["50-day 950.0", "200-day 900.0"]);
    expect(laid[0].nearest).toBe(true);
  });

  it("lines too close to label apart share one label, carried by the nearest", () => {
    const laid = layoutSupportLines(
      [
        { price: 900, label: "200-day", nearest: false },
        { price: 892, label: "Swing low ×3", nearest: true },
        { price: 800, label: "Old breakout", nearest: false },
      ],
      toY,
      0,
      500,
      fmt,
    );
    expect(laid.map((line) => line.label)).toEqual([null, "200-day · Swing low ×3 892.0", "Old breakout 800.0"]);
    expect(laid.filter((line) => line.nearest).map((line) => line.price)).toEqual([892]);
  });
});
