// Starts the production build (`npm run build` first) for the end-to-end tests,
// pointed at the stub hub (e2e/stub-hub.mjs), in a throwaway working directory
// (e2e/.run): Tradex keeps its SQLite accounts database (./dev.db), its caches
// (.cache/) and its market database relative to the working directory, so the
// tests never touch your own dev.db or .cache, and every run starts empty.
//
// Usage: node e2e/serve-app.mjs  (E2E_PORT, default 3107; STUB_HUB_PORT, default 8797)

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RUN = path.join(ROOT, "e2e", ".run");
const PORT = process.env.E2E_PORT || "3107";
const HUB_PORT = process.env.STUB_HUB_PORT || "8797";
const bin = (name) => path.join(ROOT, "node_modules", ".bin", process.platform === "win32" ? `${name}.cmd` : name);

if (!existsSync(path.join(ROOT, ".next", "BUILD_ID"))) {
  console.error("No production build: run `npm run build` first.");
  process.exit(1);
}

rmSync(RUN, { recursive: true, force: true });
mkdirSync(RUN, { recursive: true });
// Symbols and the index lists are read from ./data.
symlinkSync(path.join(ROOT, "data"), path.join(RUN, "data"), "dir");

const env = {
  ...process.env,
  NODE_ENV: "production",
  DATABASE_URL: `file:${path.join(RUN, "dev.db")}`,
  NEXTAUTH_SECRET: "e2e-only-not-a-secret",
  NEXTAUTH_URL: `http://127.0.0.1:${PORT}`,
  HUB_URL: `http://127.0.0.1:${HUB_PORT}`,
  HUB_KEY: process.env.STUB_HUB_KEY || "mdh_e2e",
  HUB_TIMEOUT_MS: "10000",
  MARKET_DB_PATH: path.join(RUN, ".cache", "market.db"),
  DATA_SOURCES: "",
  // The sealing job (#33) would seal the stub's plan at whatever time CI runs: off, so runs don't depend on the clock.
  PLAN_LEDGER: "off",
  // Server alerts (#35): check every second, whatever the clock says (the stub's quotes are
  // stored prices, never live, unless a test sets one), so e2e/alerts.spec.ts can fire one.
  ALERTS_TICK_MS: "1000",
  ALERTS_ANY_TIME: "1",
  NEXT_TELEMETRY_DISABLED: "1",
  // AI (#161) is off in the tests whatever the shell has: no key, so no AI control shows
  // (e2e/ai.spec.ts). E2E_ANTHROPIC_API_KEY and E2E_ANTHROPIC_BASE_URL turn it on against a stub.
  ANTHROPIC_API_KEY: process.env.E2E_ANTHROPIC_API_KEY ?? "",
};
if (process.env.E2E_ANTHROPIC_BASE_URL) env.ANTHROPIC_BASE_URL = process.env.E2E_ANTHROPIC_BASE_URL;

const push = spawnSync(bin("prisma"), ["db", "push"], { cwd: ROOT, env, stdio: "inherit" });
if (push.status !== 0) process.exit(push.status ?? 1);
// A few weeks of sealed plans on the stub's bars, for the graded plan (#34) to grade (the job itself is off).
const seed = spawnSync(process.execPath, [path.join(ROOT, "e2e", "seed-ledger.mjs")], { cwd: ROOT, env, stdio: "inherit" });
if (seed.status !== 0) process.exit(seed.status ?? 1);

const server = spawn(bin("next"), ["start", ROOT, "--port", PORT, "--hostname", "127.0.0.1"], { cwd: RUN, env, stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill(signal));
server.on("exit", (code, signal) => process.exit(code ?? (signal ? 0 : 1)));
