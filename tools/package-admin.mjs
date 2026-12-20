// Packages the Solvaryn Licences admin app (vendor only) as a Windows installer:
//   node tools/package-admin.mjs [--dir]
// Output: release/licences/ and release/installateurs/Solvaryn-Licences-Setup.exe.
// The installer contains NO private key: the administrator imports it at first launch.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import builder from "electron-builder";

const root = resolve(import.meta.dirname, "..");
const dirOnly = process.argv.includes("--dir");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const run = (cmd, args, env = {}) => execFileSync(cmd, args, { cwd: root, env: { ...process.env, ...env }, stdio: "inherit", shell: process.platform === "win32" });

console.log(`\n▶ Solvaryn Licences ${pkg.version}`);
run("npx", ["tsc", "--noEmit", "-p", "tsconfig.admin.json"]);
run("node", ["tools/build-admin.mjs"], { NODE_ENV: "production" });
mkdirSync(join(root, "build"), { recursive: true });
run("npx", ["electron", "tools/make-icons.cjs"]);
copyFileSync(join(root, "build", "icons", "licences.ico"), join(root, "build", "icon.ico"));

await builder.build({
  targets: builder.Platform.WINDOWS.createTarget(dirOnly ? "dir" : "nsis", builder.Arch.x64),
  config: {
    appId: "com.solvaryn.licences",
    productName: "Solvaryn Licences",
    copyright: `© ${new Date().getFullYear()} Solvaryn`,
    directories: { output: join("release", "licences"), buildResources: "build" },
    electronDist: join(root, "node_modules", "electron", "dist"),
    files: ["dist-admin/**/*", "build/icon.ico", "package.json", "!**/*.map"],
    extraMetadata: { main: "dist-admin/main.cjs", name: "solvaryn-licences", productName: "Solvaryn Licences" },
    asar: true,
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
    win: { icon: "build/icon.ico", executableName: "SolvarynLicences", requestedExecutionLevel: "asInvoker" },
    nsis: {
      oneClick: false,
      perMachine: false,
      allowToChangeInstallationDirectory: true,
      createDesktopShortcut: true,
      createStartMenuShortcut: true,
      shortcutName: "Solvaryn Licences",
      uninstallDisplayName: "Solvaryn Licences",
      artifactName: "Solvaryn-Licences-Setup.${ext}",
      deleteAppDataOnUninstall: false,
      installerIcon: "build/icon.ico",
      uninstallerIcon: "build/icon.ico",
    },
    publish: null,
  },
  publish: "never",
});
if (!dirOnly) {
  const outDir = join(root, "release", "installateurs");
  mkdirSync(outDir, { recursive: true });
  copyFileSync(join(root, "release", "licences", "Solvaryn-Licences-Setup.exe"), join(outDir, "Solvaryn-Licences-Setup.exe"));
  console.log("\n✔ release/installateurs/Solvaryn-Licences-Setup.exe");
}
