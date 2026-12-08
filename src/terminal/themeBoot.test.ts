import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { THEME_BOOT_SCRIPT, UI_PREFS_KEY, isThemeChoice, resolveTheme } from "./themeBoot";

/** Run the inline boot script against stub browser globals; returns the attributes it set on <html>. */
function boot({ stored, prefersLight = false, storageThrows = false, noMatchMedia = false }: { stored?: string | null; prefersLight?: boolean; storageThrows?: boolean; noMatchMedia?: boolean }) {
  const attributes: Record<string, string> = {};
  const window: Record<string, unknown> = {};
  if (!noMatchMedia) window.matchMedia = (query: string) => ({ matches: query === "(prefers-color-scheme: light)" && prefersLight });
  runInNewContext(THEME_BOOT_SCRIPT, {
    window,
    localStorage: {
      getItem: (key: string) => {
        if (storageThrows) throw new Error("blocked");
        return key === UI_PREFS_KEY ? (stored ?? null) : null;
      },
    },
    document: { documentElement: { setAttribute: (name: string, value: string) => (attributes[name] = value) } },
  });
  return attributes;
}

describe("theme boot script", () => {
  it("defaults to System: dark, or light when the OS prefers light", () => {
    expect(boot({})).toEqual({ "data-theme": "dark", "data-theme-choice": "system" });
    expect(boot({ prefersLight: true })).toEqual({ "data-theme": "light", "data-theme-choice": "system" });
  });

  it("applies the saved choice over the OS", () => {
    expect(boot({ stored: JSON.stringify({ theme: "light" }) })["data-theme"]).toBe("light");
    expect(boot({ stored: JSON.stringify({ theme: "dark", capital: 1 }), prefersLight: true })).toEqual({ "data-theme": "dark", "data-theme-choice": "dark" });
    expect(boot({ stored: JSON.stringify({ theme: "system" }), prefersLight: true })["data-theme"]).toBe("light");
  });

  it("falls back to System on junk, blocked storage or no matchMedia", () => {
    expect(boot({ stored: "{not json" })).toEqual({ "data-theme": "dark", "data-theme-choice": "system" });
    expect(boot({ stored: JSON.stringify({ theme: "sepia" }), prefersLight: true })["data-theme"]).toBe("light");
    expect(boot({ storageThrows: true, prefersLight: true })["data-theme"]).toBe("light");
    expect(boot({ noMatchMedia: true })["data-theme"]).toBe("dark");
  });

  it("agrees with resolveTheme", () => {
    for (const choice of ["system", "light", "dark"] as const) {
      for (const prefersLight of [false, true]) {
        expect(boot({ stored: JSON.stringify({ theme: choice }), prefersLight })["data-theme"]).toBe(resolveTheme(choice, prefersLight));
      }
    }
  });

  it("recognises only the three choices", () => {
    expect(["system", "light", "dark"].every(isThemeChoice)).toBe(true);
    expect([undefined, "", "Dark", 1].some(isThemeChoice)).toBe(false);
  });
});
