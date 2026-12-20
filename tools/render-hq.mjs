// Renders the marketplace headquarters (stills, switch variants, walk clips, meta).
// Usage: node tools/render-hq.mjs [only]   e.g. only = "meta,n1" or "clips" or "clip3"
import { build } from "esbuild";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
const root = resolve(import.meta.dirname, "..");
await build({ entryPoints: [resolve(root, "marketplace/studio/studio.js")], bundle: true, format: "iife", outfile: resolve(root, "marketplace/studio/dist/studio.js"), logLevel: "warning" });
const out = process.env.HQ_OUT || resolve(root, "marketplace/site/hq");
const electron = resolve(root, "node_modules/.bin/electron" + (process.platform === "win32" ? ".cmd" : ""));
const child = spawn(electron, [resolve(root, "marketplace/studio/main.cjs")], { stdio: "inherit", shell: true, env: { ...process.env, HQ_OUT: out, HQ_ONLY: process.argv[2] || "" } });
child.on("exit", (c) => process.exit(c ?? 0));
