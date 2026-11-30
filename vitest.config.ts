import path from "node:path";
import { defineConfig } from "vitest/config";

// Unit tests for the pure layers (src/core, src/contracts). They need no
// server, browser or network: `npm test`. End-to-end tests live in e2e/ (Playwright).
//
// `npm run test:coverage` adds a coverage report (coverage/). There is no gate
// for the app as a whole, only a floor for the engine (src/core): CI fails if
// its coverage drops below these numbers. Raise them as coverage grows.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src"), "server-only": path.resolve(__dirname, "src/test/server-only.ts") } },
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.ts", "src/test/**", "src/types/**", "src/generated/**"],
      reporter: ["text-summary", "json-summary", "html"],
      reportOnFailure: true,
      thresholds: {
        // Branches re-based for vitest 5's V8 coverage, which maps coverage onto the source AST and
        // counts branches differently: the same 690 tests went from ~84% to 81.2% on src/core (and the
        // whole repo's branch count from 7,975 to 16,709). Statements, functions and lines kept their margins.
        "src/core/**": { statements: 72, branches: 80, functions: 62, lines: 72 },
      },
    },
  },
});
