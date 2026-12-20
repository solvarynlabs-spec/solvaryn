// Electron host for the HQ studio (development only).
const { app, BrowserWindow } = require("electron");
const path = require("path");
app.commandLine.appendSwitch("ignore-gpu-blocklist");
app.commandLine.appendSwitch("force_high_performance_gpu");
const [out, only] = [process.env.HQ_OUT, process.env.HQ_ONLY || ""];
app.whenReady().then(() => {
  const win = new BrowserWindow({ show: false, width: 800, height: 600, webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false, offscreen: false } });
  win.webContents.on("console-message", (e, _level, message) => {
    const msg = e.message ?? message;
    process.stdout.write(msg + "\n");
    if (/\[studio\] (DONE|FAILED)/.test(msg)) setTimeout(() => app.quit(), 300);
  });
  win.webContents.on("render-process-gone", (_e, d) => { console.log("renderer gone", d.reason); app.quit(); });
  const root = path.resolve(__dirname, "..", "..");
  win.loadFile(path.join(__dirname, "studio.html"), { query: { out, root, only } });
});
