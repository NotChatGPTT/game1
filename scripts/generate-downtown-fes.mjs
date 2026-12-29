import fs from 'node:fs';
import path from 'node:path';

/**
 * Generates a real-world, minimal blockout 3D map of Downtown Fes (Ville Nouvelle)
 * directly from OpenStreetMap data (/tmp/fes_osm.json):
 *   - Ground plane (flat, Y = -0.02)
 *   - Actual road network extruded into flat ribbons (primary, tertiary, local)
 *   - Actual building footprints extruded as simple flat-topped cubes/prisms
 *   - NO cars, NO trees, NO ornamental details — pure Google Maps blockout layout
 *
 * Orientation matches Google Maps 1:1 from above:
 *   - Origin (0, 0) = Place Florence (34.04211, -4.99994)
 *   - +X = East, -X = West, -Z = North, +Z = South, Y = Up (meters)
 *
 * Outputs:
 *   - src/assets/downtown_fes.glb   (true linear glTF 2.0 PBR materials)
 *   - src/game/fesBuildings.ts      (exact 2D collision polygons + spawn coord)
 */

const OSM_PATH = process.argv[2] || '/tmp/fes_osm.json';
if (!fs.existsSync(OSM_PATH)) {
  console.error(`Missing OSM JSON at ${OSM_PATH}`);
  process.exit(1);
}

const osm = JSON.parse(fs.readFileSync(OSM_PATH, 'utf8'));

// Place Florence real GPS origin
const ORIGIN_LAT = 34.04211;
const ORIGIN_LON = -4.99994;
const M_PER_LAT = 110920;
const M_PER_LON = 111320 * Math.cos((ORIGIN_LAT * Math.PI) / 180);

// Clip bounds matching core Ville Nouvelle / Agdal / Gare de Fes / Borj Fez
const MIN_X = -590;
const MAX_X = 590;
const MIN_Z = -680; // North
const MAX_Z = 460;  // South

const toWorld = (lat, lon) => [
  (lon - ORIGIN_LON) * M_PER_LON,
  -(lat - ORIGIN_LAT) * M_PER_LAT,
];

const srgbToLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const hexLin = (hex) => {
  const r = ((hex >> 16) & 255) / 255;
  const g = ((hex >> 8) & 255) / 255;
  const b = (hex & 255) / 255;
  return [srgbToLin(r), srgbToLin(g), srgbToLin(b), 1.0];
};

// Clean muted architectural blockout materials (stored in true glTF linear color space)
const MATERIALS = [
  { name: 'mat_ground',          color: hexLin(0x6b675f), metallic: 0.0, roughness: 0.96 },
  { name: 'mat_road_primary',    color: hexLin(0x272a2e), metallic: 0.0, roughness: 0.95 },
  { name: 'mat_road_tertiary',   color: hexLin(0x36393e), metallic: 0.0, roughness: 0.95 },
  { name: 'mat_road_local',      color: hexLin(0x47494d), metallic: 0.0, roughness: 0.95 },
  { name: 'mat_bldg_a',          color: hexLin(0xa39c90), metallic: 0.0, roughness: 0.94 },
  { name: 'mat_bldg_b',          color: hexLin(0x948d81), metallic: 0.0, roughness: 0.94 },
  { name: 'mat_bldg_c',          color: hexLin(0xaea79b), metallic: 0.0, roughness: 0.94 },
];
const MAT_IDX = new Map(MATERIALS.map((m, i) => [m.name, i]));

// ---------------------------------------------------------------------------
// Vector / Polygon math
// ---------------------------------------------------------------------------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (v) => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-8 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 1, 0];
};

// Signed area in (x, z) plane
function signedArea2D(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a * 0.5;
}

// Simplify consecutive near-duplicate vertices
function cleanPoly(pts) {
  const out = [];
  for (const p of pts) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 0.25) {
      out.push(p);
    }
  }
  if (out.length > 2) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 0.25) out.pop();
  }
  return out;
}

// Check if point p is inside triangle (a, b, c) in 2D
function ptInTri(p, a, b, c) {
  const s1 = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  const s2 = (c[0] - b[0]) * (p[1] - b[1]) - (c[1] - b[1]) * (p[0] - b[0]);
  const s3 = (a[0] - c[0]) * (p[1] - c[1]) - (a[1] - c[1]) * (p[0] - c[0]);
  const hasNeg = s1 < -1e-6 || s2 < -1e-6 || s3 < -1e-6;
  const hasPos = s1 > 1e-6 || s2 > 1e-6 || s3 > 1e-6;
  return !(hasNeg && hasPos);
}

// Simple robust ear-clipping triangulator for 2D simple polygons
function earClip(poly) {
  const n = poly.length;
  if (n < 3) return [];
  if (n === 3) return [[0, 1, 2]];

  const ccw = signedArea2D(poly) > 0;
  const idx = [];
  for (let i = 0; i < n; i++) idx.push(ccw ? i : n - 1 - i);

  const tris = [];
  let guard = n * n + 10;
  while (idx.length > 3 && guard-- > 0) {
    let clipped = false;
    const len = idx.length;
    for (let i = 0; i < len; i++) {
      const i0 = idx[(i - 1 + len) % len];
      const i1 = idx[i];
      const i2 = idx[(i + 1) % len];
      const a = poly[i0], b = poly[i1], c = poly[i2];
      const orient = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (orient <= 1e-6) continue; // reflex or collinear

      let hasInside = false;
      for (let j = 0; j < len; j++) {
        const ij = idx[j];
        if (ij === i0 || ij === i1 || ij === i2) continue;
        if (ptInTri(poly[ij], a, b, c)) {
          hasInside = true;
          break;
        }
      }
      if (!hasInside) {
        tris.push([i0, i1, i2]);
        idx.splice(i, 1);
        clipped = true;
        break;
      }
    }
    if (!clipped) {
      // Degenerate polygon fallback: fan from first vertex
      for (let i = 1; i < idx.length - 1; i++) {
        tris.push([idx[0], idx[i], idx[i + 1]]);
      }
      break;
    }
  }
  if (idx.length === 3) tris.push([idx[0], idx[1], idx[2]]);
  return tris;
}

// ---------------------------------------------------------------------------
// Minimal Mesh Builder (grouped by material)
// ---------------------------------------------------------------------------
class MeshBuilder {
  constructor(name) {
    this.name = name;
    this.prims = new Map();
  }

  _prim(matName) {
    const idx = MAT_IDX.get(matName);
    if (idx === undefined) throw new Error(`Unknown material ${matName}`);
    let p = this.prims.get(idx);
    if (!p) {
      p = { matIdx: idx, pos: [], nor: [], uv: [], ind: [] };
      this.prims.set(idx, p);
    }
    return p;
  }

  _uv(pt, n) {
    const ax = Math.abs(n[0]), ay = Math.abs(n[1]), az = Math.abs(n[2]);
    if (ay >= ax && ay >= az) return [pt[0] * 0.1, pt[2] * 0.1];
    if (ax >= az) return [pt[2] * 0.1, pt[1] * 0.1];
    return [pt[0] * 0.1, pt[1] * 0.1];
  }

  tri(matName, a, b, c, expectedNormal = [0, 1, 0]) {
    let n = norm(cross(sub(b, a), sub(c, a)));
    if (expectedNormal && dot(n, expectedNormal) < 0) {
      [b, c] = [c, b];
      n = [-n[0], -n[1], -n[2]];
    }
    const p = this._prim(matName);
    const base = p.pos.length / 3;
    for (const pt of [a, b, c]) {
      p.pos.push(pt[0], pt[1], pt[2]);
      p.nor.push(n[0], n[1], n[2]);
      const u = this._uv(pt, n);
      p.uv.push(u[0], u[1]);
    }
    p.ind.push(base, base + 1, base + 2);
  }

  quad(matName, a, b, c, d, expectedNormal = [0, 1, 0]) {
    let n = norm(cross(sub(b, a), sub(c, a)));
    if (expectedNormal && dot(n, expectedNormal) < 0) {
      [b, d] = [d, b];
      n = norm(cross(sub(b, a), sub(c, a)));
    }
    const p = this._prim(matName);
    const base = p.pos.length / 3;
    for (const pt of [a, b, c, d]) {
      p.pos.push(pt[0], pt[1], pt[2]);
      p.nor.push(n[0], n[1], n[2]);
      const u = this._uv(pt, n);
      p.uv.push(u[0], u[1]);
    }
    p.ind.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  disc(matName, cx, cz, y, r, segs = 10) {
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
}

// ---------------------------------------------------------------------------
// Parse OSM nodes & ways
// ---------------------------------------------------------------------------
const nodeMap = new Map();
for (const el of osm.elements) {
  if (el.type === 'node') {
    nodeMap.set(el.id, toWorld(el.lat, el.lon));
  }
}

const groundB = new MeshBuilder('Ground_Base');
const roadPriB = new MeshBuilder('Roads_Primary');
const roadTerB = new MeshBuilder('Roads_Tertiary');
const roadLocB = new MeshBuilder('Roads_Local');
const bldgB = new MeshBuilder('Buildings_Blockout');

// Flat ground covering full bbox plus margin
groundB.quad(
  'mat_ground',
  [MIN_X - 80, -0.02, MAX_Z + 80],
  [MAX_X + 80, -0.02, MAX_Z + 80],
  [MAX_X + 80, -0.02, MIN_Z - 80],
  [MIN_X - 80, -0.02, MIN_Z - 80],
  [0, 1, 0],
);

// Helper to add a flat road polyline ribbon + joint caps
function addRoad(builder, matName, pts, width, y) {
  const hw = width * 0.5;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.15) continue;
    const nx = (-dz / len) * hw;
    const nz = (dx / len) * hw;
    builder.quad(
      matName,
      [a[0] + nx, y, a[1] + nz],
      [a[0] - nx, y, a[1] - nz],
      [b[0] - nx, y, b[1] - nz],
      [b[0] + nx, y, b[1] + nz],
      [0, 1, 0],
    );
  }
  // Joint disc caps at every vertex so intersections & bends are seamless
  for (let i = 0; i < pts.length; i++) {
    builder.disc(matName, pts[i][0], pts[i][1], y, hw, 8);
  }
}

// Track collision polygons exported to src/game/fesBuildings.ts
const collisionPolys = [];
let bldgCount = 0;
let roadCount = 0;

// Deterministic hash from OSM way id
const hashId = (id) => {
  let h = (id ^ 2654435761) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0;
  return (h >>> 0) / 4294967296;
};

for (const el of osm.elements) {
  if (el.type !== 'way' || !el.tags || !el.nodes || el.nodes.length < 2) continue;

  // --- ROADS ---
  if (el.tags.highway) {
    const hw = el.tags.highway;
    const pts = el.nodes.map((id) => nodeMap.get(id)).filter(Boolean);
    if (pts.length < 2) continue;
    // Skip ways entirely outside our district bbox
    const inBounds = pts.some(([x, z]) => x >= MIN_X && x <= MAX_X && z >= MIN_Z && z <= MAX_Z);
    if (!inBounds) continue;

    const oneway = el.tags.oneway === 'yes' || el.tags.junction === 'roundabout';
    if (hw === 'motorway' || hw === 'trunk' || hw === 'primary') {
      addRoad(roadPriB, 'mat_road_primary', pts, oneway ? 10.5 : 14.0, 0.024);
    } else if (hw === 'secondary') {
      addRoad(roadPriB, 'mat_road_primary', pts, oneway ? 9.0 : 12.0, 0.020);
    } else if (hw === 'tertiary') {
      addRoad(roadTerB, 'mat_road_tertiary', pts, oneway ? 7.5 : 9.5, 0.015);
    } else if (hw === 'residential' || hw === 'unclassified') {
      addRoad(roadLocB, 'mat_road_local', pts, 6.5, 0.010);
    } else {
      addRoad(roadLocB, 'mat_road_local', pts, 4.8, 0.008);
    }
    roadCount++;
    continue;
  }

  // --- BUILDINGS (simple extruded cubes/prisms, zero details) ---
  if (el.tags.building) {
    const rawPts = el.nodes.map((id) => nodeMap.get(id)).filter(Boolean);
    const poly = cleanPoly(rawPts);
    if (poly.length < 3) continue;

    // Centroid bounds check
    let cx = 0, cz = 0;
    for (const [x, z] of poly) { cx += x; cz += z; }
    cx /= poly.length;
    cz /= poly.length;
    if (cx < MIN_X || cx > MAX_X || cz < MIN_Z || cz > MAX_Z) continue;

    const area = Math.abs(signedArea2D(poly));
    if (area < 12) continue; // skip tiny OSM sheds/noise

    // Realistic cube heights from OSM tags when present, else clean Ville Nouvelle scale
    let h = 0;
    const rawH = parseFloat(el.tags.height);
    const rawLvl = parseFloat(el.tags['building:levels']);
    const r = hashId(el.id);
    if (Number.isFinite(rawH) && rawH > 2 && rawH < 80) {
      h = rawH;
    } else if (Number.isFinite(rawLvl) && rawLvl >= 1 && rawLvl <= 20) {
      h = rawLvl * 3.4;
    } else if (area > 2200) {
      h = 15 + r * 7; // Large commercial complexes (e.g. Borj Fez, Gare de Fes)
    } else if (area > 600) {
      h = 12 + r * 6; // Ville Nouvelle mid-rise apartment blocks
    } else {
      h = 8 + r * 7;  // Standard urban cubes
    }

    // Ensure CCW winding in (x, z) so signedArea > 0
    const ordered = signedArea2D(poly) > 0 ? poly : [...poly].reverse();
    const matName = r < 0.34 ? 'mat_bldg_a' : r < 0.67 ? 'mat_bldg_b' : 'mat_bldg_c';

    // Vertical wall quads (outward normal computed per edge)
    const n = ordered.length;
    for (let i = 0; i < n; i++) {
      const a = ordered[i];
      const b = ordered[(i + 1) % n];
      const edx = b[0] - a[0];
      const edz = b[1] - a[1];
      const elen = Math.hypot(edx, edz);
      if (elen < 0.1) continue;
      // For CCW in (x, z), outward normal points to the RIGHT of edge (a->b) = (-edz, 0, edx)
      // Actually verify: standard math CCW in (x,y) has outward (+dy, -dx), so in (x,z) check via midpoint->center
      const mx = (a[0] + b[0]) * 0.5;
      const mz = (a[1] + b[1]) * 0.5;
      let nx = -edz / elen;
      let nz = edx / elen;
      // Flip normal away from centroid if needed (for non-convex edges, standard right-hand rule holds since signedArea2D > 0)
      if (nx * (mx - cx) + nz * (mz - cz) < 0 && poly.length === 4) {
        nx = -nx;
        nz = -nz;
      }
      bldgB.quad(
        matName,
        [a[0], 0, a[1]],
        [b[0], 0, b[1]],
        [b[0], h, b[1]],
        [a[0], h, a[1]],
        [nx, 0, nz],
      );
    }

    // Flat roof triangles
    const tris = earClip(ordered);
    for (const [i0, i1, i2] of tris) {
      bldgB.tri(
        matName,
        [ordered[i0][0], h, ordered[i0][1]],
        [ordered[i1][0], h, ordered[i1][1]],
        [ordered[i2][0], h, ordered[i2][1]],
        [0, 1, 0],
      );
    }

    // Save compact rounded polygon for exact runtime collision
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    const ptsRounded = ordered.map(([x, z]) => {
      const rx = Math.round(x * 10) / 10;
      const rz = Math.round(z * 10) / 10;
      if (rx < minX) minX = rx;
      if (rz < minZ) minZ = rz;
      if (rx > maxX) maxX = rx;
      if (rz > maxZ) maxZ = rz;
      return [rx, rz];
    });
    collisionPolys.push({ b: [minX, minZ, maxX, maxZ], p: ptsRounded });
    bldgCount++;
  }
}

// ---------------------------------------------------------------------------
// Find guaranteed clear spawn point closest to Place Florence (0, 0)
// ---------------------------------------------------------------------------
function distToPoly(x, z, poly) {
  let minD = Infinity;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1];
    const xj = poly[j][0], zj = poly[j][1];
    if (((zi > z) !== (zj > z)) && (x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi)) {
      inside = !inside;
    }
    const dx = xj - xi, dz = zj - zi;
    const l2 = dx * dx + dz * dz;
    const t = l2 > 1e-6 ? Math.max(0, Math.min(1, ((x - xi) * dx + (z - zi) * dz) / l2)) : 0;
    const d = Math.hypot(x - (xi + t * dx), z - (zi + t * dz));
    if (d < minD) minD = d;
  }
  return inside ? -minD : minD;
}

let spawnX = 0;
let spawnZ = 0;
for (let r = 0; r <= 40; r += 2) {
  let found = false;
  const steps = r === 0 ? 1 : 12;
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const tx = Math.cos(a) * r;
    const tz = Math.sin(a) * r;
    let clear = true;
    for (const c of collisionPolys) {
      if (tx < c.b[0] - 4 || tx > c.b[2] + 4 || tz < c.b[1] - 4 || tz > c.b[3] + 4) continue;
      if (distToPoly(tx, tz, c.p) < 3.0) { clear = false; break; }
    }
    if (clear) {
      spawnX = Math.round(tx * 10) / 10;
      spawnZ = Math.round(tz * 10) / 10;
      found = true;
      break;
    }
  }
  if (found) break;
}

// ---------------------------------------------------------------------------
// Export glTF 2.0 binary (.glb)
// ---------------------------------------------------------------------------
const builders = [groundB, roadLocB, roadTerB, roadPriB, bldgB];
const binChunks = [];
let binOffset = 0;

const appendBuffer = (typed) => {
  const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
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
  if (b.prims.size === 0) continue;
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
      if (vx < minX) minX = vx;
      if (vy < minY) minY = vy;
      if (vz < minZ) minZ = vz;
      if (vx > maxX) maxX = vx;
      if (vy > maxY) maxY = vy;
      if (vz > maxZ) maxZ = vz;
    }

    const posBV = bufferViews.push({ buffer: 0, ...appendBuffer(posArr), target: 34962 }) - 1;
    const posAcc = accessors.push({
      bufferView: posBV, componentType: 5126, count: vertCount, type: 'VEC3',
      min: [minX, minY, minZ], max: [maxX, maxY, maxZ],
    }) - 1;

    const norBV = bufferViews.push({ buffer: 0, ...appendBuffer(norArr), target: 34962 }) - 1;
    const norAcc = accessors.push({
      bufferView: norBV, componentType: 5126, count: vertCount, type: 'VEC3',
    }) - 1;

    const uvBV = bufferViews.push({ buffer: 0, ...appendBuffer(uvArr), target: 34962 }) - 1;
    const uvAcc = accessors.push({
      bufferView: uvBV, componentType: 5126, count: vertCount, type: 'VEC2',
    }) - 1;

    const indBV = bufferViews.push({ buffer: 0, ...appendBuffer(indArr), target: 34963 }) - 1;
    const indAcc = accessors.push({
      bufferView: indBV, componentType: useU16 ? 5123 : 5125, count: indArr.length, type: 'SCALAR',
    }) - 1;

    primitives.push({
      attributes: { POSITION: posAcc, NORMAL: norAcc, TEXCOORD_0: uvAcc },
      indices: indAcc,
      material: p.matIdx,
    });
    totalTris += indArr.length / 3;
    totalVerts += vertCount;
  }

  const meshIdx = meshes.push({ name: b.name, primitives }) - 1;
  nodes.push({ name: b.name, mesh: meshIdx });
}

const gltf = {
  asset: { version: '2.0', generator: 'SandAndSignal Real OSM Downtown Fes Blockout' },
  scene: 0,
  scenes: [{ name: 'Downtown_Fes_Ville_Nouvelle_OSM', nodes: nodes.map((_, i) => i) }],
  nodes,
  meshes,
  materials: MATERIALS.map((m) => ({
    name: m.name,
    pbrMetallicRoughness: {
      baseColorFactor: m.color,
      metallicFactor: m.metallic,
      roughnessFactor: m.roughness,
    },
  })),
  accessors,
  bufferViews,
  buffers: [{ byteLength: binOffset }],
};

let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
const jPad = (4 - (jsonBuf.length % 4)) % 4;
if (jPad > 0) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jPad, 0x20)]);
const binBuf = Buffer.concat(binChunks.map((u) => Buffer.from(u.buffer, u.byteOffset, u.byteLength)));
const totalLen = 12 + 8 + jsonBuf.length + 8 + binBuf.length;

const header = Buffer.alloc(12);
header.writeUInt32LE(0x46546c67, 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(totalLen, 8);

const jHdr = Buffer.alloc(8);
jHdr.writeUInt32LE(jsonBuf.length, 0);
jHdr.writeUInt32LE(0x4e4f534a, 4);

const bHdr = Buffer.alloc(8);
bHdr.writeUInt32LE(binBuf.length, 0);
bHdr.writeUInt32LE(0x004e4942, 4);

const glbOut = path.resolve(process.cwd(), 'src/assets/downtown_fes.glb');
fs.mkdirSync(path.dirname(glbOut), { recursive: true });
fs.writeFileSync(glbOut, Buffer.concat([header, jHdr, jsonBuf, bHdr, binBuf]));

// Export compact real collision polygon file for src/game/engine.ts
const tsOut = path.resolve(process.cwd(), 'src/game/fesBuildings.ts');
const tsContent =
  `// Auto-generated by scripts/generate-downtown-fes.mjs from real OpenStreetMap data.\n` +
  `// Origin (0, 0) = Place Florence (34.04211, -4.99994). +X East, -Z North.\n` +
  `export interface FesBuildingPoly {\n  b: [number, number, number, number]; // [minX, minZ, maxX, maxZ]\n  p: [number, number][];               // 2D polygon vertices [x, z]\n}\n\n` +
  `export const FES_SPAWN: [number, number] = [${spawnX}, ${spawnZ}];\n` +
  `export const FES_BOUNDS = { minX: ${MIN_X}, maxX: ${MAX_X}, minZ: ${MIN_Z}, maxZ: ${MAX_Z} };\n` +
  `export const FES_BUILDING_POLYS: FesBuildingPoly[] = ${JSON.stringify(collisionPolys)};\n`;
fs.writeFileSync(tsOut, tsContent, 'utf8');

console.log(
  `Generated real OSM Downtown Fes blockout:\n` +
  `  GLB: ${glbOut} (${(totalLen / 1024).toFixed(1)} KB)\n` +
  `  Roads: ${roadCount}  Buildings: ${bldgCount}\n` +
  `  Meshes: ${nodes.length}  Vertices: ${totalVerts}  Triangles: ${totalTris}\n` +
  `  Spawn (Place Florence clear point): [${spawnX}, ${spawnZ}]\n` +
  `  Collision polygons: ${tsOut} (${(tsContent.length / 1024).toFixed(1)} KB)`,
);
