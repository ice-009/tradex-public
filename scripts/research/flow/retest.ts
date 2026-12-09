// The Flow research gate's quarterly re-test (docs/research/flow-gate.md, "Quarterly re-test").
//
//   npm run flow:retest -- --from 2026-12-10 --to 2027-03-31 [--workers 4] [--ban <dir>] [--universe <fno.json>] [--out <dir>]
//
// Replays the window with gate-study.ts (the same engine, inputs, variants and statistics as the
// v1 study), analyzes it ON ITS OWN, and prints the verdict under the registered rules with the
// quarterly sufficiency floor, and what it means for FLOW_GATE. The window must start after every
// window already used (the v1 study's, and every committed docs/research/flow-gate-retest-*.json),
// so quarters never overlap and a failing quarter is never pooled with earlier results.
//
// Read-only: the hub database is opened through an immutable URI, nothing calls the broker, and
// FLOW_GATE is never edited. Working files and results.json go to --out (default
// .cache/flow-retest/<from>_<to>/, git-ignored); committing the results is a manual step.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { FLOW_GATE } from "../../../src/core/flow/gate";
import { QUARTER_SUFFICIENCY, retestAdvice, retestWindowProblem } from "../../../src/core/flow/retest";
import { analyzeSessions, readSessions } from "./gate-study";

const arg = (name: string, fallback?: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const RESEARCH = path.join(process.cwd(), "docs", "research");

function usedWindows() {
  const files = ["flow-gate-results.json", ...readdirSync(RESEARCH).filter((f) => /^flow-gate-retest-.*\.json$/.test(f))];
  return files.flatMap((file) => {
    const window = JSON.parse(readFileSync(path.join(RESEARCH, file), "utf8")).window as { from?: string; to?: string } | undefined;
    return window?.from && window.to ? [{ from: window.from, to: window.to, file }] : [];
  });
}

function main() {
  const from = arg("from") ?? "";
  const to = arg("to") ?? "";
  const today = new Date(Date.now() + 19_800_000).toISOString().slice(0, 10);
  const used = usedWindows();
  const problem = retestWindowProblem(from, to, used, today);
  if (problem) {
    console.error(problem);
    process.exit(2);
  }
  const out = arg("out") ?? path.join(process.cwd(), ".cache", "flow-retest", `${from}_${to}`);
  const sessionsDir = path.join(out, "sessions");
  mkdirSync(sessionsDir, { recursive: true });
  const args = [path.join(process.cwd(), "scripts", "research", "flow", "gate-study.ts"), "replay", "--from", from, "--to", to, "--out", sessionsDir, "--workers", arg("workers", "4")!];
  if (arg("ban")) args.push("--ban", arg("ban")!);
  if (arg("universe")) args.push("--universe", arg("universe")!);
  console.error(`Replaying ${from} – ${to} (windows already used: ${used.map((w) => `${w.from} – ${w.to}`).join(", ")})`);
  const run = spawnSync(path.join(process.cwd(), "node_modules", ".bin", "jiti"), args, { stdio: "inherit" });
  if (run.status !== 0) process.exit(run.status ?? 1);
  const sessions = readSessions(sessionsDir).filter((s) => s.date >= from && s.date <= to);
  if (!sessions.length) {
    console.log(`No regular sessions with 5-minute bars between ${from} and ${to}: nothing to test.`);
    return;
  }
  const meta = existsSync(path.join(sessionsDir, "meta.json")) ? JSON.parse(readFileSync(path.join(sessionsDir, "meta.json"), "utf8")) : null;
  const result = { ...analyzeSessions(sessions, meta, QUARTER_SUFFICIENCY), kind: "quarterly re-test", sufficiency: QUARTER_SUFFICIENCY, protocol: "docs/research/flow-gate.md (Quarterly re-test)" };
  writeFileSync(path.join(out, "results.json"), JSON.stringify(result, null, 1) + "\n");
  const v0 = result.table.filter((r) => r.variant === "V0");
  const fmt = (x: number | null | undefined, d = 3) => (x == null ? "—" : x.toFixed(d));
  console.log(`\nFlow gate re-test, engine v${result.engineVersion}: ${result.window.from} – ${result.window.to}, ${result.window.sessions} sessions`);
  console.log(`Samples: registered ${result.samples.primary.sessions} sessions, available universe ${result.samples.secondary.sessions}`);
  for (const row of v0)
    console.log(`  ${row.sample.padEnd(9)} V0  fills ${row.filled}  net R ${fmt(row.net10.mean)} (t ${fmt(row.net10.t, 2)})  vs twin ${fmt(row.twin.advantage.mean)} (t ${fmt(row.twin.advantage.t, 2)})  DSR ${fmt(row.dailySharpe?.dsr, 2)}`);
  console.log(`Hypotheses (registered sample): ${Object.entries(result.primaryHypotheses).map(([h, ok]) => `${h} ${ok ? "pass" : "fail"}`).join(", ")}`);
  console.log(`Sufficient (≥ ${QUARTER_SUFFICIENCY.sessions} sessions, ≥ ${QUARTER_SUFFICIENCY.fills} fills, ≥ ${QUARTER_SUFFICIENCY.perSide} per side, ≥ ${QUARTER_SUFFICIENCY.perHalf} per half): ${result.sufficient ? "yes" : "no"}`);
  console.log(`\nVerdict: ${result.verdict.toUpperCase()}`);
  console.log(retestAdvice(result.verdict, FLOW_GATE?.engineVersion === result.engineVersion ? FLOW_GATE.verdict : null));
  console.log(`\nResults: ${path.join(out, "results.json")} (commit as docs/research/flow-gate-retest-${from}_${to}.json with a short report).`);
}

main();
