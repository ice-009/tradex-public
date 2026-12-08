import { describe, expect, it } from "vitest";
import { open, seal } from "./secretBox";

describe("secretBox", () => {
  it("round-trips, hides the plain text and fails closed", () => {
    const sealed = seal("123456789:secret-token-value", "server-secret");
    expect(sealed).not.toContain("secret-token");
    expect(sealed).toMatch(/^v1\./);
    expect(open(sealed, "server-secret")).toBe("123456789:secret-token-value");
    expect(open(sealed, "another-secret")).toBeNull();
    expect(open(sealed.slice(0, -2) + "AA", "server-secret")).toBeNull();
    expect(open("plain", "server-secret")).toBeNull();
    expect(seal("x", "s")).not.toBe(seal("x", "s"));
  });
});
