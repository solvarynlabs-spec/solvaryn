// Development: Vite dev server for the renderer + esbuild watch + Electron.
import { createServer } from "vite";
import { spawn, fork } from "node:child_process";
import electronPath from "electron";

const server = await createServer({ configFile: "vite.config.ts" });
await server.listen();
const url = server.resolvedUrls.local[0];
console.log(`Renderer: ${url}`);

let electron = null;
let timer = null;
function startElectron() {
  if (electron) {
    electron.removeAllListeners("exit");
    electron.kill();
  }
  electron = spawn(electronPath, ["."], {
    stdio: "inherit",
    env: { ...process.env, VITE_DEV_SERVER_URL: url },
  });
  electron.on("exit", () => {
    server.close();
    process.exit(0);
  });
}

const builder = fork("tools/build-electron.mjs", ["--watch"], { env: process.env });
builder.on("message", () => {
  clearTimeout(timer);
  timer = setTimeout(startElectron, 300);
});
