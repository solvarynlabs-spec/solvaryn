/*
 * Solvaryn HQ studio — renders every still, switch variant and walk clip used by
 * the marketplace visit (marketplace/site). Development tool only: run with
 *   node tools/render-hq.mjs [only]
 * It builds one 3D model of the headquarters, so every photo, variant and clip
 * shows the same building from exactly the same cameras: a clip's first and last
 * frames are the stills of the nodes it joins, and variants are pixel-aligned.
 */
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { Muxer, ArrayBufferTarget } from "mp4-muxer";

const fs = window.require("fs");
const path = window.require("path");
const params = new URLSearchParams(location.search);
const OUT = params.get("out");
const ROOT = params.get("root");
const ONLY = params.get("only") || "";
const log = (...a) => console.log("[studio]", ...a);
const toWorld = (obj, v) => { obj.updateWorldMatrix(true, false); return obj.localToWorld(v); };

/* ------------------------------------------------------------------ sizes */
const MODEL_W = 2560, MODEL_H = 1440;          // nodes 0 and 1 (16:9)
const PANO_W = 2880, PANO_H = 1236;            // nodes 2..11 (21:9)
const CLIP_W = 1920, CLIP_H = 1080, FPS = 25, FRAMES = 130;
const CROP = { x: 0.15, y: 0.04126, w: 0.7, h: 0.91748 };
const EYE_FOV = 50;                             // vertical fov of the 16:9 frame
const PANO_FOV = (2 * Math.atan(Math.tan((EYE_FOV / 2) * Math.PI / 180) / CROP.h) * 180) / Math.PI;
const EYE = 1.6, H = 3.4;
const BACKDROP = new THREE.Color(0.933, 0.949, 0.969);

/* --------------------------------------------------------------- renderer */
const canvas = document.createElement("canvas");
document.body.append(canvas);
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.95;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

/* -------------------------------------------------------------- materials */
const M = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0, ...o });
function canvasTex(w, h, draw, srgb = true) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
const woodTex = canvasTex(1024, 1024, (g, w, h) => {
  for (let i = 0; i < 16; i++) {
    const y = (i * h) / 16;
    const base = 182 + ((i * 37) % 17) - 8;
    g.fillStyle = `rgb(${base},${base - 34},${base - 78})`; g.fillRect(0, y, w, h / 16);
    for (let k = 0; k < 40; k++) { g.fillStyle = `rgba(90,60,30,${0.04 + Math.random() * 0.05})`; g.fillRect(Math.random() * w, y + Math.random() * h / 16, 60 + Math.random() * 200, 1.5); }
    g.fillStyle = "rgba(60,40,20,.35)"; g.fillRect(0, y, w, 2);
    const cut = ((i * 389) % w); g.fillRect(cut, y, 2, h / 16);
  }
});
woodTex.wrapS = woodTex.wrapT = THREE.RepeatWrapping; woodTex.repeat.set(10, 10);
const concreteTex = canvasTex(512, 512, (g, w, h) => {
  g.fillStyle = "#c9c7c2"; g.fillRect(0, 0, w, h);
  for (let k = 0; k < 4000; k++) { const v = 170 + Math.random() * 60; g.fillStyle = `rgba(${v},${v},${v - 4},.25)`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
  g.strokeStyle = "rgba(120,118,112,.5)"; g.lineWidth = 2; g.strokeRect(0, 0, w, h);
});
concreteTex.wrapS = concreteTex.wrapT = THREE.RepeatWrapping; concreteTex.repeat.set(8, 6);
const carpetTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = "#8d939b"; g.fillRect(0, 0, w, h);
  for (let k = 0; k < 6000; k++) { const v = 120 + Math.random() * 40; g.fillStyle = `rgba(${v},${v + 4},${v + 10},.35)`; g.fillRect(Math.random() * w, Math.random() * h, 1, 1); }
  g.strokeStyle = "rgba(60,64,70,.35)"; g.strokeRect(0, 0, w, h);
});
carpetTex.wrapS = carpetTex.wrapT = THREE.RepeatWrapping; carpetTex.repeat.set(5, 5);

const mat = {
  wood: M(0xffffff, { map: woodTex, roughness: 0.55 }),
  concrete: M(0xffffff, { map: concreteTex, roughness: 0.6 }),
  carpet: M(0xffffff, { map: carpetTex, roughness: 0.95 }),
  wall: M(0xf2f0eb, { roughness: 0.9 }),
  facade: M(0xe4ded3, { roughness: 0.85 }),
  dark: M(0x2b3038, { roughness: 0.45, metalness: 0.6 }),
  metal: M(0x9aa1a9, { roughness: 0.35, metalness: 0.85 }),
  white: M(0xf7f7f5, { roughness: 0.4 }),
  black: M(0x15171b, { roughness: 0.3 }),
  chair: M(0x30343b, { roughness: 0.8 }),
  glass: new THREE.MeshPhysicalMaterial({ color: 0xdfeef3, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.16, depthWrite: false, envMapIntensity: 1.4 }),
  pot: M(0xe9e4da, { roughness: 0.7 }),
  leaf: M(0x3f6b3a, { roughness: 0.8 }),
  soil: M(0x3a2d22),
  roof: M(0x50555c, { roughness: 0.9 }),
  ceiling: M(0xfafafa, { roughness: 0.95 }),
  base: M(0xd8d3ca, { roughness: 0.85 }),
  sofa: M(0x5b6f86, { roughness: 0.9 }),
  grass: M(0x6f8a4b, { roughness: 1 }),
  asphalt: M(0x3d4045, { roughness: 0.95 }),
  paver: M(0xb9b2a6, { roughness: 0.9 }),
  trunk: M(0x5a4030, { roughness: 0.9 }),
};

/* --------------------------------------------------------------- switches */
// Every object that reacts to a switch registers here; setState() applies a state.
const SW = { lights: [], monitors: [], servers: [], exterior: [], doors: [] };
const state = { lights: true, monitors: true, servers: true, exterior: true, doors: true, lid: 0, env: 0, doorOpen: 1 };

function box(w, h, d, m, x, y, z, parent = scene, cast = true) {
  const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  o.position.set(x, y, z); o.castShadow = cast; o.receiveShadow = true; parent.add(o); return o;
}
function cyl(rt, rb, h, m, x, y, z, parent = scene, seg = 24) {
  const o = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), m);
  o.position.set(x, y, z); o.castShadow = true; o.receiveShadow = true; parent.add(o); return o;
}

/* ----------------------------------------------------------------- assets */
const OFFICES = [
  { id: "pos", name: "Solvaryn POS", label: "Caisse", color: "#E8742A", rect: [-24, -14, 5, 16], front: "east", door: 10.5 },
  { id: "stock", name: "Solvaryn Stock", label: "Stock", color: "#2E9E6B", rect: [-24, -14, -5, 5], front: "east", door: 0 },
  { id: "invoice", name: "Solvaryn Invoice", label: "Facturation", color: "#2F6FD0", rect: [-24, -14, -16, -5], front: "east", door: -6.5 },
  { id: "erp", name: "Solvaryn ERP", label: "ERP", color: "#2B5FA8", rect: [-14, 2, -16, -8], front: "south", door: -6 },
  { id: "crm", name: "Solvaryn CRM", label: "CRM", color: "#7A4FD0", rect: [2, 14, -16, -8], front: "south", door: 8 },
  { id: "hr", name: "Solvaryn RH", label: "RH", color: "#D0477A", rect: [14, 24, -16, -5], front: "west", door: -6.5 },
  { id: "finance", name: "Solvaryn Finance", label: "Finance", color: "#1E9AA0", rect: [14, 24, -5, 5], front: "west", door: 0 },
  { id: "payroll", name: "Solvaryn Payroll", label: "Paie", color: "#D99A1E", rect: [14, 24, 5, 16], front: "west", door: 10.5 },
];
const shots = {};
const logos = {};
async function loadImage(src) {
  const img = new Image(); img.src = src; await img.decode(); return img;
}
async function loadAssets() {
  const site = path.join(ROOT, "marketplace", "site");
  for (const o of OFFICES) {
    shots[o.id] = [];
    for (let i = 1; i <= 3; i++) {
      const t = new THREE.Texture(await loadImage("file:///" + path.join(site, "shots", `${o.id}-${i}.jpg`).replace(/\\/g, "/")));
      t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.needsUpdate = true;
      shots[o.id].push(t);
    }
    logos[o.id] = await loadImage("file:///" + path.join(site, "branding", `${o.id}.svg`).replace(/\\/g, "/"));
  }
}

/* --------------------------------------------------------------- builders */
function screenMesh(w, h, tex, parent) {
  const m = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
  const o = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
  parent.add(o);
  SW.monitors.push((s) => { m.map = s.monitors ? tex : null; m.color.set(s.monitors ? 0xe8e8e8 : 0x0b0d10); m.needsUpdate = true; });
  return o;
}
function monitor(parent, x, y, z, rotY, tex, size = 0.62) {
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = rotY; parent.add(g);
  const h = size * 0.5625;
  box(size + 0.03, h + 0.03, 0.03, mat.black, 0, 0.18 + h / 2, 0, g);
  const s = screenMesh(size, h, tex, g); s.position.set(0, 0.18 + h / 2, 0.017);
  box(0.04, 0.18, 0.04, mat.metal, 0, 0.09, -0.03, g);
  box(0.22, 0.015, 0.16, mat.metal, 0, 0.008, -0.03, g);
  return g;
}
function chair(parent, x, z, rotY) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rotY; parent.add(g);
  cyl(0.03, 0.03, 0.42, mat.metal, 0, 0.21, 0, g, 10);
  cyl(0.3, 0.3, 0.03, mat.dark, 0, 0.03, 0, g, 5);
  box(0.5, 0.08, 0.48, mat.chair, 0, 0.47, 0, g);
  box(0.48, 0.55, 0.07, mat.chair, 0, 0.8, 0.23, g);
  return g;
}
function desk(parent, x, z, rotY, tex, withChair = true) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rotY; parent.add(g);
  box(1.6, 0.04, 0.8, mat.white, 0, 0.74, 0, g);
  for (const sx of [-0.76, 0.76]) box(0.05, 0.72, 0.7, mat.dark, sx, 0.36, 0, g);
  monitor(g, 0, 0.76, -0.18, 0, tex);
  box(0.45, 0.02, 0.15, mat.dark, 0, 0.77, 0.12, g);
  if (withChair) chair(g, 0, 0.62, 0);
  return g;
}
function plant(parent, x, z, s = 1) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.scale.setScalar(s); parent.add(g);
  cyl(0.24, 0.18, 0.5, mat.pot, 0, 0.25, 0, g);
  cyl(0.22, 0.22, 0.02, mat.soil, 0, 0.5, 0, g);
  const leaves = [[0, 1.05, 0, 0.42], [0.18, 0.85, 0.1, 0.3], [-0.16, 0.9, -0.08, 0.32], [0.05, 1.35, -0.05, 0.28]];
  for (const [lx, ly, lz, r] of leaves) {
    const o = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), mat.leaf); o.position.set(lx, ly, lz); o.castShadow = true; g.add(o);
  }
  return g;
}
function signTexture(o) {
  return canvasTex(1024, 512, (g, w, h) => {
    g.fillStyle = o.color; g.fillRect(0, 0, w, h);
    const grd = g.createLinearGradient(0, 0, w, h); grd.addColorStop(0, "rgba(255,255,255,.14)"); grd.addColorStop(1, "rgba(0,0,0,.18)");
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
    g.drawImage(logos[o.id], 70, 136, 240, 240);
    g.fillStyle = "#fff"; g.font = "600 92px 'Segoe UI Variable Display','Segoe UI',sans-serif"; g.textBaseline = "middle";
    g.fillText(o.name.replace("Solvaryn ", ""), 350, 225);
    g.font = "500 44px 'Segoe UI',sans-serif"; g.globalAlpha = 0.85; g.fillText("Solvaryn", 354, 318);
  });
}

/* Each office is built in local coordinates: u goes from the glass front (u=0) to the
   back wall (u=D), v runs across. */
function officeFrame(o) {
  const [x0, x1, z0, z1] = o.rect;
  if (o.front === "east") return { origin: new THREE.Vector3(x1, 0, (z0 + z1) / 2), u: new THREE.Vector3(-1, 0, 0), D: x1 - x0, W: z1 - z0 };
  if (o.front === "west") return { origin: new THREE.Vector3(x0, 0, (z0 + z1) / 2), u: new THREE.Vector3(1, 0, 0), D: x1 - x0, W: z1 - z0 };
  return { origin: new THREE.Vector3((x0 + x1) / 2, 0, z1), u: new THREE.Vector3(0, 0, -1), D: z1 - z0, W: x1 - x0 };
}
function buildOffice(o) {
  const f = officeFrame(o);
  const g = new THREE.Group();
  g.position.copy(f.origin);
  // Local axes: local +x = v, local -z = u (objects "face" the front with +z).
  g.rotation.y = Math.atan2(f.u.x, f.u.z) + Math.PI;
  scene.add(g);
  o.group = g; o.frame = f;
  const D = f.D, W = f.W;
  const L = (u, v) => [v, -u]; // local (x,z) from (u,v)

  // floor finish
  const fl = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.1, D - 0.1), mat.carpet);
  fl.rotation.x = -Math.PI / 2; fl.position.set(0, 0.012, -D / 2); fl.receiveShadow = true; g.add(fl);

  // accent back wall with sign and TV
  const [bx, bz] = L(D - 0.17, 0);
  box(W - 0.4, H - 0.1, 0.04, M(new THREE.Color(o.color).lerp(new THREE.Color(0xffffff), 0.55), { roughness: 0.9 }), bx, H / 2, bz + 0.02, g, false);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.1), new THREE.MeshStandardMaterial({ map: signTexture(o), roughness: 0.5 }));
  sign.position.set(bx - Math.min(2.6, W * 0.26), 2.35, bz + 0.05); g.add(sign);
  const tvW = Math.min(2.4, W * 0.3);
  box(tvW + 0.06, tvW * 0.5625 + 0.06, 0.05, mat.black, bx + Math.min(1.5, W * 0.14), 1.75, bz + 0.05, g);
  const tv = screenMesh(tvW, tvW * 0.5625, shots[o.id][0], g); tv.position.set(bx + Math.min(1.5, W * 0.14), 1.75, bz + 0.08);
  o.anchors = { tv: toWorld(g, new THREE.Vector3(bx + Math.min(1.5, W * 0.14), 1.75, bz + 0.08)) };

  // work desks against both side walls, screens facing into the room; the centre stays clear
  const deskAt = (u, side, tex) => {
    const v = side * Math.min(W / 2 - 0.5, 2.5);
    const [x, z] = L(u, v);
    return desk(g, x, z, side < 0 ? Math.PI / 2 : -Math.PI / 2, tex);
  };
  const scr = (d) => toWorld(d, new THREE.Vector3(0, 0.76 + 0.18 + 0.17, -0.16));
  const dl1 = deskAt(Math.max(D * 0.38, 2.9), -1, shots[o.id][1]);
  const dl2 = deskAt(Math.max(D * 0.6, 4.8), -1, shots[o.id][2]);
  const dr1 = deskAt(Math.max(D * 0.38, 2.9), 1, shots[o.id][2]);
  void dl2;
  o.anchors.desk = scr(dl1); o.anchors.side = scr(dr1);
  // rug and lounge chair in the middle
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(Math.min(4, W * 0.4), D * 0.32), M(new THREE.Color(o.color).lerp(new THREE.Color(0x30343b), 0.55), { roughness: 1 }));
  rug.rotation.x = -Math.PI / 2; { const [x, z] = L(D * 0.62, 0); rug.position.set(x, 0.02, z); } g.add(rug);
  // plants
  { const [x, z] = L(D - 0.6, -W / 2 + 0.6); plant(g, x, z, 1.15); }

  // product-specific equipment in the back-right corner, facing the room centre
  const sp = new THREE.Group();
  { const [x, z] = L(D * 0.78, Math.min(W / 2 - 1.2, 3.4)); sp.position.set(x, 0, z); sp.rotation.y = -Math.PI / 2; g.add(sp); }
  const spAnchor = (x, y, z) => { o.anchors.special = toWorld(sp, new THREE.Vector3(x, y, z)); };
  const special = {
    pos: () => { // checkout counter: customer display, scanner, receipt printer
      box(2.2, 1.0, 0.7, mat.white, 0, 0.5, 0, sp); box(2.3, 0.05, 0.8, mat.wood, 0, 1.02, 0, sp);
      monitor(sp, -0.4, 1.045, 0, 0, shots.pos[0], 0.42);
      box(0.2, 0.13, 0.24, mat.black, 0.35, 1.11, 0, sp); box(0.07, 0.15, 0.07, mat.dark, 0.7, 1.12, 0.1, sp);
      spAnchor(-0.4, 1.36, 0.02);
    },
    stock: () => { // shelving with boxes
      for (let k = 0; k < 2; k++) {
        const r = new THREE.Group(); r.position.set(-1.1 + k * 2.15, 0, -0.5); sp.add(r);
        for (const sy of [0.05, 0.75, 1.45, 2.15]) box(2.0, 0.04, 0.6, mat.metal, 0, sy, 0, r);
        for (const sx of [-0.98, 0.98]) box(0.05, 2.3, 0.6, mat.dark, sx, 1.15, 0, r);
        for (let bb = 0; bb < 9; bb++) box(0.5, 0.4, 0.45, M([0xc49a63, 0xb5884f, 0xd1a970][bb % 3], { roughness: 0.9 }), -0.65 + (bb % 3) * 0.65, 0.28 + Math.floor(bb / 3) * 0.7, 0, r);
      }
      spAnchor(-1.1, 1.3, -0.2);
    },
    invoice: () => { // multifunction printer
      box(0.8, 0.85, 0.65, mat.white, 0, 0.425, 0, sp); box(0.62, 0.14, 0.46, mat.dark, 0, 0.92, 0, sp); box(0.5, 0.02, 0.3, mat.white, 0, 0.6, 0.36, sp);
      spAnchor(0, 1.0, 0.1);
    },
    erp: () => { // server racks
      for (let k = 0; k < 3; k++) {
        const r = new THREE.Group(); r.position.set(-0.8 + k * 0.72, 0, -0.4); sp.add(r);
        box(0.66, 2.0, 0.9, mat.black, 0, 1.0, 0, r);
        for (let s2 = 0; s2 < 10; s2++) {
          const led = new THREE.MeshBasicMaterial({ color: s2 % 3 ? 0x3cff9a : 0x4aa8ff, toneMapped: false });
          box(0.44, 0.02, 0.01, led, 0, 0.25 + s2 * 0.17, 0.455, r, false);
          SW.servers.push((st) => { led.color.set(st.servers ? (s2 % 3 ? 0x3cff9a : 0x4aa8ff) : 0x1a1d22); });
        }
      }
      const glow = new THREE.PointLight(0x5fb4ff, 2.2, 4, 2); glow.position.set(0, 1.2, 0.6); sp.add(glow);
      SW.servers.push((st) => { glow.intensity = st.servers ? 2.2 : 0; });
      spAnchor(-0.08, 1.4, 0.06);
    },
    crm: () => { // meeting table and whiteboard
      box(1.8, 0.05, 1.0, mat.wood, 0, 0.74, 0.3, sp); for (const sx of [-0.8, 0.8]) box(0.08, 0.72, 0.08, mat.metal, sx, 0.36, 0.3, sp);
      chair(sp, -0.5, 1.1, 0); chair(sp, 0.5, -0.5, Math.PI);
      const wb = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.1), new THREE.MeshStandardMaterial({ map: canvasTex(512, 256, (gg) => { gg.fillStyle = "#fff"; gg.fillRect(0, 0, 512, 256); gg.strokeStyle = "#7A4FD0"; gg.lineWidth = 5; for (let k = 0; k < 4; k++) { gg.strokeRect(20 + k * 122, 40, 105, 170); } gg.fillStyle = "#7A4FD0"; gg.font = "600 26px Segoe UI"; ["Prospect", "Devis", "Négo.", "Signé"].forEach((t, k) => gg.fillText(t, 28 + k * 122, 30)); }) }));
      wb.position.set(0, 1.5, -1.05); sp.add(wb);
      spAnchor(0, 1.5, -1.0);
    },
    hr: () => { for (let k = 0; k < 4; k++) box(0.58, 1.9, 0.55, M(0xb8bfc8, { metalness: 0.4, roughness: 0.5 }), -0.9 + k * 0.62, 0.95, -0.6, sp); spAnchor(0, 1.3, -0.3); },
    finance: () => { box(0.8, 1.1, 0.7, mat.dark, 0, 0.55, -0.4, sp); cyl(0.1, 0.1, 0.05, mat.metal, 0, 0.7, -0.03, sp); box(1.2, 0.75, 0.6, mat.white, 1.1, 0.375, -0.5, sp); spAnchor(0, 1.15, -0.4); },
    payroll: () => { for (let k = 0; k < 3; k++) box(0.58, 1.3, 0.6, M(0xd6d0c4), -0.6 + k * 0.62, 0.65, -0.6, sp); spAnchor(0, 1.35, -0.4); },
  };
  special[o.id]();

  // interior light
  const pl = new THREE.PointLight(0xffe2bd, 26, 0, 2);
  const [lx, lz] = L(D * 0.5, 0); pl.position.set(lx, H - 0.75, lz); g.add(pl);
  const pl2 = new THREE.PointLight(0xffe2bd, 18, 0, 2);
  const [l2x, l2z] = L(D * 0.85, 0); pl2.position.set(l2x, H - 0.75, l2z); g.add(pl2);
  SW.lights.push((s) => { pl.intensity = s.lights ? 26 : 0; pl2.intensity = s.lights ? 18 : 0; });
  // ceiling panels (part of the lid)
  for (const pu of [D * 0.3, D * 0.62, D * 0.88]) for (const pv of [-W * 0.22, W * 0.22]) {
    const [px, pz] = L(pu, pv);
    const pm = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff3e0, emissiveIntensity: 1.6 });
    const p = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.6), pm); p.rotation.x = Math.PI / 2;
    p.position.copy(toWorld(g, new THREE.Vector3(px, H - 0.005, pz))); p.rotation.z = g.rotation.y; lid.add(p);
    SW.lights.push((s) => { pm.emissiveIntensity = s.lights ? 1.6 : 0; pm.color.set(s.lights ? 0xffffff : 0x9aa0a6); });
  }
  // camera node: just inside the door, looking towards the office
  const doorPt = doorPoint(o);
  const cam = doorPt.clone().add(f.u.clone().multiplyScalar(0.7)); cam.y = EYE;
  const look = toWorld(g, new THREE.Vector3(...((() => { const [x, z] = L(D * 0.78, 0); return [x, 1.35, z]; })())));
  o.node = { pos: cam, target: look };
}
function doorPoint(o) {
  const [x0, x1, z0, z1] = o.rect;
  if (o.front === "east") return new THREE.Vector3(x1, 0, o.door);
  if (o.front === "west") return new THREE.Vector3(x0, 0, o.door);
  return new THREE.Vector3(o.door, 0, z1);
}

/* glass partition along x=const or z=const with door gaps */
function glassLine(axis, c, from, to, gaps, parent = scene) {
  const segs = []; let s = from;
  for (const gp of [...gaps].sort((a, b) => a - b)) { segs.push([s, gp - 1.1]); s = gp + 1.1; }
  segs.push([s, to]);
  for (const [a, b] of segs) {
    if (b - a < 0.05) continue;
    const len = b - a, mid = (a + b) / 2;
    const at = (w, h, d, m, along, y) => axis === "x" ? box(d, h, w, m, c, y, along, parent, false) : box(w, h, d, m, along, y, c, parent, false);
    at(len, H - 0.25, 0.02, mat.glass, mid, (H - 0.25) / 2 + 0.05);
    at(len, 0.06, 0.08, mat.dark, mid, 0.03); at(len, 0.12, 0.1, mat.dark, mid, H - 0.18);
    const n = Math.max(1, Math.round(len / 2.4));
    for (let i = 0; i <= n; i++) at(0.05, H - 0.1, 0.09, mat.dark, a + (i * len) / n, H / 2 - 0.05);
  }
  for (const gp of gaps) { // door header
    const at = (w, h, d, m, along, y) => axis === "x" ? box(d, h, w, m, c, y, along, parent, false) : box(w, h, d, m, along, y, c, parent, false);
    at(2.3, 0.4, 0.1, mat.dark, gp, H - 0.2);
  }
}
function solidLine(axis, c, from, to, t = 0.2, m = mat.wall) {
  const len = to - from, mid = (from + to) / 2;
  return axis === "x" ? box(t, H, len, m, c, H / 2, mid) : box(len, H, t, m, mid, H / 2, c);
}

/* -------------------------------------------------------------- the house */
const lid = new THREE.Group(); scene.add(lid);           // roof + ceiling, lands in clip 1
const surroundings = new THREE.Group(); scene.add(surroundings); // grows in during clip 1
const growers = [];
let doorL, doorR;

function buildHouse() {
  // base plaza and floors
  box(56, 0.4, 44, mat.base, 0, -0.2, 3, scene, false);
  const atrium = new THREE.Mesh(new THREE.PlaneGeometry(28, 24), mat.concrete); atrium.rotation.x = -Math.PI / 2; atrium.position.set(0, 0.005, 4); atrium.receiveShadow = true; scene.add(atrium);
  const plankFloor = new THREE.Mesh(new THREE.PlaneGeometry(48, 32), mat.wood); plankFloor.rotation.x = -Math.PI / 2; plankFloor.position.set(0, 0.002, 0); plankFloor.receiveShadow = true; scene.add(plankFloor);

  // exterior walls
  solidLine("z", -16, -24.15, 24.15, 0.3, mat.facade);
  solidLine("x", -24, -16, 16, 0.3, mat.facade);
  solidLine("x", 24, -16, 16, 0.3, mat.facade);
  solidLine("z", 16, -24.15, -14, 0.3, mat.facade);
  solidLine("z", 16, 14, 24.15, 0.3, mat.facade);
  // window bands on the outside of the solid facades
  const winM = new THREE.MeshPhysicalMaterial({ color: 0x24303c, roughness: 0.08, metalness: 0.2, envMapIntensity: 1.2 });
  for (let x = -22; x <= 22; x += 4) box(2.6, 1.5, 0.05, winM, x, 1.9, -16.17, scene, false);
  for (let z = -13; z <= 13; z += 4) { box(0.05, 1.5, 2.6, winM, -24.17, 1.9, z, scene, false); box(0.05, 1.5, 2.6, winM, 24.17, 1.9, z, scene, false); }
  for (const x of [-21, -17, 17, 21]) box(2.6, 1.5, 0.05, winM, x, 1.9, 16.17, scene, false);

  // interior partitions
  solidLine("x", -14, -16, -8); solidLine("x", 14, -16, -8);
  glassLine("x", -14, -8, 16, [-6.5, 0, 10.5]);
  glassLine("x", 14, -8, 16, [-6.5, 0, 10.5]);
  glassLine("z", -8, -14, 14, [-6, 8]);
  solidLine("z", 5, -24, -14); solidLine("z", -5, -24, -14);
  solidLine("z", 5, 14, 24); solidLine("z", -5, 14, 24);
  solidLine("x", 2, -16, -8);
  // lobby facade with sliding doors
  glassLine("z", 16, -14, 14, [0]);
  doorL = box(2.0, H - 0.35, 0.04, mat.glass, -1, (H - 0.35) / 2 + 0.02, 16.05, scene, false);
  doorR = box(2.0, H - 0.35, 0.04, mat.glass, 1, (H - 0.35) / 2 + 0.02, 16.05, scene, false);
  for (const d of [doorL, doorR]) { box(2.0, 0.05, 0.06, mat.dark, 0, -(H - 0.35) / 2, 0, d, false); box(0.05, H - 0.35, 0.06, mat.dark, d === doorL ? -0.98 : 0.98, 0, 0, d, false); }
  SW.doors.push((s) => { const open = s.doors ? state.doorOpen : 0; doorL.position.x = -1 - open * 1.95; doorR.position.x = 1 + open * 1.95; });

  // reception: logo wall, desk, lounge
  box(9, 3.0, 0.3, mat.dark, 0, 1.5, 7, scene);
  const wordmark = canvasTex(2048, 512, (g, w, h) => {
    g.fillStyle = "#2b3038"; g.fillRect(0, 0, w, h);
    g.drawImage(logos.erp, 140, 96, 320, 320);
    g.fillStyle = "#ffffff"; g.font = "700 190px 'Segoe UI Variable Display','Segoe UI',sans-serif"; g.textBaseline = "middle"; g.fillText("SOLVARYN", 540, 250);
  });
  const wm = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 1.3), new THREE.MeshStandardMaterial({ map: wordmark, roughness: 0.6 })); wm.position.set(-1.0, 2.25, 7.16); scene.add(wm);
  box(2.5, 1.45, 0.05, mat.black, 2.9, 1.55, 7.17);
  const rtv = screenMesh(2.4, 1.35, shots.erp[0], scene); rtv.position.set(2.9, 1.55, 7.2);
  const deskG = new THREE.Group(); deskG.position.set(0, 0, 9.6); scene.add(deskG);
  box(4.6, 1.05, 0.7, mat.white, 0, 0.525, 0, deskG); box(4.7, 0.05, 0.85, mat.wood, 0, 1.08, 0, deskG);
  const front = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.6), new THREE.MeshStandardMaterial({ map: canvasTex(512, 256, (g) => { g.fillStyle = "#f7f7f5"; g.fillRect(0, 0, 512, 256); g.drawImage(logos.erp, 40, 48, 160, 160); g.fillStyle = "#1f4f8f"; g.font = "700 62px 'Segoe UI',sans-serif"; g.textBaseline = "middle"; g.fillText("Accueil", 230, 130); }) }));
  front.position.set(0, 0.6, 0.36); deskG.add(front);
  monitor(deskG, -0.9, 1.1, -0.1, Math.PI, shots.erp[1], 0.5); monitor(deskG, 0.9, 1.1, -0.1, Math.PI, shots.pos[1], 0.5);
  chair(scene, -0.9, 8.8, Math.PI); chair(scene, 0.9, 8.8, Math.PI);
  for (const sx of [-9, 9]) {
    box(2.4, 0.45, 0.9, mat.sofa, sx, 0.3, 12.6); box(2.4, 0.5, 0.2, mat.sofa, sx, 0.65, 13.0); cyl(0.45, 0.45, 0.04, mat.wood, sx, 0.42, 11.4, scene, 30); cyl(0.04, 0.04, 0.4, mat.metal, sx, 0.2, 11.4, scene, 8);
    plant(scene, sx + (sx < 0 ? -1.9 : 1.9), 14.8, 1.25);
  }
  for (const [px, pz] of [[-8.5, -3.6], [8.5, -3.6], [-6, 2], [6, 2], [0, -2]]) plant(scene, px, pz, 1.3);
  // atrium benches
  for (const bx of [-6, 6]) box(2.4, 0.45, 0.6, mat.wood, bx, 0.25, -3.2);
  // atrium and lobby lights
  for (const [x, z, i] of [[0, 12, 30], [-8, 11, 20], [8, 11, 20], [-7, -1, 26], [7, -1, 26], [0, 3, 22]]) {
    const pl = new THREE.PointLight(0xffe2bd, i, 0, 2); pl.position.set(x, H - 0.4, z); scene.add(pl);
    SW.lights.push((s) => { pl.intensity = s.lights ? i : 0; });
  }

  for (const o of OFFICES) buildOffice(o);

  // lid: ceiling + roof + parapet + rooftop units + facade sign
  box(48.6, 0.18, 32.6, mat.ceiling, 0, H + 0.09, 0, lid, false);
  box(48.6, 0.35, 32.6, mat.roof, 0, H + 0.36, 0, lid);
  for (const [w, d, x, z] of [[48.6, 0.3, 0, -16.15], [48.6, 0.3, 0, 16.15], [0.3, 32.6, -24.15, 0], [0.3, 32.6, 24.15, 0]]) box(w, 0.6, d, mat.facade, x, H + 0.8, z, lid);
  for (const [x, z] of [[-12, -6], [-6, -9], [10, -4], [16, 6]]) box(2.4, 1.1, 1.6, mat.metal, x, H + 1.1, z, lid);
  box(10, 0.25, 4.5, mat.dark, 0, H + 0.1, 18.2, lid); // entrance canopy
  const signTex = canvasTex(2048, 256, (g, w, h) => { g.fillStyle = "#e4ded3"; g.fillRect(0, 0, w, h); g.fillStyle = "#1f4f8f"; g.font = "700 150px 'Segoe UI Variable Display','Segoe UI',sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("SOLVARYN", w / 2, h / 2 + 6); });
  const fsign = new THREE.Mesh(new THREE.PlaneGeometry(12, 1.5), new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.7 })); fsign.position.set(0, H + 0.8, 16.32); lid.add(fsign);
  lid.traverse((m) => { if (m.isMesh) m.castShadow = true; });

  // plaza lamps (on the model itself)
  for (const x of [-6, 6]) lamp(scene, x, 20.5, 4.2, 0);
  // canopy downlights
  const can = new THREE.PointLight(0xffd9a8, 18, 0, 2); can.position.set(0, H - 0.2, 18); scene.add(can);
  SW.exterior.push((s) => { can.intensity = s.exterior ? 18 : 0; });

  // surroundings: ground, sidewalk, road, trees and street lamps
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), mat.grass); ground.rotation.x = -Math.PI / 2; ground.position.y = -0.41; ground.receiveShadow = true; surroundings.add(ground);
  box(400, 0.05, 8, mat.paver, 0, -0.38, 29, surroundings, false);
  box(400, 0.05, 10, mat.asphalt, 0, -0.39, 38, surroundings, false);
  for (let x = -190; x < 190; x += 6) box(3, 0.01, 0.2, M(0xf2f2ee), x, -0.36, 38, surroundings, false);
  const treeSpots = [[-30, 27], [-18, 27], [18, 27], [30, 27], [-42, 27], [42, 27], [-34, 6], [34, 6], [-34, -12], [34, -12], [-12, -26], [12, -26], [-54, 27], [54, 27]];
  treeSpots.forEach(([x, z], i) => growers.push({ obj: tree(surroundings, x, z, i), at: 0.36 + (i % 7) * 0.05 }));
  for (const x of [-36, -24, 24, 36, -48, 48]) growers.push({ obj: lamp(surroundings, x, 25.5, 5), at: 0.45 });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, transparent: true,
    uniforms: { op: { value: 1 } },
    vertexShader: "varying vec3 p; void main(){ p = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }",
    fragmentShader: "uniform float op; varying vec3 p; void main(){ float h = clamp(p.y*1.6+.05,0.,1.); vec3 top = vec3(.22,.33,.55); vec3 hor = vec3(.98,.74,.52); vec3 c = mix(hor, top, pow(h,.6)); gl_FragColor = vec4(c, op); }",
  }));
  surroundings.add(sky);
  surroundings.userData.sky = sky;
}
function tree(parent, x, z, i) {
  const g = new THREE.Group(); g.position.set(x, -0.4, z); parent.add(g);
  cyl(0.18, 0.25, 3.2, mat.trunk, 0, 1.6, 0, g, 10);
  const col = [0xd9822b, 0xc8631c, 0xe0a53a, 0xb5512a, 0x9c7a2a][i % 5];
  const leafM = M(col, { roughness: 0.85 });
  for (const [lx, ly, lz, r] of [[0, 4.1, 0, 1.9], [0.9, 3.5, 0.4, 1.3], [-0.8, 3.7, -0.3, 1.4], [0.2, 5.0, 0.1, 1.2]]) {
    const o = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), leafM); o.position.set(lx, ly, lz); o.castShadow = true; g.add(o);
  }
  return g;
}
function lamp(parent, x, z, h, y0 = -0.4) {
  const g = new THREE.Group(); g.position.set(x, y0, z); parent.add(g);
  cyl(0.07, 0.1, h, mat.dark, 0, h / 2, 0, g, 12);
  box(0.9, 0.12, 0.3, mat.dark, 0.35, h, 0, g);
  const hm = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffd49a, emissiveIntensity: 3 });
  const head = box(0.6, 0.04, 0.22, hm, 0.45, h - 0.07, 0, g, false); void head;
  const pl = new THREE.PointLight(0xffc98a, 40, 0, 2); pl.position.set(0.45, h - 0.3, 0); g.add(pl);
  SW.exterior.push((s) => { hm.emissiveIntensity = s.exterior ? 3 : 0; pl.intensity = s.exterior ? 40 : 0; });
  return g;
}

/* ------------------------------------------------------------ global light */
const hemi = new THREE.HemisphereLight(0xa9bddc, 0x5a5048, 1.15); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffc28a, 2.3);
sun.position.set(-38, 26, 34); sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40, near: 1, far: 140 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
scene.add(sun);

function applyState() {
  for (const k of Object.keys(SW)) for (const f of SW[k]) f(state);
  // lid
  lid.position.y = state.lid;
  lid.visible = state.lid < 79;
  // surroundings
  surroundings.visible = state.env > 0.001;
  surroundings.userData.sky.material.uniforms.op.value = Math.min(1, state.env * 1.4);
  for (const { obj, at } of growers) { const k = smooth((state.env - at) / 0.35); obj.scale.set(k, k, k); obj.visible = k > 0.001; }
  scene.background = BACKDROP.clone();
  // interior fill from the environment dims with the lights
  scene.environmentIntensity = state.lights ? 0.38 : 0.14;
  hemi.intensity = state.lights ? 0.95 : 0.7;
}
const smooth = (t) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };

/* ---------------------------------------------------------------- cameras */
const cam = new THREE.PerspectiveCamera(EYE_FOV, 16 / 9, 0.1, 900);
function fitView(dir, fov, aspect, margin) {
  // distance so that the plaza bounds fit inside the frame
  const pts = [];
  for (const x of [-27, 27]) for (const z of [-19, 24]) for (const y of [0, 4.5]) pts.push(new THREE.Vector3(x, y, z));
  const c = new THREE.PerspectiveCamera(fov, aspect, 0.1, 2000);
  const target = new THREE.Vector3(0, 0, 2.5);
  for (let d = 30; d < 400; d += 0.5) {
    c.position.copy(target).addScaledVector(dir, d); c.up.set(0, 1, 0);
    if (Math.abs(dir.y) > 0.999) c.up.set(0, 0, -1);
    c.lookAt(target); c.updateMatrixWorld(); c.updateProjectionMatrix();
    if (pts.every((p) => { const q = p.clone().project(c); return Math.abs(q.x) < margin && Math.abs(q.y) < margin; })) return { pos: c.position.clone(), target, fov, up: c.up.clone() };
  }
}
const NODE = [];
function buildNodes() {
  NODE[0] = fitView(new THREE.Vector3(0, 1, 0.0001).normalize(), 30, 16 / 9, 0.92);
  NODE[1] = fitView(new THREE.Vector3(0.62, 0.7, 0.9).normalize(), 28, 16 / 9, 0.9);
  NODE[2] = { pos: new THREE.Vector3(0, EYE, 27.5), target: new THREE.Vector3(0, 2.1, 16), fov: EYE_FOV, up: new THREE.Vector3(0, 1, 0) };
  NODE[3] = { pos: new THREE.Vector3(0, EYE, 14.4), target: new THREE.Vector3(0, 1.55, 7), fov: EYE_FOV, up: new THREE.Vector3(0, 1, 0) };
  OFFICES.forEach((o, i) => { NODE[4 + i] = { pos: o.node.pos, target: o.node.target, fov: EYE_FOV, up: new THREE.Vector3(0, 1, 0) }; });
}
function setCam(p, aspect, offset) {
  cam.fov = p.fov; cam.aspect = aspect; cam.position.copy(p.pos); cam.up.copy(p.up || new THREE.Vector3(0, 1, 0)); cam.lookAt(p.target);
  if (offset) cam.setViewOffset(...offset); else cam.clearViewOffset();
  cam.updateProjectionMatrix(); cam.updateMatrixWorld();
}

/* ------------------------------------------------------------ walk paths */
const yawOf = (v) => Math.atan2(v.x, -v.z); // 0 = north (-z), clockwise positive
const dirOf = (yaw) => new THREE.Vector3(Math.sin(yaw), 0, -Math.cos(yaw));
const unwrap = (a, ref) => { while (a - ref > Math.PI) a -= 2 * Math.PI; while (a - ref < -Math.PI) a += 2 * Math.PI; return a; };

// Waypoints (x,z) between consecutive eye-level nodes, chosen to pass through doors.
function waypoints(i) {
  const n = (k) => NODE[k].pos;
  const out = (o, d = 1.6) => doorPoint(o).clone().add(o.frame.u.clone().multiplyScalar(-d)); // just outside a door, in the atrium
  const O = OFFICES;
  switch (i) {
    case 2: return [n(2), new THREE.Vector3(0, EYE, 21), new THREE.Vector3(0, EYE, 16), n(3)];
    case 3: return [n(3), new THREE.Vector3(-5, EYE, 12.4), new THREE.Vector3(-10.5, EYE, 10.6), out(O[0]), doorPoint(O[0]).setY(EYE), n(4)];
    default: {
      const a = O[i - 4], b = O[i - 3];
      const pts = [n(i), doorPoint(a).setY(EYE), out(a)];
      // corner helpers so we never cut through partitions
      if (a.id === "invoice") pts.push(new THREE.Vector3(-11, EYE, -6.2));
      if (a.id === "erp") pts.push(new THREE.Vector3(1, EYE, -5.6));
      if (a.id === "crm") pts.push(new THREE.Vector3(11, EYE, -6.2));
      pts.push(out(b), doorPoint(b).setY(EYE), n(i + 1));
      pts.forEach((p) => (p.y = EYE));
      return pts;
    }
  }
}
function walkPose(i, t) {
  // i: clip index (node i -> i+1), t: 0..1
  const pts = waypoints(i);
  const curve = new THREE.CatmullRomCurve3(pts, false, "centripetal", 0.5);
  const s = 0.62 * t + 0.38 * smooth(t);
  const pos = curve.getPointAt(s);
  const a0 = yawOf(NODE[i].target.clone().sub(NODE[i].pos));
  const a1 = yawOf(NODE[i + 1].target.clone().sub(NODE[i + 1].pos));
  // keys: start heading, path tangents, end heading (unwrapped for shortest turns)
  const keys = [[0, a0]];
  for (const k of [0.22, 0.4, 0.6, 0.78]) keys.push([k, yawOf(curve.getTangentAt(Math.min(0.999, 0.62 * k + 0.38 * smooth(k))))]);
  keys.push([1, a1]);
  // insert a side glance when the first or last tangent is opposite to the node heading
  for (let k = 1; k < keys.length; k++) keys[k][1] = unwrap(keys[k][1], keys[k - 1][1]);
  let yaw;
  for (let k = 0; k < keys.length - 1; k++) {
    const [ta, ya] = keys[k], [tb, yb] = keys[k + 1];
    if (t <= tb || k === keys.length - 2) { yaw = ya + (yb - ya) * smooth((t - ta) / (tb - ta)); break; }
  }
  // pitch: blend between node pitches (offices look slightly down)
  const p0 = NODE[i].target.y - EYE, p1 = NODE[i + 1].target.y - EYE;
  const d0 = NODE[i].target.distanceTo(NODE[i].pos), d1 = NODE[i + 1].target.distanceTo(NODE[i + 1].pos);
  const pitch = Math.atan2(p0, d0) * (1 - smooth(t)) + Math.atan2(p1, d1) * smooth(t);
  const dir = dirOf(yaw); dir.y = Math.tan(pitch);
  return { pos, target: pos.clone().add(dir.multiplyScalar(6)), fov: EYE_FOV, up: new THREE.Vector3(0, 1, 0), yaw };
}
const lerpV = (a, b, t) => a.clone().lerp(b, t);
function clipPose(i, t) {
  if (i === 0) { // plan -> 3D: tilt and lower around the model
    const e = smooth(t);
    const a = NODE[0], b = NODE[1];
    const da = a.pos.clone().sub(a.target), db = b.pos.clone().sub(b.target);
    const sa = new THREE.Spherical().setFromVector3(da), sb = new THREE.Spherical().setFromVector3(db);
    const s = new THREE.Spherical(sa.radius + (sb.radius - sa.radius) * e, sa.phi + (sb.phi - sa.phi) * e, unwrap(sb.theta, sa.theta) * e + sa.theta * (1 - e));
    const pos = new THREE.Vector3().setFromSpherical(s).add(lerpV(a.target, b.target, e));
    const up = lerpV(a.up, b.up, smooth(t * 1.4)).normalize();
    return { pos, target: lerpV(a.target, b.target, e), fov: a.fov + (b.fov - a.fov) * e, up };
  }
  if (i === 1) { // 3D -> entrance: the lid lands, then a swoop down to the door
    const a = NODE[1], b = NODE[2];
    const e = smooth(Math.max(0, (t - 0.08) / 0.92));
    const p0 = a.pos, p3 = b.pos;
    const p1 = new THREE.Vector3(a.pos.x * 0.85, a.pos.y * 0.75, a.pos.z * 0.95);
    const p2 = new THREE.Vector3(14, 6, 44);
    const u = 1 - e;
    const pos = p0.clone().multiplyScalar(u * u * u).add(p1.clone().multiplyScalar(3 * u * u * e)).add(p2.clone().multiplyScalar(3 * u * e * e)).add(p3.clone().multiplyScalar(e * e * e));
    const target = lerpV(a.target, b.target, smooth(Math.max(0, (t - 0.1) / 0.85)));
    return { pos, target, fov: a.fov + (b.fov - a.fov) * smooth(t), up: new THREE.Vector3(0, 1, 0) };
  }
  return walkPose(i, t);
}
function clipState(i, t) {
  const s = { lights: true, monitors: true, servers: true, exterior: true, doors: true, lid: 0, env: 1, doorOpen: 1 };
  if (i === 0) { s.lid = 80; s.env = 0; }
  if (i === 1) { s.lid = 80 * (1 - smooth(Math.min(1, t / 0.42))); s.env = smooth((t - 0.3) / 0.6); }
  return s;
}
function nodeState(n) {
  const s = { lights: true, monitors: true, servers: true, exterior: true, doors: true, lid: 0, env: 1, doorOpen: 1 };
  if (n <= 1) { s.lid = 80; s.env = 0; }
  return s;
}

/* ---------------------------------------------------------------- output */
const save = (name, buf) => { fs.writeFileSync(path.join(OUT, name), Buffer.from(buf)); };
async function canvasJpeg(q = 0.86) {
  const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", q));
  return new Uint8Array(await blob.arrayBuffer());
}
function render(w, h) { renderer.setSize(w, h, false); renderer.render(scene, cam); }

const VARIANTS = {
  1: ["lights", "monitors", "servers", "exterior", "doors", "combo"],
  2: ["lights", "exterior", "doors", "combo"],
  3: ["lights", "monitors", "combo"],
};
for (let n = 4; n <= 11; n++) VARIANTS[n] = n === 7 ? ["lights", "monitors", "servers", "combo"] : ["lights", "monitors", "combo"];
VARIANTS[0] = [];

async function renderStill(n) {
  const variants = ["base", ...VARIANTS[n]];
  for (const v of variants) {
    Object.assign(state, nodeState(n));
    if (v === "combo") Object.assign(state, { lights: false, monitors: false, doors: false });
    else if (v !== "base") state[v] = false;
    applyState();
    if (n <= 1) { setCam(NODE[n], 16 / 9); render(MODEL_W, MODEL_H); }
    else { setCam({ ...NODE[n], fov: PANO_FOV }, PANO_W / PANO_H); render(PANO_W, PANO_H); }
    save(`n${n}-${v}.jpg`, await canvasJpeg(0.86));
    log(`n${n}-${v}`);
  }
}

async function renderClip(i) {
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({ target, video: { codec: "avc", width: CLIP_W, height: CLIP_H, frameRate: FPS }, fastStart: "in-memory" });
  let err = null;
  const enc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => (err = e) });
  enc.configure({ codec: "avc1.640028", width: CLIP_W, height: CLIP_H, bitrate: 12_000_000, framerate: FPS, avc: { format: "avc" } });
  for (let f = 0; f < FRAMES; f++) {
    const t = f / (FRAMES - 1);
    Object.assign(state, clipState(i, t)); applyState();
    setCam(clipPose(i, t), 16 / 9);
    render(CLIP_W, CLIP_H);
    const frame = new VideoFrame(canvas, { timestamp: Math.round((f * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
    enc.encode(frame, { keyFrame: f % 25 === 0 });
    frame.close();
    while (enc.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 5));
    if (err) throw err;
  }
  await enc.flush(); enc.close(); muxer.finalize();
  save(`clip${i}.mp4`, target.buffer);
  log(`clip${i} ${(target.buffer.byteLength / 1e6).toFixed(1)} MB`);
}

/* ------------------------------------------------------------------ meta */
// Pins and minimap path, projected with the very cameras used for the renders.
function frameXY(p, n) {
  // fraction of the 16:9 frame of node n (pano extras fall outside 0..1)
  setCam(NODE[n], 16 / 9);
  const q = p.clone().project(cam);
  return [+((q.x + 1) / 2).toFixed(4), +((1 - q.y) / 2).toFixed(4), q.z < 1];
}
function buildMeta() {
  const meta = { nodes: [], minimap: {}, clips: [] };
  const C = (o) => new THREE.Vector3((o.rect[0] + o.rect[1]) / 2, 1.2, (o.rect[2] + o.rect[3]) / 2);
  // model views: a tag for every office
  for (const n of [0, 1]) meta.nodes[n] = { tags: OFFICES.map((o, k) => { const [x, y] = frameXY(C(o), n); return { to: 4 + k, x, y }; }), dots: [] };
  meta.nodes[1].tags.push({ to: 3, ...(([x, y]) => ({ x, y }))(frameXY(new THREE.Vector3(0, 1.2, 11), 1)), label: "Accueil" });
  meta.nodes[0].tags.push({ to: 3, ...(([x, y]) => ({ x, y }))(frameXY(new THREE.Vector3(0, 1.2, 11), 0)), label: "Accueil" });
  // entrance and reception
  const P = (v, n) => { const [x, y] = frameXY(v, n); return { x, y }; };
  meta.nodes[2] = { tags: [{ to: 3, ...P(new THREE.Vector3(0, 1.7, 16), 2) }], dots: [
    { key: "hours", ...P(new THREE.Vector3(-6, 3.0, 16.2), 2) },
    { key: "lamps", ...P(new THREE.Vector3(6.45, 4.0, 20.5), 2) },
  ] };
  meta.nodes[3] = { tags: [{ to: 4, ...P(doorPoint(OFFICES[0]).clone().setY(1.6), 3) }], dots: [
    { key: "welcome", ...P(new THREE.Vector3(2.9, 1.55, 7.2), 3) },
    { key: "desk", ...P(new THREE.Vector3(0, 1.1, 9.95), 3) },
  ] };
  OFFICES.forEach((o, k) => {
    const n = 4 + k;
    const node = { tags: [], dots: [
      { key: "tv", ...P(o.anchors.tv, n) }, { key: "desk", ...P(o.anchors.desk, n) },
      { key: "side", ...P(o.anchors.side, n) }, { key: "special", ...P(o.anchors.special, n) },
    ] };
    if (k < 7) node.tags.push({ to: n + 1, ...P(doorPoint(OFFICES[k + 1]).clone().setY(1.6), n) });
    meta.nodes[n] = node;
  });
  // minimap: plan crop = building bounds on the plan photo
  const a = frameXY(new THREE.Vector3(-26, 0, -18), 0), b = frameXY(new THREE.Vector3(26, 0, 22), 0);
  meta.minimap.crop = { x: a[0], y: a[1], w: b[0] - a[0], h: b[1] - a[1] };
  const onPlan = (v) => { const [x, y] = frameXY(new THREE.Vector3(v.x, 0, v.z), 0); return [+((x - a[0]) / (b[0] - a[0])).toFixed(4), +((y - a[1]) / (b[1] - a[1])).toFixed(4)]; };
  for (let i = 1; i <= 10; i++) {
    const samples = [];
    for (let s = 0; s <= 16; s++) {
      const t = s / 16, p = clipPose(i, t);
      const d = p.target.clone().sub(p.pos);
      samples.push([...onPlan(p.pos), Math.round((yawOf(d) * 180) / Math.PI)]);
    }
    meta.clips[i] = samples;
  }
  meta.crop = CROP; meta.panoFov = PANO_FOV; meta.eyeFov = EYE_FOV;
  fs.writeFileSync(path.join(OUT, "meta.json"), JSON.stringify(meta));
  log("meta.json");
}

/* ------------------------------------------------------------------- run */
(async () => {
  try {
    fs.mkdirSync(OUT, { recursive: true });
    await document.fonts.ready;
    await loadAssets();
    buildHouse();
    buildNodes();
    const sup = await VideoEncoder.isConfigSupported({ codec: "avc1.640028", width: CLIP_W, height: CLIP_H, bitrate: 12e6, framerate: FPS });
    log("encoder", sup.supported);
    const want = (k) => !ONLY || ONLY.split(",").includes(k);
    if (want("meta")) buildMeta();
    for (let n = 0; n <= 11; n++) if (want("n" + n) || want("stills")) await renderStill(n);
    for (let i = 0; i <= 10; i++) if (want("clip" + i) || want("clips")) await renderClip(i);
    if (want("portraits")) {
      const PW = 960, PH = 1280;
      const shoot = async (name, pose, fov = 52) => {
        Object.assign(state, nodeState(3)); applyState();
        setCam({ pos: pose.pos, target: pose.target, fov, up: new THREE.Vector3(0, 1, 0) }, PW / PH); render(PW, PH);
        save(`p-${name}.jpg`, await canvasJpeg(0.86)); log(`p-${name}`);
      };
      for (const o of OFFICES) {
        await shoot(`${o.id}-room`, o.node, 58);
        const a = o.anchors.desk, pos = a.clone().lerp(o.node.pos, 0.42); pos.y = a.y + 0.22;
        await shoot(`${o.id}-desk`, { pos, target: a.clone().add(new THREE.Vector3(0, -0.12, 0)) }, 46);
        const sp = o.anchors.special, pos2 = sp.clone().lerp(o.node.pos, 0.5); pos2.y = 1.55;
        await shoot(`${o.id}-special`, { pos: pos2, target: sp }, 50);
      }
      await shoot("entrance", NODE[2], 56);
      await shoot("reception", NODE[3], 56);
      await shoot("lobby", { pos: new THREE.Vector3(-9, 1.7, 12), target: new THREE.Vector3(0, 1.5, 2) }, 58);
    }
    for (let i = 0; i <= 10; i++) if (want("peek" + i) || want("peek")) for (const t of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
      Object.assign(state, clipState(i, t)); applyState(); setCam(clipPose(i, t), 16 / 9); render(640, 360);
      save(`peek${i}-${Math.round(t * 10)}.jpg`, await canvasJpeg(0.8));
    }
    log("DONE");
  } catch (e) {
    log("FAILED", e && e.stack || e);
  }
})();
