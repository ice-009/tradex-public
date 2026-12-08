import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/chart/theme";
import { isColorToken, themeTokens } from "@/test/themeTokens";

// The light theme overrides the dark (default) theme's colour tokens in
// globals.css. A colour token added to dark only would leak a dark colour into
// light, so every one must be defined in both; type, space, radius and motion
// tokens are shared and must not be.

const { dark, light } = themeTokens();
const resolve = (theme: Record<string, string>, name: string): string => {
  const value = theme[name];
  const ref = /^var\((--[\w-]+)\)$/.exec(value ?? "");
  return ref ? resolve(theme, ref[1]) : value;
};
const lightTheme = { ...dark, ...light };

describe("theme tokens", () => {
  it("parses both blocks", () => {
    expect(Object.keys(dark).length).toBeGreaterThan(60);
    expect(Object.keys(light).length).toBeGreaterThan(30);
  });

  it("defines every dark colour token for light too", () => {
    const colorTokens = Object.entries(dark).filter(([, value]) => isColorToken(value)).map(([name]) => name);
    expect(colorTokens.length).toBeGreaterThan(40);
    expect(colorTokens.filter((name) => !(name in light))).toEqual([]);
  });

  it("defines nothing for light that dark lacks, and only colours", () => {
    expect(Object.keys(light).filter((name) => !(name in dark))).toEqual([]);
    expect(Object.entries(light).filter(([, value]) => !isColorToken(value)).map(([name]) => name)).toEqual([]);
  });

  describe.each([
    ["dark", dark],
    ["light", lightTheme],
  ])("%s contrast", (name, theme) => {
    const on = (fg: string, bg: string) => contrastRatio(resolve(theme, fg), resolve(theme, bg));
    it("body text is ≥ 4.5:1 on panels and raised surfaces", () => {
      for (const bg of ["--bg", "--surface", "--surface-2", "--surface-raised"]) {
        for (const fg of ["--text", "--text-muted"]) expect(on(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
      // --text-subtle is promised AA on panels (dark's has been 4.4:1 on --surface-2 all along; light's clears it).
      for (const bg of name === "light" ? ["--bg", "--surface", "--surface-2", "--surface-raised"] : ["--bg", "--surface"]) {
        expect(on("--text-subtle", bg), `--text-subtle on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    });
    it("up / down colours are ≥ 3:1 on their backgrounds", () => {
      for (const bg of ["--bg", "--surface", "--surface-2"]) {
        for (const fg of ["--pos", "--neg"]) expect(on(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(3);
      }
    });
    it("accent text and the focus ring stand out from panels", () => {
      expect(on("--accent-text", "--surface")).toBeGreaterThanOrEqual(4.5);
      expect(on("--focus", "--surface")).toBeGreaterThanOrEqual(3);
      expect(on("--text-on-accent", "--accent")).toBeGreaterThanOrEqual(4.5);
    });
    if (name === "light") {
      it("light keeps warnings and horizon colours readable as text", () => {
        for (const fg of ["--warn", "--info", "--hz-btst", "--hz-swing", "--hz-positional", "--hz-results"]) {
          expect(on(fg, "--surface"), fg).toBeGreaterThanOrEqual(4.5);
        }
      });
    }
  });
});
