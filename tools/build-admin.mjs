// Builds the Solvaryn Licences admin app into dist-admin/:
//   main.cjs + preload.cjs (Electron, Node) and ui/ (static page, browser bundle).
import { build } from "esbuild";
import { copyFileSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const out = join(root, "dist-admin");
const production = process.env.NODE_ENV === "production";
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "ui", "branding"), { recursive: true });

const node = { bundle: true, platform: "node", target: "node24", format: "cjs", external: ["electron"], minify: production, sourcemap: production ? false : "inline", legalComments: "none", logLevel: "warning" };
await Promise.all([
  build({ ...node, entryPoints: [join(root, "admin", "main.ts")], outfile: join(out, "main.cjs") }),
  build({ ...node, entryPoints: [join(root, "admin", "preload.ts")], outfile: join(out, "preload.cjs") }),
  build({ bundle: true, platform: "browser", target: "chrome130", format: "iife", minify: production, legalComments: "none", logLevel: "warning", entryPoints: [join(root, "admin", "ui", "app.ts")], outfile: join(out, "ui", "app.js") }),
]);
for (const f of ["index.html", "style.css"]) copyFileSync(join(root, "admin", "ui", f), join(out, "ui", f));
for (const f of readdirSync(join(root, "public", "branding"))) copyFileSync(join(root, "public", "branding", f), join(out, "ui", "branding", f));
console.log("admin built in dist-admin/");
