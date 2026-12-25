import * as THREE from 'three';

export interface ProceduralTextureSet {
  sandAlbedo: THREE.CanvasTexture;
  sandBump: THREE.CanvasTexture;
  sandRough: THREE.CanvasTexture;
  concreteAlbedo: THREE.CanvasTexture;
  concreteRough: THREE.CanvasTexture;
  hescoAlbedo: THREE.CanvasTexture;
  sandbagAlbedo: THREE.CanvasTexture;
  metalDustyAlbedo: THREE.CanvasTexture;
  tireTrackAlbedo: THREE.CanvasTexture;
  truckDust: THREE.CanvasTexture;
  monitorScreen: THREE.CanvasTexture;
  moroccoFlag: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  dispose: () => void;
}

function makeCanvas(
  w: number,
  h = w
): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Gritty North African Sahara hamada/reg & wind-swept sand texture set
 * (muted ochre-taupe mineral tones, pebbles, wind ripples, dry gravel scatter)
 */
function createSaharaTerrainTextures(maxAniso: number): {
  albedo: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
  rough: THREE.CanvasTexture;
} {
  const size = 512;
  const [cA, ctxA] = makeCanvas(size);
  const [cB, ctxB] = makeCanvas(size);
  const [cR, ctxR] = makeCanvas(size);

  // Muted realistic dry desert base (less saturated orange, more dusty stone-ochre)
  ctxA.fillStyle = '#b49a7c';
  ctxA.fillRect(0, 0, size, size);
  ctxB.fillStyle = '#808080';
  ctxB.fillRect(0, 0, size, size);
  ctxR.fillStyle = '#dedede';
  ctxR.fillRect(0, 0, size, size);

  const rand = seededRand(90210);

  // Broad patchy mineral variation (pale dust drifts vs darker stone reg)
  for (let i = 0; i < 42; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 40 + rand() * 110;
    const dark = rand() > 0.48;
    const grad = ctxA.createRadialGradient(x, y, 4, x, y, r);
    if (dark) {
      grad.addColorStop(0, 'rgba(118, 98, 76, 0.22)');
      grad.addColorStop(1, 'rgba(118, 98, 76, 0)');
    } else {
      grad.addColorStop(0, 'rgba(216, 194, 162, 0.24)');
      grad.addColorStop(1, 'rgba(216, 194, 162, 0)');
    }
    ctxA.fillStyle = grad;
    ctxA.fillRect(x - r, y - r, r * 2, r * 2);

    const gR = ctxR.createRadialGradient(x, y, 4, x, y, r);
    gR.addColorStop(0, dark ? 'rgba(235,235,235,0.3)' : 'rgba(195,195,195,0.28)');
    gR.addColorStop(1, 'rgba(220,220,220,0)');
    ctxR.fillStyle = gR;
    ctxR.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Wind-rippled sand ridges (organic slightly angled wave striations)
  for (let y = 0; y < size; y++) {
    const warp = Math.sin((y / size) * Math.PI * 2 * 3) * 0.5;
    const wave =
      Math.sin((y / size) * Math.PI * 2 * 18 + warp) * 0.5 +
      Math.sin((y / size) * Math.PI * 2 * 34 + 1.4) * 0.22;
    const delta = Math.round(wave * 10);
    ctxA.fillStyle =
      delta > 0
        ? `rgba(222, 200, 168, ${delta * 0.012})`
        : `rgba(88, 72, 54, ${-delta * 0.014})`;
    ctxA.fillRect(0, y, size, 1);

    const bVal = Math.max(0, Math.min(255, Math.round(128 + wave * 42)));
    ctxB.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
    ctxB.fillRect(0, y, size, 1);
  }

  // Fine basalt & limestone desert gravel pebbles
  for (let i = 0; i < 12000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 0.9 + rand() * 2.4;
    const h = 0.8 + rand() * 1.9;
    const pick = rand();
    if (pick < 0.35) {
      ctxA.fillStyle = 'rgba(72, 60, 48, 0.34)'; // dark volcanic pebble
      ctxB.fillStyle = 'rgba(215, 215, 215, 0.28)';
    } else if (pick < 0.65) {
      ctxA.fillStyle = 'rgba(138, 114, 86, 0.26)';
      ctxB.fillStyle = 'rgba(185, 185, 185, 0.22)';
    } else {
      ctxA.fillStyle = 'rgba(225, 206, 178, 0.22)';
      ctxB.fillStyle = 'rgba(165, 165, 165, 0.16)';
    }
    ctxA.fillRect(x, y, w, h);
    ctxB.fillRect(x, y, w, h);
  }

  // Larger occasional stone flecks
  for (let i = 0; i < 380; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 1.6 + rand() * 3.8;
    ctxA.fillStyle = rand() > 0.4 ? 'rgba(66,56,46,0.42)' : 'rgba(155,134,108,0.35)';
    ctxA.beginPath();
    ctxA.ellipse(x, y, r, r * 0.65, rand() * Math.PI, 0, Math.PI * 2);
    ctxA.fill();
    ctxB.fillStyle = 'rgba(235,235,235,0.45)';
    ctxB.beginPath();
    ctxB.ellipse(x, y, r, r * 0.65, 0, 0, Math.PI * 2);
    ctxB.fill();
  }

  const albedo = new THREE.CanvasTexture(cA);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = THREE.RepeatWrapping;
  albedo.wrapT = THREE.RepeatWrapping;
  albedo.repeat.set(34, 34);
  albedo.anisotropy = maxAniso;

  const bump = new THREE.CanvasTexture(cB);
  bump.colorSpace = THREE.NoColorSpace;
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(34, 34);
  bump.anisotropy = maxAniso;

  const rough = new THREE.CanvasTexture(cR);
  rough.colorSpace = THREE.NoColorSpace;
  rough.wrapS = THREE.RepeatWrapping;
  rough.wrapT = THREE.RepeatWrapping;
  rough.repeat.set(34, 34);
  rough.anisotropy = maxAniso;

  return { albedo, bump, rough };
}

function createConcreteTextures(maxAniso: number): {
  albedo: THREE.CanvasTexture;
  rough: THREE.CanvasTexture;
} {
  const size = 256;
  const [cA, ctxA] = makeCanvas(size);
  const [cR, ctxR] = makeCanvas(size);

  ctxA.fillStyle = '#857c70';
  ctxA.fillRect(0, 0, size, size);
  ctxR.fillStyle = '#d4d4d4';
  ctxR.fillRect(0, 0, size, size);

  const rand = seededRand(8831);

  // Subtle vertical weathering streaks & sandy base dust fade
  const dustGrad = ctxA.createLinearGradient(0, size * 0.45, 0, size);
  dustGrad.addColorStop(0, 'rgba(176, 150, 118, 0)');
  dustGrad.addColorStop(1, 'rgba(176, 150, 118, 0.34)');
  ctxA.fillStyle = dustGrad;
  ctxA.fillRect(0, 0, size, size);

  // Formwork panel joints
  ctxA.strokeStyle = 'rgba(42, 38, 33, 0.42)';
  ctxA.lineWidth = 2;
  for (let y = 0; y < size; y += 64) {
    ctxA.beginPath();
    ctxA.moveTo(0, y);
    ctxA.lineTo(size, y);
    ctxA.stroke();
  }
  for (let x = 0; x < size; x += 128) {
    ctxA.beginPath();
    ctxA.moveTo(x, 0);
    ctxA.lineTo(x, size);
    ctxA.stroke();
  }

  for (let i = 0; i < 3800; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.7 + rand() * 3.2;
    ctxA.fillStyle =
      rand() > 0.5 ? 'rgba(186, 162, 130, 0.14)' : 'rgba(54, 48, 42, 0.18)';
    ctxA.fillRect(x, y, r, r);

    const shade = 155 + Math.floor(rand() * 90);
    ctxR.fillStyle = `rgb(${shade},${shade},${shade})`;
    ctxR.fillRect(x, y, r + 1, r + 1);
  }

  // Tie-rod holes + subtle rust drips
  for (let y = 32; y < size; y += 64) {
    for (let x = 32; x < size; x += 64) {
      ctxA.fillStyle = 'rgba(34, 30, 26, 0.62)';
      ctxA.beginPath();
      ctxA.arc(x, y, 2.2, 0, Math.PI * 2);
      ctxA.fill();
      ctxA.fillStyle = 'rgba(92, 62, 42, 0.25)';
      ctxA.fillRect(x - 1, y + 2, 2, 10 + rand() * 14);
    }
  }

  const albedo = new THREE.CanvasTexture(cA);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = THREE.RepeatWrapping;
  albedo.wrapT = THREE.RepeatWrapping;
  albedo.anisotropy = maxAniso;

  const rough = new THREE.CanvasTexture(cR);
  rough.colorSpace = THREE.NoColorSpace;
  rough.wrapS = THREE.RepeatWrapping;
  rough.wrapT = THREE.RepeatWrapping;
  rough.anisotropy = maxAniso;

  return { albedo, rough };
}

/** HESCO bastion wire-mesh cage filled with sandy desert geotextile */
function createHescoTexture(maxAniso: number): THREE.CanvasTexture {
  const size = 256;
  const [c, ctx] = makeCanvas(size);
  ctx.fillStyle = '#ae9775';
  ctx.fillRect(0, 0, size, size);

  const rand = seededRand(4412);
  for (let i = 0; i < 2000; i++) {
    ctx.fillStyle =
      rand() > 0.5 ? 'rgba(92,76,54,0.12)' : 'rgba(222,202,170,0.12)';
    ctx.fillRect(rand() * size, rand() * size, 3, 2);
  }

  // Galvanized wire mesh grid
  ctx.strokeStyle = 'rgba(72, 74, 72, 0.58)';
  ctx.lineWidth = 2;
  for (let x = 0; x <= size; x += 24) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, size);
    ctx.stroke();
  }
  for (let y = 0; y <= size; y += 24) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }
  // Vertical coil seam
  ctx.strokeStyle = 'rgba(42, 44, 42, 0.72)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(size / 2, 0);
  ctx.lineTo(size / 2, size);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  return tex;
}

function createSandbagTexture(maxAniso: number): THREE.CanvasTexture {
  const size = 128;
  const [c, ctx] = makeCanvas(size);
  ctx.fillStyle = '#a8906e';
  ctx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y += 4) {
    ctx.fillStyle =
      y % 8 === 0 ? 'rgba(74, 58, 38, 0.18)' : 'rgba(222, 198, 162, 0.12)';
    ctx.fillRect(0, y, size, 2);
  }
  for (let x = 0; x < size; x += 4) {
    ctx.fillStyle =
      x % 8 === 0 ? 'rgba(66, 52, 34, 0.14)' : 'rgba(210, 186, 150, 0.08)';
    ctx.fillRect(x, 0, 2, size);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  return tex;
}

function createDustyMetalTexture(maxAniso: number): THREE.CanvasTexture {
  const size = 256;
  const [c, ctx] = makeCanvas(size);
  ctx.fillStyle = '#b4b0a8';
  ctx.fillRect(0, 0, size, size);

  const rand = seededRand(7123);
  // Lower dust coat & fine scratches
  const g = ctx.createLinearGradient(0, size * 0.35, 0, size);
  g.addColorStop(0, 'rgba(176, 146, 110, 0)');
  g.addColorStop(1, 'rgba(176, 146, 110, 0.42)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 650; i++) {
    ctx.fillStyle =
      rand() > 0.65 ? 'rgba(68, 52, 38, 0.2)' : 'rgba(235, 224, 206, 0.14)';
    ctx.fillRect(rand() * size, rand() * size, 2 + rand() * 8, 1);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

/** Faint compacted vehicle tire tracks leading south toward the Berm */
function createTireTrackTexture(maxAniso: number): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.clearRect(0, 0, 256, 256);

  const drawRut = (cx: number) => {
    const g = ctx.createLinearGradient(cx - 28, 0, cx + 28, 0);
    g.addColorStop(0, 'rgba(92, 74, 54, 0)');
    g.addColorStop(0.28, 'rgba(84, 66, 46, 0.38)');
    g.addColorStop(0.5, 'rgba(72, 56, 38, 0.46)');
    g.addColorStop(0.72, 'rgba(84, 66, 46, 0.38)');
    g.addColorStop(1, 'rgba(92, 74, 54, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - 28, 0, 56, 256);

    // Subtle tread impressions
    ctx.fillStyle = 'rgba(54, 42, 30, 0.16)';
    for (let y = 0; y < 256; y += 12) {
      ctx.fillRect(cx - 16, y, 32, 3);
    }
  };
  drawRut(78);
  drawRut(178);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 22);
  tex.anisotropy = maxAniso;
  return tex;
}

function createDustSpriteTexture(): THREE.CanvasTexture {
  const size = 128;
  const [c, ctx] = makeCanvas(size);
  const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
  grad.addColorStop(0, 'rgba(245, 236, 220, 0.88)');
  grad.addColorStop(0.42, 'rgba(218, 198, 170, 0.52)');
  grad.addColorStop(0.74, 'rgba(190, 168, 138, 0.16)');
  grad.addColorStop(1, 'rgba(190, 168, 138, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const [c, ctx] = makeCanvas(size);
  const grad = ctx.createRadialGradient(64, 64, 12, 64, 64, 60);
  grad.addColorStop(0, 'rgba(18, 14, 10, 0.78)');
  grad.addColorStop(0.55, 'rgba(18, 14, 10, 0.34)');
  grad.addColorStop(1, 'rgba(18, 14, 10, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createMoroccoFlagTexture(maxAniso: number): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 160);
  ctx.fillStyle = '#9e2124';
  ctx.fillRect(0, 0, 256, 160);

  ctx.save();
  ctx.translate(128, 80);
  ctx.strokeStyle = '#0e6137';
  ctx.lineWidth = 7;
  ctx.lineJoin = 'miter';
  const r = 34;
  ctx.beginPath();
  for (let i = 0; i <= 5; i++) {
    const idx = (i * 2) % 5;
    const angle = -Math.PI / 2 + (idx * Math.PI * 2) / 5;
    const px = Math.cos(angle) * r;
    const py = Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = 'rgba(188, 164, 128, 0.14)';
  ctx.fillRect(0, 0, 256, 160);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function createMonitorScreenTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256);
  ctx.fillStyle = '#0d100e';
  ctx.fillRect(0, 0, 256, 256);

  // Subtle horizontal analog snow lines
  const rand = seededRand(5151);
  for (let y = 0; y < 256; y += 3) {
    const alpha = 0.04 + rand() * 0.16;
    ctx.fillStyle = `rgba(220, 224, 218, ${alpha})`;
    ctx.fillRect(0, y, 256, 1.5);
  }

  ctx.fillStyle = '#f2ede6';
  ctx.font = 'bold 20px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('NO SIGNAL', 128, 122);
  ctx.fillStyle = '#a8a298';
  ctx.font = '12px monospace';
  ctx.fillText('RX LINK LOST · 0/3', 128, 146);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createProceduralTextures(
  renderer: THREE.WebGLRenderer
): ProceduralTextureSet {
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const sand = createSaharaTerrainTextures(maxAniso);
  const concrete = createConcreteTextures(maxAniso);
  const hescoAlbedo = createHescoTexture(maxAniso);
  const sandbagAlbedo = createSandbagTexture(maxAniso);
  const metalDustyAlbedo = createDustyMetalTexture(maxAniso);
  const tireTrackAlbedo = createTireTrackTexture(maxAniso);
  const truckDust = createDustSpriteTexture();
  const monitorScreen = createMonitorScreenTexture();
  const moroccoFlag = createMoroccoFlagTexture(maxAniso);
  const contactShadow = createContactShadowTexture();

  return {
    sandAlbedo: sand.albedo,
    sandBump: sand.bump,
    sandRough: sand.rough,
    concreteAlbedo: concrete.albedo,
    concreteRough: concrete.rough,
    hescoAlbedo,
    sandbagAlbedo,
    metalDustyAlbedo,
    tireTrackAlbedo,
    truckDust,
    monitorScreen,
    moroccoFlag,
    contactShadow,
    dispose() {
      sand.albedo.dispose();
      sand.bump.dispose();
      sand.rough.dispose();
      concrete.albedo.dispose();
      concrete.rough.dispose();
      hescoAlbedo.dispose();
      sandbagAlbedo.dispose();
      metalDustyAlbedo.dispose();
      tireTrackAlbedo.dispose();
      truckDust.dispose();
      monitorScreen.dispose();
      moroccoFlag.dispose();
      contactShadow.dispose();
    },
  };
}
