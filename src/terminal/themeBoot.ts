// Theme choice, shared by the server-rendered layout and the client.
//
// The terminal has a dark and a light theme (tokens in src/app/globals.css,
// canvas colours in src/chart/theme.ts). The user picks Dark, Light or System
// (follow the OS, the default); the pick is saved with the other UI prefs
// (uiPrefs.ts, localStorage). <html data-theme="dark|light"> carries the
// resolved theme and every colour token keys off it.
//
// The attribute has to be right before the first paint, but localStorage and
// prefers-color-scheme only exist in the browser. So the root layout renders
// THEME_BOOT_SCRIPT inline in <head>: it runs while the HTML is parsed, reads
// the saved choice, and sets the attribute (the Next.js "preventing flash
// before hydration" pattern). ThemeController keeps it in step afterwards.
//
// This file must stay free of React and browser globals at import time: the
// server-rendered layout imports it.

/** localStorage key of the UI prefs (uiPrefs.ts); the boot script reads `theme` from it. */
export const UI_PREFS_KEY = "tradex.uiprefs.v1";

export type ThemeChoice = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export const THEME_CHOICES: readonly ThemeChoice[] = ["system", "light", "dark"];
export const DEFAULT_THEME_CHOICE: ThemeChoice = "system";

export const THEME_LABELS: Record<ThemeChoice, string> = { system: "System", light: "Light", dark: "Dark" };

/** The media query "System" follows. No preference (or no matchMedia) means dark, Tradex's original look. */
export const LIGHT_QUERY = "(prefers-color-scheme: light)";

export function isThemeChoice(value: unknown): value is ThemeChoice {
  return value === "system" || value === "light" || value === "dark";
}

export function resolveTheme(choice: ThemeChoice, prefersLight: boolean): ResolvedTheme {
  if (choice === "system") return prefersLight ? "light" : "dark";
  return choice;
}

/**
 * Inline <head> script: the same logic as resolveTheme, in plain ES5 (it runs
 * before any bundle). Sets data-theme (resolved) and data-theme-choice (the
 * pick) on <html>. Any failure (storage blocked, bad JSON) leaves the server's
 * default, dark. themeBoot.test.ts runs it against stubbed globals.
 */
export const THEME_BOOT_SCRIPT = `(function(){var c="${DEFAULT_THEME_CHOICE}";try{var p=JSON.parse(localStorage.getItem(${JSON.stringify(UI_PREFS_KEY)})||"{}");if(p&&(p.theme==="system"||p.theme==="light"||p.theme==="dark"))c=p.theme}catch(e){}var l=false;try{l=!!(window.matchMedia&&window.matchMedia(${JSON.stringify(LIGHT_QUERY)}).matches)}catch(e){}var r=c==="system"?(l?"light":"dark"):c;var d=document.documentElement;d.setAttribute("data-theme",r);d.setAttribute("data-theme-choice",c)})()`;
