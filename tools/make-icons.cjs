// Renders public/branding/<product>.svg into Windows icons: build/icons/<product>.ico
// (16–256 px, PNG-compressed entries) plus a 256 px PNG. Run with Electron, which
// provides the SVG renderer:  npx electron tools/make-icons.cjs
const { app, BrowserWindow } = require("electron");
const { mkdirSync, readFileSync, readdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const root = join(__dirname, "..");
const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];

function ico(images) {
  // ICONDIR + one ICONDIRENTRY per image, then the PNG payloads.
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, i) => {
    const e = 6 + 16 * i;
    header.writeUInt8(size >= 256 ? 0 : size, e);
    header.writeUInt8(size >= 256 ? 0 : size, e + 1);
    header.writeUInt8(0, e + 2);
    header.writeUInt8(0, e + 3);
    header.writeUInt16LE(1, e + 4);
    header.writeUInt16LE(32, e + 6);
    header.writeUInt32LE(png.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map((i) => i.png)]);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadURL("data:text/html,<html><body></body></html>");
  const outDir = join(root, "build", "icons");
  mkdirSync(outDir, { recursive: true });
  const files = readdirSync(join(root, "public", "branding")).filter((f) => f.endsWith(".svg"));
  for (const file of files) {
    const product = file.replace(/\.svg$/, "");
    const svg = readFileSync(join(root, "public", "branding", file), "utf8");
    const dataUrl = "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64");
    const pngs = await win.webContents.executeJavaScript(`(async () => {
      const img = new Image();
      img.src = ${JSON.stringify(dataUrl)};
      await img.decode();
      return ${JSON.stringify(SIZES)}.map((s) => {
        const c = document.createElement("canvas");
        c.width = s; c.height = s;
        const g = c.getContext("2d");
        g.imageSmoothingQuality = "high";
        g.drawImage(img, 0, 0, s, s);
        return c.toDataURL("image/png").split(",")[1];
      });
    })()`);
    const images = SIZES.map((size, i) => ({ size, png: Buffer.from(pngs[i], "base64") }));
    writeFileSync(join(outDir, `${product}.ico`), ico(images));
    writeFileSync(join(outDir, `${product}.png`), images[images.length - 1].png);
    console.log(`icon ${product}`);
  }
  app.quit();
});
