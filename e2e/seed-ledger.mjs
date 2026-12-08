// Seeds the e2e server's sealed-plan ledger (#33) with a few weeks of seals on
// the stub hub's fixed bars, so the graded plan (#34) has something to grade.
// The sealing job is off in e2e (PLAN_LEDGER=off: it would seal at whatever
// time CI runs), so serve-app.mjs runs this once, before the server starts,
// with MARKET_DB_PATH pointing at the run's throwaway market database.
//
// Bundles e2e/seed-ledger.ts with the app's `@/` paths (as scripts/ledger.mjs
// does), so the seals are made and chained by the app's own code.

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "src");
const outfile = path.join(root, "node_modules", ".cache", "tradex-e2e", "seed-ledger.mjs");

await esbuild.build({
  entryPoints: [path.join(root, "e2e", "seed-ledger.ts")],
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  logLevel: "error",
  packages: "external",
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
  plugins: [
    {
      name: "app-alias",
      setup(build) {
        build.onResolve({ filter: /^server-only$/ }, () => ({ path: path.join(src, "test", "server-only.ts") }));
        build.onResolve({ filter: /^@\// }, (args) => build.resolve(`./${args.path.slice(2)}`, { resolveDir: src, kind: args.kind }));
      },
    },
  ],
});

const result = spawnSync(process.execPath, [outfile], { stdio: "inherit", cwd: root, env: process.env });
process.exit(result.status ?? 1);
