import { readFileSync } from "node:fs";
import path from "node:path";

// Test helper: the custom properties of the two themes in src/app/globals.css.
// `dark` is the top-level `:root { … }` block (the default theme), `light` the
// `:root[data-theme="light"] { … }` block (its overrides only).

function block(css: string, selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no ${selector} block in globals.css`);
  const end = css.indexOf("\n}", start);
  const body = css.slice(start + selector.length + 2, end).replace(/\/\*[\s\S]*?\*\//g, "");
  const tokens: Record<string, string> = {};
  for (const match of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) tokens[match[1]] = match[2].trim().replace(/\s+/g, " ");
  return tokens;
}

export function themeTokens(): { dark: Record<string, string>; light: Record<string, string> } {
  const css = readFileSync(path.resolve(__dirname, "../app/globals.css"), "utf8");
  return { dark: block(css, "\n:root"), light: block(css, ':root[data-theme="light"]') };
}

/** A token whose value is (or contains) a colour: what a theme has to decide. */
export const isColorToken = (value: string) => /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(value);
