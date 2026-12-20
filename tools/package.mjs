// Builds one product edition and packages it as a Windows NSIS installer.
//   node tools/package.mjs [erp|pos|stock|invoice|crm|hr|finance|payroll|clinic|dental|pharmacy|vet|lab|physio] [--dir]
// --dir produces an unpacked folder only (fast check, no installer).
// Code signing: set CSC_LINK / CSC_KEY_PASSWORD (electron-builder standard variables).
// Update feed: set SOLVARYN_UPDATE_URL to publish latest.yml metadata for that address.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import builder from "electron-builder";

const root = resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const product = args.find((a) => !a.startsWith("--")) ?? "erp";
const dirOnly = args.includes("--dir");
const manifestFile = join(root, "products", product, "manifest.json");
if (!existsSync(manifestFile)) {
  console.error(`Unknown product "${product}".`);
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const env = { ...process.env, SOLVARYN_PRODUCT: product, NODE_ENV: "production" };
const run = (cmd, cmdArgs) => execFileSync(cmd, cmdArgs, { cwd: root, env, stdio: "inherit", shell: process.platform === "win32" });

console.log(`\n▶ ${manifest.productName} ${pkg.version}`);
run("npm", ["run", "typecheck"]);
run("npx", ["vite", "build"]);
run("node", ["tools/build-electron.mjs"]);

// Each edition gets its own icon (window, taskbar, shortcuts, installer):
// public/branding/<product>.svg -> build/icons/<product>.ico -> build/icon.ico.
mkdirSync(join(root, "build"), { recursive: true });
run("npx", ["electron", "tools/make-icons.cjs"]);
const icon = join(root, "build", "icon.ico");
copyFileSync(join(root, "build", "icons", `${product}.ico`), icon);

const updateUrl = process.env.SOLVARYN_UPDATE_URL;
await builder.build({
  targets: builder.Platform.WINDOWS.createTarget(dirOnly ? "dir" : "nsis", builder.Arch.x64),
  config: {
    appId: manifest.appId,
    productName: manifest.productName,
    copyright: `© ${new Date().getFullYear()} Solvaryn`,
    directories: { output: join("release", product), buildResources: "build" },
    electronDist: join(root, "node_modules", "electron", "dist"),
    files: ["dist/**/*", "dist-electron/**/*", "build/icon.ico", "package.json", "!**/*.map"],
    extraMetadata: { main: "dist-electron/main.cjs", name: `solvaryn-${product}`, productName: manifest.productName },
    asar: true,
    // Lock down the Electron binary: no ELECTRON_RUN_AS_NODE, NODE_OPTIONS or --inspect,
    // and only the integrity-checked app.asar may be loaded.
    electronFuses: {
      runAsNode: false,
      enableCookieEncryption: true,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
      grantFileProtocolExtraPrivileges: false,
    },
    npmRebuild: false,
    nodeGypRebuild: false,
    compression: "maximum",
    win: {
      icon: "build/icon.ico",
      executableName: manifest.productName.replace(/\s+/g, ""),
      requestedExecutionLevel: "asInvoker",
    },
    nsis: {
      oneClick: false,
      perMachine: false,
      allowElevation: true,
      allowToChangeInstallationDirectory: true,
      createDesktopShortcut: true,
      createStartMenuShortcut: true,
      shortcutName: manifest.productName,
      uninstallDisplayName: manifest.productName,
      artifactName: `${manifest.productName.replace(/\s+/g, "-")}-Setup.\${ext}`,
      // User data (database, backups) is kept on uninstall.
      deleteAppDataOnUninstall: false,
      installerIcon: "build/icon.ico",
      uninstallerIcon: "build/icon.ico",
    },
    publish: updateUrl ? [{ provider: "generic", url: updateUrl }] : null,
  },
  publish: "never",
});
// Gather every standalone installer in one folder: release/installateurs/.
if (!dirOnly) {
  const file = `${manifest.productName.replace(/\s+/g, "-")}-Setup.exe`;
  const outDir = join(root, "release", "installateurs");
  mkdirSync(outDir, { recursive: true });
  copyFileSync(join(root, "release", product, file), join(outDir, file));
  console.log(`\n✔ release/installateurs/${file}`);
} else {
  console.log(`\n✔ Output in release/${product}`);
}
