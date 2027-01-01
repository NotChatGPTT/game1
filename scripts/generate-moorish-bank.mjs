// Generates a clean, human-scale greybox glTF 2.0 binary (.glb) of the Moorish Bank:
//   - Roof  (Y = +8.0m): skylight atrium opening, parapet, NE stairhouse hatch, HVAC blocks
//   - F1    (Y = +4.0m): windowed West & East offices + large mezzanine overlooking teller hall
//   - GF    (Y =  0.0m): double-height teller lobby, side offices, glass-windowed security room
//   - B1    (Y = -4.0m): small vault, server room, 3 safe offices, electrical/alarm alcove
//   - B2    (Y = -8.0m): main vault mantrap, reinforced main vault, staging pillars & flank corridor
//
// Also emits src/game/bankLayout.ts with exact slabs, stairs, colliders, and zone labels
// so the Three.js explorer supports exact multi-floor walking + stair climbing + ghost mode.

import fs from 'fs';
import path from 'path';

// ---------------------------------------------------------------------------
// Minimal glTF 2.0 builder (shared geometry helpers, true linear PBR colors)
// ---------------------------------------------------------------------------
const srgbToLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const hexToLinRgba = (hex, a = 1) => [
  srgbToLin(((hex >> 16) & 255) / 255),
  srgbToLin(((hex >> 8) & 255) / 255),
  srgbToLin((hex & 255) / 255),
  a,
];

const MATERIALS = {
  ext_shell:      { name: 'Bank_Ext_Limestone', color: 0xa69b8b, rough: 0.92, metal: 0.02 },
  int_wall:       { name: 'Bank_Int_Plaster',   color: 0xbdb7ac, rough: 0.94, metal: 0.0 },
  floor_stone:    { name: 'Bank_Floor_Stone',   color: 0x7e7a72, rough: 0.82, metal: 0.04 },
  floor_base:     { name: 'Bank_Floor_Concrete',color: 0x52555a, rough: 0.94, metal: 0.02 },
  vault_steel:    { name: 'Bank_Vault_Steel',   color: 0x2f353c, rough: 0.42, metal: 0.72 },
  accent_wood:    { name: 'Bank_Wood_Cedar',    color: 0x5d4433, rough: 0.78, metal: 0.04 },
  server_rack:    { name: 'Bank_Server_Rack',   color: 0x20252a, rough: 0.55, metal: 0.45 },
  safe_metal:     { name: 'Bank_Safe_Metal',    color: 0x6f624c, rough: 0.46, metal: 0.62 },
  stair_conc:     { name: 'Bank_Stair_Concrete',color: 0x6b6760, rough: 0.90, metal: 0.02 },
  window_frame:   { name: 'Bank_Window_Frame',  color: 0x2a2c2f, rough: 0.50, metal: 0.55 },
  glass:          { name: 'Bank_Glass_Tinted',  color: 0x637b88, rough: 0.14, metal: 0.10, alpha: 0.28, doubleSided: true },
  roof_tarmac:    { name: 'Bank_Roof_Tarmac',   color: 0x4b4e52, rough: 0.95, metal: 0.02 },
  street:         { name: 'Bank_Street_Asphalt',color: 0x34373b, rough: 0.96, metal: 0.02 },
  sidewalk:       { name: 'Bank_Sidewalk',      color: 0x8e887f, rough: 0.92, metal: 0.02 },
  bullion:        { name: 'Bank_Vault_Gold',    color: 0xc29b42, rough: 0.34, metal: 0.85 },
  alarm_panel:    { name: 'Bank_Alarm_Red',     color: 0x8f342c, rough: 0.52, metal: 0.25 },
  security_led:   { name: 'Bank_Console_Blue',  color: 0x3a647a, rough: 0.40, metal: 0.20 },
};

const matKeys = Object.keys(MATERIALS);
const buckets = {};
for (const k of matKeys) {
  buckets[k] = { pos: [], norm: [], idx: [] };
}

// Metadata emitted to bankLayout.ts
const colliders = [];   // { minX, maxX, minY, maxY, minZ, maxZ, kind }
const floors = [];      // { minX, maxX, minZ, maxZ, y, name }
const stairs = [];      // { minX, maxX, minZ, maxZ, zStart, yStart, zEnd, yEnd, name }
const landmarks = [];   // { name, floor, pos: [x,y,z] }

function pushQuad(b, p0, p1, p2, p3, n) {
  const base = b.pos.length / 3;
  b.pos.push(...p0, ...p1, ...p2, ...p3);
  b.norm.push(...n, ...n, ...n, ...n);
  b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

function addBoxMesh(matKey, minX, minY, minZ, maxX, maxY, maxZ) {
  if (maxX <= minX || maxY <= minY || maxZ <= minZ) return;
  const b = buckets[matKey];
  // +X
  pushQuad(b, [maxX,minY,maxZ],[maxX,minY,minZ],[maxX,maxY,minZ],[maxX,maxY,maxZ], [1,0,0]);
  // -X
  pushQuad(b, [minX,minY,minZ],[minX,minY,maxZ],[minX,maxY,maxZ],[minX,maxY,minZ], [-1,0,0]);
  // +Y
  pushQuad(b, [minX,maxY,maxZ],[maxX,maxY,maxZ],[maxX,maxY,minZ],[minX,maxY,minZ], [0,1,0]);
  // -Y
  pushQuad(b, [minX,minY,minZ],[maxX,minY,minZ],[maxX,minY,maxZ],[minX,minY,maxZ], [0,-1,0]);
  // +Z
  pushQuad(b, [minX,minY,maxZ],[maxX,minY,maxZ],[maxX,maxY,maxZ],[minX,maxY,maxZ], [0,0,1]);
  // -Z
  pushQuad(b, [maxX,minY,minZ],[minX,minY,minZ],[minX,maxY,minZ],[maxX,maxY,minZ], [0,0,-1]);
}

function solidBox(matKey, minX, minY, minZ, maxX, maxY, maxZ, collide = true, kind = 'wall') {
  addBoxMesh(matKey, minX, minY, minZ, maxX, maxY, maxZ);
  if (collide) {
    colliders.push({ minX, maxX, minY, maxY, minZ, maxZ, kind });
  }
}

function addSlab(matKey, minX, minZ, maxX, maxZ, topY, thickness = 0.2, name = '') {
  addBoxMesh(matKey, minX, topY - thickness, minZ, maxX, topY, maxZ);
  floors.push({ minX, maxX, minZ, maxZ, y: topY, name });
}

// Helper for walls running along X (constant Z center, thickness t) with optional doorways/windows
// openings: Array<{ from: x0, to: x1, sill?: y0, head?: y1 }>
function wallX(matKey, x0, x1, zCenter, t, yBot, yTop, openings = [], kind = 'wall') {
  const z0 = zCenter - t / 2;
  const z1 = zCenter + t / 2;
  const sorted = [...openings].sort((a, b) => a.from - b.from);
  let cursor = x0;
  for (const op of sorted) {
    const a = Math.max(cursor, op.from);
    const b = Math.min(x1, op.to);
    if (a > cursor) solidBox(matKey, cursor, yBot, z0, a, yTop, z1, true, kind);
    const sill = op.sill ?? yBot;
    const head = op.head ?? yTop;
    if (sill > yBot + 0.01) solidBox(matKey, a, yBot, z0, b, sill, z1, true, kind);
    if (head < yTop - 0.01) solidBox(matKey, a, head, z0, b, yTop, z1, false, kind); // lintel doesn't block player feet
    if (op.glass) {
      addBoxMesh('glass', a, sill, zCenter - 0.03, b, head, zCenter + 0.03);
      addBoxMesh('window_frame', a, sill, zCenter - 0.06, b, sill + 0.08, zCenter + 0.06);
      addBoxMesh('window_frame', a, head - 0.08, zCenter - 0.06, b, head, zCenter + 0.06);
      addBoxMesh('window_frame', a, sill, zCenter - 0.06, a + 0.08, head, zCenter + 0.06);
      addBoxMesh('window_frame', b - 0.08, sill, zCenter - 0.06, b, head, zCenter + 0.06);
      if (op.solidGlass) {
        colliders.push({ minX: a, maxX: b, minY: sill, maxY: head, minZ: z0, maxZ: z1, kind: 'glass' });
      }
    }
    cursor = b;
  }
  if (cursor < x1) solidBox(matKey, cursor, yBot, z0, x1, yTop, z1, true, kind);
}

// Helper for walls running along Z (constant X center, thickness t) with optional doorways/windows
function wallZ(matKey, z0, z1, xCenter, t, yBot, yTop, openings = [], kind = 'wall') {
  const x0 = xCenter - t / 2;
  const x1 = xCenter + t / 2;
  const sorted = [...openings].sort((a, b) => a.from - b.from);
  let cursor = z0;
  for (const op of sorted) {
    const a = Math.max(cursor, op.from);
    const b = Math.min(z1, op.to);
    if (a > cursor) solidBox(matKey, x0, yBot, cursor, x1, yTop, a, true, kind);
    const sill = op.sill ?? yBot;
    const head = op.head ?? yTop;
    if (sill > yBot + 0.01) solidBox(matKey, x0, yBot, a, x1, sill, b, true, kind);
    if (head < yTop - 0.01) solidBox(matKey, x0, head, a, x1, yTop, b, false, kind);
    if (op.glass) {
      addBoxMesh('glass', xCenter - 0.03, sill, a, xCenter + 0.03, head, b);
      addBoxMesh('window_frame', xCenter - 0.06, sill, a, xCenter + 0.06, sill + 0.08, b);
      addBoxMesh('window_frame', xCenter - 0.06, head - 0.08, a, xCenter + 0.06, head, b);
      addBoxMesh('window_frame', xCenter - 0.06, sill, a, xCenter + 0.06, head, a + 0.08);
      addBoxMesh('window_frame', xCenter - 0.06, sill, b - 0.08, xCenter + 0.06, head, b);
      if (op.solidGlass) {
        colliders.push({ minX: x0, maxX: x1, minY: sill, maxY: head, minZ: a, maxZ: b, kind: 'glass' });
      }
    }
    cursor = b;
  }
  if (cursor < z1) solidBox(matKey, x0, yBot, cursor, x1, yTop, z1, true, kind);
}

// Stepped visual staircase along Z (smooth continuous slope in bankLayout.ts)
function addStairZ(minX, maxX, zStart, yStart, zEnd, yEnd, steps, name) {
  const dz = (zEnd - zStart) / steps;
  const dy = (yEnd - yStart) / steps;
  const minYBase = Math.min(yStart, yEnd) - 0.25;
  for (let i = 0; i < steps; i++) {
    const za = zStart + dz * i;
    const zb = zStart + dz * (i + 1);
    const topY = yStart + dy * (i + 1);
    addBoxMesh(
      'stair_conc',
      minX,
      Math.max(minYBase, topY - 0.45),
      Math.min(za, zb),
      maxX,
      topY,
      Math.max(za, zb)
    );
  }
  // Low stringer/side cheeks (non-blocking at landing height)
  stairs.push({
    minX,
    maxX,
    minZ: Math.min(zStart, zEnd),
    maxZ: Math.max(zStart, zEnd),
    zStart,
    yStart,
    zEnd,
    yEnd,
    name,
  });
}

// ---------------------------------------------------------------------------
// ARCHITECTURAL CONSTANTS (36m × 28m Moorish Bank, 5 levels)
// ---------------------------------------------------------------------------
const W = 18.0; // X ∈ [-18, +18]
const D = 14.0; // Z ∈ [-14, +14]
const T_EXT = 0.45;
const T_INT = 0.28;
const T_VAULT = 0.65;
const H = 4.0; // Floor-to-floor height (clear height ~3.8m)

const Y_B2 = -8.0;
const Y_B1 = -4.0;
const Y_GF = 0.0;
const Y_F1 = 4.0;
const Y_RF = 8.0;

// ===========================================================================
// EXTERIOR STREET & SIDEWALK (around GF Y = 0.0)
// ===========================================================================
addSlab('street', -34, -26, 34, 30, -0.18, 0.2, 'Street');
addSlab('sidewalk', -22, -18, 22, 18.5, -0.02, 0.2, 'Sidewalk');
// Subtle street curb columns / bollards framing front entrance
for (const bx of [-5.5, -3.6, 3.6, 5.5]) {
  solidBox('ext_shell', bx - 0.16, 0, 15.6, bx + 0.16, 0.85, 15.92, true, 'cover');
}
// Front entrance canopy
addBoxMesh('window_frame', -4.6, 3.6, 14.2, 4.6, 3.9, 16.4);

// ===========================================================================
// LEVEL 1: LOWER BASEMENT B2 (Y = -8.0 .. -4.0) — MAIN VAULT
// ===========================================================================
addSlab('floor_base', -W, -D, W, D, Y_B2, 0.3, 'B2 · Main Vault');

// Perimeter retaining walls
wallX('floor_base', -W, W, -D, T_EXT, Y_B2, Y_B1);
wallX('floor_base', -W, W,  D, T_EXT, Y_B2, Y_B1);
wallZ('floor_base', -D, D, -W, T_EXT, Y_B2, Y_B1);
wallZ('floor_base', -D, D,  W, T_EXT, Y_B2, Y_B1);

// Reinforced Main Vault Chamber (X ∈ [-8.5, +8.5], Z ∈ [-12.5, +0.5])
wallX('vault_steel', -8.5, 8.5, -12.5, T_VAULT, Y_B2, Y_B1 - 0.2);
wallZ('vault_steel', -12.5, 0.5, -8.5, T_VAULT, Y_B2, Y_B1 - 0.2);
wallZ('vault_steel', -12.5, 0.5,  8.5, T_VAULT, Y_B2, Y_B1 - 0.2);
// Front vault wall with wide circular-door portal (X ∈ [-2.2, +2.2])
wallX('vault_steel', -8.5, 8.5, 0.5, T_VAULT, Y_B2, Y_B1 - 0.2, [
  { from: -2.2, to: 2.2, sill: Y_B2, head: Y_B2 + 2.9 },
]);
// Heavy vault door frame accents
addBoxMesh('window_frame', -2.4, Y_B2, 0.1, -2.15, Y_B2 + 3.0, 0.92);
addBoxMesh('window_frame',  2.15, Y_B2, 0.1,  2.4, Y_B2 + 3.0, 0.92);
// Vault door swung open to the side (East)
solidBox('vault_steel', 2.4, Y_B2 + 0.05, 0.85, 2.75, Y_B2 + 2.75, 3.45, true, 'cover');

// Vault interior: deposit racks along sides + center bullion table
for (const sideX of [-7.5, 7.0]) {
  for (const rz of [-10.5, -7.2, -3.9]) {
    solidBox('safe_metal', sideX, Y_B2, rz, sideX + 0.75, Y_B2 + 2.35, rz + 2.5, true, 'cover');
  }
}
solidBox('vault_steel', -2.2, Y_B2, -8.2, 2.2, Y_B2 + 0.95, -5.8, true, 'cover');
addBoxMesh('bullion', -1.8, Y_B2 + 0.95, -7.8, -0.2, Y_B2 + 1.4, -6.2);
addBoxMesh('bullion',  0.2, Y_B2 + 0.95, -7.8,  1.8, Y_B2 + 1.35, -6.2);

// Mantrap / Vault staging pillars (great loud-breach cover for Tariq!)
for (const px of [-10.5, -4.5, 4.5, 10.5]) {
  solidBox('floor_base', px - 0.55, Y_B2, 6.2, px + 0.55, Y_B1 - 0.2, 7.3, true, 'wall');
}
// Vault control booth counter (East flank)
solidBox('vault_steel', 11.2, Y_B2, -1.5, 15.8, Y_B2 + 1.05, -0.7, true, 'cover');
addBoxMesh('security_led', 12.2, Y_B2 + 1.05, -1.3, 14.8, Y_B2 + 1.65, -1.1);

// Stairwell enclosure wall separating NW B2↔B1 stair slightly on east
wallZ('floor_base', -13.5, -3.5, -13.2, T_INT, Y_B2, Y_B1 - 0.2, [
  { from: -13.5, to: -10.0, sill: Y_B2, head: Y_B2 + 2.6 }, // passage near north wall
]);
// B2↔B1 Stair (West core: X ∈ [-17.4, -13.6], Z=-13.2 at B1 (-4.0) going down? Wait: B2 at south Z=-2.8, rising north to B1 at Z=-12.8!)
// Wait: let's have Z = -2.8 at Y_B2 (-8.0) rising North to Z = -12.8 at Y_B1 (-4.0)!
// Landing at B2 is south (Z=-2.8..+13.5 open!), landing at B1 is north (Z=-13.5..-12.8? Too narrow!).
// Better: Z = -12.2 at Y_B2 (-8.0) rising South to Z = -2.2 at Y_B1 (-4.0)!
//   -> At B1 (Y=-4.0), exit at Z=-2.2 right into B1 CENTRAL CORRIDOR (Z ∈ [-2.2, +2.0])!
//   -> At B2 (Y=-8.0), exit at Z=-12.2? Wait north gap is only 1.8m; make Z=-11.2 at Y_B2 rising South to Z=-1.2 at Y_B1!
//      Let's check: run = 10.0m, B2 north landing = 2.8m (Z ∈ [-14, -11.2]), B1 exit = Z=-1.2 straight into B1 corridor (Z ∈ [-1.2, +2.5])! PERFECT!
addStairZ(-17.4, -13.6, -11.2, Y_B2, -1.2, Y_B1, 16, 'B2 ↔ B1 Vault Stair');

landmarks.push(
  { name: 'Main Vault', floor: 'B2', pos: [0, Y_B2, -6.5] },
  { name: 'Vault Staging Hall', floor: 'B2', pos: [0, Y_B2, 9.5] }
);

// ===========================================================================
// LEVEL 2: UPPER BASEMENT B1 (Y = -4.0 .. 0.0) — SMALL VAULT, SERVERS, SAFE OFFICES
// ===========================================================================
// Slab with cutout for NW stair (X ∈ [-17.6, -13.4], Z ∈ [-11.2, -1.2])
addSlab('floor_base', -W, -D, -13.4, -11.2, Y_B1, 0.2, 'B1');
addSlab('floor_base', -W, -1.2, -13.4, D, Y_B1, 0.2, 'B1');
addSlab('floor_base', -13.4, -D, W, D, Y_B1, 0.2, 'B1');

// Perimeter retaining walls
wallX('floor_base', -W, W, -D, T_EXT, Y_B1, Y_GF);
wallX('floor_base', -W, W,  D, T_EXT, Y_B1, Y_GF);
wallZ('floor_base', -D, D, -W, T_EXT, Y_B1, Y_GF);
wallZ('floor_base', -D, D,  W, T_EXT, Y_B1, Y_GF);

// Central B1 Corridor lies between Z = -1.2 and Z = +2.6
// North side (Z ∈ [-13.8, -1.2]):
//   - X ∈ [-17.6, -13.4]: B2↔B1 Stair shaft (open south at Z=-1.2)
//   - X ∈ [-13.4, -1.5]:  SMALL VAULT
//   - X ∈ [-1.5, +13.4]:  SERVER ROOM
//   - X ∈ [+13.4, +17.6]: B1↔GF Staff Stair shaft (land at Z=-11.2, go up South to Z=-1.2 at GF!)

// Small Vault (X ∈ [-13.4, -1.5], Z ∈ [-13.8, -1.2])
wallZ('vault_steel', -13.8, -1.2, -13.4, T_VAULT, Y_B1, Y_GF - 0.2);
wallZ('vault_steel', -13.8, -1.2, -1.5, T_VAULT, Y_B1, Y_GF - 0.2);
wallX('vault_steel', -13.4, -1.5, -1.2, T_VAULT, Y_B1, Y_GF - 0.2, [
  { from: -8.6, to: -6.2, sill: Y_B1, head: Y_B1 + 2.6 },
]);
// Small vault deposit boxes
solidBox('safe_metal', -12.6, Y_B1, -13.0, -9.8, Y_B1 + 2.1, -12.0, true, 'cover');
solidBox('safe_metal', -5.2, Y_B1, -13.0, -2.3, Y_B1 + 2.1, -12.0, true, 'cover');
solidBox('vault_steel', -8.8, Y_B1, -9.0, -6.0, Y_B1 + 0.9, -7.2, true, 'cover');

// Server Room (X ∈ [-1.5, +13.4], Z ∈ [-13.8, -1.2])
wallX('int_wall', -1.5, 13.4, -1.2, T_INT, Y_B1, Y_GF - 0.2, [
  { from: 4.5, to: 7.0, sill: Y_B1, head: Y_B1 + 2.5 },
]);
wallZ('int_wall', -13.8, -1.2, 13.4, T_INT, Y_B1, Y_GF - 0.2, [
  { from: -13.8, to: -10.8, sill: Y_B1, head: Y_B1 + 2.5 }, // passage directly from NE stair landing
]);
// Server rack rows (stealth cover aisles!)
for (const rz of [-11.5, -8.2, -4.9]) {
  solidBox('server_rack', 0.4, Y_B1, rz, 4.4, Y_B1 + 2.25, rz + 0.85, true, 'cover');
  solidBox('server_rack', 6.8, Y_B1, rz, 11.2, Y_B1 + 2.25, rz + 0.85, true, 'cover');
  addBoxMesh('security_led', 0.6, Y_B1 + 1.5, rz + 0.85, 1.2, Y_B1 + 1.58, rz + 0.89);
  addBoxMesh('security_led', 7.0, Y_B1 + 1.5, rz + 0.85, 7.6, Y_B1 + 1.58, rz + 0.89);
}

// South side of B1 (Z ∈ [+2.6, +13.8]):
//   - Electrical / Alarm Cable Room (X ∈ [-17.6, -12.0])
//   - 3 Safe Offices: [-12, -3.5], [-3.5, +5.0], [+5.0, +13.5]
//   - Storage / Gear Alcove (X ∈ [+13.5, +17.6])
wallX('int_wall', -17.6, -12.0, 2.6, T_INT, Y_B1, Y_GF - 0.2, [
  { from: -16.0, to: -13.8, sill: Y_B1, head: Y_B1 + 2.5 },
]);
wallX('int_wall', -12.0, -3.5, 2.6, T_INT, Y_B1, Y_GF - 0.2, [
  { from: -9.0, to: -6.8, sill: Y_B1, head: Y_B1 + 2.5 },
]);
wallX('int_wall', -3.5, 5.0, 2.6, T_INT, Y_B1, Y_GF - 0.2, [
  { from: -0.4, to: 1.8, sill: Y_B1, head: Y_B1 + 2.5 },
]);
wallX('int_wall', 5.0, 13.5, 2.6, T_INT, Y_B1, Y_GF - 0.2, [
  { from: 8.2, to: 10.4, sill: Y_B1, head: Y_B1 + 2.5 },
]);
wallX('int_wall', 13.5, 17.6, 2.6, T_INT, Y_B1, Y_GF - 0.2, [
  { from: 14.5, to: 16.5, sill: Y_B1, head: Y_B1 + 2.5 },
]);
for (const dx of [-12.0, -3.5, 5.0, 13.5]) {
  wallZ('int_wall', 2.6, 13.8, dx, T_INT, Y_B1, Y_GF - 0.2);
}
// Alarm cable panel inside electrical room
solidBox('server_rack', -16.8, Y_B1, 11.4, -14.2, Y_B1 + 2.2, 12.6, true, 'cover');
addBoxMesh('alarm_panel', -16.0, Y_B1 + 1.2, 11.34, -15.0, Y_B1 + 1.9, 11.4);

// Desks & Safes inside all 3 B1 Safe Offices
for (const ox of [-7.75, 0.75, 9.25]) {
  solidBox('accent_wood', ox - 1.3, Y_B1, 6.2, ox + 1.3, Y_B1 + 0.78, 7.1, true, 'cover');
  solidBox('safe_metal', ox - 0.65, Y_B1, 11.8, ox + 0.65, Y_B1 + 1.55, 13.1, true, 'cover');
}

// B1 ↔ GF Staff Stair (NE core: X ∈ [13.6, 17.4], Z=-11.2 at Y_B1 rising South to Z=-1.2 at Y_GF!)
addStairZ(13.6, 17.4, -11.2, Y_B1, -1.2, Y_GF, 16, 'B1 ↔ GF Staff Stair');

landmarks.push(
  { name: 'Small Vault', floor: 'B1', pos: [-7.4, Y_B1, -7.5] },
  { name: 'Server Room', floor: 'B1', pos: [5.7, Y_B1, -7.5] },
  { name: 'Safe Offices', floor: 'B1', pos: [0.75, Y_B1, 5.0] }
);

// ===========================================================================
// LEVEL 3: GROUND FLOOR GF (Y = 0.0 .. +4.0, DOUBLE-HEIGHT LOBBY UP TO +8.0!)
// ===========================================================================
// Slab with cutout for NE B1↔GF stair (X ∈ [13.4, 17.6], Z ∈ [-11.2, -1.2])
addSlab('floor_stone', -W, -D, 13.4, D, Y_GF, 0.2, 'GF');
addSlab('floor_stone', 13.4, -D, W, -11.2, Y_GF, 0.2, 'GF');
addSlab('floor_stone', 13.4, -1.2, W, D, Y_GF, 0.2, 'GF');

// Exterior walls with grand entrance, side service door, and windows
// South (front street entrance + wide lobby windows)
wallX('ext_shell', -W, W, D, T_EXT, Y_GF, Y_F1, [
  { from: -15.6, to: -12.0, sill: 1.0, head: 3.1, glass: true, solidGlass: true },
  { from: -9.0,  to: -5.2,  sill: 1.0, head: 3.1, glass: true, solidGlass: true },
  { from: -3.2,  to:  3.2,  sill: 0.0, head: 3.3 }, // Grand main entrance (open!)
  { from:  5.2,  to:  9.0,  sill: 1.0, head: 3.1, glass: true, solidGlass: true },
  { from: 12.0,  to: 15.6,  sill: 1.0, head: 3.1, glass: true, solidGlass: true },
]);
// North (rear alley service wall)
wallX('ext_shell', -W, W, -D, T_EXT, Y_GF, Y_F1, [
  { from: -15.5, to: -13.3, sill: 0.0, head: 2.5 }, // Rear alley stealth door
  { from: -5.0,  to:  5.0,  sill: 1.4, head: 3.0, glass: true, solidGlass: true }, // High back windows
]);
// West (side alley wall with office windows + service door)
wallZ('ext_shell', -D, D, -W, T_EXT, Y_GF, Y_F1, [
  { from: -9.2, to: -7.0, sill: 0.0, head: 2.5 }, // West stealth side door
  { from: -2.0, to:  1.4, sill: 1.0, head: 3.0, glass: true, solidGlass: true },
  { from:  3.2, to:  6.4, sill: 1.0, head: 3.0, glass: true, solidGlass: true },
  { from:  8.4, to: 11.6, sill: 1.0, head: 3.0, glass: true, solidGlass: true },
]);
// East (side wall with security/office windows)
wallZ('ext_shell', -D, D, W, T_EXT, Y_GF, Y_F1, [
  { from:  0.0, to:  3.4, sill: 1.1, head: 3.0, glass: true, solidGlass: true },
  { from:  8.0, to: 11.6, sill: 1.0, head: 3.0, glass: true, solidGlass: true },
]);

// Teller counter row in public hall (Z = -2.4, X ∈ [-8.5, +8.5], with walk-through gate at East X=+8.5..+10.0)
solidBox('accent_wood', -8.5, Y_GF, -2.9, 8.2, Y_GF + 1.12, -2.0, true, 'cover');
// Counter desk tops & teller divider glass panes (open gaps in between for sightlines)
for (let tx = -7.2; tx <= 7.2; tx += 3.6) {
  addBoxMesh('glass', tx - 1.35, Y_GF + 1.12, -2.45, tx + 1.35, Y_GF + 2.05, -2.4);
  addBoxMesh('window_frame', tx - 1.38, Y_GF + 1.12, -2.48, tx - 1.30, Y_GF + 2.08, -2.36);
  addBoxMesh('window_frame', tx + 1.30, Y_GF + 1.12, -2.48, tx + 1.38, Y_GF + 2.08, -2.36);
  addBoxMesh('security_led', tx - 0.35, Y_GF + 1.12, -2.75, tx + 0.35, Y_GF + 1.5, -2.65);
}
// Marble structural lobby pillars (great FPS cover for loud routes!)
for (const px of [-5.2, 5.2]) {
  for (const pz of [2.5, 8.0]) {
    solidBox('ext_shell', px - 0.45, Y_GF, pz - 0.45, px + 0.45, Y_F1 - 0.2, pz + 0.45, true, 'wall');
  }
}

// West Wing Small Offices (X ∈ [-17.6, -10.2], Z ∈ [-3.2, +13.6]) — 3 offices
wallZ('int_wall', -3.2, 13.6, -10.2, T_INT, Y_GF, Y_F1 - 0.2, [
  { from: -1.6, to: 0.6, sill: 0, head: 2.5 },
  { from:  3.6, to: 5.8, sill: 0, head: 2.5 },
  { from:  9.0, to: 11.2, sill: 0, head: 2.5 },
]);
wallX('int_wall', -17.6, -10.2, -3.2, T_INT, Y_GF, Y_F1 - 0.2);
wallX('int_wall', -17.6, -10.2,  2.2, T_INT, Y_GF, Y_F1 - 0.2);
wallX('int_wall', -17.6, -10.2,  7.6, T_INT, Y_GF, Y_F1 - 0.2);
for (const oz of [-0.5, 4.9, 10.6]) {
  solidBox('accent_wood', -15.6, Y_GF, oz - 0.4, -13.0, Y_GF + 0.78, oz + 0.4, true, 'cover');
}

// East Wing: Security Room (Z ∈ [-3.2, +5.8]) + Small Office (Z ∈ [+5.8, +13.6])
wallZ('int_wall', -3.2, 13.6, 10.2, T_INT, Y_GF, Y_F1 - 0.2, [
  { from: -2.0, to: -0.2, sill: 0, head: 2.5 },          // Security room door
  { from:  0.8, to:  4.6, sill: 1.0, head: 2.6, glass: true, solidGlass: true }, // Observation window overlooking lobby!
  { from:  8.6, to: 10.8, sill: 0, head: 2.5 },          // East office door
]);
wallX('int_wall', 10.2, 17.6, -3.2, T_INT, Y_GF, Y_F1 - 0.2, [
  { from: 12.0, to: 15.6, sill: 0, head: 2.5 }, // Quick staff passage to NE basement stair
]);
wallX('int_wall', 10.2, 17.6,  5.8, T_INT, Y_GF, Y_F1 - 0.2);
// Security room console wall & monitors
solidBox('vault_steel', 11.4, Y_GF, 1.0, 15.8, Y_GF + 0.9, 1.9, true, 'cover');
addBoxMesh('security_led', 12.0, Y_GF + 0.92, 1.25, 13.4, Y_GF + 1.65, 1.35);
addBoxMesh('security_led', 13.8, Y_GF + 0.92, 1.25, 15.2, Y_GF + 1.65, 1.35);
// East small office desk
solidBox('accent_wood', 12.8, Y_GF, 9.6, 15.6, Y_GF + 0.78, 10.5, true, 'cover');

// Public Lobby Staircase rising to 1st Floor Mezzanine (West edge of lobby, clear of center entrance)
// Starts at Z = +1.5 (Y_GF = 0.0), rises South to Z = +11.5 (Y_F1 = 4.0)? Wait:
// Let's check front wall at Z=+14.0 -> 2.5m landing at south mezzanine! Completely clear & gorgeous!
addStairZ(-9.8, -6.8, 1.5, Y_GF, 11.5, Y_F1, 16, 'GF ↔ F1 Lobby Stair');

landmarks.push(
  { name: 'Main Lobby & Tellers', floor: 'GF', pos: [0, Y_GF, 5.5] },
  { name: 'Security Room', floor: 'GF', pos: [13.5, Y_GF, 2.5] },
  { name: 'Ground Offices', floor: 'GF', pos: [-13.5, Y_GF, 5.0] }
);

// ===========================================================================
// LEVEL 4: FIRST FLOOR F1 (Y = +4.0 .. +8.0) — WINDOWED OFFICES & OVERLOOK MEZZANINE
// ===========================================================================
// Huge Central Atrium Void overlooking Ground Floor tellers & lobby:
//   Void X ∈ [-6.8, +6.8], Z ∈ [-3.0, +9.0]
//   Also leave stair opening for GF↔F1 stair (X ∈ [-9.8, -6.8], Z ∈ [+1.5, +11.5])
//   AND leave stair opening for F1↔Roof stair (X ∈ [+13.4, +17.6], Z ∈ [-11.4, -1.2])
// Build F1 slab cleanly in non-overlapping strips:
addSlab('floor_stone', -W, -D, 13.4, -3.0, Y_F1, 0.2, 'F1 Overlook North');       // North overlook walkway & NW offices
addSlab('floor_stone', 13.4, -D, W, -11.2, Y_F1, 0.2, 'F1 NE Landing');           // Behind NE stair
addSlab('floor_stone', -W, -3.0, -9.8, D, Y_F1, 0.2, 'F1 West Offices');          // West offices + balcony edge
addSlab('floor_stone', -9.8, -3.0, -6.8, 1.5, Y_F1, 0.2, 'F1 West Mezz');         // North of lobby stair
addSlab('floor_stone', -9.8, 11.5, -6.8, D, Y_F1, 0.2, 'F1 SW Landing');          // Top landing of lobby stair!
addSlab('floor_stone', -6.8, 9.0, 6.8, D, Y_F1, 0.2, 'F1 South Balcony');         // South front overlook gallery
addSlab('floor_stone', 6.8, -3.0, W, -1.2, Y_F1, 0.2, 'F1 East North');           // Next to NE stair exit
addSlab('floor_stone', 6.8, -1.2, W, D, Y_F1, 0.2, 'F1 East Offices');            // East offices & overlook balcony

// Mezzanine glass railings around the central atrium void (low waist-high walls so you see straight down!)
const RAIL_H = 1.05;
wallX('ext_shell', -6.8, 6.8, -3.0, 0.16, Y_F1, Y_F1 + RAIL_H, [], 'railing');
addBoxMesh('glass', -6.8, Y_F1 + 0.2, -3.04, 6.8, Y_F1 + RAIL_H, -2.96);
wallX('ext_shell', -6.8, 6.8,  9.0, 0.16, Y_F1, Y_F1 + RAIL_H, [], 'railing');
addBoxMesh('glass', -6.8, Y_F1 + 0.2, 8.96, 6.8, Y_F1 + RAIL_H, 9.04);
wallZ('ext_shell', -3.0, 9.0,  6.8, 0.16, Y_F1, Y_F1 + RAIL_H, [], 'railing');
addBoxMesh('glass', 6.76, Y_F1 + 0.2, -3.0, 6.84, Y_F1 + RAIL_H, 9.0);
// West side of void: rail along North segment (-3.0..1.5) where there is floor, and leave stair opening clear
wallZ('ext_shell', -3.0, 1.5, -6.8, 0.16, Y_F1, Y_F1 + RAIL_H, [], 'railing');
addBoxMesh('glass', -6.84, Y_F1 + 0.2, -3.0, -6.76, Y_F1 + RAIL_H, 1.5);
// Safety rail at top of GF↔F1 stair (on East edge X=-6.8 from Z=1.5 to 9.0 to prevent falling off stair)
wallZ('ext_shell', 1.5, 9.0, -6.8, 0.14, Y_F1, Y_F1 + RAIL_H, [], 'railing');

// F1 Exterior walls WITH WINDOWS ON ALL SIDES (every office has windows!)
wallX('ext_shell', -W, W, D, T_EXT, Y_F1, Y_RF, [
  { from: -15.8, to: -12.2, sill: Y_F1 + 1.0, head: Y_F1 + 3.0, glass: true, solidGlass: true },
  { from: -9.0,  to: -5.4,  sill: Y_F1 + 1.0, head: Y_F1 + 3.0, glass: true, solidGlass: true },
  { from: -3.4,  to:  3.4,  sill: Y_F1 + 1.0, head: Y_F1 + 3.1, glass: true, solidGlass: true },
  { from:  5.4,  to:  9.0,  sill: Y_F1 + 1.0, head: Y_F1 + 3.0, glass: true, solidGlass: true },
  { from: 12.2,  to: 15.8,  sill: Y_F1 + 1.0, head: Y_F1 + 3.0, glass: true, solidGlass: true },
]);
wallX('ext_shell', -W, W, -D, T_EXT, Y_F1, Y_RF, [
  { from: -15.8, to: -12.2, sill: Y_F1 + 1.0, head: Y_F1 + 3.0, glass: true, solidGlass: true },
  { from: -8.6,  to: -4.2,  sill: Y_F1 + 1.0, head: Y_F1 + 3.0, glass: true, solidGlass: true },
  { from: -2.0,  to:  2.0,  sill: Y_F1 + 1.0, head: Y_F1 + 3.0, glass: true, solidGlass: true },
  { from:  4.2,  to:  8.6,  sill: Y_F1 + 1.0, head: Y_F1 + 3.0, glass: true, solidGlass: true },
]);
wallZ('ext_shell', -D, D, -W, T_EXT, Y_F1, Y_RF, [
  { from: -11.4, to: -7.8, sill: Y_F1 + 1.0, head: Y_F1 + 3.0, glass: true, solidGlass: true },
  { from: -4.8,  to: -1.4, sill: Y_F1 + 1.0, head: Y_F1 + 3.0, glass: true, solidGlass: true },
  { from:  1.4,  to:  4.8, sill: Y_F1 + 1.0, head: Y_F1 + 3.0, glass: true, solidGlass: true },
  { from:  7.8,  to: 11.4, sill: Y_F1 + 1.0, head: Y_F1 + 3.0, glass: true, solidGlass: true },
]);
wallZ('ext_shell', -D, D, W, T_EXT, Y_F1, Y_RF, [
  { from:  1.0, to:  4.6, sill: Y_F1 + 1.0, head: Y_F1 + 3.0, glass: true, solidGlass: true },
  { from:  7.8, to: 11.4, sill: Y_F1 + 1.0, head: Y_F1 + 3.0, glass: true, solidGlass: true },
]);

// F1 West Offices (3 windowed offices: [-13.6, -5.8], [-5.8, +2.6], [+2.6, +13.6] at X ∈ [-17.6, -10.4])
wallZ('int_wall', -13.6, 13.6, -10.4, T_INT, Y_F1, Y_RF - 0.2, [
  { from: -10.6, to: -8.6, sill: Y_F1, head: Y_F1 + 2.5 },
  { from: -2.2,  to: -0.2, sill: Y_F1, head: Y_F1 + 2.5 },
  { from:  6.4,  to:  8.4, sill: Y_F1, head: Y_F1 + 2.5 },
]);
wallX('int_wall', -17.6, -10.4, -5.8, T_INT, Y_F1, Y_RF - 0.2);
wallX('int_wall', -17.6, -10.4,  2.6, T_INT, Y_F1, Y_RF - 0.2);
for (const oz of [-9.6, -1.6, 8.2]) {
  solidBox('accent_wood', -15.6, Y_F1, oz - 0.45, -12.8, Y_F1 + 0.78, oz + 0.45, true, 'cover');
}

// F1 East Offices (2 windowed executive offices + Director's Office at South-East corner, X ∈ [10.4, 17.6], Z ∈ [-1.2, +13.6])
wallZ('int_wall', -1.2, 13.6, 10.4, T_INT, Y_F1, Y_RF - 0.2, [
  { from: 1.2, to: 3.4, sill: Y_F1, head: Y_F1 + 2.5 },
  { from: 8.6, to: 10.8, sill: Y_F1, head: Y_F1 + 2.5 },
]);
wallX('int_wall', 10.4, 17.6, -1.2, T_INT, Y_F1, Y_RF - 0.2, [
  { from: 13.6, to: 17.2, sill: Y_F1, head: Y_F1 + 2.8 }, // Straight unobstructed entry to roof stair
]);
wallX('int_wall', 10.4, 17.6, 5.8, T_INT, Y_F1, Y_RF - 0.2);
solidBox('accent_wood', 12.8, Y_F1, 2.2, 15.6, Y_F1 + 0.78, 3.1, true, 'cover');
// Director's desk + small personal safe
solidBox('accent_wood', 12.6, Y_F1, 9.6, 15.8, Y_F1 + 0.8, 10.6, true, 'cover');
solidBox('safe_metal', 16.0, Y_F1, 11.8, 17.2, Y_F1 + 1.45, 13.0, true, 'cover');

// F1 ↔ Roof Stair (NE core: X ∈ [13.6, 17.4], Z=-1.2 at Y_F1 rising North to Z=-11.2 at Y_RF!)
addStairZ(13.6, 17.4, -1.2, Y_F1, -11.2, Y_RF, 16, 'F1 ↔ Roof Stair');

landmarks.push(
  { name: 'Atrium Overlook', floor: 'F1', pos: [0, Y_F1, -6.5] },
  { name: 'Director Office', floor: 'F1', pos: [14.0, Y_F1, 8.2] },
  { name: 'West Offices', floor: 'F1', pos: [-14.0, Y_F1, -1.5] }
);

// ===========================================================================
// LEVEL 5: ROOF (Y = +8.0) — SKYLIGHT, PARAPET, STAIRHOUSE HATCH & HVAC
// ===========================================================================
// Cutouts:
//   - Atrium skylight (X ∈ [-5.8, +5.8], Z ∈ [-1.5, +7.5])
//   - NE stairhouse opening (X ∈ [13.4, 17.6], Z ∈ [-11.4, -1.2])
addSlab('roof_tarmac', -W, -D, -5.8, D, Y_RF, 0.22, 'Roof West');
addSlab('roof_tarmac', -5.8, -D, 5.8, -1.5, Y_RF, 0.22, 'Roof North');
addSlab('roof_tarmac', -5.8, 7.5, 5.8, D, Y_RF, 0.22, 'Roof South');
addSlab('roof_tarmac', 5.8, -D, 13.4, D, Y_RF, 0.22, 'Roof East');
addSlab('roof_tarmac', 13.4, -D, W, -11.2, Y_RF, 0.22, 'Roof NE');
addSlab('roof_tarmac', 13.4, -1.2, W, D, Y_RF, 0.22, 'Roof SE');

// Roof perimeter parapet (1.1m tall)
wallX('ext_shell', -W, W, -D, 0.45, Y_RF, Y_RF + 1.15);
wallX('ext_shell', -W, W,  D, 0.45, Y_RF, Y_RF + 1.15);
wallZ('ext_shell', -D, D, -W, 0.45, Y_RF, Y_RF + 1.15);
wallZ('ext_shell', -D, D,  W, 0.45, Y_RF, Y_RF + 1.15);

// Central skylight curb + translucent glass frame (so you can peer down into the lobby!)
wallX('window_frame', -5.8, 5.8, -1.5, 0.22, Y_RF, Y_RF + 0.55);
wallX('window_frame', -5.8, 5.8,  7.5, 0.22, Y_RF, Y_RF + 0.55);
wallZ('window_frame', -1.5, 7.5, -5.8, 0.22, Y_RF, Y_RF + 0.55);
wallZ('window_frame', -1.5, 7.5,  5.8, 0.22, Y_RF, Y_RF + 0.55);
addBoxMesh('glass', -5.8, Y_RF + 0.50, -1.5, 5.8, Y_RF + 0.56, 7.5);
// Skylight roof ribs
for (const rx of [-2.9, 0.0, 2.9]) {
  addBoxMesh('window_frame', rx - 0.08, Y_RF + 0.50, -1.5, rx + 0.08, Y_RF + 0.62, 7.5);
}

// NE Roof Stairhouse / Stealth Entry Hatch
wallZ('ext_shell', -13.8, -1.0, 13.3, 0.3, Y_RF, Y_RF + 2.8);
wallZ('ext_shell', -13.8, -1.0, 17.8, 0.3, Y_RF, Y_RF + 2.8);
wallX('ext_shell', 13.3, 17.8, -1.0, 0.3, Y_RF, Y_RF + 2.8);
wallX('ext_shell', 13.3, 17.8, -13.8, 0.3, Y_RF, Y_RF + 2.8, [
  { from: 14.3, to: 16.5, sill: Y_RF, head: Y_RF + 2.3 }, // Roof access door (open for testing)
]);
addBoxMesh('roof_tarmac', 13.2, Y_RF + 2.8, -13.9, 17.9, Y_RF + 3.05, -0.9);

// HVAC rooftop cover cubes
solidBox('window_frame', -14.2, Y_RF, -9.8, -10.8, Y_RF + 1.55, -7.2, true, 'cover');
solidBox('window_frame', -14.2, Y_RF,  3.2, -10.4, Y_RF + 1.45,  5.8, true, 'cover');
solidBox('window_frame',  7.8,  Y_RF,  6.2, 10.6,  Y_RF + 1.40,  9.2, true, 'cover');

landmarks.push({ name: 'Roof & Skylight', floor: 'ROOF', pos: [0, Y_RF, -5.0] });

// ---------------------------------------------------------------------------
// Pack into valid glTF 2.0 binary (.glb)
// ---------------------------------------------------------------------------
const bufferChunks = [];
const bufferViews = [];
const accessors = [];
const meshes = [];
const nodes = [];
const materials = [];
let byteOffset = 0;

function appendBuffer(typedArray, target) {
  const buf = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
  const pad = (4 - (buf.length % 4)) % 4;
  bufferChunks.push(buf);
  if (pad) bufferChunks.push(Buffer.alloc(pad));
  const bvIdx = bufferViews.length;
  bufferViews.push({
    buffer: 0,
    byteOffset,
    byteLength: buf.length,
    ...(target ? { target } : {}),
  });
  byteOffset += buf.length + pad;
  return bvIdx;
}

for (const key of matKeys) {
  const m = MATERIALS[key];
  const matDef = {
    name: m.name,
    pbrMetallicRoughness: {
      baseColorFactor: hexToLinRgba(m.color, m.alpha ?? 1),
      roughnessFactor: m.rough,
      metallicFactor: m.metal,
    },
    ...(m.alpha !== undefined ? { alphaMode: 'BLEND' } : {}),
    ...(m.doubleSided ? { doubleSided: true } : {}),
  };
  const matIdx = materials.length;
  materials.push(matDef);

  const b = buckets[key];
  if (b.idx.length === 0) continue;

  const posArr = new Float32Array(b.pos);
  const normArr = new Float32Array(b.norm);
  const idxArr = new Uint32Array(b.idx);

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < posArr.length; i += 3) {
    if (posArr[i] < minX) minX = posArr[i];
    if (posArr[i] > maxX) maxX = posArr[i];
    if (posArr[i + 1] < minY) minY = posArr[i + 1];
    if (posArr[i + 1] > maxY) maxY = posArr[i + 1];
    if (posArr[i + 2] < minZ) minZ = posArr[i + 2];
    if (posArr[i + 2] > maxZ) maxZ = posArr[i + 2];
  }

  const posBv = appendBuffer(posArr, 34962);
  const normBv = appendBuffer(normArr, 34962);
  const idxBv = appendBuffer(idxArr, 34963);

  const posAcc = accessors.length;
  accessors.push({
    bufferView: posBv,
    componentType: 5126,
    count: posArr.length / 3,
    type: 'VEC3',
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
  });
  const normAcc = accessors.length;
  accessors.push({
    bufferView: normBv,
    componentType: 5126,
    count: normArr.length / 3,
    type: 'VEC3',
  });
  const idxAcc = accessors.length;
  accessors.push({
    bufferView: idxBv,
    componentType: 5125,
    count: idxArr.length,
    type: 'SCALAR',
  });

  const meshIdx = meshes.length;
  meshes.push({
    name: m.name,
    primitives: [
      {
        attributes: { POSITION: posAcc, NORMAL: normAcc },
        indices: idxAcc,
        material: matIdx,
      },
    ],
  });
  nodes.push({ name: m.name, mesh: meshIdx });
}

const binBuf = Buffer.concat(bufferChunks);
const jsonObj = {
  asset: { version: '2.0', generator: 'Sand & Signal Moorish Bank Blockout' },
  scene: 0,
  scenes: [{ name: 'MoorishBank', nodes: nodes.map((_, i) => i) }],
  nodes,
  meshes,
  materials,
  accessors,
  bufferViews,
  buffers: [{ byteLength: binBuf.length }],
};

let jsonBuf = Buffer.from(JSON.stringify(jsonObj), 'utf8');
const jPad = (4 - (jsonBuf.length % 4)) % 4;
if (jPad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jPad, 0x20)]);

const totalLen = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
const header = Buffer.alloc(12);
header.writeUInt32LE(0x46546c67, 0); // glTF
header.writeUInt32LE(2, 4);
header.writeUInt32LE(totalLen, 8);

const jHdr = Buffer.alloc(8);
jHdr.writeUInt32LE(jsonBuf.length, 0);
jHdr.writeUInt32LE(0x4e4f534a, 4); // JSON

const bHdr = Buffer.alloc(8);
bHdr.writeUInt32LE(binBuf.length, 0);
bHdr.writeUInt32LE(0x004e4942, 4); // BIN

const glb = Buffer.concat([header, jHdr, jsonBuf, bHdr, binBuf]);
const outGlb = path.resolve('src/assets/moorish_bank.glb');
fs.writeFileSync(outGlb, glb);

// Emit exact collision/floor/stair metadata to src/game/bankLayout.ts
const r2 = (n) => Math.round(n * 100) / 100;
const layoutTs = `// Auto-generated by scripts/generate-moorish-bank.mjs — do not edit by hand.
export interface BankCollider {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  kind: 'wall' | 'cover' | 'railing' | 'glass';
}

export interface BankFloorSlab {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  y: number;
  name: string;
}

export interface BankStairRamp {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  zStart: number;
  yStart: number;
  zEnd: number;
  yEnd: number;
  name: string;
}

export const BANK_SPAWN: [number, number, number] = [0, 0, 17.5]; // Outside front south entrance facing North (-Z)

export const BANK_BOUNDS = {
  minX: -32,
  maxX: 32,
  minZ: -24,
  maxZ: 28,
};

export const BANK_FLOOR_SLABS: BankFloorSlab[] = ${JSON.stringify(
  floors.map((f) => ({
    minX: r2(f.minX),
    maxX: r2(f.maxX),
    minZ: r2(f.minZ),
    maxZ: r2(f.maxZ),
    y: r2(f.y),
    name: f.name,
  })),
  null,
  2
)};

export const BANK_STAIRS: BankStairRamp[] = ${JSON.stringify(
  stairs.map((s) => ({
    minX: r2(s.minX),
    maxX: r2(s.maxX),
    minZ: r2(s.minZ),
    maxZ: r2(s.maxZ),
    zStart: r2(s.zStart),
    yStart: r2(s.yStart),
    zEnd: r2(s.zEnd),
    yEnd: r2(s.yEnd),
    name: s.name,
  })),
  null,
  2
)};

export const BANK_COLLIDERS: BankCollider[] = ${JSON.stringify(
  colliders.map((c) => ({
    minX: r2(c.minX),
    maxX: r2(c.maxX),
    minY: r2(c.minY),
    maxY: r2(c.maxY),
    minZ: r2(c.minZ),
    maxZ: r2(c.maxZ),
    kind: c.kind,
  })),
  null,
  2
)};

export const BANK_LANDMARKS = ${JSON.stringify(landmarks, null, 2)} as const;
`;
fs.writeFileSync(path.resolve('src/game/bankLayout.ts'), layoutTs);

const totalTris = matKeys.reduce((s, k) => s + buckets[k].idx.length / 3, 0);
console.log(`Generated src/assets/moorish_bank.glb: ${(glb.length / 1024).toFixed(1)} KB, ${nodes.length} meshes, ${totalTris} tris`);
console.log(`Generated src/game/bankLayout.ts: ${floors.length} slabs, ${stairs.length} stair ramps, ${colliders.length} colliders`);
