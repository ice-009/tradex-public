import { execSync } from "child_process";
import path from "path";
import type { NextConfig } from "next";

/**
 * The commit this build is made from, for run stamps (src/core/repro/stamp.ts):
 * TRADEX_COMMIT when set (builds without git, e.g. Docker), else git HEAD with
 * "-dirty" when tracked files have uncommitted changes, else "dev".
 */
function buildCommit(): string {
  if (process.env.TRADEX_COMMIT) return process.env.TRADEX_COMMIT;
  const run = (args: string) => execSync(`git ${args}`, { cwd: __dirname, stdio: ["ignore", "pipe", "ignore"], encoding: "utf8" }).trim();
  try {
    const head = run("rev-parse HEAD");
    return run("status --porcelain --untracked-files=no") ? `${head}-dirty` : head;
  } catch {
    return "dev";
  }
}

const nextConfig: NextConfig = {
  // Inlined into the server code at build time (and when `next dev` starts).
  env: { TRADEX_COMMIT: buildCommit() },
  // The Docker image builds with NEXT_OUTPUT=standalone: .next/standalone gets
  // a minimal server.js plus only the node_modules files it needs. Local
  // `npm run build` / `npm start` are unchanged.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  // better-sqlite3 is a native Node addon: keep it out of the Server Components
  // bundle and let it load via native require.
  serverExternalPackages: ["better-sqlite3"],
  // The web-push service worker (issue #35, public/sw.js): never cached, so a
  // new version is picked up, and allowed to load only same-origin scripts.
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" },
        ],
      },
    ];
  },
  turbopack: {
    root: path.join(__dirname),
  },
  experimental: {
    // Don't preload every route's module graph into memory when the dev
    // server starts — reduces the initial memory spike during `next dev`.
    preloadEntriesOnStart: false,
    // Only takes effect on the Webpack path (`next dev --webpack` /
    // `next build --webpack`); trades a little compile time for lower peak
    // memory. Harmless under Turbopack.
    webpackMemoryOptimizations: true,
  },
};

export default nextConfig;
