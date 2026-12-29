import fs from 'node:fs';
import path from 'node:path';

/**
 * Generates a valid glTF 2.0 binary (.glb) representing Downtown Fes (Ville Nouvelle):
 *  - Avenue Hassan II (E-W divided boulevard with palms, central median planters, crosswalks)
 *  - Place Florence (central circular roundabout + tiered Moroccan zellij fountain)
 *  - Boulevard Mohammed V / Rue de la Liberte (N-S cross avenue)
 *  - Ville Nouvelle Art Deco / Neo-Moorish mid-rise buildings with ground-floor arcades,
 *    recessed windows, cantilevered balconies, wrought-iron rails, rooftop parapets, AC/tanks
 *  - Medina-edge sandstone crenellated rampart & horseshoe arch gateway (east end)
 *  - Tactical cover: concrete Jersey barriers, 1.15m stone planters, Fes red petit-taxis,
 *    civilian sedans, kiosks, cafe awnings, bollards, dual-arm streetlamps
 *
 * Units: meters, right-handed Y-up, ground road surface at Y = 0.
 * Output: src/assets/downtown_fes.glb
 */

// ---------------------------------------------------------------------------
// Vector math helpers
// ---------------------------------------------------------------------------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (v) => {
  const len = Math.hypot(v[0], v[1], v[2]);
  return len > 1e-8 ? [v[0] / len, v[1] / len, v[2] / len] : [0, 1, 0];
};
const rotY = (p, angle) => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c];
};

// ---------------------------------------------------------------------------
// Material definitions (desaturated overcast Modern Warfare Morocco palette)
// ---------------------------------------------------------------------------
const MATERIALS = [
  { name: 'mat_asphalt',        color: [0.18, 0.175, 0.17, 1], metallic: 0.0, roughness: 0.94 },
  { name: 'mat_road_mark',      color: [0.72, 0.70, 0.65, 1],  metallic: 0.0, roughness: 0.88 },
  { name: 'mat_sidewalk',       color: [0.50, 0.47, 0.43, 1],  metallic: 0.0, roughness: 0.90 },
  { name: 'mat_curb',           color: [0.42, 0.39, 0.35, 1],  metallic: 0.0, roughness: 0.92 },
  { name: 'mat_plaster_cream',  color: [0.72, 0.66, 0.56, 1],  metallic: 0.0, roughness: 0.86 },
  { name: 'mat_plaster_ochre',  color: [0.66, 0.54, 0.40, 1],  metallic: 0.0, roughness: 0.88 },
  { name: 'mat_plaster_sand',   color: [0.68, 0.60, 0.49, 1],  metallic: 0.0, roughness: 0.88 },
  { name: 'mat_plaster_rose',   color: [0.60, 0.45, 0.38, 1],  metallic: 0.0, roughness: 0.88 },
  { name: 'mat_medina_wall',    color: [0.58, 0.44, 0.30, 1],  metallic: 0.0, roughness: 0.94 },
  { name: 'mat_trim_stone',     color: [0.78, 0.73, 0.64, 1],  metallic: 0.0, roughness: 0.84 },
  { name: 'mat_window_glass',   color: [0.12, 0.15, 0.18, 1],  metallic: 0.35, roughness: 0.22 },
  { name: 'mat_iron_dark',      color: [0.14, 0.14, 0.15, 1],  metallic: 0.70, roughness: 0.55, doubleSided: true },
  { name: 'mat_zellij_teal',    color: [0.22, 0.42, 0.43, 1],  metallic: 0.05, roughness: 0.35 },
  { name: 'mat_water',          color: [0.13, 0.25, 0.28, 1],  metallic: 0.15, roughness: 0.10 },
  { name: 'mat_palm_trunk',     color: [0.34, 0.27, 0.20, 1],  metallic: 0.0, roughness: 0.96 },
  { name: 'mat_palm_frond',     color: [0.27, 0.34, 0.21, 1],  metallic: 0.0, roughness: 0.82, doubleSided: true },
  { name: 'mat_soil',           color: [0.24, 0.19, 0.14, 1],  metallic: 0.0, roughness: 0.98 },
  { name: 'mat_awning_green',   color: [0.20, 0.31, 0.24, 1],  metallic: 0.0, roughness: 0.90, doubleSided: true },
  { name: 'mat_awning_terra',   color: [0.52, 0.27, 0.20, 1],  metallic: 0.0, roughness: 0.90, doubleSided: true },
  { name: 'mat_concrete_dirty', color: [0.46, 0.44, 0.40, 1],  metallic: 0.0, roughness: 0.95 },
  { name: 'mat_taxi_red',       color: [0.52, 0.15, 0.13, 1],  metallic: 0.25, roughness: 0.48 },
  { name: 'mat_car_white',      color: [0.68, 0.67, 0.63, 1],  metallic: 0.20, roughness: 0.50 },
  { name: 'mat_car_slate',      color: [0.28, 0.32, 0.36, 1],  metallic: 0.30, roughness: 0.46 },
  { name: 'mat_car_tire',       color: [0.10, 0.10, 0.10, 1],  metallic: 0.0, roughness: 0.92 },
  { name: 'mat_metal_roof',     color: [0.48, 0.49, 0.50, 1],  metallic: 0.55, roughness: 0.62 },
  { name: 'mat_lamp_glow',      color: [0.88, 0.78, 0.56, 1],  metallic: 0.0, roughness: 0.30, emissive: [0.65, 0.52, 0.30] },
];

const MAT_INDEX = new Map(MATERIALS.map((m, i) => [m.name, i]));

// ---------------------------------------------------------------------------
// Mesh Builder (per named node, grouped into primitives by material)
// ---------------------------------------------------------------------------
class MeshBuilder {
  constructor(name) {
    this.name = name;
    this.prims = new Map();
  }

  _prim(matName) {
    const idx = MAT_INDEX.get(matName);
    if (idx === undefined) throw new Error(`Unknown material: ${matName}`);
    let p = this.prims.get(idx);
    if (!p) {
      p = { matIdx: idx, pos: [], nor: [], uv: [], ind: [] };
      this.prims.set(idx, p);
    }
    return p;
  }

  _worldUV(pt, n) {
    const ax = Math.abs(n[0]);
    const ay = Math.abs(n[1]);
    const az = Math.abs(n[2]);
    if (ay >= ax && ay >= az) return [pt[0] * 0.25, pt[2] * 0.25];
    if (ax >= az) return [pt[2] * 0.25, pt[1] * 0.25];
    return [pt[0] * 0.25, pt[1] * 0.25];
  }

  tri(matName, a, b, c, expectedNormal = null, uvs = null) {
    const p = this._prim(matName);
    let n = norm(cross(sub(b, a), sub(c, a)));
    if (expectedNormal && dot(n, expectedNormal) < 0) {
      [b, c] = [c, b];
      n = [-n[0], -n[1], -n[2]];
      if (uvs) uvs = [uvs[0], uvs[2], uvs[1]];
    }
    const base = p.pos.length / 3;
    const pts = [a, b, c];
    for (let i = 0; i < 3; i++) {
      p.pos.push(pts[i][0], pts[i][1], pts[i][2]);
      p.nor.push(n[0], n[1], n[2]);
      const uv = uvs ? uvs[i] : this._worldUV(pts[i], n);
      p.uv.push(uv[0], uv[1]);
    }
    p.ind.push(base, base + 1, base + 2);
  }

  quad(matName, a, b, c, d, expectedNormal = null, uvs = null) {
    let n = norm(cross(sub(b, a), sub(c, a)));
    if (expectedNormal && dot(n, expectedNormal) < 0) {
      [b, d] = [d, b];
      n = norm(cross(sub(b, a), sub(c, a)));
      if (uvs) uvs = [uvs[0], uvs[3], uvs[2], uvs[1]];
    }
    const p = this._prim(matName);
    const base = p.pos.length / 3;
    const pts = [a, b, c, d];
    for (let i = 0; i < 4; i++) {
      p.pos.push(pts[i][0], pts[i][1], pts[i][2]);
      p.nor.push(n[0], n[1], n[2]);
      const uv = uvs ? uvs[i] : this._worldUV(pts[i], n);
      p.uv.push(uv[0], uv[1]);
    }
    p.ind.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** Axis-aligned or Y-rotated box centered at (cx, cy, cz) with half sizes (hx, hy, hz) */
  box(matName, cx, y0, cz, sx, sy, sz, yaw = 0, skipBottom = false) {
    const hx = sx * 0.5;
    const hz = sz * 0.5;
    const xform = (lx, ly, lz) => {
      const r = yaw ? rotY([lx, ly, lz], yaw) : [lx, ly, lz];
      return [r[0] + cx, r[1] + y0, r[2] + cz];
    };
    const rN = (nx, ny, nz) => (yaw ? rotY([nx, ny, nz], yaw) : [nx, ny, nz]);

    const p000 = xform(-hx, 0, -hz);
    const p100 = xform(hx, 0, -hz);
    const p101 = xform(hx, 0, hz);
    const p001 = xform(-hx, 0, hz);
    const p010 = xform(-hx, sy, -hz);
    const p110 = xform(hx, sy, -hz);
    const p111 = xform(hx, sy, hz);
    const p011 = xform(-hx, sy, hz);

    this.quad(matName, p011, p111, p110, p010, rN(0, 1, 0));     // +Y top
    if (!skipBottom) {
      this.quad(matName, p000, p100, p101, p001, rN(0, -1, 0));  // -Y bottom
    }
    this.quad(matName, p001, p101, p111, p011, rN(0, 0, 1));     // +Z front
    this.quad(matName, p100, p000, p010, p110, rN(0, 0, -1));    // -Z back
    this.quad(matName, p101, p100, p110, p111, rN(1, 0, 0));     // +X right
    this.quad(matName, p000, p001, p011, p010, rN(-1, 0, 0));    // -X left
  }

  /** Vertical box specified by [x0, x1], [y0, y1], [z0, z1] */
  aabb(matName, x0, x1, y0, y1, z0, z1, skipBottom = false) {
    this.box(
      matName,
      (x0 + x1) * 0.5,
      y0,
      (z0 + z1) * 0.5,
      x1 - x0,
      y1 - y0,
      z1 - z0,
      0,
      skipBottom,
    );
  }

  /** Cylinder/frustum from y0 to y1 at (cx, cz) */
  cylinder(matName, cx, cz, y0, y1, rBot, rTop, segs = 16, capTop = true, capBot = false) {
    const bot = [];
    const top = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      bot.push([cx + ca * rBot, y0, cz + sa * rBot]);
      top.push([cx + ca * rTop, y1, cz + sa * rTop]);
    }
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      const am = ((i + 0.5) / segs) * Math.PI * 2;
      const outN = [Math.cos(am), 0, Math.sin(am)];
      this.quad(matName, bot[i], bot[j], top[j], top[i], outN);
    }
    if (capTop && rTop > 1e-4) {
      const c = [cx, y1, cz];
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % segs;
        this.tri(matName, c, top[j], top[i], [0, 1, 0]);
      }
    }
    if (capBot && rBot > 1e-4) {
      const c = [cx, y0, cz];
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % segs;
        this.tri(matName, c, bot[i], bot[j], [0, -1, 0]);
      }
    }
  }

  /** Hollow ring / parapet (annulus) from y0 to y1 */
  ring(matName, cx, cz, y0, y1, rInner, rOuter, segs = 28) {
    const ib = [], it = [], ob = [], ot = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      ib.push([cx + ca * rInner, y0, cz + sa * rInner]);
      it.push([cx + ca * rInner, y1, cz + sa * rInner]);
      ob.push([cx + ca * rOuter, y0, cz + sa * rOuter]);
      ot.push([cx + ca * rOuter, y1, cz + sa * rOuter]);
    }
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      const am = ((i + 0.5) / segs) * Math.PI * 2;
      const outN = [Math.cos(am), 0, Math.sin(am)];
      const inN = [-outN[0], 0, -outN[2]];
      this.quad(matName, ob[i], ob[j], ot[j], ot[i], outN);
      this.quad(matName, ib[j], ib[i], it[i], it[j], inN);
      this.quad(matName, it[i], it[j], ot[j], ot[i], [0, 1, 0]);
    }
  }

  /** Horizontal polygon disc fan */
  disc(matName, cx, cz, y, r, segs = 24) {
    const c = [cx, y, cz];
    const pts = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pts.push([cx + Math.cos(a) * r, y, cz + Math.sin(a) * r]);
    }
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      this.tri(matName, c, pts[j], pts[i], [0, 1, 0]);
    }
  }

  /** Horizontal ring flat surface at Y */
  flatRing(matName, cx, cz, y, rInner, rOuter, segs = 32) {
    const ip = [], op = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      ip.push([cx + ca * rInner, y, cz + sa * rInner]);
      op.push([cx + ca * rOuter, y, cz + sa * rOuter]);
    }
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      this.quad(matName, ip[i], ip[j], op[j], op[i], [0, 1, 0]);
    }
  }

  get empty() {
    return this.prims.size === 0;
  }
}

// ---------------------------------------------------------------------------
// Deterministic pseudo-random helper
// ---------------------------------------------------------------------------
let seed = 20260711;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};

// ---------------------------------------------------------------------------
// Scene collection
// ---------------------------------------------------------------------------
const builders = [];
const make = (name) => {
  const b = new MeshBuilder(name);
  builders.push(b);
  return b;
};

// ===========================================================================
// 1. ROADS, PLACE FLORENCE ROUNDABOUT, CROSSWALKS & LANE MARKINGS
// ===========================================================================
{
  const road = make('Road_AvenueHassanII');
  // Main asphalt base spanning 192m x 192m (Y = -0.02 so sidewalks/markings sit clean)
  road.aabb('mat_asphalt', -96, 96, -0.35, 0.0, -96, 96, true);

  // Subtle dashed lane markings on Avenue Hassan II (E-W)
  for (let x = -86; x <= 86; x += 7) {
    if (Math.abs(x) < 28) continue;
    // Two eastbound & two westbound lane dividers
    road.aabb('mat_road_mark', x - 1.5, x + 1.5, 0.012, 0.018, -8.2, -8.02, true);
    road.aabb('mat_road_mark', x - 1.5, x + 1.5, 0.012, 0.018, 8.02, 8.2, true);
  }
  // Dashed lane markings on Boulevard Mohammed V (N-S)
  for (let z = -86; z <= 86; z += 7) {
    if (Math.abs(z) < 28) continue;
    road.aabb('mat_road_mark', -5.8, -5.62, 0.012, 0.018, z - 1.5, z + 1.5, true);
    road.aabb('mat_road_mark', 5.62, 5.8, 0.012, 0.018, z - 1.5, z + 1.5, true);
  }

  // Roundabout dashed lane circle at Place Florence
  const segs = 36;
  for (let i = 0; i < segs; i++) {
    if (i % 2 === 1) continue;
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 0.65) / segs) * Math.PI * 2;
    const r0 = 18.6, r1 = 18.8;
    road.quad(
      'mat_road_mark',
      [Math.cos(a0) * r0, 0.016, Math.sin(a0) * r0],
      [Math.cos(a1) * r0, 0.016, Math.sin(a1) * r0],
      [Math.cos(a1) * r1, 0.016, Math.sin(a1) * r1],
      [Math.cos(a0) * r1, 0.016, Math.sin(a0) * r1],
      [0, 1, 0],
    );
  }

  // Crosswalks around Place Florence & avenue intervals
  const cw = make('Road_Crosswalks');
  const drawCrosswalkEW = (cx) => {
    for (let z = -13.2; z <= 13.2; z += 1.45) {
      if (Math.abs(z) < 2.6) continue; // median gap
      cw.aabb('mat_road_mark', cx - 1.5, cx + 1.5, 0.013, 0.02, z - 0.34, z + 0.34, true);
    }
  };
  const drawCrosswalkNS = (cz) => {
    for (let x = -10.2; x <= 10.2; x += 1.45) {
      if (Math.abs(x) < 1.2) continue;
      cw.aabb('mat_road_mark', x - 0.34, x + 0.34, 0.013, 0.02, cz - 1.5, cz + 1.5, true);
    }
  };
  drawCrosswalkEW(-28.5);
  drawCrosswalkEW(28.5);
  drawCrosswalkEW(-60);
  drawCrosswalkEW(60);
  drawCrosswalkNS(-28.5);
  drawCrosswalkNS(28.5);
  drawCrosswalkNS(-60);
  drawCrosswalkNS(60);
}

// ===========================================================================
// 2. SIDEWALKS, BOULEVARD MEDIANS & ROUNDABOUT PLAZA
// ===========================================================================
{
  const sw = make('Sidewalk_District');
  // Four quadrant sidewalk slabs leaving rounded/chamfered clearance around Place Florence
  // North-West
  sw.aabb('mat_sidewalk', -96, -11, 0, 0.16, -96, -24.5, true);
  sw.aabb('mat_sidewalk', -96, -24.5, 0, 0.16, -24.5, -14, true);
  // North-East
  sw.aabb('mat_sidewalk', 11, 96, 0, 0.16, -96, -24.5, true);
  sw.aabb('mat_sidewalk', 24.5, 96, 0, 0.16, -24.5, -14, true);
  // South-West
  sw.aabb('mat_sidewalk', -96, -11, 0, 0.16, 24.5, 96, true);
  sw.aabb('mat_sidewalk', -96, -24.5, 0, 0.16, 14, 24.5, true);
  // South-East
  sw.aabb('mat_sidewalk', 11, 96, 0, 0.16, 24.5, 96, true);
  sw.aabb('mat_sidewalk', 24.5, 96, 0, 0.16, 14, 24.5, true);

  // Subtle curb edges along Avenue Hassan II & Boulevard Mohammed V
  sw.aabb('mat_curb', -96, -24.5, 0, 0.175, -14.35, -13.95, true);
  sw.aabb('mat_curb', 24.5, 96, 0, 0.175, -14.35, -13.95, true);
  sw.aabb('mat_curb', -96, -24.5, 0, 0.175, 13.95, 14.35, true);
  sw.aabb('mat_curb', 24.5, 96, 0, 0.175, 13.95, 14.35, true);

  sw.aabb('mat_curb', -11.35, -10.95, 0, 0.175, -96, -24.5, true);
  sw.aabb('mat_curb', 10.95, 11.35, 0, 0.175, -96, -24.5, true);
  sw.aabb('mat_curb', -11.35, -10.95, 0, 0.175, 24.5, 96, true);
  sw.aabb('mat_curb', 10.95, 11.35, 0, 0.175, 24.5, 96, true);

  // Central Avenue Hassan II planted median islands (with crosswalk breaks)
  const med = make('Median_AvenueHassanII');
  const medianSpans = [
    [-90, -64],
    [-56, -32.5],
    [32.5, 56],
    [64, 79],
  ];
  for (const [x0, x1] of medianSpans) {
    med.aabb('mat_curb', x0, x1, 0, 0.18, -2.4, 2.4, true);
    med.aabb('mat_sidewalk', x0 + 0.3, x1 - 0.3, 0.18, 0.21, -2.1, 2.1, true);
    // Low soil planting strip down the center
    med.aabb('mat_soil', x0 + 1.2, x1 - 1.2, 0.21, 0.24, -1.25, 1.25, true);
  }

  // Thin Boulevard Mohammed V divider strips (N & S)
  const nsMed = make('Median_BoulevardMohammedV');
  for (const [z0, z1] of [[-86, -64], [-56, -32.5], [32.5, 56], [64, 86]]) {
    nsMed.aabb('mat_curb', -0.95, 0.95, 0, 0.18, z0, z1, true);
    nsMed.aabb('mat_soil', -0.55, 0.55, 0.18, 0.21, z0 + 0.8, z1 - 0.8, true);
  }

  // Place Florence central circular island plaza
  const plaza = make('Plaza_PlaceFlorence');
  plaza.cylinder('mat_curb', 0, 0, 0, 0.2, 12.6, 12.5, 36, true, false);
  plaza.cylinder('mat_sidewalk', 0, 0, 0.2, 0.24, 12.0, 12.0, 36, true, false);
  // Decorative zellij inner ring mosaic
  plaza.flatRing('mat_zellij_teal', 0, 0, 0.246, 6.8, 7.6, 32);
  plaza.flatRing('mat_trim_stone', 0, 0, 0.244, 7.6, 8.2, 32);
  // Four low curved/straight seating-planter blocks around island (cover ~1.12m)
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    const px = Math.cos(a) * 9.8;
    const pz = Math.sin(a) * 9.8;
    plaza.box('mat_trim_stone', px, 0.24, pz, 3.6, 0.88, 1.35, -a + Math.PI / 2, true);
    plaza.box('mat_soil', px, 1.12, pz, 3.2, 0.05, 0.95, -a + Math.PI / 2, true);
  }
}

// ===========================================================================
// 3. PLACE FLORENCE TIERED MOROCCAN FOUNTAIN
// ===========================================================================
{
  const f = make('Fountain_PlaceFlorence');
  // Outer octagonal-smooth basin curb (height ~0.68m above plaza)
  f.ring('mat_trim_stone', 0, 0, 0.24, 0.92, 5.2, 5.85, 24);
  // Zellij teal inner ceramic wall lining
  f.ring('mat_zellij_teal', 0, 0, 0.24, 0.88, 5.08, 5.22, 24);
  // Basin floor & reflective water surface
  f.disc('mat_zellij_teal', 0, 0, 0.30, 5.15, 24);
  f.disc('mat_water', 0, 0, 0.78, 5.14, 24);

  // Eight low carved corner bollards around fountain rim (cover accents ~1.12m)
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const bx = Math.cos(a) * 5.6;
    const bz = Math.sin(a) * 5.6;
    f.cylinder('mat_trim_stone', bx, bz, 0.92, 1.24, 0.28, 0.25, 8, true, false);
  }

  // Tiered pedestal & two carved limestone bowls
  f.cylinder('mat_trim_stone', 0, 0, 0.30, 1.95, 1.15, 0.78, 16, true, false);
  f.cylinder('mat_zellij_teal', 0, 0, 1.15, 1.55, 1.02, 0.96, 16, true, false);
  // Lower wide bowl
  f.cylinder('mat_trim_stone', 0, 0, 1.85, 2.28, 1.1, 2.45, 20, true, false);
  f.ring('mat_trim_stone', 0, 0, 2.22, 2.45, 2.15, 2.48, 20);
  f.disc('mat_water', 0, 0, 2.34, 2.16, 20);
  // Upper shaft + bowl
  f.cylinder('mat_trim_stone', 0, 0, 2.28, 3.35, 0.56, 0.44, 14, true, false);
  f.cylinder('mat_trim_stone', 0, 0, 3.25, 3.60, 0.52, 1.32, 16, true, false);
  f.ring('mat_trim_stone', 0, 0, 3.55, 3.74, 1.12, 1.34, 16);
  f.disc('mat_water', 0, 0, 3.64, 1.14, 16);
  // Finial spire
  f.cylinder('mat_trim_stone', 0, 0, 3.60, 4.45, 0.24, 0.08, 12, true, false);
  f.cylinder('mat_iron_dark', 0, 0, 4.45, 4.95, 0.05, 0.02, 8, true, false);
}

// ===========================================================================
// 4. VILLE NOUVELLE ART DECO / NEO-MOORISH BUILDINGS (ARCADE GROUND FLOORS)
// ===========================================================================
/**
 * Builds a realistic Moroccan Ville Nouvelle block with:
 * - Ground floor recessed arcade colonnade (walkable 3.2m cover gallery on street faces)
 * - 3 to 5 upper floors with deep recessed window bays, trim sills & cornices
 * - Cantilevered balcony slabs + wrought iron railings
 * - Rooftop parapet walls (1.1m) + AC units, water tanks, stair penthouse, satellite dishes
 */
function buildVilleNouvelleBlock({
  name,
  x0,
  x1,
  z0,
  z1,
  floors,
  wallMat,
  awningMat = 'mat_awning_green',
  arcadeNorth = false,
  arcadeSouth = false,
  arcadeEast = false,
  arcadeWest = false,
  cornerTower = null, // 'NE' | 'NW' | 'SE' | 'SW' | null
  backdrop = false,
}) {
  const b = make(name);
  const yBase = 0.16;
  const groundH = 4.6;
  const floorH = 3.55;
  const roofY = yBase + groundH + floors * floorH;
  const arcDepth = 3.0;

  // Inner ground-floor core (set back behind arcade colonnades)
  const gx0 = x0 + (arcadeWest ? arcDepth : 0);
  const gx1 = x1 - (arcadeEast ? arcDepth : 0);
  const gz0 = z0 + (arcadeNorth ? arcDepth : 0);
  const gz1 = z1 - (arcadeSouth ? arcDepth : 0);

  b.aabb(wallMat, gx0, gx1, yBase, yBase + groundH, gz0, gz1, true);
  // Dark recessed storefront bays on ground core (single outward quad + header lintel)
  const addStorefrontsEW = (zFace, dir) => {
    const span = gx1 - gx0 - 2.4;
    const count = Math.max(1, Math.floor(span / 4.2));
    const step = span / count;
    const zGlass = zFace + dir * 0.05;
    const zFrame = zFace + dir * 0.09;
    const nOut = [0, 0, dir];
    for (let i = 0; i < count; i++) {
      const cx = gx0 + 1.2 + (i + 0.5) * step;
      const hw = step * 0.34;
      b.quad('mat_window_glass', [cx - hw, yBase + 0.35, zGlass], [cx + hw, yBase + 0.35, zGlass], [cx + hw, yBase + 3.45, zGlass], [cx - hw, yBase + 3.45, zGlass], nOut);
      b.quad('mat_iron_dark', [cx - hw - 0.06, yBase + 3.45, zFrame], [cx + hw + 0.06, yBase + 3.45, zFrame], [cx + hw + 0.06, yBase + 3.64, zFrame], [cx - hw - 0.06, yBase + 3.64, zFrame], nOut);
    }
  };
  const addStorefrontsNS = (xFace, dir) => {
    const span = gz1 - gz0 - 2.4;
    const count = Math.max(1, Math.floor(span / 4.2));
    const step = span / count;
    const xGlass = xFace + dir * 0.05;
    const xFrame = xFace + dir * 0.09;
    const nOut = [dir, 0, 0];
    for (let i = 0; i < count; i++) {
      const cz = gz0 + 1.2 + (i + 0.5) * step;
      const hw = step * 0.34;
      b.quad('mat_window_glass', [xGlass, yBase + 0.35, cz - hw], [xGlass, yBase + 0.35, cz + hw], [xGlass, yBase + 3.45, cz + hw], [xGlass, yBase + 3.45, cz - hw], nOut);
      b.quad('mat_iron_dark', [xFrame, yBase + 3.45, cz - hw - 0.06], [xFrame, yBase + 3.45, cz + hw + 0.06], [xFrame, yBase + 3.64, cz + hw + 0.06], [xFrame, yBase + 3.64, cz - hw - 0.06], nOut);
    }
  };
  if (arcadeSouth) addStorefrontsEW(gz1, 1);
  if (arcadeNorth) addStorefrontsEW(gz0, -1);
  if (arcadeEast) addStorefrontsNS(gx1, 1);
  if (arcadeWest) addStorefrontsNS(gx0, -1);

  // Arcade square stone pillars + subtle awning slats on street-facing sides
  const addPillarRowX = (zPos, awningDir) => {
    const span = x1 - x0;
    const bays = Math.max(2, Math.round(span / 4.6));
    const step = span / bays;
    for (let i = 0; i <= bays; i++) {
      const px = x0 + i * step;
      const clampedX = Math.max(x0 + 0.45, Math.min(x1 - 0.45, px));
      b.aabb('mat_trim_stone', clampedX - 0.42, clampedX + 0.42, yBase, yBase + groundH, zPos - 0.42, zPos + 0.42, true);
      b.aabb('mat_curb', clampedX - 0.50, clampedX + 0.50, yBase, yBase + 0.48, zPos - 0.50, zPos + 0.50, true);
    }
    if (awningDir !== 0 && awningMat) {
      const zIn = zPos + awningDir * 0.42;
      const zOut = zPos + awningDir * 2.25;
      const yIn = yBase + 3.55;
      const yOut = yBase + 2.85;
      for (let i = 0; i < bays; i++) {
        if (i % 2 === 1 && span > 18) continue;
        const ax0 = x0 + i * step + 0.55;
        const ax1 = x0 + (i + 1) * step - 0.55;
        b.quad(
          awningMat,
          [ax0, yIn, zIn],
          [ax1, yIn, zIn],
          [ax1, yOut, zOut],
          [ax0, yOut, zOut],
          [0, 0.9, awningDir * 0.4],
        );
      }
    }
  };
  const addPillarRowZ = (xPos, awningDir) => {
    const span = z1 - z0;
    const bays = Math.max(2, Math.round(span / 4.6));
    const step = span / bays;
    for (let i = 0; i <= bays; i++) {
      const pz = z0 + i * step;
      const clampedZ = Math.max(z0 + 0.45, Math.min(z1 - 0.45, pz));
      b.aabb('mat_trim_stone', xPos - 0.42, xPos + 0.42, yBase, yBase + groundH, clampedZ - 0.42, clampedZ + 0.42, true);
      b.aabb('mat_curb', xPos - 0.50, xPos + 0.50, yBase, yBase + 0.48, clampedZ - 0.50, clampedZ + 0.50, true);
    }
    if (awningDir !== 0 && awningMat) {
      const xIn = xPos + awningDir * 0.42;
      const xOut = xPos + awningDir * 2.25;
      const yIn = yBase + 3.55;
      const yOut = yBase + 2.85;
      for (let i = 0; i < bays; i++) {
        if (i % 2 === 1 && span > 18) continue;
        const az0 = z0 + i * step + 0.55;
        const az1 = z0 + (i + 1) * step - 0.55;
        b.quad(
          awningMat,
          [xIn, yIn, az0],
          [xIn, yIn, az1],
          [xOut, yOut, az1],
          [xOut, yOut, az0],
          [awningDir * 0.4, 0.9, 0],
        );
      }
    }
  };

  if (arcadeSouth) addPillarRowX(z1 - 0.42, 1);
  if (arcadeNorth) addPillarRowX(z0 + 0.42, -1);
  if (arcadeEast) addPillarRowZ(x1 - 0.42, 1);
  if (arcadeWest) addPillarRowZ(x0 + 0.42, -1);

  // Upper main body (overhangs arcade colonnade)
  b.aabb(wallMat, x0, x1, yBase + groundH, roofY, z0, z1, false);
  // First-floor cornice belt above arcade
  b.aabb('mat_trim_stone', x0 - 0.25, x1 + 0.25, yBase + groundH - 0.15, yBase + groundH + 0.28, z0 - 0.25, z1 + 0.25, true);
  // Roof main cornice overhang
  b.aabb('mat_trim_stone', x0 - 0.35, x1 + 0.35, roofY - 0.32, roofY + 0.18, z0 - 0.35, z1 + 0.35, true);

  // Upper floor windows & wrought-iron balconies (zero hidden backfaces)
  const addFacadeWindowsX = (zFace, dir) => {
    const span = x1 - x0 - 2.6;
    const spacing = backdrop ? 5.6 : 4.4;
    const cols = Math.max(2, Math.round(span / spacing));
    const step = span / cols;
    const zG = zFace + dir * 0.05;
    const zT = zFace + dir * 0.11;
    const nOut = [0, 0, dir];
    for (let fl = 0; fl < floors; fl++) {
      const wy0 = yBase + groundH + fl * floorH + 0.95;
      const wy1 = wy0 + 1.85;
      for (let i = 0; i < cols; i++) {
        const cx = x0 + 1.3 + (i + 0.5) * step;
        // Exposed outward glass pane
        b.quad('mat_window_glass', [cx - 0.78, wy0, zG], [cx + 0.78, wy0, zG], [cx + 0.78, wy1, zG], [cx - 0.78, wy1, zG], nOut);
        // Stone lintel & sill bands (front quad + horizontal shelf)
        b.quad('mat_trim_stone', [cx - 0.92, wy1, zT], [cx + 0.92, wy1, zT], [cx + 0.92, wy1 + 0.20, zT], [cx - 0.92, wy1 + 0.20, zT], nOut);
        b.quad('mat_trim_stone', [cx - 0.90, wy0 - 0.16, zT], [cx + 0.90, wy0 - 0.16, zT], [cx + 0.90, wy0, zT], [cx - 0.90, wy0, zT], nOut);

        // Moroccan Art Deco cantilevered balcony on hero alternating bays
        if (!backdrop && ((i + fl) % 2 === 0)) {
          const bz0 = dir > 0 ? zFace : zFace - 0.95;
          const bz1 = dir > 0 ? zFace + 0.95 : zFace;
          b.aabb('mat_trim_stone', cx - 1.15, cx + 1.15, wy0 - 0.92, wy0 - 0.72, bz0, bz1, false);
          const rz = dir > 0 ? bz1 - 0.05 : bz0 + 0.05;
          b.quad('mat_iron_dark', [cx - 1.12, wy0 - 0.72, rz], [cx + 1.12, wy0 - 0.72, rz], [cx + 1.12, wy0 + 0.22, rz], [cx - 1.12, wy0 + 0.22, rz], nOut);
          b.quad('mat_iron_dark', [cx - 1.12, wy0 - 0.72, bz0], [cx - 1.12, wy0 - 0.72, bz1], [cx - 1.12, wy0 + 0.22, bz1], [cx - 1.12, wy0 + 0.22, bz0], [-1, 0, 0]);
          b.quad('mat_iron_dark', [cx + 1.12, wy0 - 0.72, bz1], [cx + 1.12, wy0 - 0.72, bz0], [cx + 1.12, wy0 + 0.22, bz0], [cx + 1.12, wy0 + 0.22, bz1], [1, 0, 0]);
        }
      }
    }
  };

  const addFacadeWindowsZ = (xFace, dir) => {
    const span = z1 - z0 - 2.6;
    const spacing = backdrop ? 5.6 : 4.4;
    const cols = Math.max(2, Math.round(span / spacing));
    const step = span / cols;
    const xG = xFace + dir * 0.05;
    const xT = xFace + dir * 0.11;
    const nOut = [dir, 0, 0];
    for (let fl = 0; fl < floors; fl++) {
      const wy0 = yBase + groundH + fl * floorH + 0.95;
      const wy1 = wy0 + 1.85;
      for (let i = 0; i < cols; i++) {
        const cz = z0 + 1.3 + (i + 0.5) * step;
        b.quad('mat_window_glass', [xG, wy0, cz - 0.78], [xG, wy0, cz + 0.78], [xG, wy1, cz + 0.78], [xG, wy1, cz - 0.78], nOut);
        b.quad('mat_trim_stone', [xT, wy1, cz - 0.92], [xT, wy1, cz + 0.92], [xT, wy1 + 0.20, cz + 0.92], [xT, wy1 + 0.20, cz - 0.92], nOut);
        b.quad('mat_trim_stone', [xT, wy0 - 0.16, cz - 0.90], [xT, wy0 - 0.16, cz + 0.90], [xT, wy0, cz + 0.90], [xT, wy0, cz - 0.90], nOut);
        if (!backdrop && ((i + fl) % 2 === 0)) {
          const bx0 = dir > 0 ? xFace : xFace - 0.95;
          const bx1 = dir > 0 ? xFace + 0.95 : xFace;
          b.aabb('mat_trim_stone', bx0, bx1, wy0 - 0.92, wy0 - 0.72, cz - 1.15, cz + 1.15, false);
          const rx = dir > 0 ? bx1 - 0.05 : bx0 + 0.05;
          b.quad('mat_iron_dark', [rx, wy0 - 0.72, cz - 1.12], [rx, wy0 - 0.72, cz + 1.12], [rx, wy0 + 0.22, cz + 1.12], [rx, wy0 + 0.22, cz - 1.12], nOut);
          b.quad('mat_iron_dark', [bx0, wy0 - 0.72, cz - 1.12], [bx1, wy0 - 0.72, cz - 1.12], [bx1, wy0 + 0.22, cz - 1.12], [bx0, wy0 + 0.22, cz - 1.12], [0, 0, -1]);
          b.quad('mat_iron_dark', [bx1, wy0 - 0.72, cz + 1.12], [bx0, wy0 - 0.72, cz + 1.12], [bx0, wy0 + 0.22, cz + 1.12], [bx1, wy0 + 0.22, cz + 1.12], [0, 0, 1]);
        }
      }
    }
  };

  addFacadeWindowsX(z1, 1);
  addFacadeWindowsX(z0, -1);
  addFacadeWindowsZ(x1, 1);
  addFacadeWindowsZ(x0, -1);

  // Rooftop parapet walls (1.08m high)
  const pt = 0.42;
  b.aabb(wallMat, x0, x1, roofY + 0.18, roofY + 1.25, z0, z0 + pt, true);
  b.aabb(wallMat, x0, x1, roofY + 0.18, roofY + 1.25, z1 - pt, z1, true);
  b.aabb(wallMat, x0, x0 + pt, roofY + 0.18, roofY + 1.25, z0 + pt, z1 - pt, true);
  b.aabb(wallMat, x1 - pt, x1, roofY + 0.18, roofY + 1.25, z0 + pt, z1 - pt, true);

  // Corner Art Deco stair/turret crown facing Place Florence
  if (cornerTower) {
    const tw = 6.2;
    const th = 3.8;
    const tx0 = cornerTower.includes('W') ? x0 : x1 - tw;
    const tx1 = cornerTower.includes('W') ? x0 + tw : x1;
    const tz0 = cornerTower.includes('N') ? z0 : z1 - tw;
    const tz1 = cornerTower.includes('N') ? z0 + tw : z1;
    b.aabb(wallMat, tx0, tx1, roofY + 0.18, roofY + th, tz0, tz1, true);
    b.aabb('mat_trim_stone', tx0 - 0.2, tx1 + 0.2, roofY + th, roofY + th + 0.4, tz0 - 0.2, tz1 + 0.2, true);
    // Stepped Art Deco crown cap
    b.aabb('mat_trim_stone', tx0 + 1.1, tx1 - 1.1, roofY + th + 0.4, roofY + th + 1.55, tz0 + 1.1, tz1 - 1.1, true);
    // Dark arched/rect clock-tower window panel
    b.aabb('mat_window_glass', tx0 + 2.0, tx1 - 2.0, roofY + 1.1, roofY + 2.8, tz0 - 0.08, tz1 + 0.08, true);
    b.aabb('mat_window_glass', tx0 - 0.08, tx1 + 0.08, roofY + 1.1, roofY + 2.8, tz0 + 2.0, tz1 - 2.0, true);
  }

  // Rooftop mechanical details (great silhouettes from drone / Predator missile cam)
  const cx = (x0 + x1) * 0.5;
  const cz = (z0 + z1) * 0.5;
  // Stairwell penthouse
  if (x1 - x0 > 15 && z1 - z0 > 15) {
    b.aabb('mat_concrete_dirty', cx - 2.2, cx + 2.2, roofY, roofY + 2.6, cz - 2.0, cz + 2.0, true);
    b.aabb('mat_trim_stone', cx - 2.35, cx + 2.35, roofY + 2.6, roofY + 2.82, cz - 2.15, cz + 2.15, true);
  }
  // Cylindrical water tank & AC units
  const tankX = x0 + 3.8 + rand() * Math.max(2, x1 - x0 - 8);
  const tankZ = z0 + 3.8 + rand() * Math.max(2, z1 - z0 - 8);
  b.cylinder('mat_metal_roof', tankX, tankZ, roofY + 0.4, roofY + 2.3, 0.95, 0.95, 12, true, false);
  b.aabb('mat_metal_roof', tankX + 1.8, tankX + 3.1, roofY + 0.1, roofY + 1.1, tankZ - 0.8, tankZ + 0.4, true);
  b.aabb('mat_metal_roof', tankX + 3.4, tankX + 4.4, roofY + 0.1, roofY + 0.95, tankZ - 0.8, tankZ + 0.2, true);
}

// NW Quadrant (Place Florence corner tower SE)
buildVilleNouvelleBlock({
  name: 'Building_NW_FlorenceCorner',
  x0: -48, x1: -20, z0: -44, z1: -22,
  floors: 4, wallMat: 'mat_plaster_cream', awningMat: 'mat_awning_green',
  arcadeSouth: true, arcadeEast: true, cornerTower: 'SE',
});
buildVilleNouvelleBlock({
  name: 'Building_NW_HassanII_West',
  x0: -86, x1: -53, z0: -46, z1: -22,
  floors: 3, wallMat: 'mat_plaster_ochre', awningMat: 'mat_awning_terra',
  arcadeSouth: true,
});
buildVilleNouvelleBlock({
  name: 'Building_NW_MohammedV_North',
  x0: -46, x1: -18, z0: -82, z1: -49,
  floors: 4, wallMat: 'mat_plaster_sand', awningMat: 'mat_awning_green',
  arcadeEast: true,
});

// NE Quadrant (Place Florence corner tower SW)
buildVilleNouvelleBlock({
  name: 'Building_NE_FlorenceCorner',
  x0: 20, x1: 48, z0: -44, z1: -22,
  floors: 4, wallMat: 'mat_plaster_sand', awningMat: 'mat_awning_terra',
  arcadeSouth: true, arcadeWest: true, cornerTower: 'SW',
});
buildVilleNouvelleBlock({
  name: 'Building_NE_HassanII_East',
  x0: 53, x1: 77, z0: -44, z1: -22,
  floors: 3, wallMat: 'mat_plaster_rose', awningMat: 'mat_awning_green',
  arcadeSouth: true,
});
buildVilleNouvelleBlock({
  name: 'Building_NE_MohammedV_North',
  x0: 18, x1: 48, z0: -82, z1: -49,
  floors: 5, wallMat: 'mat_plaster_cream', awningMat: 'mat_awning_green',
  arcadeWest: true,
});

// SW Quadrant (Place Florence corner tower NE)
buildVilleNouvelleBlock({
  name: 'Building_SW_FlorenceCorner',
  x0: -48, x1: -20, z0: 22, z1: 44,
  floors: 4, wallMat: 'mat_plaster_ochre', awningMat: 'mat_awning_green',
  arcadeNorth: true, arcadeEast: true, cornerTower: 'NE',
});
buildVilleNouvelleBlock({
  name: 'Building_SW_HassanII_West',
  x0: -86, x1: -53, z0: 22, z1: 46,
  floors: 3, wallMat: 'mat_plaster_cream', awningMat: 'mat_awning_terra',
  arcadeNorth: true,
});
buildVilleNouvelleBlock({
  name: 'Building_SW_MohammedV_South',
  x0: -46, x1: -18, z0: 49, z1: 82,
  floors: 4, wallMat: 'mat_plaster_rose', awningMat: 'mat_awning_green',
  arcadeEast: true,
});

// SE Quadrant (Place Florence corner tower NW)
buildVilleNouvelleBlock({
  name: 'Building_SE_FlorenceCorner',
  x0: 20, x1: 48, z0: 22, z1: 44,
  floors: 5, wallMat: 'mat_plaster_cream', awningMat: 'mat_awning_terra',
  arcadeNorth: true, arcadeWest: true, cornerTower: 'NW',
});
buildVilleNouvelleBlock({
  name: 'Building_SE_HassanII_East',
  x0: 53, x1: 77, z0: 22, z1: 44,
  floors: 3, wallMat: 'mat_plaster_ochre', awningMat: 'mat_awning_green',
  arcadeNorth: true,
});
buildVilleNouvelleBlock({
  name: 'Building_SE_MohammedV_South',
  x0: 18, x1: 48, z0: 49, z1: 82,
  floors: 4, wallMat: 'mat_plaster_sand', awningMat: 'mat_awning_terra',
  arcadeWest: true,
});

// Secondary backdrop blocks filling outer corners for skyline immersion
buildVilleNouvelleBlock({
  name: 'Building_Outer_NW',
  x0: -86, x1: -53, z0: -82, z1: -52,
  floors: 4, wallMat: 'mat_plaster_cream', awningMat: null, backdrop: true,
});
buildVilleNouvelleBlock({
  name: 'Building_Outer_SW',
  x0: -86, x1: -53, z0: 52, z1: 82,
  floors: 4, wallMat: 'mat_plaster_sand', awningMat: null, backdrop: true,
});
buildVilleNouvelleBlock({
  name: 'Building_Outer_NE',
  x0: 53, x1: 77, z0: -82, z1: -50,
  floors: 4, wallMat: 'mat_plaster_ochre', awningMat: null, backdrop: true,
});
buildVilleNouvelleBlock({
  name: 'Building_Outer_SE',
  x0: 53, x1: 77, z0: 50, z1: 82,
  floors: 4, wallMat: 'mat_plaster_cream', awningMat: null, backdrop: true,
});

// ===========================================================================
// 5. MEDINA-EDGE RAMPART & HORSESHOE ARCH GATE (EAST END, X = 84)
// ===========================================================================
{
  const gate = make('Gate_Medina_East');
  const gx0 = 81.0, gx1 = 87.5;
  const wallTop = 9.4;

  // Flanking crenellated rampart walls extending north & south
  gate.aabb('mat_medina_wall', gx0 + 1.0, gx1 - 1.0, 0, wallTop, -92, -16.5, true);
  gate.aabb('mat_medina_wall', gx0 + 1.0, gx1 - 1.0, 0, wallTop, 16.5, 92, true);

  // Twin monumental square watchtowers framing the Bab gateway opening
  gate.aabb('mat_medina_wall', gx0 - 0.6, gx1 + 0.6, 0, 14.2, -16.5, -8.2, true);
  gate.aabb('mat_medina_wall', gx0 - 0.6, gx1 + 0.6, 0, 14.2, 8.2, 16.5, true);
  // Decorative zellij frieze bands near tower tops
  gate.aabb('mat_zellij_teal', gx0 - 0.72, gx1 + 0.72, 11.4, 12.15, -16.6, -8.1, true);
  gate.aabb('mat_zellij_teal', gx0 - 0.72, gx1 + 0.72, 11.4, 12.15, 8.1, 16.6, true);

  // Central monumental gate bridge spanning over Avenue Hassan II (clear height 7.4m at sides, arched higher)
  gate.aabb('mat_medina_wall', gx0, gx1, 8.4, 12.8, -8.2, 8.2, true);
  gate.aabb('mat_trim_stone', gx0 - 0.25, gx1 + 0.25, 12.6, 13.1, -8.4, 8.4, true);
  // Zellij spandrel tile band framing the Bab arch
  gate.aabb('mat_zellij_teal', gx0 - 0.14, gx0 + 0.05, 8.5, 11.2, -7.8, 7.8, true);
  gate.aabb('mat_zellij_teal', gx1 - 0.05, gx1 + 0.14, 8.5, 11.2, -7.8, 7.8, true);

  // Horseshoe / pointed arch spandrel segments inside the opening (width 16.4m -> center open ~10.8m)
  const archR = 5.4;
  const springY = 5.0;
  const segs = 12;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI;
    const a1 = ((i + 1) / segs) * Math.PI;
    const zA = Math.cos(a0) * archR;
    const yA = springY + Math.sin(a0) * 3.4;
    const zB = Math.cos(a1) * archR;
    const yB = springY + Math.sin(a1) * 3.4;
    const topY = 8.6;
    // West & east faces filling between arch curve and lintel
    gate.quad('mat_medina_wall', [gx0, yA, zA], [gx0, yB, zB], [gx0, topY, zB], [gx0, topY, zA], [-1, 0, 0]);
    gate.quad('mat_medina_wall', [gx1, yB, zB], [gx1, yA, zA], [gx1, topY, zA], [gx1, topY, zB], [1, 0, 0]);
    // Arch soffit underside
    gate.quad('mat_trim_stone', [gx0, yA, zA], [gx1, yA, zA], [gx1, yB, zB], [gx0, yB, zB], [0, -1, 0]);
  }
  // Inner side piers narrowing the road pass cleanly to 10.8m
  gate.aabb('mat_medina_wall', gx0, gx1, 0, 8.4, -8.2, -5.4, true);
  gate.aabb('mat_medina_wall', gx0, gx1, 0, 8.4, 5.4, 8.2, true);

  // Stepped Moroccan merlons (crenellations) along rampart, towers & central gate
  const addMerlons = (xL, xR, yBase, zStart, zEnd, step = 2.1) => {
    for (let z = zStart; z <= zEnd - 0.9; z += step) {
      gate.aabb('mat_medina_wall', xL, xR, yBase, yBase + 1.05, z, z + 1.15, true);
      gate.aabb('mat_trim_stone', xL - 0.05, xR + 0.05, yBase + 1.05, yBase + 1.55, z + 0.25, z + 0.90, true);
    }
  };
  addMerlons(gx0 + 1.0, gx0 + 1.55, wallTop, -90, -17.5);
  addMerlons(gx0 + 1.0, gx0 + 1.55, wallTop, 17.5, 90);
  addMerlons(gx0 - 0.6, gx0 + 0.1, 14.2, -16.2, -8.5, 1.9);
  addMerlons(gx0 - 0.6, gx0 + 0.1, 14.2, 8.5, 16.2, 1.9);
  addMerlons(gx0, gx0 + 0.65, 13.1, -8.0, 8.0, 1.9);
  addMerlons(gx1 - 0.65, gx1, 13.1, -8.0, 8.0, 1.9);
}

// ===========================================================================
// 6. TACTICAL COVER: JERSEY BARRIERS, STONE PLANTERS, KIOSKS, BOLLARDS
// ===========================================================================
{
  const cov = make('Cover_Low_Barriers');
  // Roadblock concrete Jersey barriers (1.12m high -> ideal crouch cover + ADS peek)
  const barriers = [
    [-34, -8.8, 0.25], [-34, -5.8, -0.1],
    [35, 6.2, 0.12],   [35, 9.5, -0.2],
    [-6.2, -33.5, Math.PI / 2 + 0.15],
    [6.4, 34.0, Math.PI / 2 - 0.12],
    [68, -7.5, 0.08],  [68, 7.6, -0.08],
    [-19, -15, 0.72],  [19, 15, 0.72],
  ];
  for (const [bx, bz, yaw] of barriers) {
    // Tapered profile approximated with wide base + narrow upper spine
    cov.box('mat_concrete_dirty', bx, 0, bz, 0.66, 0.36, 2.6, yaw, true);
    cov.box('mat_concrete_dirty', bx, 0.36, bz, 0.44, 0.44, 2.6, yaw, true);
    cov.box('mat_concrete_dirty', bx, 0.80, bz, 0.28, 0.34, 2.6, yaw, true);
  }

  // Stone sidewalk planters (1.15m tall total -> crisp tactical low cover)
  const planters = make('Cover_Low_Planters');
  const planterPos = [
    [-38, -16.5], [-46, -16.5], [-66, -16.5],
    [38, -16.5],  [46, -16.5],  [66, -16.5],
    [-38, 16.5],  [-46, 16.5],  [-66, 16.5],
    [38, 16.5],   [46, 16.5],   [66, 16.5],
    [-14.5, -38], [-14.5, -52], [14.5, -38], [14.5, -52],
    [-14.5, 38],  [-14.5, 52],  [14.5, 38],  [14.5, 52],
  ];
  for (const [px, pz] of planterPos) {
    planters.aabb('mat_trim_stone', px - 1.35, px + 1.35, 0.16, 1.15, pz - 0.65, pz + 0.65, true);
    planters.aabb('mat_soil', px - 1.15, px + 1.15, 1.10, 1.17, pz - 0.46, pz + 0.46, true);
    // Low muted olive shrub mound on top
    planters.aabb('mat_palm_frond', px - 0.9, px + 0.9, 1.17, 1.48, pz - 0.36, pz + 0.36, true);
  }

  // News/flower kiosks near Place Florence corners (solid tall cover)
  const kiosks = make('Kiosk_Sidewalk');
  for (const [kx, kz, yaw] of [[-25, -18.5, 0], [25, 18.5, Math.PI]]) {
    kiosks.box('mat_iron_dark', kx, 0.16, kz, 3.0, 2.55, 2.2, yaw, true);
    kiosks.box('mat_awning_green', kx, 2.71, kz, 3.8, 0.35, 2.9, yaw, true);
    kiosks.box('mat_trim_stone', kx, 0.16, kz, 3.25, 0.95, 2.45, yaw, true);
  }

  // Iron perimeter bollards around Place Florence sidewalk corners
  const bollards = make('Cover_Low_Bollards');
  const ringPts = 20;
  for (let i = 0; i < ringPts; i++) {
    const a = (i / ringPts) * Math.PI * 2;
    // Skip openings directly across wide roads
    const ca = Math.cos(a), sa = Math.sin(a);
    if (Math.abs(ca) > 0.88 || Math.abs(sa) > 0.88) continue;
    const bx = ca * 24.4;
    const bz = sa * 24.4;
    bollards.cylinder('mat_iron_dark', bx, bz, 0.16, 1.04, 0.10, 0.085, 8, true, false);
  }
}

// ===========================================================================
// 7. VEHICLES (FES RED PETIT-TAXIS & DUSTY CIVILIAN SEDANS)
// ===========================================================================
function addVehicle(name, x, z, yaw, bodyMat, isTaxi = false) {
  const v = make(name);
  const L = 4.15;
  const W = 1.72;
  // Lower chassis (0.88m tall -> crouch cover)
  v.box(bodyMat, x, 0.28, z, W, 0.58, L, yaw, false);
  // Cabin greenhouse (up to 1.46m)
  v.box(bodyMat, x, 0.86, z - Math.cos(yaw) * 0.22, W - 0.18, 0.58, 2.15, yaw, true);
  // Dark tinted windshield / side windows band
  const winShift = (dz) => {
    const r = rotY([0, 0, dz], yaw);
    return [x + r[0], z + r[2]];
  };
  const [wx, wz] = winShift(-0.22);
  v.box('mat_window_glass', wx, 0.90, wz, W - 0.14, 0.44, 2.02, yaw, true);
  // Bumpers
  const [fx, fz] = winShift(L * 0.5 + 0.04);
  const [bx, bz] = winShift(-L * 0.5 - 0.04);
  v.box('mat_iron_dark', fx, 0.24, fz, W + 0.04, 0.24, 0.16, yaw, true);
  v.box('mat_iron_dark', bx, 0.24, bz, W + 0.04, 0.24, 0.16, yaw, true);
  // Taxi roof light sign for unmistakable Fes petit-taxi flavor
  if (isTaxi) {
    v.box('mat_lamp_glow', wx, 1.44, wz, 0.58, 0.16, 0.24, yaw, true);
  }
  // 4 tires
  const wheels = [
    [-0.78, 1.32], [0.78, 1.32],
    [-0.78, -1.32], [0.78, -1.32],
  ];
  for (const [lx, lz] of wheels) {
    const r = rotY([lx, 0, lz], yaw);
    v.box('mat_car_tire', x + r[0], 0, z + r[2], 0.28, 0.58, 0.60, yaw, false);
  }
}

addVehicle('Vehicle_PetitTaxi_01', -43, -11.4, Math.PI / 2, 'mat_taxi_red', true);
addVehicle('Vehicle_PetitTaxi_02', 41, 11.4, -Math.PI / 2, 'mat_taxi_red', true);
addVehicle('Vehicle_PetitTaxi_03', 15.8, -11.5, Math.PI * 0.66, 'mat_taxi_red', true);
addVehicle('Vehicle_Sedan_01', -56, 11.3, -Math.PI / 2 + 0.06, 'mat_car_white', false);
addVehicle('Vehicle_Sedan_02', 55, -11.2, Math.PI / 2 - 0.05, 'mat_car_slate', false);
addVehicle('Vehicle_Sedan_03', -8.8, -42, 0.05, 'mat_car_white', false);
addVehicle('Vehicle_Sedan_04', 8.8, 46, Math.PI + 0.04, 'mat_car_slate', false);
addVehicle('Vehicle_Sedan_05', -16.8, 9.2, -0.58, 'mat_car_white', false);
addVehicle('Vehicle_PetitTaxi_04', -8.8, 59, Math.PI - 0.08, 'mat_taxi_red', true);

// ===========================================================================
// 8. BOULEVARD DATE PALMS & DUAL-ARM STREETLAMPS
// ===========================================================================
function addPalm(b, x, z, baseY, height = 9.5, phase = 0) {
  // Segmented tapering trunk with slight natural bend
  const segs = 5;
  let cx = x, cz = z;
  const leanX = Math.cos(phase) * 0.45;
  const leanZ = Math.sin(phase) * 0.45;
  for (let i = 0; i < segs; i++) {
    const t0 = i / segs;
    const t1 = (i + 1) / segs;
    const y0 = baseY + t0 * height;
    const y1 = baseY + t1 * height;
    const r0 = 0.34 - t0 * 0.14;
    const r1 = 0.34 - t1 * 0.14;
    b.cylinder('mat_palm_trunk', cx + leanX * t0 * t0, cz + leanZ * t0 * t0, y0, y1, r0, r1, 7, false, false);
  }
  const topX = cx + leanX;
  const topZ = cz + leanZ;
  const topY = baseY + height;
  // Crown base
  b.cylinder('mat_palm_trunk', topX, topZ, topY - 0.3, topY + 0.35, 0.32, 0.18, 7, true, false);

  // Two tiers of arching palm fronds (muted olive-sage)
  const addFrondRing = (count, len, pitchUp, droop, yOff, rotOff) => {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + rotOff;
      const ca = Math.cos(a), sa = Math.sin(a);
      const px = -sa, pz = ca; // lateral vector
      const w0 = 0.16, w1 = 0.46, w2 = 0.08;
      const p0 = [topX, topY + yOff, topZ];
      const p1 = [topX + ca * (len * 0.48), topY + yOff + pitchUp, topZ + sa * (len * 0.48)];
      const p2 = [topX + ca * len, topY + yOff + pitchUp - droop, topZ + sa * len];
      const l0 = [p0[0] + px * w0, p0[1], p0[2] + pz * w0];
      const r0 = [p0[0] - px * w0, p0[1], p0[2] - pz * w0];
      const l1 = [p1[0] + px * w1, p1[1], p1[2] + pz * w1];
      const r1 = [p1[0] - px * w1, p1[1], p1[2] - pz * w1];
      const l2 = [p2[0] + px * w2, p2[1], p2[2] + pz * w2];
      const r2 = [p2[0] - px * w2, p2[1], p2[2] - pz * w2];
      b.quad('mat_palm_frond', l0, r0, r1, l1, [0, 1, 0]);
      b.quad('mat_palm_frond', l1, r1, r2, l2, [0, 1, 0]);
    }
  };
  addFrondRing(8, 3.65, 0.85, 2.1, -0.05, phase);
  addFrondRing(6, 2.85, 1.45, 1.2, 0.18, phase + 0.52);
}

{
  const palms = make('Tree_Palms_Boulevard');
  // Avenue Hassan II central median palms
  const medianPalmX = [-78, -68, -49, -37, 37, 49, 68, 75];
  medianPalmX.forEach((px, idx) => {
    addPalm(palms, px, 0, 0.21, 9.2 + (idx % 3) * 1.1, idx * 1.3);
  });
  // Place Florence ring palms inside the four seating planters
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    addPalm(palms, Math.cos(a) * 9.8, Math.sin(a) * 9.8, 1.12, 8.8 + (i % 2) * 0.9, i * 1.5);
  }
  // Boulevard Mohammed V accent palms
  [-74, -44, 44, 74].forEach((pz, idx) => {
    addPalm(palms, 0, pz, 0.21, 8.6 + (idx % 2) * 1.2, idx * 2.1);
  });
}

{
  const lamps = make('Lamp_Boulevard');
  const addLamp = (x, z, baseY, armDirX, armDirZ) => {
    const h = 7.4;
    lamps.cylinder('mat_iron_dark', x, z, baseY, baseY + 0.8, 0.18, 0.13, 8, false, false);
    lamps.cylinder('mat_iron_dark', x, z, baseY + 0.8, baseY + h, 0.10, 0.065, 8, true, false);
    // Dual opposing arms
    const span = 1.6;
    if (armDirX !== 0) {
      lamps.aabb('mat_iron_dark', x - span, x + span, baseY + h - 0.12, baseY + h + 0.06, z - 0.05, z + 0.05, true);
      lamps.aabb('mat_lamp_glow', x - span - 0.18, x - span + 0.22, baseY + h - 0.22, baseY + h - 0.1, z - 0.14, z + 0.14, false);
      lamps.aabb('mat_lamp_glow', x + span - 0.22, x + span + 0.18, baseY + h - 0.22, baseY + h - 0.1, z - 0.14, z + 0.14, false);
    } else if (armDirZ !== 0) {
      lamps.aabb('mat_iron_dark', x - 0.05, x + 0.05, baseY + h - 0.12, baseY + h + 0.06, z - span, z + span, true);
      lamps.aabb('mat_lamp_glow', x - 0.14, x + 0.14, baseY + h - 0.22, baseY + h - 0.1, z - span - 0.18, z - span + 0.22, false);
      lamps.aabb('mat_lamp_glow', x - 0.14, x + 0.14, baseY + h - 0.22, baseY + h - 0.1, z + span - 0.22, z + span + 0.18, false);
    }
  };

  for (const x of [-73, -43, 43, 71]) addLamp(x, 0, 0.21, 0, 1);
  for (const z of [-60, -39, 39, 60]) addLamp(0, z, 0.21, 1, 0);
  // Four tall promenade lamps around Place Florence
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    addLamp(Math.cos(a) * 11.4, Math.sin(a) * 11.4, 0.24, 1, 0);
  }
}

// ===========================================================================
// 9. EXPORT VALID GLTF 2.0 BINARY (.glb)
// ===========================================================================
const binChunks = [];
let binOffset = 0;

const appendBuffer = (typedArray) => {
  const bytes = new Uint8Array(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
  const start = binOffset;
  binChunks.push(bytes);
  binOffset += bytes.byteLength;
  const pad = (4 - (bytes.byteLength % 4)) % 4;
  if (pad > 0) {
    binChunks.push(new Uint8Array(pad));
    binOffset += pad;
  }
  return { byteOffset: start, byteLength: bytes.byteLength };
};

const bufferViews = [];
const accessors = [];
const meshes = [];
const nodes = [];

let totalTris = 0;
let totalVerts = 0;

for (const b of builders) {
  if (b.empty) continue;
  const primitives = [];

  for (const p of b.prims.values()) {
    const posArr = new Float32Array(p.pos);
    const norArr = new Float32Array(p.nor);
    const uvArr = new Float32Array(p.uv);
    const vertCount = posArr.length / 3;
    const useU16 = vertCount < 65536;
    const indArr = useU16 ? new Uint16Array(p.ind) : new Uint32Array(p.ind);

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < posArr.length; i += 3) {
      const vx = posArr[i], vy = posArr[i + 1], vz = posArr[i + 2];
      if (!Number.isFinite(vx) || !Number.isFinite(vy) || !Number.isFinite(vz)) {
        throw new Error(`NaN vertex detected in ${b.name}`);
      }
      if (vx < minX) minX = vx;
      if (vy < minY) minY = vy;
      if (vz < minZ) minZ = vz;
      if (vx > maxX) maxX = vx;
      if (vy > maxY) maxY = vy;
      if (vz > maxZ) maxZ = vz;
    }

    const posBV = appendBuffer(posArr);
    const posBVIdx = bufferViews.push({ buffer: 0, ...posBV, target: 34962 }) - 1;
    const posAccIdx = accessors.push({
      bufferView: posBVIdx,
      componentType: 5126, // FLOAT
      count: vertCount,
      type: 'VEC3',
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
    }) - 1;

    const norBV = appendBuffer(norArr);
    const norBVIdx = bufferViews.push({ buffer: 0, ...norBV, target: 34962 }) - 1;
    const norAccIdx = accessors.push({
      bufferView: norBVIdx,
      componentType: 5126,
      count: vertCount,
      type: 'VEC3',
    }) - 1;

    const uvBV = appendBuffer(uvArr);
    const uvBVIdx = bufferViews.push({ buffer: 0, ...uvBV, target: 34962 }) - 1;
    const uvAccIdx = accessors.push({
      bufferView: uvBVIdx,
      componentType: 5126,
      count: vertCount,
      type: 'VEC2',
    }) - 1;

    const indBV = appendBuffer(indArr);
    const indBVIdx = bufferViews.push({ buffer: 0, ...indBV, target: 34963 }) - 1;
    const indAccIdx = accessors.push({
      bufferView: indBVIdx,
      componentType: useU16 ? 5123 : 5125, // UNSIGNED_SHORT / UNSIGNED_INT
      count: indArr.length,
      type: 'SCALAR',
    }) - 1;

    primitives.push({
      attributes: {
        POSITION: posAccIdx,
        NORMAL: norAccIdx,
        TEXCOORD_0: uvAccIdx,
      },
      indices: indAccIdx,
      material: p.matIdx,
    });

    totalTris += indArr.length / 3;
    totalVerts += vertCount;
  }

  const meshIdx = meshes.push({ name: b.name, primitives }) - 1;
  nodes.push({ name: b.name, mesh: meshIdx });
}

const gltfMaterials = MATERIALS.map((m) => {
  const mat = {
    name: m.name,
    pbrMetallicRoughness: {
      baseColorFactor: m.color,
      metallicFactor: m.metallic,
      roughnessFactor: m.roughness,
    },
  };
  if (m.doubleSided) mat.doubleSided = true;
  if (m.emissive) mat.emissiveFactor = m.emissive;
  return mat;
});

const gltf = {
  asset: {
    version: '2.0',
    generator: 'SandAndSignal Downtown Fes Map Generator',
  },
  scene: 0,
  scenes: [{ name: 'Downtown_Fes_Ville_Nouvelle', nodes: nodes.map((_, i) => i) }],
  nodes,
  meshes,
  materials: gltfMaterials,
  accessors,
  bufferViews,
  buffers: [{ byteLength: binOffset }],
};

let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
if (jsonPad > 0) {
  jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]); // space-padded JSON chunk
}

const binBuf = Buffer.concat(binChunks.map((u) => Buffer.from(u.buffer, u.byteOffset, u.byteLength)));
const totalLength = 12 + 8 + jsonBuf.length + 8 + binBuf.length;

const header = Buffer.alloc(12);
header.writeUInt32LE(0x46546c67, 0); // 'glTF'
header.writeUInt32LE(2, 4);          // version 2
header.writeUInt32LE(totalLength, 8);

const jsonHeader = Buffer.alloc(8);
jsonHeader.writeUInt32LE(jsonBuf.length, 0);
jsonHeader.writeUInt32LE(0x4e4f534a, 4); // 'JSON'

const binHeader = Buffer.alloc(8);
binHeader.writeUInt32LE(binBuf.length, 0);
binHeader.writeUInt32LE(0x004e4942, 4); // 'BIN\0'

const outPath = path.resolve(process.cwd(), 'src/assets/downtown_fes.glb');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, Buffer.concat([header, jsonHeader, jsonBuf, binHeader, binBuf]));

console.log(
  `Generated ${outPath}\n` +
  `  Size: ${(totalLength / 1024).toFixed(1)} KB\n` +
  `  Nodes/Meshes: ${nodes.length}\n` +
  `  Materials: ${gltfMaterials.length}\n` +
  `  Vertices: ${totalVerts}\n` +
  `  Triangles: ${totalTris}`,
);
