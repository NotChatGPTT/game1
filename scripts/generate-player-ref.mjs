import fs from 'node:fs';
import path from 'node:path';

/**
 * Generates src/assets/player_reference.obj — exact real-scale Wavefront OBJ
 * representing the in-game player model for height/doorway/cover calibration in Blender.
 *
 * Units: 1 unit = 1 meter, Y-up (Blender OBJ importer auto-converts Y-up -> Z-up).
 * Origin (0, 0, 0) = bottom center of the player's feet.
 * Place at floor height inside the Command/Server Room (e.g. Y=2.49 in glTF / Z=2.49 in Blender).
 *
 * Key measurements matching src/game/engine.ts:
 *   - Standing body height:   1.78 m
 *   - Standing camera eye:    1.66 m
 *   - ADS top-peek eye:       1.72 m
 *   - Crouching top-of-head:  1.16 m
 *   - Crouching camera eye:   1.02 m
 *   - Collision radius:       0.32 m (diameter 0.64 m)
 *   - Recommended low cover:  1.10 - 1.25 m (crouch hides, ADS top-peek sees over)
 *   - Recommended doorways:   >= 2.00 m wide, >= 2.15 m tall
 */

const lines = [
  '# Sand & Signal - Player Reference Model (1 unit = 1 meter, Y-up, feet at Y=0)',
  '# Standing height: 1.78m | Eye standing: 1.66m | Eye ADS peek: 1.72m',
  '# Crouch crown:    1.16m | Eye crouch:   1.02m | Collision radius: 0.32m (dia 0.64m)',
  '# Forward direction: -Z (nose arrow points forward)',
  '',
];

let vOffset = 1;

function addObject(name) {
  lines.push(`o ${name}`);
}

function addBox(cx, y0, cz, sx, sy, sz) {
  const hx = sx * 0.5;
  const hz = sz * 0.5;
  const verts = [
    [cx - hx, y0,      cz - hz],
    [cx + hx, y0,      cz - hz],
    [cx + hx, y0,      cz + hz],
    [cx - hx, y0,      cz + hz],
    [cx - hx, y0 + sy, cz - hz],
    [cx + hx, y0 + sy, cz - hz],
    [cx + hx, y0 + sy, cz + hz],
    [cx - hx, y0 + sy, cz + hz],
  ];
  for (const [x, y, z] of verts) {
    lines.push(`v ${x.toFixed(4)} ${y.toFixed(4)} ${z.toFixed(4)}`);
  }
  const b = vOffset;
  vOffset += 8;
  // Quads (CCW outward)
  lines.push(`f ${b + 4} ${b + 7} ${b + 6} ${b + 5}`); // +Y top
  lines.push(`f ${b + 0} ${b + 1} ${b + 2} ${b + 3}`); // -Y bottom
  lines.push(`f ${b + 3} ${b + 2} ${b + 6} ${b + 7}`); // +Z back
  lines.push(`f ${b + 1} ${b + 0} ${b + 4} ${b + 5}`); // -Z front
  lines.push(`f ${b + 2} ${b + 1} ${b + 5} ${b + 6}`); // +X right
  lines.push(`f ${b + 0} ${b + 3} ${b + 7} ${b + 4}`); // -X left
}

function addRingBand(radius, y0, height, segs = 20, thickness = 0.015) {
  const rIn = radius - thickness;
  const rOut = radius;
  const y1 = y0 + height;
  const start = vOffset;
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    lines.push(`v ${(ca * rOut).toFixed(4)} ${y0.toFixed(4)} ${(sa * rOut).toFixed(4)}`);
    lines.push(`v ${(ca * rOut).toFixed(4)} ${y1.toFixed(4)} ${(sa * rOut).toFixed(4)}`);
    lines.push(`v ${(ca * rIn).toFixed(4)} ${y0.toFixed(4)} ${(sa * rIn).toFixed(4)}`);
    lines.push(`v ${(ca * rIn).toFixed(4)} ${y1.toFixed(4)} ${(sa * rIn).toFixed(4)}`);
  }
  vOffset += segs * 4;
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs;
    const o0 = start + i * 4;
    const o1 = start + j * 4;
    lines.push(`f ${o0} ${o1} ${o1 + 1} ${o0 + 1}`);         // outer wall
    lines.push(`f ${o1 + 2} ${o0 + 2} ${o0 + 3} ${o1 + 3}`); // inner wall
    lines.push(`f ${o0 + 1} ${o1 + 1} ${o1 + 3} ${o0 + 3}`); // top rim
  }
}

// 1. Standing humanoid silhouette (1.78m tall, forward faces -Z)
addObject('Player_Body_Standing_1_78m');
// Left & right boots/legs (0.00 -> 0.88m)
addBox(-0.10, 0.0, 0.0, 0.14, 0.88, 0.19);
addBox(0.10,  0.0, 0.0, 0.14, 0.88, 0.19);
// Torso / chest rig (0.88 -> 1.48m, shoulder width ~0.46m)
addBox(0.0, 0.88, 0.0, 0.44, 0.60, 0.25);
// Arms (0.88 -> 1.44m)
addBox(-0.27, 0.88, 0.0, 0.11, 0.56, 0.13);
addBox(0.27,  0.88, 0.0, 0.11, 0.56, 0.13);
// Neck (1.48 -> 1.54m)
addBox(0.0, 1.48, 0.0, 0.12, 0.06, 0.12);
// Head / helmet (1.54 -> 1.78m)
addBox(0.0, 1.54, 0.0, 0.22, 0.24, 0.24);
// Forward-facing visor/nose indicator pointing -Z
addBox(0.0, 1.64, -0.15, 0.14, 0.04, 0.08);

// 2. Exact player collision cylinder reference (radius 0.32m, diameter 0.64m)
addObject('Player_Collision_Radius_0_32m');
addRingBand(0.32, 0.0, 0.05, 24, 0.02);
addRingBand(0.32, 1.73, 0.05, 24, 0.02);

// 3. Standing camera eye-level marker (Y = 1.66m) + forward sightline bar
addObject('Player_Eye_Standing_1_66m');
addBox(0.0, 1.655, -0.35, 0.46, 0.012, 0.46);

// 4. ADS top-peek eye-level marker (Y = 1.72m)
addObject('Player_Eye_ADS_Peek_1_72m');
addBox(0.0, 1.715, -0.52, 0.28, 0.012, 0.28);

// 5. Crouch camera eye-level marker (Y = 1.02m) + crown marker (Y = 1.16m)
addObject('Player_Eye_Crouch_1_02m');
addBox(0.0, 1.015, -0.35, 0.52, 0.012, 0.52);

addObject('Player_Crouch_Crown_1_16m');
addRingBand(0.30, 1.15, 0.02, 20, 0.02);

// 6. Crouched silhouette reference offset slightly aside? No, keep centered inside the rings
// so placing the single OBJ inside a doorway or behind cover verifies everything at once.

const outPath = path.resolve(process.cwd(), 'src/assets/player_reference.obj');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, lines.join('\n') + '\n', 'utf8');
console.log(`Generated ${outPath} (${(fs.statSync(outPath).size / 1024).toFixed(1)} KB, ${vOffset - 1} vertices)`);
