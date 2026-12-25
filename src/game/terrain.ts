/**
 * Analytical desert heightfield for the Moroccan Southern Wall (Berm).
 * Realistic hamada / rocky desert basin with shallow dry wadi channels,
 * flanking mesa escarpments, and a sharp bulldozer-pushed earthen berm wall.
 */

export const BERM_Z = 0;
export const BERM_HEIGHT = 4.9;
export const PLAY_HALF_WIDTH = 148;
export const MIN_DRONE_Z = -18;
export const MAX_DRONE_Z = 225;

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Multi-octave desert relief: flat gravel plains + gentle wind-blown dune ridges */
function duneWave(x: number, z: number): number {
  const w1 = Math.sin(x * 0.017 + z * 0.012) * 2.1;
  const w2 = Math.cos(x * 0.01 - z * 0.02 + 1.4) * 1.65;
  const w3 = Math.sin((x * 0.044 + z * 0.032) * 0.9) * 0.65;
  const w4 = Math.cos(x * 0.082 - z * 0.071) * 0.28;
  // Dry shallow wadi depression curving diagonally across the southern approach
  const wadiCenter = Math.sin(z * 0.016) * 24 - 8;
  const wadiDist = Math.abs(x - wadiCenter);
  const wadiDip = (1 - smoothstep(4, 22, wadiDist)) * -1.05 * smoothstep(26, 70, z);
  return w1 + w2 + w3 + w4 + wadiDip;
}

/** Height of natural desert basin including distant flat-topped sandstone mesas */
export function naturalDesertHeight(x: number, z: number): number {
  const northFlat = 1 - smoothstep(-24, -70, z);
  const approachCorridor = 1 - smoothstep(20, 105, Math.abs(x)) * 0.52;
  const baseDunes = duneWave(x, z);

  // Subtle rocky escarpments & distant desert ridges framing the basin naturally
  const flankFactor = smoothstep(118, 285, Math.abs(x));
  const farSouthFactor = smoothstep(235, 365, z);
  const farNorthFactor = smoothstep(-95, -245, z);

  const mesaNoise =
    Math.sin(x * 0.013 + z * 0.009) * 0.5 +
    Math.cos(x * 0.024 - z * 0.016) * 0.35 +
    0.5;
  // Flat-topped mesa terrace clamp
  const mesaShelf = Math.min(1, Math.max(0, mesaNoise * 1.35)) * 18;

  const southMask = smoothstep(22, 86, z);
  const ridges =
    mesaShelf * flankFactor +
    (Math.min(1, Math.max(0, Math.cos(x * 0.014) * 0.7 + 0.5)) * 15) * farSouthFactor +
    (Math.sin(x * 0.011 + 0.9) * 5 + 8) * farNorthFactor;

  const corridorDamp = 0.36 + 0.64 * (1 - approachCorridor * 0.45);
  return baseDunes * southMask * corridorDamp + (1 - northFlat) * 0.35 + ridges * 0.68;
}

/** Complete terrain height including the multi-tiered sand berm along Z = 0 */
export function groundHeightAt(x: number, z: number): number {
  const natural = naturalDesertHeight(x, z);

  const absZ = Math.abs(z - BERM_Z);
  // Steeper armored front face + slightly gentler north interior slope
  const slopeSpan = z >= BERM_Z ? 14.5 : 17.5;
  const bermProfile = 1 - smoothstep(4.8, slopeSpan, absZ);
  // Anti-tank shallow trench ditch just outside the berm (Z ~ 16..24)
  const ditchDip =
    -1.05 *
    Math.exp(-Math.pow((z - 19.5) / 3.4, 2)) *
    smoothstep(8, 22, Math.abs(x));

  const bunkerFlat = 1 - smoothstep(11, 24, Math.abs(x));
  const bermRipple =
    (Math.sin(x * 0.09) * 0.32 + Math.cos(x * 0.24) * 0.16) * (1 - bunkerFlat);

  // Clean cleared sightline right in front of the central bunker observation slit
  const embrasureDip =
    bunkerFlat * (1 - smoothstep(0, 12, z)) * smoothstep(-6, 4, z) * 0.82;

  return natural + (BERM_HEIGHT + bermRipple) * bermProfile + ditchDip - embrasureDip;
}

export function groundNormalAt(
  x: number,
  z: number,
  out: [number, number, number],
  eps = 0.8
): [number, number, number] {
  const hL = groundHeightAt(x - eps, z);
  const hR = groundHeightAt(x + eps, z);
  const hD = groundHeightAt(x, z - eps);
  const hU = groundHeightAt(x, z + eps);
  const nx = hL - hR;
  const ny = 2 * eps;
  const nz = hD - hU;
  const len = Math.hypot(nx, ny, nz) || 1;
  out[0] = nx / len;
  out[1] = ny / len;
  out[2] = nz / len;
  return out;
}
