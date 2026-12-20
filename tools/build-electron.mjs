// Bundles the Electron main and preload processes with esbuild.
// Everything except `electron` is bundled, so the packaged app ships no node_modules.
import { build, context } from "esbuild";

const product = process.env.SOLVARYN_PRODUCT || "erp";
const watch = process.argv.includes("--watch");
const production = process.env.NODE_ENV === "production";

const common = {
  bundle: true,
  platform: "node",
  target: "node24",
  format: "cjs",
  external: ["electron"],
  sourcemap: production ? false : "inline",
  minify: production,
  legalComments: "none",
  logLevel: "info",
  define: {
    __SOLVARYN_PRODUCT__: JSON.stringify(product),
    "process.env.NODE_ENV": JSON.stringify(production ? "production" : "development"),
  },
};

const configs = [
  { ...common, entryPoints: ["electron/main/index.ts"], outfile: "dist-electron/main.cjs" },
  { ...common, entryPoints: ["electron/preload/index.ts"], outfile: "dist-electron/preload.cjs" },
];

if (watch) {
  for (const c of configs) {
    const ctx = await context({
      ...c,
      plugins: [{ name: "notify", setup(b) { b.onEnd((r) => { if (!r.errors.length) process.send?.("rebuilt"); }); } }],
    });
    await ctx.watch();
  }
} else {
  await Promise.all(configs.map((c) => build(c)));
}
