"use client";

import { useLayoutEffect, useSyncExternalStore } from "react";
import { usePrefs } from "./uiPrefs";
import { LIGHT_QUERY, resolveTheme, type ResolvedTheme, type ThemeChoice } from "./themeBoot";

// Keeps <html data-theme> in step with the theme pref after the boot script
// (themeBoot.ts) set it for the first paint: on a switch, and, for "System",
// when the OS flips between light and dark. Mounted once, in the root layout,
// so the terminal, the Lab and the health page all follow it.

function applyTheme(choice: ThemeChoice, prefersLight: boolean) {
  const root = document.documentElement;
  const resolved = resolveTheme(choice, prefersLight);
  if (root.getAttribute("data-theme") !== resolved) root.setAttribute("data-theme", resolved);
  if (root.getAttribute("data-theme-choice") !== choice) root.setAttribute("data-theme-choice", choice);
}

export function ThemeController() {
  const choice = usePrefs((prefs) => prefs.theme);
  // A layout effect: it runs before paint, and also restores the attributes when
  // React's dev-mode remount resets <html> to its JSX attributes.
  useLayoutEffect(() => {
    const media = window.matchMedia?.(LIGHT_QUERY);
    const apply = () => applyTheme(choice, media?.matches ?? false);
    apply();
    if (choice !== "system" || !media) return;
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [choice]);
  return null;
}

function subscribeTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

/** The theme on screen right now, read from <html data-theme> (browser only). */
export const readTheme = (): ResolvedTheme => (document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark");

/** The theme on screen ("light" | "dark"), from <html data-theme>: for canvas and SVG code that can't use CSS variables. */
export function useResolvedTheme(): ResolvedTheme {
  return useSyncExternalStore(subscribeTheme, readTheme, () => "dark");
}
