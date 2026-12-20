import { app } from "electron";
import { autoUpdater } from "electron-updater";

/**
 * Secure automatic updates through electron-updater (generic provider).
 * Requires a production update server (Solvaryn Marketplace) publishing
 * `latest.yml` + signed installers. Downloads are verified by sha512 from
 * latest.yml and, when the installer is code-signed, by the Windows
 * publisher signature (`publisherName` in electron-builder config).
 */
export function createUpdater(opts: {
  log: (msg: string, err?: unknown) => void;
  feedUrl: () => Promise<string>;
  /** Active license key, sent as a header: the update server only serves installers to licensed copies. */
  licenseKey: () => Promise<string | null>;
  onStatus: (status: { status: string; version?: string; percent?: number; message?: string }) => void;
}) {
  let configuredUrl = "";
  let downloaded = false;
  let licensed = false;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowDowngrade = false;
  autoUpdater.logger = { info: (m: unknown) => opts.log(`updater: ${String(m)}`), warn: (m: unknown) => opts.log(`updater warn: ${String(m)}`), error: (m: unknown) => opts.log(`updater error: ${String(m)}`), debug: () => undefined } as never;
  autoUpdater.on("update-available", (info) => opts.onStatus({ status: "available", version: info.version }));
  autoUpdater.on("update-not-available", () => opts.onStatus({ status: "none" }));
  autoUpdater.on("download-progress", (p) => opts.onStatus({ status: "downloading", percent: Math.round(p.percent) }));
  autoUpdater.on("update-downloaded", (info) => {
    downloaded = true;
    opts.onStatus({ status: "downloaded", version: info.version });
  });
  autoUpdater.on("error", (err) => {
    // 403 from the Solvaryn update server: no license (trial) or update period over.
    if (/\b403\b/.test(String(err?.message ?? ""))) opts.onStatus({ status: "licenseRequired" });
    else opts.onStatus({ status: "error", message: err?.message });
  });

  async function configure(): Promise<boolean> {
    if (!app.isPackaged) return false;
    const url = await opts.feedUrl();
    if (!url || !/^https:\/\//i.test(url)) return false;
    if (url !== configuredUrl) {
      autoUpdater.setFeedURL({ provider: "generic", url });
      configuredUrl = url;
    }
    licensed = Boolean(await opts.licenseKey().then((key) => {
      autoUpdater.requestHeaders = key ? { "x-solvaryn-license": key } : null;
      return key;
    }));
    // Without a license the installer would be refused: only look for new versions.
    autoUpdater.autoDownload = licensed;
    return true;
  }

  return {
    async check(): Promise<{ status: string; version?: string; message?: string }> {
      if (!app.isPackaged) return { status: "dev" };
      if (!(await configure())) return { status: "notConfigured" };
      try {
        const r = await autoUpdater.checkForUpdates();
        const version = r?.updateInfo?.version;
        if (!version || version === app.getVersion()) return { status: "none" };
        return licensed ? { status: "available", version } : { status: "licenseRequired", version };
      } catch (error) {
        opts.log("update check failed", error);
        return { status: "error", message: error instanceof Error ? error.message : String(error) };
      }
    },
    async checkSilently(): Promise<void> {
      try {
        if (await configure()) await autoUpdater.checkForUpdates();
      } catch (error) {
        opts.log("background update check failed", error);
      }
    },
    async install(): Promise<void> {
      if (downloaded) autoUpdater.quitAndInstall(false, true);
    },
  };
}
