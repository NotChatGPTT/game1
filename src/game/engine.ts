import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SoundEngine } from './audio';
import {
  createBattleDrone,
  createDeskGearProps,
  createFirstPersonRifle,
  createHostileSoldier,
  createMotorcycle,
  createOutpostStructures,
  createTechnicalTruck,
  DeskGearProps,
  DroneRig,
  MotorcycleRig,
  OutpostRig,
  RifleViewModel,
  SoldierRig,
  TechnicalRig,
} from './models';
import {
  BANK_BOUNDS,
  BANK_COLLIDERS,
  BANK_FLOOR_SLABS,
  BANK_SPAWN,
  BANK_STAIRS,
} from './bankLayout';
import { FES_BOUNDS, FES_BUILDING_POLYS, FES_SPAWN } from './fesBuildings';
import { groundHeightAt, groundNormalAt } from './terrain';
import { createProceduralTextures, ProceduralTextureSet } from './textures';
import { GamePhase, HudSnapshot, TargetProjection, WaypointProjection } from './types';

/**
 * Gritty military optics & Modern Warfare bleach-bypass film post-process shader.
 * Handles subtle FPV barrel distortion, edge chromatic aberration, S-curve contrast,
 * sensor film grain, white-hot FLIR thermal mode, and RF horizontal tearing on signal loss.
 */
const TacticalOpticsShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uDistort: { value: 0 },
    uChroma: { value: 0.0012 },
    uGrain: { value: 0.032 },
    uThermal: { value: 0 },
    uSignalLoss: { value: 0 },
    uFlash: { value: 0 },
    uVignette: { value: 0.52 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uDistort;
    uniform float uChroma;
    uniform float uGrain;
    uniform float uThermal;
    uniform float uSignalLoss;
    uniform float uFlash;
    uniform float uVignette;
    varying vec2 vUv;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float r2 = dot(centered, centered);

      // Subtle FPV barrel lens distortion
      vec2 uv = 0.5 + centered * (1.0 + uDistort * r2);
      if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
        gl_FragColor = vec4(0.01, 0.01, 0.01, 1.0);
        return;
      }

      // RF horizontal sync tearing during signal degradation
      if (uSignalLoss > 0.04) {
        float row = floor(uv.y * 85.0);
        float tearMask = step(1.0 - uSignalLoss * 0.24, hash(vec2(row, floor(uTime * 18.0))));
        float shift = (hash(vec2(row * 1.7, floor(uTime * 22.0))) - 0.5) * 0.14 * uSignalLoss;
        uv.x = clamp(uv.x + shift * tearMask, 0.0, 1.0);
      }

      // Radial chromatic aberration (stronger near lens corners & on blasts)
      float edgeDist = sqrt(r2);
      float ca = uChroma * (0.5 + edgeDist * 1.6);
      float cr = texture2D(tDiffuse, uv + centered * ca).r;
      float cg = texture2D(tDiffuse, uv).g;
      float cb = texture2D(tDiffuse, uv - centered * ca).b;
      vec3 col = vec3(cr, cg, cb);

      // Gritty Modern Warfare bleach-bypass desaturation & cool-slate shadow split
      float lum = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(lum), col, 0.68);
      col = mix(col * vec3(0.95, 0.97, 1.0), col * vec3(1.02, 1.0, 0.96), smoothstep(0.10, 0.55, lum));
      col = clamp((col - 0.18) * 1.08 + 0.18, 0.0, 1.0);

      // Optional white-hot FLIR thermal mode
      if (uThermal > 0.01) {
        float ir = smoothstep(0.06, 0.88, lum);
        vec3 irCol = vec3(pow(ir, 0.86));
        col = mix(col, irCol, uThermal);
      }

      // Fine real-time sensor noise & analog snow on loss
      float n = hash(uv * 920.0 + vec2(uTime * 37.0, uTime * 19.0)) - 0.5;
      col += n * (uGrain + uSignalLoss * 0.34);

      // Brief camera auto-exposure flare on close detonation
      col += vec3(uFlash * 0.48);

      // Natural dark optical vignette
      float vig = smoothstep(0.88, 0.18, edgeDist * (1.1 + uVignette * 0.65));
      col *= mix(1.0 - uVignette, 1.0, vig);

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `,
};

interface TechnicalState {
  id: number;
  rig: TechnicalRig;
  pos: THREE.Vector3;
  yaw: number;
  baseSpeed: number;
  speed: number;
  stopX: number;
  lateralTargetZ: number;
  destroyed: boolean;
  disembarked: boolean;
  dustTimer: number;
  smokeTimer: number;
  fireTimer: number;
  origColors: THREE.Color[];
  lockedPulse: number;
}

interface SoldierState {
  id: number;
  rig: SoldierRig;
  pos: THREE.Vector3;
  targetPos: THREE.Vector3;
  phase: number;
  speed: number;
  arrived: boolean;
  fireCooldown: number;
  flashTimer: number;
  hp: number;
  dead: boolean;
  deathProgress: number;
  flinchTimer: number;
  onBerm: boolean;
  origColors: THREE.Color[];
}

interface WallBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

interface MissileState {
  mesh: THREE.Mesh;
  flare: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  targetId: number | null;
  targetPoint: THREE.Vector3;
  age: number;
  trailTimer: number;
}

interface ParticleState {
  sprite: THREE.Sprite;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  startScale: number;
  endScale: number;
  baseOpacity: number;
  rise: number;
}

interface ShockwaveState {
  mesh: THREE.Mesh;
  age: number;
  maxAge: number;
  maxRadius: number;
}

interface TracerState {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  hitSolid: boolean;
  stopPos: THREE.Vector3;
}

// Pre-allocated scratch math helpers (zero GC inside render loop)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _camTarget = new THREE.Vector3();
const _proj = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _quat = new THREE.Quaternion();
const _normalArr: [number, number, number] = [0, 1, 0];

const MAX_PARTICLES = 180;
const INITIAL_AMMO = 3;
const MAP_GLB_URL = '/src/assets/map.glb';
const DESERT_MAP_GLB_URL = '/src/assets/desert_map.glb';
const FES_GLB_URL = new URL('../assets/downtown_fes.glb', import.meta.url).href;
const BANK_GLB_URL = new URL('../assets/moorish_bank.glb', import.meta.url).href;

// World bounds for the custom map.glb (Berm runs North–South at X ≈ 281.7..308.1, Outpost East +X, Desert West -X)
const MAP_MIN_DRONE_X = 120;
const MAP_MAX_DRONE_X = 360;
const MAP_MIN_DRONE_Z = -30;
const MAP_MAX_DRONE_Z = 95;
const BERM_CREST_X = 292.0;

// Main Building world-space bounds (Ground_Building_Floor: [318.8, 2.23, 8.9]..[340.8, 2.23, 24.9])
const MAIN_MIN_X = 318.8;
const MAIN_MAX_X = 340.8;
const MAIN_MIN_Z = 8.9;
const MAIN_MAX_Z = 24.9;
const MAIN_FLOOR_Y = 2.23;

// Five fortified fighting positions on the Berm crest (exact world-space centers from map.glb)
const FIGHTING_POSITIONS: ReadonlyArray<[number, number, number]> = [
  [290.2, 7.68, 38.0], // Fighting Position 1
  [290.7, 7.68, 28.0], // Fighting Position 2
  [292.0, 7.68, 18.0], // Fighting Position 3
  [293.7, 7.68, 8.0],  // Fighting Position 4
  [295.2, 7.68, -2.0], // Fighting Position 5
];

export class SandAndSignalEngine {
  private container: HTMLElement;
  private onHudUpdate: (snapshot: HudSnapshot) => void;
  private isSoftwareGl: boolean;
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private opticsPass: ShaderPass | null = null;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private textures: ProceduralTextureSet;
  private extraTextures: THREE.Texture[] = [];
  private sound: SoundEngine;

  private sunLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private blastLight: THREE.PointLight;
  private blastLightPower = 0;
  private ambientDustTimer = 0;
  private skyMesh: THREE.Mesh;
  private fog: THREE.FogExp2;

  private drone: DroneRig;
  private customMapRoot: THREE.Group | null = null;
  private groundMeshes: THREE.Object3D[] = [];
  private heightGrid: Float32Array | null = null;
  private readonly heightGridResX = 192;
  private readonly heightGridResZ = 128;
  private readonly heightGridMinX = -100;
  private readonly heightGridMaxX = 380;
  private readonly heightGridMinZ = -80;
  private readonly heightGridMaxZ = 120;
  private deckBoxes: THREE.Box3[] = [];
  private mapLoaded = false;
  private mapError: string | null = null;
  private usingCustomMap = false;

  // Fallback procedural outpost (only mounted if map.glb fails to load)
  private fallbackTerrain: THREE.Mesh | null = null;
  private fallbackOutpost: OutpostRig | null = null;

  // Explore Prologue — desert_map.glb preview (kept separate from map.glb for now)
  private desertMapRoot: THREE.Group | null = null;
  private desertLoaded = false;
  private desertLoading = false;
  private desertError: string | null = null;
  private desertWallBoxes: WallBox[] = [];
  private desertHeightGrid: Float32Array | null = null;
  private desertDeckBoxes: THREE.Box3[] = [];
  private readonly desertGridRes = 256;
  private readonly desertGridMin = -400;
  private readonly desertGridMax = 400;
  private ghostMode = false;

  // Explore Bank — moorish_bank.glb multi-floor greybox (B2 / B1 / GF / F1 / Roof)
  private bankMapRoot: THREE.Group | null = null;
  private bankLightsGroup: THREE.Group | null = null;
  private bankLoaded = false;
  private bankLoading = false;
  private bankError: string | null = null;
  private bankFloorLabel = 'GF · LOBBY & TELLERS';

  // Act 1 — Downtown Fes (Ville Nouvelle) exploration map
  private fesMapRoot: THREE.Group | null = null;
  private fesLoaded = false;
  private fesLoading = false;
  private fesError: string | null = null;
  private fesTopView = false;
  private fesTopPos = new THREE.Vector3(0, 820, -90);
  // Act 1 motorcycle state
  private bike: MotorcycleRig | null = null;
  private bikePos = new THREE.Vector3(2.8, 0, -2.2);
  private bikeYaw = -0.58;
  private bikeSpeed = 0;
  private bikeSteer = 0;
  private bikeLean = 0;
  private onMotorcycle = false;
  private nearMotorcycle = false;
  private bikeChaseCamPos = new THREE.Vector3();

  // Dynamic map accents (flag, beacons, shelter emergency glow)
  private mapAccentsGroup: THREE.Group | null = null;
  private flagMesh: THREE.Mesh | null = null;
  private flagBaseZ: Float32Array | null = null;
  private beaconLights: THREE.PointLight[] = [];
  private shelterRedLight: THREE.PointLight | null = null;
  private deskProps: DeskGearProps | null = null;
  private rifleVm: RifleViewModel | null = null;
  private rifleLight: THREE.PointLight | null = null;
  private wallBoxes: WallBox[] = [];
  // East-South Command/Radio bay inside Main Building (X: 335.1..340.5, Z: 14.0..24.6, floor Y=2.23)
  private readonly radioDeskPos = new THREE.Vector3(338.2, MAIN_FLOOR_Y + 0.78, 22.0);
  private readonly mainDoorPos = new THREE.Vector3(331.5, MAIN_FLOOR_Y + 0.9, 24.75);
  private readonly radioDoorPos = new THREE.Vector3(335.0, MAIN_FLOOR_Y + 0.9, 20.4);
  private readonly bermRallyPos = new THREE.Vector3(299.5, 4.4, 18.0);

  private technicals: TechnicalState[] = [];
  private soldiers: SoldierState[] = [];
  private missiles: MissileState[] = [];
  private particles: ParticleState[] = [];
  private shockwaves: ShockwaveState[] = [];
  private tracers: TracerState[] = [];
  private particleCursor = 0;

  // Game state
  private phase: GamePhase = 'title';
  private phaseTime = 0;
  private totalTime = 0;
  private ammo = INITIAL_AMMO;
  private destroyedCount = 0;
  private thermal = false;
  private cameraMode: 'fpv' | 'zoom' = 'fpv';
  private signalQuality = 1;
  private vrProgress = 0;
  private promptRemoveVr = false;
  private subtitleSpeaker = '';
  private subtitleText = '';
  private subtitleTimer = 0;
  private batteryVolts = 16.4;
  private flashExposure = 0;

  // On-foot player & rifle state (Command room -> Berm combat)
  private playerPos = new THREE.Vector3(338.2, MAIN_FLOOR_Y + 1.66, 20.15);
  private playerYaw = Math.PI; // PI faces South (+Z) at Radio Desk
  private playerPitch = -0.16;
  private hasGear = false;
  private rifleAmmo = 30;
  private readonly rifleMagSize = 30;
  private reloading = false;
  private reloadTimer = 0;
  private adsHeld = false;
  private adsToggle = false;
  private adsBlend = 0;
  private fireCooldown = 0;
  private rifleRecoil = 0;
  private rifleFlashTimer = 0;
  private walkBob = 0;
  private stepTimer = 0;
  private pointerLocked = false;
  private hitMarker: 'none' | 'body' | 'head' = 'none';
  private hitMarkerTimer = 0;
  private interactPrompt = '';
  private headshots = 0;
  private enemiesTotal = 0;
  private droneRearmSec = 120;
  private combatStarted = false;
  private playerHp = 100;
  private readonly playerMaxHp = 100;
  private readonly kaDamage = 25; // 4 hits from enemy KA rifles kill the player
  private damageFlash = 0;
  private lastHitWeapon = '';
  private playerMoving = false;
  private playerSprinting = false;
  private losExposedTime = 0;
  private playerJumpY = 0;
  private playerVelY = 0;
  private playerGrounded = true;
  private crouching = false;
  private eyeOffset = 1.66;
  private leanOffset = 0;
  private leanRoll = 0;
  private peekUpOffset = 0;

  // Drone kinematics (autonomous high-altitude loiter + MW2 Predator missile cam)
  private dronePos = new THREE.Vector3(260, 78, 18);
  private droneVel = new THREE.Vector3();
  private droneYaw = 0;
  private dronePitch = -0.82;
  private droneRoll = 0;
  private loiterAngle = 0.2;
  private camLookTarget = new THREE.Vector3(198, 3, 20);
  private activeMissile: MissileState | null = null;
  private missileBoosting = false;
  private missileSpeed = 30;
  private missileTti = 0;
  private impactHoldTimer = 0;
  private impactHoldPos = new THREE.Vector3();
  private impactHoldTarget = new THREE.Vector3();
  private missileStaticBurst = 0;
  private boostHeldMouse = false;
  private cameraShake = 0;

  // Input state
  private keys = new Set<string>();
  private pointerNdc = new THREE.Vector2(0, -0.06);
  private pointerViewport = { x: 0.5, y: 0.53 };
  private raycaster = new THREE.Raycaster();
  private aimWorldPoint = new THREE.Vector3(-42, 3.5, 18);
  private lockedTargetId: number | null = null;
  private prevLockedId: number | null = null;
  private draggingLook = false;
  private lastDragX = 0;
  private lastDragY = 0;

  // Loop management
  private frameId = 0;
  private disposed = false;
  private lastTimestamp = 0;
  private hudEmitAccum = 0;
  private skyMat!: THREE.ShaderMaterial;

  constructor(
    container: HTMLElement,
    onHudUpdate: (snapshot: HudSnapshot) => void
  ) {
    this.container = container;
    this.onHudUpdate = onHudUpdate;

    // Detect software WebGL strictly for rendering cost tuning
    this.isSoftwareGl = (() => {
      const probe = document.createElement('canvas');
      const gl = probe.getContext('webgl2') || probe.getContext('webgl');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param) ?? '');
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.85;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2)
    );
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.fog = new THREE.FogExp2(0x8e8980, 0.0038);
    this.scene.fog = this.fog;
    this.scene.background = new THREE.Color(0x8e8980);

    this.camera = new THREE.PerspectiveCamera(72, width / height, 0.08, 2400);
    this.camera.rotation.order = 'YXZ';
    this.camera.position.set(356, 34, 58);
    this.scene.add(this.camera);

    // First-person rifle viewmodel attached directly to camera (hidden until picked up)
    this.rifleVm = createFirstPersonRifle();
    this.rifleVm.group.visible = false;
    this.rifleVm.group.position.set(0.21, -0.19, -0.34);
    this.camera.add(this.rifleVm.group);
    this.rifleLight = new THREE.PointLight(0xffb85c, 0, 12, 1.8);
    this.rifleLight.position.set(0.05, 0.05, -0.8);
    this.camera.add(this.rifleLight);

    // Studio RoomEnvironment reflection map on every device
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.textures = createProceduralTextures(this.renderer);
    this.sound = new SoundEngine();

    // Harsh gritty overcast dusk warfare lighting (low directional sun from West-Southwest raking the dunes & Berm)
    this.hemiLight = new THREE.HemisphereLight(0x7c8a96, 0x3b352c, 0.58);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xe6ddd0, 1.65);
    this.sunLight.position.set(135, 82, 110);
    this.sunLight.target.position.set(270, 4, 18);
    this.scene.add(this.sunLight.target);
    if (!this.isSoftwareGl) {
      this.sunLight.castShadow = true;
      this.sunLight.shadow.mapSize.set(2048, 2048);
      this.sunLight.shadow.camera.near = 20;
      this.sunLight.shadow.camera.far = 480;
      this.sunLight.shadow.camera.left = -165;
      this.sunLight.shadow.camera.right = 165;
      this.sunLight.shadow.camera.top = 150;
      this.sunLight.shadow.camera.bottom = -150;
      this.sunLight.shadow.bias = -0.0005;
      this.sunLight.shadow.normalBias = 0.06;
    }
    this.scene.add(this.sunLight);

    this.rimLight = new THREE.DirectionalLight(0x748594, 0.30);
    this.rimLight.position.set(380, 46, -105);
    this.scene.add(this.rimLight);

    // Dynamic transient blast light illuminating desert dunes & wrecks on impact
    this.blastLight = new THREE.PointLight(0xff8f3d, 0, 120, 1.35);
    this.scene.add(this.blastLight);

    this.skyMesh = this.buildSkyDome();
    this.scene.add(this.skyMesh);

    this.drone = createBattleDrone();
    this.drone.group.position.copy(this.dronePos);
    this.scene.add(this.drone.group);

    this.initParticlePool();

    if (!this.isSoftwareGl) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(width, height),
        0.14,
        0.28,
        1.15
      );
      this.composer.addPass(this.bloomPass);
      this.opticsPass = new ShaderPass(TacticalOpticsShader);
      this.composer.addPass(this.opticsPass);
      this.composer.addPass(new OutputPass());
    }

    this.bindEvents();
    this.loadCustomMap();
    this.emitHud();

    this.lastTimestamp = performance.now();
    this.scheduleNextFrame();
  }

  private cloneTex(source: THREE.CanvasTexture, repeatX: number, repeatY: number): THREE.CanvasTexture {
    const tex = source.clone();
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.needsUpdate = true;
    this.extraTextures.push(tex);
    return tex;
  }

  private ensurePlanarUvs(mesh: THREE.Mesh, tileMeters: number) {
    const geo = mesh.geometry;
    if (!geo || geo.attributes.uv) return;
    const pos = geo.attributes.position;
    if (!pos) return;
    mesh.updateWorldMatrix(true, false);
    const matWorld = mesh.matrixWorld;
    const uvs = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      _v1.fromBufferAttribute(pos, i).applyMatrix4(matWorld);
      uvs[i * 2] = _v1.x / tileMeters;
      uvs[i * 2 + 1] = _v1.z / tileMeters;
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  }

  private buildMappedMaterial(
    name: string,
    texPool: {
      sandAlbedo: THREE.CanvasTexture;
      sandBump: THREE.CanvasTexture;
      sandRough: THREE.CanvasTexture;
      concreteAlbedo: THREE.CanvasTexture;
      concreteRough: THREE.CanvasTexture;
      sandbagAlbedo: THREE.CanvasTexture;
      metalDustyAlbedo: THREE.CanvasTexture;
    }
  ): THREE.MeshStandardMaterial {
    const lower = name.toLowerCase();

    if (
      lower.includes('sun bleached') ||
      lower.includes('outpost concrete') ||
      lower.includes('base_concrete')
    ) {
      return new THREE.MeshStandardMaterial({
        map: texPool.concreteAlbedo,
        roughnessMap: texPool.concreteRough,
        color: 0xb2a99c,
        roughness: 0.94,
        metalness: 0.02,
        envMapIntensity: 0.48,
      });
    }
    if (lower.includes('base_floor')) {
      return new THREE.MeshStandardMaterial({
        map: texPool.concreteAlbedo,
        roughnessMap: texPool.concreteRough,
        color: 0x8e867c,
        roughness: 0.88,
        metalness: 0.03,
        envMapIntensity: 0.46,
      });
    }
    if (lower.includes('base_gravel')) {
      return new THREE.MeshStandardMaterial({
        map: texPool.sandAlbedo,
        bumpMap: texPool.sandBump,
        bumpScale: 0.25,
        roughnessMap: texPool.sandRough,
        color: 0x7b7266,
        roughness: 0.96,
        metalness: 0.02,
        envMapIntensity: 0.42,
      });
    }
    if (lower.includes('plastic_black')) {
      return new THREE.MeshStandardMaterial({
        color: 0x26282b,
        roughness: 0.55,
        metalness: 0.12,
        envMapIntensity: 0.5,
      });
    }
    if (lower.includes('darker repaired')) {
      return new THREE.MeshStandardMaterial({
        map: texPool.concreteAlbedo,
        roughnessMap: texPool.concreteRough,
        color: 0x6d665d,
        roughness: 0.96,
        metalness: 0.02,
        envMapIntensity: 0.45,
      });
    }
    if (lower.includes('bridge deck')) {
      return new THREE.MeshStandardMaterial({
        map: texPool.concreteAlbedo,
        roughnessMap: texPool.concreteRough,
        color: 0x827a6f,
        roughness: 0.93,
        metalness: 0.03,
        envMapIntensity: 0.48,
      });
    }
    if (lower.includes('timber')) {
      return new THREE.MeshStandardMaterial({
        color: 0x5c4634,
        roughness: 0.85,
        metalness: 0.02,
        envMapIntensity: 0.42,
      });
    }
    if (lower.includes('utility blue')) {
      return new THREE.MeshStandardMaterial({
        color: 0x465b6c,
        roughness: 0.72,
        metalness: 0.16,
        envMapIntensity: 0.65,
      });
    }
    if (lower.includes('hamada') || lower.includes('gravel')) {
      return new THREE.MeshStandardMaterial({
        map: texPool.sandAlbedo,
        bumpMap: texPool.sandBump,
        bumpScale: 0.42,
        roughnessMap: texPool.sandRough,
        color: 0x6a6055,
        roughness: 0.97,
        metalness: 0.02,
        envMapIntensity: 0.42,
      });
    }
    if (lower.includes('canvas') || lower.includes('bedding')) {
      return new THREE.MeshStandardMaterial({
        map: texPool.sandbagAlbedo,
        color: 0x9f8f74,
        roughness: 0.94,
        metalness: 0.02,
        side: THREE.DoubleSide,
        envMapIntensity: 0.45,
      });
    }
    if (lower.includes('utility metal')) {
      return new THREE.MeshStandardMaterial({
        map: texPool.metalDustyAlbedo,
        color: 0x706b61,
        roughness: 0.58,
        metalness: 0.44,
        envMapIntensity: 0.85,
      });
    }
    if (lower.includes('rock')) {
      return new THREE.MeshStandardMaterial({
        map: texPool.sandAlbedo,
        bumpMap: texPool.sandBump,
        bumpScale: 0.6,
        roughnessMap: texPool.sandRough,
        color: 0x6f5848,
        roughness: 0.95,
        metalness: 0.02,
        envMapIntensity: 0.42,
      });
    }
    if (lower.includes('service track')) {
      return new THREE.MeshStandardMaterial({
        map: texPool.sandAlbedo,
        bumpMap: texPool.sandBump,
        bumpScale: 0.22,
        color: 0x8e816e,
        roughness: 0.96,
        metalness: 0.02,
        envMapIntensity: 0.42,
      });
    }
    if (lower.includes('dry wadi')) {
      return new THREE.MeshStandardMaterial({
        map: texPool.sandAlbedo,
        bumpMap: texPool.sandBump,
        bumpScale: 0.25,
        color: 0xb8ac98,
        roughness: 0.96,
        metalness: 0.02,
        envMapIntensity: 0.45,
      });
    }
    if (lower.includes('shrub')) {
      return new THREE.MeshStandardMaterial({
        color: 0x4d513b,
        roughness: 0.96,
        metalness: 0.0,
        side: THREE.DoubleSide,
        envMapIntensity: 0.35,
      });
    }
    if (lower.includes('berm')) {
      return new THREE.MeshStandardMaterial({
        map: texPool.sandAlbedo,
        bumpMap: texPool.sandBump,
        bumpScale: 0.4,
        roughnessMap: texPool.sandRough,
        color: 0x9c876c,
        roughness: 0.96,
        metalness: 0.02,
        envMapIntensity: 0.42,
      });
    }
    if (lower.includes('sand and stone')) {
      return new THREE.MeshStandardMaterial({
        map: texPool.sandAlbedo,
        bumpMap: texPool.sandBump,
        bumpScale: 0.52,
        roughnessMap: texPool.sandRough,
        color: 0x968773,
        roughness: 0.96,
        metalness: 0.02,
        envMapIntensity: 0.42,
      });
    }
    return new THREE.MeshStandardMaterial({
      map: texPool.sandAlbedo,
      bumpMap: texPool.sandBump,
      bumpScale: 0.46,
      roughnessMap: texPool.sandRough,
      color: 0xb19d83,
      roughness: 0.98,
      metalness: 0.02,
      envMapIntensity: 0.45,
    });
  }

  private bakeHeightField(terrainMeshes: THREE.Mesh[], deckMeshes: THREE.Mesh[]) {
    const resX = this.heightGridResX;
    const resZ = this.heightGridResZ;
    const stride = resX + 1;
    const minX = this.heightGridMinX;
    const maxX = this.heightGridMaxX;
    const minZ = this.heightGridMinZ;
    const maxZ = this.heightGridMaxZ;
    const spanX = maxX - minX;
    const spanZ = maxZ - minZ;
    const grid = new Float32Array(stride * (resZ + 1));
    grid.fill(-1e9);

    for (const mesh of terrainMeshes) {
      const pos = mesh.geometry?.attributes?.position;
      if (!pos) continue;
      mesh.updateWorldMatrix(true, false);
      const mw = mesh.matrixWorld;
      const count = pos.count;
      // For very dense 720k-tri terrain, stride-sample when software GL is active for crisp startup
      const step = this.isSoftwareGl && count > 100000 ? 2 : 1;
      for (let i = 0; i < count; i += step) {
        _v1.fromBufferAttribute(pos, i).applyMatrix4(mw);
        if (_v1.x < minX || _v1.x > maxX || _v1.z < minZ || _v1.z > maxZ) continue;
        const ix = Math.round(((_v1.x - minX) / spanX) * resX);
        const iz = Math.round(((_v1.z - minZ) / spanZ) * resZ);
        if (ix >= 0 && ix <= resX && iz >= 0 && iz <= resZ) {
          const idx = iz * stride + ix;
          if (_v1.y > grid[idx]) grid[idx] = _v1.y;
        }
      }
    }

    // Fill any sparse/unhit grid cells via fast horizontal/vertical neighbor passes
    for (let pass = 0; pass < 4; pass++) {
      for (let iz = 0; iz <= resZ; iz++) {
        for (let ix = 0; ix <= resX; ix++) {
          const idx = iz * stride + ix;
          if (grid[idx] > -1e8) continue;
          let sum = 0;
          let cnt = 0;
          if (ix > 0 && grid[idx - 1] > -1e8) { sum += grid[idx - 1]; cnt++; }
          if (ix < resX && grid[idx + 1] > -1e8) { sum += grid[idx + 1]; cnt++; }
          if (iz > 0 && grid[idx - stride] > -1e8) { sum += grid[idx - stride]; cnt++; }
          if (iz < resZ && grid[idx + stride] > -1e8) { sum += grid[idx + stride]; cnt++; }
          if (cnt > 0) grid[idx] = sum / cnt;
        }
      }
    }
    for (let i = 0; i < grid.length; i++) {
      if (grid[i] <= -1e8) grid[i] = 2.0;
    }

    this.heightGrid = grid;
    this.deckBoxes = deckMeshes.map((m) => {
      m.updateWorldMatrix(true, false);
      return new THREE.Box3().setFromObject(m);
    });
  }

  private loadCustomMap() {
    const loader = new GLTFLoader();
    loader.load(
      MAP_GLB_URL,
      (gltf) => {
        if (this.disposed) return;

        const root = gltf.scene;
        this.customMapRoot = root;
        this.usingCustomMap = true;
        this.groundMeshes = [];

        // Share 1 tiled clone per texture type across all 14 Blender materials (instead of 70+ GPU uploads)
        const texPool = {
          sandAlbedo: this.cloneTex(this.textures.sandAlbedo, 1, 1),
          sandBump: this.cloneTex(this.textures.sandBump, 1, 1),
          sandRough: this.cloneTex(this.textures.sandRough, 1, 1),
          concreteAlbedo: this.cloneTex(this.textures.concreteAlbedo, 1, 1),
          concreteRough: this.cloneTex(this.textures.concreteRough, 1, 1),
          sandbagAlbedo: this.cloneTex(this.textures.sandbagAlbedo, 1, 1),
          metalDustyAlbedo: this.cloneTex(this.textures.metalDustyAlbedo, 1, 1),
        };

        const matCache = new Map<string, THREE.MeshStandardMaterial>();
        const getMaterial = (orig: THREE.Material | undefined): THREE.MeshStandardMaterial => {
          const key = orig?.name || 'Sand - warm ochre and golden grains.002';
          let cached = matCache.get(key);
          if (!cached) {
            cached = this.buildMappedMaterial(key, texPool);
            matCache.set(key, cached);
          }
          return cached;
        };

        const terrainMeshesForBake: THREE.Mesh[] = [];
        const deckMeshesForBake: THREE.Mesh[] = [];

        root.traverse((obj) => {
          if (!('isMesh' in obj && (obj as THREE.Mesh).isMesh)) return;
          const mesh = obj as THREE.Mesh;
          const meshName = `${mesh.parent?.name || ''} ${mesh.name || ''}`;
          const isTerrainSurface = /terrain|berm|wadi|track/i.test(meshName);
          const isDeckLike =
            /bridge deck|ground_building_floor|ground_yard|floor pad|compacted yard apron|compacted-earth pad/i.test(
              meshName
            );

          // Generate seamless world-space planar UVs for meshes Blender exported without TEXCOORD_0
          if (!mesh.geometry.attributes.uv) {
            this.ensurePlanarUvs(mesh, isTerrainSurface ? 22 : 8);
          }

          if (Array.isArray(mesh.material)) {
            mesh.material = mesh.material.map((m) => getMaterial(m));
          } else {
            mesh.material = getMaterial(mesh.material);
          }

          const triCount = mesh.geometry.index
            ? mesh.geometry.index.count / 3
            : (mesh.geometry.attributes.position?.count ?? 0) / 3;
          const isHeavyProp = !isTerrainSurface && triCount > 4000;

          mesh.receiveShadow = !this.isSoftwareGl;
          mesh.castShadow =
            !this.isSoftwareGl &&
            !isHeavyProp &&
            !/terrain|berm|wadi|track|apron|ground_/i.test(meshName);

          if (isTerrainSurface) {
            terrainMeshesForBake.push(mesh);
            this.groundMeshes.push(mesh);
          } else if (isDeckLike) {
            deckMeshesForBake.push(mesh);
            this.groundMeshes.push(mesh);
          }
        });

        this.scene.add(root);
        root.updateMatrixWorld(true);
        this.bakeHeightField(terrainMeshesForBake, deckMeshesForBake);

        this.buildMapAccents();
        this.buildBuildingColliders(root);
        this.spawnConvoy();

        if (
          this.phase === 'act1_fes' ||
          this.phase === 'explore_prologue' ||
          this.phase === 'explore_bank'
        ) {
          this.setPrologueSceneVisible(false);
        }

        if (!this.isSoftwareGl) {
          this.renderer.compile(this.scene, this.camera);
        }

        this.mapLoaded = true;
        this.mapError = null;
        this.emitHud();
      },
      undefined,
      (err) => {
        if (this.disposed) return;
        console.warn('Could not load /src/assets/map.glb, using procedural terrain fallback.', err);
        this.mapError = 'Using fallback terrain';
        this.buildFallbackScene();
        this.spawnConvoy();
        if (
          this.phase === 'act1_fes' ||
          this.phase === 'explore_prologue' ||
          this.phase === 'explore_bank'
        ) {
          this.setPrologueSceneVisible(false);
        }
        this.mapLoaded = true;
        this.emitHud();
      }
    );
  }

  private buildBuildingColliders(root?: THREE.Group) {
    // Extract exact world-space AABBs directly from map.glb structural walls, perimeter cover, and fighting-position sandbags
    const boxes: WallBox[] = [];
    const tmpBox = new THREE.Box3();
    if (root) {
      root.traverse((obj) => {
        if (!('isMesh' in obj && (obj as THREE.Mesh).isMesh)) return;
        const mesh = obj as THREE.Mesh;
        const name = `${mesh.parent?.name || ''} ${mesh.name || ''}`;
        if (/lintel/i.test(name)) return; // keep doorway openings passable
        const isWallOrCover =
          /wall_ext_|wall_int_|cover_low_perimeter|fighting position \d+ (front|side) sandbag/i.test(
            name
          );
        if (!isWallOrCover) return;
        tmpBox.setFromObject(mesh);
        if (!tmpBox.isEmpty()) {
          boxes.push({
            minX: tmpBox.min.x,
            maxX: tmpBox.max.x,
            minY: tmpBox.min.y,
            maxY: tmpBox.max.y,
            minZ: tmpBox.min.z,
            maxZ: tmpBox.max.z,
          });
        }
      });
    }

    // Fallback safety if map meshes were missing
    if (boxes.length === 0) {
      boxes.push(
        { minX: 318.8, maxX: 340.8, minY: 2.2, maxY: 5.5, minZ: 8.9, maxZ: 9.2 },
        { minX: 340.5, maxX: 340.8, minY: 2.2, maxY: 5.5, minZ: 9.2, maxZ: 24.6 },
        { minX: 318.8, maxX: 319.1, minY: 2.2, maxY: 5.5, minZ: 9.2, maxZ: 24.6 },
        { minX: 318.8, maxX: 330.3, minY: 2.2, maxY: 5.5, minZ: 24.6, maxZ: 24.9 },
        { minX: 332.7, maxX: 340.8, minY: 2.2, maxY: 5.5, minZ: 24.6, maxZ: 24.9 }
      );
    }

    // Radio desk (low cover) & server rack cabinet inside the Command/Radio room
    boxes.push(
      {
        minX: this.radioDeskPos.x - 1.35,
        maxX: this.radioDeskPos.x + 1.35,
        minY: MAIN_FLOOR_Y,
        maxY: MAIN_FLOOR_Y + 0.8,
        minZ: this.radioDeskPos.z - 0.42,
        maxZ: this.radioDeskPos.z + 0.42,
      },
      {
        minX: 336.4,
        maxX: 339.9,
        minY: MAIN_FLOOR_Y,
        maxY: MAIN_FLOOR_Y + 1.75,
        minZ: 23.2,
        maxZ: 24.1,
      }
    );

    this.wallBoxes = boxes;
  }

  private createRearmingScreenTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 160;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#0c1012';
    ctx.fillRect(0, 0, 256, 160);
    ctx.strokeStyle = '#334047';
    ctx.lineWidth = 4;
    ctx.strokeRect(8, 8, 240, 144);
    ctx.fillStyle = '#f28b30';
    ctx.font = 'bold 20px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('DRONE BAY 01', 128, 56);
    ctx.fillStyle = '#e7e6e1';
    ctx.font = 'bold 22px monospace';
    ctx.fillText('REARMING', 128, 92);
    ctx.fillStyle = '#9ea6ab';
    ctx.font = '14px monospace';
    ctx.fillText('3x ORD · ETA 02:00', 128, 124);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.extraTextures.push(tex);
    return tex;
  }

  private buildMapAccents() {
    if (this.mapAccentsGroup) {
      this.scene.remove(this.mapAccentsGroup);
    }
    const group = new THREE.Group();
    this.beaconLights = [];

    // Command / Radio Room (East-South bay: X=335.1..340.5, Z=14.0..24.6, floor Y=2.23)
    const roomLight = new THREE.PointLight(0xd2dde8, 8.5, 16, 1.5);
    roomLight.position.set(337.9, MAIN_FLOOR_Y + 2.55, 19.6);
    group.add(roomLight);

    const commonLight = new THREE.PointLight(0xd8cbb8, 5.5, 15, 1.6);
    commonLight.position.set(331.5, MAIN_FLOOR_Y + 2.55, 19.5);
    group.add(commonLight);

    this.shelterRedLight = new THREE.PointLight(0xff3e24, 5.5, 14, 1.6);
    this.shelterRedLight.position.set(338.1, MAIN_FLOOR_Y + 2.15, 22.9);
    group.add(this.shelterRedLight);

    // Operator desk & server rack cabinet silhouettes inside Command Room
    const deskMat = new THREE.MeshStandardMaterial({
      color: 0x3b3d3e,
      roughness: 0.72,
      metalness: 0.25,
    });
    const deskTop = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.08, 0.84), deskMat);
    deskTop.position.set(this.radioDeskPos.x, MAIN_FLOOR_Y + 0.74, this.radioDeskPos.z);
    group.add(deskTop);
    for (const lx of [-1.22, 1.22]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.74, 0.72), deskMat);
      leg.position.set(this.radioDeskPos.x + lx, MAIN_FLOOR_Y + 0.37, this.radioDeskPos.z);
      group.add(leg);
    }

    const rackMat = new THREE.MeshStandardMaterial({
      color: 0x1d2023,
      roughness: 0.52,
      metalness: 0.55,
    });
    const ledMat = new THREE.MeshBasicMaterial({ color: 0xff4b32 });
    const greenLedMat = new THREE.MeshBasicMaterial({ color: 0x6ce588 });
    for (let i = 0; i < 3; i++) {
      const rx = 336.9 + i * 1.25;
      const cab = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.75, 0.72), rackMat);
      cab.position.set(rx, MAIN_FLOOR_Y + 0.875, 23.65);
      group.add(cab);
      const strip = new THREE.Mesh(
        new THREE.BoxGeometry(0.16, 0.04, 0.03),
        i === 1 ? ledMat : greenLedMat
      );
      strip.position.set(rx, MAIN_FLOOR_Y + 1.25, 23.28);
      group.add(strip);
    }

    // Glowing "DRONE REARMING" terminal on the Radio desk (faces North -Z toward operator)
    const monitorBase = new THREE.Mesh(
      new THREE.BoxGeometry(0.68, 0.42, 0.06),
      new THREE.MeshStandardMaterial({ color: 0x1d1f21, roughness: 0.5, metalness: 0.4 })
    );
    monitorBase.position.set(this.radioDeskPos.x, this.radioDeskPos.y + 0.31, this.radioDeskPos.z + 0.22);
    group.add(monitorBase);

    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.62, 0.36),
      new THREE.MeshBasicMaterial({ map: this.createRearmingScreenTexture() })
    );
    screen.position.set(this.radioDeskPos.x, this.radioDeskPos.y + 0.31, this.radioDeskPos.z + 0.18);
    screen.rotation.y = Math.PI;
    group.add(screen);

    // Pick-up props resting on the Radio desk (VR headset + service rifle)
    this.deskProps = createDeskGearProps();
    this.deskProps.group.position.copy(this.radioDeskPos);
    group.add(this.deskProps.group);

    // Moroccan flag flying in the outpost yard east of the main building
    const flagX = 345.0;
    const flagZ = 28.5;
    const flagGroundY = this.sampleMapHeight(flagX, flagZ);
    const poleMat = new THREE.MeshStandardMaterial({
      color: 0x626567,
      roughness: 0.45,
      metalness: 0.72,
    });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 10.5, 10), poleMat);
    pole.position.set(flagX, flagGroundY + 5.25, flagZ);
    pole.castShadow = !this.isSoftwareGl;
    group.add(pole);

    const flagGeo = new THREE.PlaneGeometry(3.8, 2.4, 18, 8);
    const flagMat = new THREE.MeshStandardMaterial({
      map: this.textures.moroccoFlag,
      side: THREE.DoubleSide,
      roughness: 0.85,
      metalness: 0.02,
      envMapIntensity: 0.4,
    });
    const flag = new THREE.Mesh(flagGeo, flagMat);
    flag.position.set(flagX + 1.9, flagGroundY + 9.2, flagZ);
    group.add(flag);
    this.flagMesh = flag;

    const attr = flag.geometry.attributes.position;
    this.flagBaseZ = new Float32Array(attr.count);
    for (let i = 0; i < attr.count; i++) {
      this.flagBaseZ[i] = attr.getZ(i);
    }

    // Subtle emergency warning beacons on Fighting Positions 1, 3, 5 & main building roof corner
    const beaconPositions: [number, number, number][] = [
      [290.2, 10.05, 38.0],
      [292.0, 10.05, 18.0],
      [295.2, 10.05, -2.0],
      [340.5, 7.15, 9.2],
    ];
    const bulbGeo = new THREE.SphereGeometry(0.22, 8, 8);
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xff3b2f });
    for (const [bx, by, bz] of beaconPositions) {
      const bulb = new THREE.Mesh(bulbGeo, bulbMat);
      bulb.position.set(bx, by, bz);
      group.add(bulb);

      const light = new THREE.PointLight(0xff3824, 0, 28, 1.8);
      light.position.set(bx, by + 0.15, bz);
      group.add(light);
      this.beaconLights.push(light);
    }

    this.scene.add(group);
    this.mapAccentsGroup = group;
  }

  private buildFallbackScene() {
    this.usingCustomMap = false;
    const geo = new THREE.PlaneGeometry(680, 660, 116, 116);
    geo.rotateX(-Math.PI / 2);
    const posAttr = geo.attributes.position;
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const z = posAttr.getZ(i) + 60;
      posAttr.setZ(i, z);
      posAttr.setY(i, groundHeightAt(x, z));
    }
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({
      map: this.textures.sandAlbedo,
      bumpMap: this.textures.sandBump,
      bumpScale: 0.65,
      roughnessMap: this.textures.sandRough,
      roughness: 0.98,
      metalness: 0.02,
      color: 0xa49b8e,
    });
    this.fallbackTerrain = new THREE.Mesh(geo, mat);
    this.fallbackTerrain.receiveShadow = true;
    this.scene.add(this.fallbackTerrain);
    this.groundMeshes = [this.fallbackTerrain];

    this.fallbackOutpost = createOutpostStructures(this.textures, this.isSoftwareGl);
    this.scene.add(this.fallbackOutpost.group);
    this.flagMesh = this.fallbackOutpost.flagMesh;
    const attr = this.flagMesh.geometry.attributes.position;
    this.flagBaseZ = new Float32Array(attr.count);
    for (let i = 0; i < attr.count; i++) {
      this.flagBaseZ[i] = attr.getZ(i);
    }
    this.beaconLights = this.fallbackOutpost.beaconLights;
    this.shelterRedLight = this.fallbackOutpost.bunkerRedLight;
  }

  private rawGridHeight(x: number, z: number): number {
    const grid = this.heightGrid;
    if (!grid) return 2.0;
    const resX = this.heightGridResX;
    const resZ = this.heightGridResZ;
    const stride = resX + 1;
    const fx = THREE.MathUtils.clamp(
      ((x - this.heightGridMinX) / (this.heightGridMaxX - this.heightGridMinX)) * resX,
      0,
      resX - 0.001
    );
    const fz = THREE.MathUtils.clamp(
      ((z - this.heightGridMinZ) / (this.heightGridMaxZ - this.heightGridMinZ)) * resZ,
      0,
      resZ - 0.001
    );
    const x0 = Math.floor(fx);
    const z0 = Math.floor(fz);
    const tx = fx - x0;
    const tz = fz - z0;
    const i00 = z0 * stride + x0;
    const h00 = grid[i00];
    const h10 = grid[i00 + 1];
    const h01 = grid[i00 + stride];
    const h11 = grid[i00 + stride + 1];
    const h0 = h00 + (h10 - h00) * tx;
    const h1 = h01 + (h11 - h01) * tx;
    let h = h0 + (h1 - h0) * tz;

    for (let i = 0; i < this.deckBoxes.length; i++) {
      const box = this.deckBoxes[i];
      if (x >= box.min.x && x <= box.max.x && z >= box.min.z && z <= box.max.z) {
        if (box.max.y > h) h = box.max.y;
      }
    }
    return h;
  }

  private sampleMapHeight(x: number, z: number, outNormal?: [number, number, number]): number {
    if (this.usingCustomMap && this.heightGrid) {
      const h = this.rawGridHeight(x, z);
      if (outNormal) {
        const eps = 1.6;
        const hL = this.rawGridHeight(x - eps, z);
        const hR = this.rawGridHeight(x + eps, z);
        const hD = this.rawGridHeight(x, z - eps);
        const hU = this.rawGridHeight(x, z + eps);
        _v3.set(hL - hR, 2 * eps, hD - hU).normalize();
        outNormal[0] = _v3.x;
        outNormal[1] = _v3.y;
        outNormal[2] = _v3.z;
      }
      return h;
    }
    if (outNormal) groundNormalAt(x, z, outNormal);
    return groundHeightAt(x, z);
  }

  private buildSkyDome(): THREE.Mesh {
    const geo = new THREE.SphereGeometry(1650, 32, 20);
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTop: { value: new THREE.Color(0x3a4652) },
        uMid: { value: new THREE.Color(0x6d706e) },
        uHorizon: { value: new THREE.Color(0x9f998e) },
        uSunDir: { value: new THREE.Vector3(-0.72, 0.28, 0.44).normalize() },
        uSunColor: { value: new THREE.Color(0xeae2d6) },
        uThermal: { value: 0 },
      },
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uTop;
        uniform vec3 uMid;
        uniform vec3 uHorizon;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uThermal;
        varying vec3 vWorldDir;
        void main() {
          float h = clamp(vWorldDir.y, 0.0, 1.0);
          vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.24, h));
          col = mix(col, uTop, smoothstep(0.18, 0.85, h));
          float sunDot = max(dot(normalize(vWorldDir), uSunDir), 0.0);
          col += uSunColor * pow(sunDot, 22.0) * 0.14;
          col += uSunColor * pow(sunDot, 180.0) * 0.30;
          vec3 irCol = vec3(mix(0.2, 0.06, h));
          col = mix(col, irCol, uThermal);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    return new THREE.Mesh(geo, this.skyMat);
  }

  private initParticlePool() {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.textures.truckDust,
        color: 0xd4b28a,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      this.scene.add(sprite);
      this.particles.push({
        sprite,
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 1,
        startScale: 1,
        endScale: 3,
        baseOpacity: 0.4,
        rise: 1,
      });
    }
  }

  private spawnParticle(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    colorHex: number,
    startScale: number,
    endScale: number,
    maxAge: number,
    opacity: number,
    rise = 1.2
  ) {
    const p = this.particles[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % this.particles.length;
    p.sprite.visible = true;
    p.sprite.position.copy(pos);
    p.sprite.material.color.setHex(colorHex);
    p.sprite.material.opacity = opacity;
    p.sprite.scale.set(startScale, startScale, 1);
    p.vel.copy(vel);
    p.age = 0;
    p.maxAge = maxAge;
    p.startScale = startScale;
    p.endScale = endScale;
    p.baseOpacity = opacity;
    p.rise = rise;
  }

  private clearDynamicActors() {
    this.technicals.forEach((t) => this.scene.remove(t.rig.group));
    this.technicals = [];

    this.soldiers.forEach((s) => this.scene.remove(s.rig.group));
    this.soldiers = [];

    this.missiles.forEach((m) => this.scene.remove(m.mesh));
    this.missiles = [];
    this.activeMissile = null;
    this.missileBoosting = false;
    this.boostHeldMouse = false;
    this.impactHoldTimer = 0;
    this.missileStaticBurst = 0;

    this.shockwaves.forEach((sw) => this.scene.remove(sw.mesh));
    this.shockwaves = [];

    this.tracers.forEach((tr) => this.scene.remove(tr.mesh));
    this.tracers = [];

    this.particles.forEach((p) => {
      p.sprite.visible = false;
      p.age = p.maxAge;
    });
  }

  private spawnConvoy() {
    this.clearDynamicActors();

    // 7 technical pickup trucks advancing East (+X) from the western Sahara approach toward the new Berm (X ≈ 281.7..292)
    const formations: [number, number, number, number][] = [
      // [startX, startZ, stopX, lateralTargetZ]
      [152, 18.0, 266, 18.0],
      [160, 28.0, 267, 27.0],
      [162, 9.0, 269, 10.5],
      [146, 38.0, 264, 35.0],
      [156, 2.5, 271, 4.5],
      [138, 48.0, 262, 43.0],
      [134, 17.5, 259, 18.8],
    ];

    formations.forEach(([sx, sz, stopX, targetZ], i) => {
      const rig = createTechnicalTruck(i, this.textures);
      const y = this.sampleMapHeight(sx, sz);
      rig.group.position.set(sx, y, sz);
      rig.group.rotation.y = Math.PI / 2; // nose faces East (+X) toward the Berm
      this.scene.add(rig.group);

      const origColors = rig.bodyMaterials.map((m) => m.color.clone());
      const baseSpeed = 4.2 + (i % 3) * 0.6;

      this.technicals.push({
        id: i,
        rig,
        pos: new THREE.Vector3(sx, y, sz),
        yaw: Math.PI / 2,
        baseSpeed,
        speed: baseSpeed,
        stopX,
        lateralTargetZ: targetZ,
        destroyed: false,
        disembarked: false,
        dustTimer: Math.random() * 0.25,
        smokeTimer: 0,
        fireTimer: 0.4 + Math.random() * 0.6,
        origColors,
        lockedPulse: 0,
      });
    });

    this.ammo = INITIAL_AMMO;
    this.destroyedCount = 0;
    this.signalQuality = 1;
    this.vrProgress = 0;
    this.promptRemoveVr = false;
    this.lockedTargetId = null;
    this.prevLockedId = null;

    // Reset on-foot server/command room & rifle combat state
    this.hasGear = false;
    this.rifleAmmo = this.rifleMagSize;
    this.reloading = false;
    this.reloadTimer = 0;
    this.adsHeld = false;
    this.adsToggle = false;
    this.adsBlend = 0;
    this.fireCooldown = 0;
    this.rifleRecoil = 0;
    this.rifleFlashTimer = 0;
    this.walkBob = 0;
    this.stepTimer = 0;
    this.hitMarker = 'none';
    this.hitMarkerTimer = 0;
    this.interactPrompt = '';
    this.headshots = 0;
    this.enemiesTotal = 0;
    this.droneRearmSec = 120;
    this.combatStarted = false;
    this.playerHp = this.playerMaxHp;
    this.damageFlash = 0;
    this.lastHitWeapon = '';
    this.playerMoving = false;
    this.playerSprinting = false;
    this.losExposedTime = 0;
    this.playerJumpY = 0;
    this.playerVelY = 0;
    this.playerGrounded = true;
    this.crouching = false;
    this.eyeOffset = 1.66;
    this.leanOffset = 0;
    this.leanRoll = 0;
    this.peekUpOffset = 0;
    this.playerPos.set(338.2, MAIN_FLOOR_Y + 1.66, 20.15);
    this.playerYaw = Math.PI;
    this.playerPitch = -0.16;
    if (this.deskProps) this.deskProps.group.visible = true;
    if (this.rifleVm) {
      this.rifleVm.group.visible = false;
      this.rifleVm.muzzleFlash.visible = false;
    }
    if (this.rifleLight) this.rifleLight.intensity = 0;
    if (document.pointerLockElement === this.renderer.domElement) {
      try {
        document.exitPointerLock?.();
      } catch {
        // ignore pointer lock exit failures inside sandboxed iframes
      }
    }

    this.drone.missiles.forEach((m) => {
      m.visible = true;
    });
    this.drone.group.visible = true;
  }

  // ------------------------------------------------------------------
  // PUBLIC CONTROLS FOR REACT UI
  // ------------------------------------------------------------------

  startIntro() {
    if (!this.mapLoaded) return;
    this.sound.unlock();
    this.setPhase('intro_brother_a');
  }

  advanceIntro() {
    this.sound.unlock();
    if (this.phase === 'intro_brother_a') {
      this.setPhase('intro_brother_b');
    } else if (this.phase === 'intro_brother_b') {
      this.beginDronePlay();
    }
  }

  skipToDrone() {
    if (!this.mapLoaded) return;
    this.sound.unlock();
    if (this.desertMapRoot) this.desertMapRoot.visible = false;
    if (this.bankMapRoot) this.bankMapRoot.visible = false;
    if (this.bankLightsGroup) this.bankLightsGroup.visible = false;
    if (this.fesMapRoot) this.fesMapRoot.visible = false;
    this.ghostMode = false;
    this.setPrologueSceneVisible(true);
    this.beginDronePlay();
  }

  explorePrologue() {
    this.sound.unlock();
    this.clearDynamicActors();
    this.thermal = false;
    this.hasGear = false;
    this.reloading = false;
    this.adsHeld = false;
    this.adsToggle = false;
    this.adsBlend = 0;
    this.interactPrompt = '';
    this.crouching = false;
    this.eyeOffset = 1.66;
    this.playerJumpY = 0;
    this.playerVelY = 0;
    this.playerGrounded = true;
    this.leanOffset = 0;
    this.leanRoll = 0;
    this.peekUpOffset = 0;
    this.damageFlash = 0;
    this.flashExposure = 0;
    this.walkBob = 0;
    this.stepTimer = 0.08;
    this.ghostMode = false;
    this.onMotorcycle = false;
    this.nearMotorcycle = false;
    this.bikeSpeed = 0;
    if (this.bike) this.bike.group.visible = false;
    if (this.bankMapRoot) this.bankMapRoot.visible = false;
    if (this.bankLightsGroup) this.bankLightsGroup.visible = false;
    if (this.fesMapRoot) this.fesMapRoot.visible = false;
    if (this.rifleVm) this.rifleVm.group.visible = false;
    if (this.rifleLight) this.rifleLight.intensity = 0;
    if (this.deskProps) this.deskProps.group.visible = false;
    this.drone.group.visible = false;

    this.setPrologueSceneVisible(false);

    // Match the prologue overcast dusk lighting for evaluating desert_map.glb
    this.renderer.toneMappingExposure = 0.85;
    this.skyMat.uniforms.uThermal.value = 0;
    this.skyMat.uniforms.uTop.value.setHex(0x3a4652);
    this.skyMat.uniforms.uMid.value.setHex(0x6d706e);
    this.skyMat.uniforms.uHorizon.value.setHex(0x9f998e);
    this.skyMat.uniforms.uSunColor.value.setHex(0xeae2d6);
    this.fog.color.setHex(0x8e8980);
    this.fog.density = 0.0022;
    this.scene.background = new THREE.Color(0x8e8980);
    this.hemiLight.intensity = 0.58;
    this.sunLight.intensity = 1.65;
    this.sunLight.color.setHex(0xe6ddd0);
    this.sunLight.position.set(135, 82, 110);
    this.sunLight.target.position.set(270, 4, 18);
    this.rimLight.intensity = 0.30;
    if (this.bloomPass) {
      this.bloomPass.strength = 0.14;
      this.bloomPass.threshold = 1.15;
    }

    // Spawn inside the main building center bay facing South out the main entrance
    this.playerPos.set(331.5, MAIN_FLOOR_Y + 1.66, 18.0);
    this.playerYaw = Math.PI;
    this.playerPitch = -0.04;
    this.camera.position.copy(this.playerPos);
    this.camera.rotation.set(this.playerPitch, this.playerYaw, 0);
    this.camera.fov = 66;
    this.camera.updateProjectionMatrix();

    this.setSubtitle('', '', 0);
    this.setPhase('explore_prologue');

    if (this.desertLoaded && this.desertMapRoot) {
      this.desertMapRoot.visible = true;
      this.requestPointerLock();
    } else if (!this.desertLoading) {
      this.loadDesertMap();
    }
  }

  toggleGhostMode() {
    if (this.phase !== 'explore_prologue' && this.phase !== 'explore_bank') return;
    this.ghostMode = !this.ghostMode;
    this.crouching = false;
    if (!this.ghostMode) {
      if (this.phase === 'explore_bank') {
        const feetY = this.playerPos.y - this.eyeOffset;
        const floorY = this.sampleBankFloor(this.playerPos.x, this.playerPos.z, feetY);
        const targetEyeY = floorY + this.eyeOffset;
        if (this.playerPos.y <= targetEyeY) {
          this.playerPos.y = targetEyeY;
          this.playerVelY = 0;
          this.playerGrounded = true;
        } else {
          this.playerVelY = 0;
          this.playerGrounded = false;
        }
      } else {
        // Transition cleanly back to gravity/walking from current altitude
        const floorY = this.sampleDesertFloor(this.playerPos.x, this.playerPos.z);
        const targetEyeY = floorY + this.eyeOffset;
        if (this.playerPos.y <= targetEyeY) {
          this.playerPos.y = targetEyeY;
          this.playerJumpY = 0;
          this.playerVelY = 0;
          this.playerGrounded = true;
        } else {
          this.playerJumpY = this.playerPos.y - targetEyeY;
          this.playerVelY = 0;
          this.playerGrounded = false;
        }
      }
    }
    this.emitHud();
  }

  exploreBank() {
    this.sound.unlock();
    this.clearDynamicActors();
    this.thermal = false;
    this.hasGear = false;
    this.reloading = false;
    this.adsHeld = false;
    this.adsToggle = false;
    this.adsBlend = 0;
    this.interactPrompt = '';
    this.crouching = false;
    this.eyeOffset = 1.66;
    this.playerJumpY = 0;
    this.playerVelY = 0;
    this.playerGrounded = true;
    this.leanOffset = 0;
    this.leanRoll = 0;
    this.peekUpOffset = 0;
    this.damageFlash = 0;
    this.flashExposure = 0;
    this.walkBob = 0;
    this.stepTimer = 0.08;
    this.ghostMode = false;
    this.onMotorcycle = false;
    this.nearMotorcycle = false;
    this.bikeSpeed = 0;
    if (this.bike) this.bike.group.visible = false;
    if (this.desertMapRoot) this.desertMapRoot.visible = false;
    if (this.fesMapRoot) this.fesMapRoot.visible = false;
    if (this.rifleVm) this.rifleVm.group.visible = false;
    if (this.rifleLight) this.rifleLight.intensity = 0;
    if (this.deskProps) this.deskProps.group.visible = false;
    this.drone.group.visible = false;

    this.setPrologueSceneVisible(false);

    // Balanced overcast afternoon daylight matching the gritty aesthetic without washing out interiors
    this.renderer.toneMappingExposure = 0.84;
    this.skyMat.uniforms.uThermal.value = 0;
    this.skyMat.uniforms.uTop.value.setHex(0x2f3b47);
    this.skyMat.uniforms.uMid.value.setHex(0x5a6268);
    this.skyMat.uniforms.uHorizon.value.setHex(0x8a8984);
    this.skyMat.uniforms.uSunColor.value.setHex(0xe5ddd1);
    this.fog.color.setHex(0x7c7b76);
    this.fog.density = 0.0035;
    this.scene.background = new THREE.Color(0x7c7b76);
    this.hemiLight.intensity = 0.56;
    this.sunLight.intensity = 1.55;
    this.sunLight.color.setHex(0xe8dfd2);
    this.sunLight.position.set(-45, 70, 55);
    this.sunLight.target.position.set(0, 0, 0);
    this.rimLight.intensity = 0.26;
    if (this.bloomPass) {
      this.bloomPass.strength = 0.08;
      this.bloomPass.threshold = 1.15;
    }

    this.playerPos.set(BANK_SPAWN[0], BANK_SPAWN[1] + 1.66, BANK_SPAWN[2]);
    this.playerYaw = 0; // Facing North (-Z) straight into front entrance
    this.playerPitch = 0.0;
    this.bankFloorLabel = 'GF · LOBBY & TELLERS';
    this.camera.position.copy(this.playerPos);
    this.camera.rotation.set(this.playerPitch, this.playerYaw, 0);
    this.camera.fov = 68;
    this.camera.updateProjectionMatrix();

    this.setSubtitle('', '', 0);
    this.setPhase('explore_bank');

    if (this.bankLoaded && this.bankMapRoot) {
      this.bankMapRoot.visible = true;
      if (this.bankLightsGroup) this.bankLightsGroup.visible = true;
      this.requestPointerLock();
    } else if (!this.bankLoading) {
      this.loadBankMap();
    }
  }

  private loadBankMap() {
    this.bankLoading = true;
    this.bankError = null;
    this.emitHud();

    const loader = new GLTFLoader();
    loader.load(
      BANK_GLB_URL,
      (gltf) => {
        if (this.disposed) return;
        const root = gltf.scene;

        root.traverse((obj) => {
          if (!('isMesh' in obj && (obj as THREE.Mesh).isMesh)) return;
          const mesh = obj as THREE.Mesh;
          const name = `${mesh.parent?.name || ''} ${mesh.name || ''}`;
          const isGlass = /glass/i.test(name);
          const isStreet = /street|sidewalk/i.test(name);

          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const mat of mats) {
            if (mat instanceof THREE.MeshStandardMaterial) {
              mat.envMapIntensity = isGlass ? 0.45 : 0.25;
              mat.needsUpdate = true;
            }
          }

          mesh.receiveShadow = !this.isSoftwareGl && !isGlass;
          mesh.castShadow = !this.isSoftwareGl && !isGlass && !isStreet;
        });

        this.bankMapRoot = root;
        this.bankMapRoot.visible = this.phase === 'explore_bank';
        this.scene.add(root);

        // Interior practical fill lights so B2, B1, GF, and F1 read clearly without harsh glare
        const lights = new THREE.Group();
        const addFill = (
          x: number,
          y: number,
          z: number,
          color: number,
          intensity: number,
          distance: number
        ) => {
          const p = new THREE.PointLight(color, intensity, distance, 1.55);
          p.position.set(x, y, z);
          lights.add(p);
        };
        // B2 — Main Vault & Staging Hall
        addFill(0, -4.8, -6.5, 0xe8d5b5, 22, 24);
        addFill(0, -4.8, 8.2, 0xcbd8e6, 20, 26);
        addFill(-15.4, -5.0, -6.5, 0xd8dfe8, 14, 18);
        addFill(13.2, -5.0, -1.0, 0xbcd4e6, 12, 16);
        // B1 — Small Vault, Server Room, Corridor, Safe Offices
        addFill(-7.5, -1.1, -7.5, 0xe6dcc8, 18, 18);
        addFill(5.8, -1.1, -7.5, 0xbde3f2, 22, 20);
        addFill(0, -1.1, 0.7, 0xd8dde3, 18, 26);
        addFill(0.75, -1.1, 8.2, 0xe8dec9, 16, 22);
        addFill(-15.0, -1.1, 7.5, 0xe8c7b8, 12, 16);
        addFill(15.5, -1.0, -6.0, 0xd8dde3, 14, 16);
        // GF — Lobby, Tellers, Security Room, West Offices
        addFill(0, 3.2, 2.0, 0xf0ebe1, 20, 30);
        addFill(13.6, 3.1, 1.5, 0xb6d6ea, 16, 16);
        addFill(-14.0, 3.1, 4.8, 0xeae3d5, 14, 20);
        // F1 — Overlook Mezzanine & Windowed Offices
        addFill(0, 7.0, -7.2, 0xf0ebe1, 16, 24);
        addFill(-14.0, 7.0, -1.0, 0xeae3d5, 14, 22);
        addFill(14.0, 7.0, 7.2, 0xeee4cf, 14, 20);

        this.bankLightsGroup = lights;
        this.bankLightsGroup.visible = this.phase === 'explore_bank';
        this.scene.add(lights);

        if (!this.isSoftwareGl) {
          this.renderer.compile(this.scene, this.camera);
        }

        this.bankLoaded = true;
        this.bankLoading = false;
        this.bankError = null;
        this.emitHud();
        if (this.phase === 'explore_bank') {
          this.requestPointerLock();
        }
      },
      undefined,
      (err) => {
        if (this.disposed) return;
        console.error('Failed to load moorish_bank.glb:', err);
        this.bankLoading = false;
        this.bankError = 'Unable to load moorish_bank.glb.';
        this.emitHud();
      }
    );
  }

  private sampleBankFloor(x: number, z: number, feetY: number): number {
    let bestY = -0.18; // Street fallback outside building
    let found = false;

    for (let i = 0; i < BANK_STAIRS.length; i++) {
      const s = BANK_STAIRS[i];
      if (x >= s.minX && x <= s.maxX && z >= s.minZ - 0.1 && z <= s.maxZ + 0.1) {
        const span = s.zEnd - s.zStart;
        const t = Math.abs(span) > 1e-4 ? THREE.MathUtils.clamp((z - s.zStart) / span, 0, 1) : 0;
        const sy = s.yStart + t * (s.yEnd - s.yStart);
        if (sy <= feetY + 1.08 && (!found || sy > bestY)) {
          bestY = sy;
          found = true;
        }
      }
    }

    for (let i = 0; i < BANK_FLOOR_SLABS.length; i++) {
      const f = BANK_FLOOR_SLABS[i];
      if (x >= f.minX - 0.06 && x <= f.maxX + 0.06 && z >= f.minZ - 0.06 && z <= f.maxZ + 0.06) {
        if (f.y <= feetY + 0.95 && (!found || f.y > bestY)) {
          bestY = f.y;
          found = true;
        }
      }
    }

    return found ? bestY : -0.18;
  }

  private resolveBankCollisions(
    x: number,
    z: number,
    feetY: number,
    headY: number,
    radius: number
  ): [number, number] {
    let rx = x;
    let rz = z;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < BANK_COLLIDERS.length; i++) {
        const c = BANK_COLLIDERS[i];
        // Vertical filter keeps each floor's walls/cover isolated cleanly
        if (feetY >= c.maxY - 0.18 || headY <= c.minY + 0.1) continue;
        const cx = THREE.MathUtils.clamp(rx, c.minX, c.maxX);
        const cz = THREE.MathUtils.clamp(rz, c.minZ, c.maxZ);
        const dx = rx - cx;
        const dz = rz - cz;
        const distSq = dx * dx + dz * dz;
        if (distSq >= radius * radius) continue;

        if (distSq > 1e-8) {
          const dist = Math.sqrt(distSq);
          const push = radius - dist;
          rx += (dx / dist) * push;
          rz += (dz / dist) * push;
        } else {
          // Inside box: push out along nearest face
          const dMinX = Math.abs(rx - c.minX);
          const dMaxX = Math.abs(c.maxX - rx);
          const dMinZ = Math.abs(rz - c.minZ);
          const dMaxZ = Math.abs(c.maxZ - rz);
          const m = Math.min(dMinX, dMaxX, dMinZ, dMaxZ);
          if (m === dMinX) rx = c.minX - radius;
          else if (m === dMaxX) rx = c.maxX + radius;
          else if (m === dMinZ) rz = c.minZ - radius;
          else rz = c.maxZ + radius;
        }
      }
    }
    return [rx, rz];
  }

  private updateBankFloorLabel(feetY: number) {
    if (feetY >= 7.2) this.bankFloorLabel = 'ROOF · SKYLIGHT & HATCH';
    else if (feetY >= 3.0) this.bankFloorLabel = 'F1 · OFFICES & OVERLOOK';
    else if (feetY >= -1.2) this.bankFloorLabel = 'GF · LOBBY & TELLERS';
    else if (feetY >= -5.5) this.bankFloorLabel = 'B1 · SMALL VAULT & SERVERS';
    else this.bankFloorLabel = 'B2 · MAIN VAULT';
  }

  private updateExploreBank(dt: number) {
    if (this.keys.has('ArrowLeft')) this.playerYaw += dt * 1.9;
    if (this.keys.has('ArrowRight')) this.playerYaw -= dt * 1.9;

    const fwdX = -Math.sin(this.playerYaw);
    const fwdZ = -Math.cos(this.playerYaw);
    const rightX = Math.cos(this.playerYaw);
    const rightZ = -Math.sin(this.playerYaw);

    let moveF = 0;
    let moveR = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveF += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveF -= 1;
    if (this.keys.has('KeyD')) moveR += 1;
    if (this.keys.has('KeyA')) moveR -= 1;

    if (this.ghostMode) {
      const fast = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
      const flySpeed = fast ? 18.0 : 8.5;
      const cosPitch = Math.cos(this.playerPitch);
      const sinPitch = Math.sin(this.playerPitch);

      let vx = 0;
      let vy = 0;
      let vz = 0;
      if (moveF !== 0 || moveR !== 0) {
        const len = Math.hypot(moveF, moveR);
        const f = moveF / len;
        const r = moveR / len;
        vx += (fwdX * cosPitch * f + rightX * r) * flySpeed;
        vy += sinPitch * f * flySpeed;
        vz += (fwdZ * cosPitch * f + rightZ * r) * flySpeed;
      }
      if (this.keys.has('Space')) vy += flySpeed;
      if (this.keys.has('KeyC')) vy -= flySpeed;

      this.playerPos.x = THREE.MathUtils.clamp(this.playerPos.x + vx * dt, -60, 60);
      this.playerPos.y = THREE.MathUtils.clamp(this.playerPos.y + vy * dt, -20, 42);
      this.playerPos.z = THREE.MathUtils.clamp(this.playerPos.z + vz * dt, -50, 50);
      this.updateBankFloorLabel(this.playerPos.y - this.eyeOffset);
      this.camera.position.copy(this.playerPos);
      this.camera.rotation.set(this.playerPitch, this.playerYaw, 0);
      return;
    }

    const moving = moveF !== 0 || moveR !== 0;
    const sprinting =
      moving &&
      !this.crouching &&
      (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'));
    const moveSpeed = this.crouching ? 3.2 : sprinting ? 7.6 : 4.8;

    const targetEyeOffset = this.crouching ? 1.02 : 1.66;
    this.eyeOffset = THREE.MathUtils.damp(this.eyeOffset, targetEyeOffset, 12, dt);

    const feetYBefore = this.playerPos.y - this.eyeOffset;
    if (moving) {
      const len = Math.hypot(moveF, moveR);
      const nx = (fwdX * (moveF / len) + rightX * (moveR / len)) * moveSpeed * dt;
      const nz = (fwdZ * (moveF / len) + rightZ * (moveR / len)) * moveSpeed * dt;
      const [rx, rz] = this.resolveBankCollisions(
        this.playerPos.x + nx,
        this.playerPos.z + nz,
        feetYBefore,
        feetYBefore + this.eyeOffset + 0.12,
        0.32
      );
      this.playerPos.x = THREE.MathUtils.clamp(rx, BANK_BOUNDS.minX, BANK_BOUNDS.maxX);
      this.playerPos.z = THREE.MathUtils.clamp(rz, BANK_BOUNDS.minZ, BANK_BOUNDS.maxZ);

      if (this.playerGrounded && this.bankLoaded) {
        this.walkBob += dt * (this.crouching ? 6.0 : sprinting ? 11.0 : 8.2);
        this.stepTimer -= dt;
        if (this.stepTimer <= 0) {
          this.stepTimer = this.crouching ? 0.56 : sprinting ? 0.30 : 0.44;
          this.sound.playFootstep(false);
        }
      }
    } else {
      this.stepTimer = 0.08;
    }

    const floorY = this.sampleBankFloor(this.playerPos.x, this.playerPos.z, feetYBefore);
    const targetEyeY = floorY + this.eyeOffset;

    if (this.playerGrounded) {
      if (feetYBefore - floorY > 0.65) {
        this.playerGrounded = false;
        this.playerVelY = 0;
      } else {
        this.playerPos.y = THREE.MathUtils.damp(this.playerPos.y, targetEyeY, 20, dt);
      }
    }

    if (!this.playerGrounded) {
      this.playerVelY -= 20.5 * dt;
      this.playerPos.y += this.playerVelY * dt;
      if (this.playerPos.y <= targetEyeY && this.playerVelY <= 0) {
        this.playerPos.y = targetEyeY;
        this.playerVelY = 0;
        this.playerGrounded = true;
      }
    }

    this.updateBankFloorLabel(this.playerPos.y - this.eyeOffset);
    const bobY =
      moving && this.bankLoaded && this.playerGrounded
        ? Math.sin(this.walkBob) * (this.crouching ? 0.012 : 0.02)
        : Math.sin(this.totalTime * 1.4) * 0.005;
    this.camera.position.set(this.playerPos.x, this.playerPos.y + bobY, this.playerPos.z);
    this.camera.rotation.set(this.playerPitch, this.playerYaw, 0);
  }

  private sampleDesertFloor(x: number, z: number): number {
    if (
      x >= MAIN_MIN_X &&
      x <= MAIN_MAX_X &&
      z >= MAIN_MIN_Z &&
      z <= MAIN_MAX_Z
    ) {
      return MAIN_FLOOR_Y;
    }
    const grid = this.desertHeightGrid;
    if (!grid) return 2.0;
    const res = this.desertGridRes;
    const stride = res + 1;
    const min = this.desertGridMin;
    const span = this.desertGridMax - min;
    const fx = THREE.MathUtils.clamp(((x - min) / span) * res, 0, res - 0.001);
    const fz = THREE.MathUtils.clamp(((z - min) / span) * res, 0, res - 0.001);
    const x0 = Math.floor(fx);
    const z0 = Math.floor(fz);
    const tx = fx - x0;
    const tz = fz - z0;
    const i00 = z0 * stride + x0;
    const h0 = grid[i00] + (grid[i00 + 1] - grid[i00]) * tx;
    const h1 = grid[i00 + stride] + (grid[i00 + stride + 1] - grid[i00 + stride]) * tx;
    let h = h0 + (h1 - h0) * tz;

    for (let i = 0; i < this.desertDeckBoxes.length; i++) {
      const box = this.desertDeckBoxes[i];
      if (x >= box.min.x && x <= box.max.x && z >= box.min.z && z <= box.max.z) {
        if (box.max.y > h) h = box.max.y;
      }
    }
    return h;
  }

  private loadDesertMap() {
    this.desertLoading = true;
    this.desertError = null;
    this.emitHud();

    const loader = new GLTFLoader();
    loader.load(
      DESERT_MAP_GLB_URL,
      (gltf) => {
        if (this.disposed) return;
        const root = gltf.scene;

        const texPool = {
          sandAlbedo: this.cloneTex(this.textures.sandAlbedo, 1, 1),
          sandBump: this.cloneTex(this.textures.sandBump, 1, 1),
          sandRough: this.cloneTex(this.textures.sandRough, 1, 1),
          concreteAlbedo: this.cloneTex(this.textures.concreteAlbedo, 1, 1),
          concreteRough: this.cloneTex(this.textures.concreteRough, 1, 1),
          sandbagAlbedo: this.cloneTex(this.textures.sandbagAlbedo, 1, 1),
          metalDustyAlbedo: this.cloneTex(this.textures.metalDustyAlbedo, 1, 1),
        };
        const matCache = new Map<string, THREE.MeshStandardMaterial>();
        const getMaterial = (orig: THREE.Material | undefined): THREE.MeshStandardMaterial => {
          const key = orig?.name || 'Sand - warm ochre and golden grains';
          let cached = matCache.get(key);
          if (!cached) {
            cached = this.buildMappedMaterial(key, texPool);
            matCache.set(key, cached);
          }
          return cached;
        };

        const terrainMeshes: THREE.Mesh[] = [];
        const deckMeshes: THREE.Mesh[] = [];
        const wallBoxes: WallBox[] = [];
        const tmpBox = new THREE.Box3();

        root.traverse((obj) => {
          if (!('isMesh' in obj && (obj as THREE.Mesh).isMesh)) return;
          const mesh = obj as THREE.Mesh;
          const meshName = `${mesh.parent?.name || ''} ${mesh.name || ''}`;
          const isTerrainSurface = /terrain|berm|wadi|track/i.test(meshName);
          const isDeckLike =
            /bridge deck|ground_building_floor|ground_yard|floor pad|compacted yard apron|compacted-earth pad/i.test(
              meshName
            );

          if (!mesh.geometry.attributes.uv) {
            this.ensurePlanarUvs(mesh, isTerrainSurface ? 22 : 8);
          }
          if (Array.isArray(mesh.material)) {
            mesh.material = mesh.material.map((m) => getMaterial(m));
          } else {
            mesh.material = getMaterial(mesh.material);
          }

          const triCount = mesh.geometry.index
            ? mesh.geometry.index.count / 3
            : (mesh.geometry.attributes.position?.count ?? 0) / 3;
          const isHeavyProp = !isTerrainSurface && triCount > 4000;

          mesh.receiveShadow = !this.isSoftwareGl;
          mesh.castShadow =
            !this.isSoftwareGl &&
            !isHeavyProp &&
            !/terrain|berm|wadi|track|apron|ground_/i.test(meshName);

          if (isTerrainSurface) terrainMeshes.push(mesh);
          else if (isDeckLike) deckMeshes.push(mesh);
        });

        this.desertMapRoot = root;
        this.desertMapRoot.visible = this.phase === 'explore_prologue';
        this.scene.add(root);
        root.updateMatrixWorld(true);

        // Bake full 800m × 800m heightfield for desert_map.glb so walking covers the entire map
        const res = this.desertGridRes;
        const stride = res + 1;
        const min = this.desertGridMin;
        const max = this.desertGridMax;
        const span = max - min;
        const grid = new Float32Array(stride * stride);
        grid.fill(-1e9);
        for (const mesh of terrainMeshes) {
          const pos = mesh.geometry?.attributes?.position;
          if (!pos) continue;
          mesh.updateWorldMatrix(true, false);
          const mw = mesh.matrixWorld;
          const step = this.isSoftwareGl && pos.count > 100000 ? 2 : 1;
          for (let i = 0; i < pos.count; i += step) {
            _v1.fromBufferAttribute(pos, i).applyMatrix4(mw);
            const ix = Math.round(((_v1.x - min) / span) * res);
            const iz = Math.round(((_v1.z - min) / span) * res);
            if (ix >= 0 && ix <= res && iz >= 0 && iz <= res) {
              const idx = iz * stride + ix;
              if (_v1.y > grid[idx]) grid[idx] = _v1.y;
            }
          }
        }
        for (let pass = 0; pass < 4; pass++) {
          for (let iz = 0; iz <= res; iz++) {
            for (let ix = 0; ix <= res; ix++) {
              const idx = iz * stride + ix;
              if (grid[idx] > -1e8) continue;
              let sum = 0;
              let cnt = 0;
              if (ix > 0 && grid[idx - 1] > -1e8) { sum += grid[idx - 1]; cnt++; }
              if (ix < res && grid[idx + 1] > -1e8) { sum += grid[idx + 1]; cnt++; }
              if (iz > 0 && grid[idx - stride] > -1e8) { sum += grid[idx - stride]; cnt++; }
              if (iz < res && grid[idx + stride] > -1e8) { sum += grid[idx + stride]; cnt++; }
              if (cnt > 0) grid[idx] = sum / cnt;
            }
          }
        }
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] <= -1e8) grid[i] = 2.0;
        }
        this.desertHeightGrid = grid;
        this.desertDeckBoxes = deckMeshes.map((m) => {
          m.updateWorldMatrix(true, false);
          return new THREE.Box3().setFromObject(m);
        });

        // Extract exact world-space wall/cover/sandbag colliders for desert_map.glb
        root.traverse((obj) => {
          if (!('isMesh' in obj && (obj as THREE.Mesh).isMesh)) return;
          const mesh = obj as THREE.Mesh;
          const name = `${mesh.parent?.name || ''} ${mesh.name || ''}`;
          if (/lintel/i.test(name)) return;
          if (
            !/wall_ext_|wall_int_|cover_low_perimeter|fighting position \d+ (front|side) sandbag/i.test(
              name
            )
          ) {
            return;
          }
          tmpBox.setFromObject(mesh);
          if (!tmpBox.isEmpty()) {
            wallBoxes.push({
              minX: tmpBox.min.x,
              maxX: tmpBox.max.x,
              minY: tmpBox.min.y,
              maxY: tmpBox.max.y,
              minZ: tmpBox.min.z,
              maxZ: tmpBox.max.z,
            });
          }
        });
        this.desertWallBoxes = wallBoxes;

        if (!this.isSoftwareGl) {
          this.renderer.compile(this.scene, this.camera);
        }

        this.desertLoaded = true;
        this.desertLoading = false;
        this.desertError = null;
        this.emitHud();
        if (this.phase === 'explore_prologue') {
          this.requestPointerLock();
        }
      },
      undefined,
      (err) => {
        if (this.disposed) return;
        console.error('Failed to load desert_map.glb:', err);
        this.desertLoading = false;
        this.desertError = 'Unable to load desert_map.glb.';
        this.emitHud();
      }
    );
  }

  private updateExplorePrologue(dt: number) {
    if (this.keys.has('ArrowLeft')) this.playerYaw += dt * 1.9;
    if (this.keys.has('ArrowRight')) this.playerYaw -= dt * 1.9;

    const fwdX = -Math.sin(this.playerYaw);
    const fwdZ = -Math.cos(this.playerYaw);
    const rightX = Math.cos(this.playerYaw);
    const rightZ = -Math.sin(this.playerYaw);

    let moveF = 0;
    let moveR = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveF += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveF -= 1;
    if (this.keys.has('KeyD')) moveR += 1;
    if (this.keys.has('KeyA')) moveR -= 1;

    if (this.ghostMode) {
      const fast = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
      const flySpeed = fast ? 32.0 : 12.0;
      const cosPitch = Math.cos(this.playerPitch);
      const sinPitch = Math.sin(this.playerPitch);

      let vx = 0;
      let vy = 0;
      let vz = 0;

      if (moveF !== 0 || moveR !== 0) {
        const len = Math.hypot(moveF, moveR);
        const f = moveF / len;
        const r = moveR / len;
        vx += (fwdX * cosPitch * f + rightX * r) * flySpeed;
        vy += sinPitch * f * flySpeed;
        vz += (fwdZ * cosPitch * f + rightZ * r) * flySpeed;
      }
      if (this.keys.has('Space')) vy += flySpeed;
      if (this.keys.has('KeyC')) vy -= flySpeed;

      this.playerPos.x = THREE.MathUtils.clamp(this.playerPos.x + vx * dt, -420, 420);
      this.playerPos.y = THREE.MathUtils.clamp(this.playerPos.y + vy * dt, -20, 260);
      this.playerPos.z = THREE.MathUtils.clamp(this.playerPos.z + vz * dt, -420, 420);
      this.camera.position.copy(this.playerPos);
      this.camera.rotation.set(this.playerPitch, this.playerYaw, 0);
      return;
    }

    const moving = moveF !== 0 || moveR !== 0;
    const sprinting =
      moving &&
      !this.crouching &&
      (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'));
    const moveSpeed = this.crouching ? 4.0 : sprinting ? 10.5 : 6.2;

    if (moving) {
      const len = Math.hypot(moveF, moveR);
      const nx = (fwdX * (moveF / len) + rightX * (moveR / len)) * moveSpeed * dt;
      const nz = (fwdZ * (moveF / len) + rightZ * (moveR / len)) * moveSpeed * dt;
      const feetY = this.playerPos.y - this.eyeOffset;
      const [rx, rz] = this.resolveWallCollisions(
        this.playerPos.x + nx,
        this.playerPos.z + nz,
        0.32,
        this.desertWallBoxes,
        feetY
      );
      this.playerPos.x = THREE.MathUtils.clamp(rx, -390, 390);
      this.playerPos.z = THREE.MathUtils.clamp(rz, -390, 390);

      if (this.playerGrounded && this.desertLoaded) {
        this.walkBob += dt * (this.crouching ? 6.2 : sprinting ? 11.5 : 8.5);
        this.stepTimer -= dt;
        if (this.stepTimer <= 0) {
          this.stepTimer = this.crouching ? 0.58 : sprinting ? 0.31 : 0.44;
          const inside =
            this.playerPos.x >= MAIN_MIN_X &&
            this.playerPos.x <= MAIN_MAX_X &&
            this.playerPos.z >= MAIN_MIN_Z &&
            this.playerPos.z <= MAIN_MAX_Z;
          this.sound.playFootstep(!inside);
        }
      }
    } else {
      this.stepTimer = 0.08;
    }

    const floorY = this.sampleDesertFloor(this.playerPos.x, this.playerPos.z);

    if (!this.playerGrounded || this.playerVelY > 0) {
      this.playerVelY -= 20.5 * dt;
      this.playerJumpY += this.playerVelY * dt;
      if (this.playerJumpY <= 0) {
        this.playerJumpY = 0;
        this.playerVelY = 0;
        this.playerGrounded = true;
      }
    }

    const targetEyeOffset = this.crouching ? 1.02 : 1.66;
    this.eyeOffset = THREE.MathUtils.damp(this.eyeOffset, targetEyeOffset, 12, dt);
    const targetEyeY = floorY + this.eyeOffset + this.playerJumpY;
    this.playerPos.y = THREE.MathUtils.damp(this.playerPos.y, targetEyeY, 18, dt);

    const bobY =
      moving && this.desertLoaded && this.playerGrounded
        ? Math.sin(this.walkBob) * (this.crouching ? 0.014 : 0.024)
        : Math.sin(this.totalTime * 1.4) * 0.006;
    this.camera.position.set(this.playerPos.x, this.playerPos.y + bobY, this.playerPos.z);
    this.camera.rotation.set(this.playerPitch, this.playerYaw, 0);
  }

  skipToAct1() {
    this.sound.unlock();
    this.clearDynamicActors();
    this.thermal = false;
    this.hasGear = false;
    this.reloading = false;
    this.adsHeld = false;
    this.adsToggle = false;
    this.adsBlend = 0;
    this.interactPrompt = '';
    this.crouching = false;
    this.eyeOffset = 1.66;
    this.playerJumpY = 0;
    this.playerVelY = 0;
    this.playerGrounded = true;
    this.leanOffset = 0;
    this.leanRoll = 0;
    this.peekUpOffset = 0;
    this.damageFlash = 0;
    this.flashExposure = 0;
    this.walkBob = 0;
    this.stepTimer = 0.08;
    if (this.desertMapRoot) this.desertMapRoot.visible = false;
    if (this.bankMapRoot) this.bankMapRoot.visible = false;
    if (this.bankLightsGroup) this.bankLightsGroup.visible = false;
    this.ghostMode = false;
    if (this.rifleVm) this.rifleVm.group.visible = false;
    if (this.rifleLight) this.rifleLight.intensity = 0;
    if (this.deskProps) this.deskProps.group.visible = false;
    this.drone.group.visible = false;

    this.setPrologueSceneVisible(false);

    // Balanced overcast late-afternoon lighting for Downtown Fes (prevents bright plaster washout)
    this.renderer.toneMappingExposure = 0.78;
    this.skyMat.uniforms.uThermal.value = 0;
    this.skyMat.uniforms.uTop.value.setHex(0x28333e);
    this.skyMat.uniforms.uMid.value.setHex(0x4c545b);
    this.skyMat.uniforms.uHorizon.value.setHex(0x74787a);
    this.skyMat.uniforms.uSunColor.value.setHex(0xd4c7b4);
    this.fog.color.setHex(0x74787a);
    this.fog.density = 0.00085;
    this.scene.background = new THREE.Color(0x74787a);
    this.hemiLight.intensity = 0.45;
    this.sunLight.intensity = 1.25;
    this.sunLight.color.setHex(0xe2d4bf);
    this.sunLight.position.set(-140, 180, 110);
    this.sunLight.target.position.set(0, 0, 0);
    this.rimLight.intensity = 0.22;
    if (this.bloomPass) {
      this.bloomPass.strength = 0.04;
      this.bloomPass.threshold = 1.6;
    }

    // Spawn at real Place Florence intersection looking down the main boulevard
    this.fesTopView = false;
    this.fesTopPos.set(0, 820, -90);
    this.playerPos.set(FES_SPAWN[0], 1.66, FES_SPAWN[1]);
    this.playerYaw = -0.58;
    this.playerPitch = 0.02;
    this.camera.position.copy(this.playerPos);
    this.camera.rotation.set(this.playerPitch, this.playerYaw, 0);
    this.camera.fov = 66;
    this.camera.updateProjectionMatrix();

    // Ensure motorcycle exists & parks clearly near spawn
    if (!this.bike) {
      this.bike = createMotorcycle();
      this.scene.add(this.bike.group);
    }
    const [bx, bz] = this.resolveFesPolygonCollisions(FES_SPAWN[0] + 2.8, FES_SPAWN[1] - 2.2, 1.3);
    this.bikePos.set(bx, 0, bz);
    this.bikeYaw = -0.58;
    this.bikeSpeed = 0;
    this.bikeSteer = 0;
    this.bikeLean = 0;
    this.onMotorcycle = false;
    this.nearMotorcycle = false;
    this.bike.group.position.copy(this.bikePos);
    this.bike.group.rotation.y = this.bikeYaw;
    this.bike.leanPivot.rotation.z = 0;
    this.bike.frontFork.rotation.y = 0;
    this.bike.group.visible = true;

    this.setSubtitle('', '', 0);
    this.setPhase('act1_fes');

    if (this.fesLoaded && this.fesMapRoot) {
      this.fesMapRoot.visible = true;
      this.requestPointerLock();
    } else if (!this.fesLoading) {
      this.loadFesMap();
    }
  }

  toggleAct1TopView() {
    if (this.phase !== 'act1_fes') return;
    this.fesTopView = !this.fesTopView;
    if (this.fesTopView) {
      this.fog.density = 0.00018;
      this.fesTopPos.x = THREE.MathUtils.clamp(this.playerPos.x, FES_BOUNDS.minX, FES_BOUNDS.maxX);
      this.fesTopPos.z = THREE.MathUtils.clamp(this.playerPos.z, FES_BOUNDS.minZ, FES_BOUNDS.maxZ);
      this.fesTopPos.y = Math.max(this.fesTopPos.y, 680);
      if (document.pointerLockElement === this.renderer.domElement) {
        try {
          document.exitPointerLock();
        } catch {
          // ignore
        }
      }
    } else {
      this.fog.density = 0.00085;
      this.camera.fov = 66;
      this.camera.updateProjectionMatrix();
    }
    this.emitHud();
  }

  toggleMotorcycle() {
    if (this.phase !== 'act1_fes' || !this.bike || this.fesTopView) return;
    if (this.onMotorcycle) {
      // Dismount to left side of bike, pushed out of nearby buildings
      this.onMotorcycle = false;
      const rightX = Math.cos(this.bikeYaw);
      const rightZ = -Math.sin(this.bikeYaw);
      const [dx, dz] = this.resolveFesPolygonCollisions(
        this.bikePos.x - rightX * 1.45,
        this.bikePos.z - rightZ * 1.45,
        0.4
      );
      this.playerPos.set(dx, 1.66, dz);
      this.playerYaw = this.bikeYaw;
      this.playerPitch = 0.0;
      this.playerGrounded = true;
      this.playerJumpY = 0;
      this.playerVelY = 0;
      this.crouching = false;
      this.camera.fov = 66;
      this.camera.updateProjectionMatrix();
      this.emitHud();
    } else if (this.nearMotorcycle || Math.hypot(this.playerPos.x - this.bikePos.x, this.playerPos.z - this.bikePos.z) <= 4.5) {
      this.onMotorcycle = true;
      this.crouching = false;
      this.playerGrounded = true;
      this.playerJumpY = 0;
      this.playerVelY = 0;
      const fwdX = -Math.sin(this.bikeYaw);
      const fwdZ = -Math.cos(this.bikeYaw);
      this.bikeChaseCamPos.set(
        this.bikePos.x - fwdX * 4.4,
        2.3,
        this.bikePos.z - fwdZ * 4.4
      );
      this.emitHud();
    }
  }

  private setPrologueSceneVisible(visible: boolean) {
    if (this.customMapRoot) this.customMapRoot.visible = visible;
    if (this.mapAccentsGroup) this.mapAccentsGroup.visible = visible;
    if (this.fallbackTerrain) this.fallbackTerrain.visible = visible;
    if (this.fallbackOutpost) this.fallbackOutpost.group.visible = visible;
    if (!visible) {
      this.drone.group.visible = false;
      this.technicals.forEach((t) => { t.rig.group.visible = false; });
      this.soldiers.forEach((s) => { s.rig.group.visible = false; });
    } else {
      this.technicals.forEach((t) => { t.rig.group.visible = true; });
      this.soldiers.forEach((s) => { s.rig.group.visible = true; });
    }
  }

  private loadFesMap() {
    this.fesLoading = true;
    this.fesError = null;
    this.emitHud();

    const loader = new GLTFLoader();
    loader.load(
      FES_GLB_URL,
      (gltf) => {
        if (this.disposed) return;
        const root = gltf.scene;
        root.traverse((obj) => {
          if (!('isMesh' in obj && (obj as THREE.Mesh).isMesh)) return;
          const mesh = obj as THREE.Mesh;
          const meshName = `${mesh.parent?.name || ''} ${mesh.name || ''}`;
          // Blockout GLB already stores true linear colors; keep env reflections subtle & matte
          const tuneFesMat = (mat: THREE.Material) => {
            if (!(mat instanceof THREE.MeshStandardMaterial)) return;
            if (!mat.userData.fesCalibrated) {
              mat.userData.fesCalibrated = true;
              mat.envMapIntensity = 0.14;
              mat.roughness = Math.max(mat.roughness, 0.92);
              mat.needsUpdate = true;
            }
          };
          if (Array.isArray(mesh.material)) {
            mesh.material.forEach(tuneFesMat);
          } else {
            tuneFesMat(mesh.material);
          }
          mesh.receiveShadow = !this.isSoftwareGl;
          mesh.castShadow = !this.isSoftwareGl && /Buildings_Blockout/i.test(meshName);
        });

        this.fesMapRoot = root;
        this.fesMapRoot.visible = this.phase === 'act1_fes';
        this.scene.add(root);
        root.updateMatrixWorld(true);

        if (!this.isSoftwareGl) {
          this.renderer.compile(this.scene, this.camera);
        }

        this.fesLoaded = true;
        this.fesLoading = false;
        this.fesError = null;
        this.emitHud();
        if (this.phase === 'act1_fes' && !this.fesTopView) {
          this.requestPointerLock();
        }
      },
      undefined,
      (err) => {
        if (this.disposed) return;
        console.error('Failed to load Downtown Fes map:', err);
        this.fesLoading = false;
        this.fesError = 'Unable to load Downtown Fes map.';
        this.emitHud();
      }
    );
  }

  private resolveFesPolygonCollisions(x: number, z: number, radius: number): [number, number] {
    let px = x;
    let pz = z;
    for (let i = 0; i < FES_BUILDING_POLYS.length; i++) {
      const c = FES_BUILDING_POLYS[i];
      if (px < c.b[0] - radius || px > c.b[2] + radius || pz < c.b[1] - radius || pz > c.b[3] + radius) {
        continue;
      }
      const poly = c.p;
      const n = poly.length;
      let inside = false;
      let bestDistSq = Infinity;
      let bestCx = px;
      let bestCz = pz;

      for (let a = 0, b = n - 1; a < n; b = a++) {
        const ax = poly[a][0], az = poly[a][1];
        const bx = poly[b][0], bz = poly[b][1];
        if (((az > pz) !== (bz > pz)) && (px < ((bx - ax) * (pz - az)) / (bz - az + 1e-12) + ax)) {
          inside = !inside;
        }
        const dx = bx - ax;
        const dz = bz - az;
        const lenSq = dx * dx + dz * dz;
        const t = lenSq > 1e-6 ? THREE.MathUtils.clamp(((px - ax) * dx + (pz - az) * dz) / lenSq, 0, 1) : 0;
        const cx = ax + t * dx;
        const cz = az + t * dz;
        const ddx = px - cx;
        const ddz = pz - cz;
        const dSq = ddx * ddx + ddz * ddz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestCx = cx;
          bestCz = cz;
        }
      }

      if (inside) {
        // Push outward past nearest building edge
        const d = Math.sqrt(bestDistSq);
        if (d > 1e-4) {
          px = bestCx + ((bestCx - px) / d) * radius;
          pz = bestCz + ((bestCz - pz) / d) * radius;
        } else {
          px = c.b[0] - radius;
        }
      } else if (bestDistSq < radius * radius && bestDistSq > 1e-8) {
        const d = Math.sqrt(bestDistSq);
        const push = radius - d;
        px += ((px - bestCx) / d) * push;
        pz += ((pz - bestCz) / d) * push;
      }
    }
    return [px, pz];
  }

  beginDronePlay() {
    this.sound.unlock();
    this.spawnConvoy();
    this.loiterAngle = 0.15;
    this.dronePos.set(
      228 + Math.cos(this.loiterAngle) * 34,
      78,
      18 + Math.sin(this.loiterAngle) * 24
    );
    this.droneVel.set(0, 0, 0);
    this.droneYaw = 0;
    this.dronePitch = -0.85;
    this.droneRoll = 0;
    this.camLookTarget.set(192, 3, 20);
    this.activeMissile = null;
    this.missileBoosting = false;
    this.boostHeldMouse = false;
    this.impactHoldTimer = 0;
    this.missileStaticBurst = 0;
    this.batteryVolts = 16.4;
    this.flashExposure = 0;
    this.cameraMode = 'fpv';
    this.thermal = false;
    this.applyThermalVisuals();
    this.setPhase('drone_play');
    this.setSubtitle(
      'Command',
      'Drone orbiting high overhead. Aim the camera and click to launch a guided missile.',
      6.5
    );
  }

  toggleThermal() {
    this.sound.unlock();
    this.thermal = !this.thermal;
    this.applyThermalVisuals();
    this.emitHud();
  }

  toggleCameraMode() {
    this.sound.unlock();
    this.cameraMode = this.cameraMode === 'fpv' ? 'zoom' : 'fpv';
    this.emitHud();
  }

  toggleMute() {
    this.sound.unlock();
    this.sound.setMuted(!this.sound.isMuted());
    this.emitHud();
  }

  triggerRemoveVr() {
    if (this.phase !== 'disembark') return;
    this.sound.unlock();
    this.sound.playVrRemove();
    this.promptRemoveVr = false;
    this.thermal = false;
    this.applyThermalVisuals();
    this.setSubtitle(
      'Tariq',
      'Feed is down. Grab the VR headset and rifle, then get to the Berm.',
      4.5
    );
    this.setPhase('vr_removing');
  }

  pickupGear() {
    if (this.phase !== 'command_room' || this.hasGear) return;
    this.sound.unlock();
    this.sound.playGearPickup();
    this.hasGear = true;
    this.interactPrompt = '';
    if (this.deskProps) this.deskProps.group.visible = false;
    if (this.rifleVm) this.rifleVm.group.visible = true;
    this.spawnBermDefenders();
    this.combatStarted = true;
    this.setSubtitle(
      'Command',
      'Drone bay is rearming. Clear the hostiles on the Berm.',
      5.5
    );
    this.setPhase('berm_combat');
    this.requestPointerLock();
  }

  requestPointerLock() {
    try {
      const el = this.renderer.domElement;
      if (el && document.pointerLockElement !== el && typeof el.requestPointerLock === 'function') {
        const res = el.requestPointerLock() as unknown as Promise<void> | undefined;
        if (res && typeof res.catch === 'function') {
          res.catch(() => {
            // iframe may reject pointer lock; drag-look fallback stays active
          });
        }
      }
    } catch {
      // ignore pointer lock restrictions
    }
  }

  triggerReload() {
    if (!this.hasGear || this.reloading || this.rifleAmmo >= this.rifleMagSize) return;
    if (this.phase !== 'command_room' && this.phase !== 'berm_combat') return;
    this.reloading = true;
    this.reloadTimer = 1.25;
    this.sound.playReload();
    this.emitHud();
  }

  private spawnBermDefenders() {
    this.soldiers.forEach((s) => this.scene.remove(s.rig.group));
    this.soldiers = [];

    const survivingTrucks = this.technicals.filter((t) => !t.destroyed).length;
    const count = Math.max(8, Math.min(12, survivingTrucks * 2));

    for (let i = 0; i < count; i++) {
      // Anchor defenders on the 5 fortified Fighting Positions on the Berm plus crest flanks
      const fp = FIGHTING_POSITIONS[i % FIGHTING_POSITIONS.length];
      const jitterX = (Math.random() - 0.5) * 1.4 - (i >= 5 ? 2.2 : 0);
      const jitterZ = (Math.random() - 0.5) * 2.2;
      const bestX = fp[0] + jitterX;
      const z = fp[2] + jitterZ;
      const bestY =
        i < 5
          ? Math.max(fp[1], this.sampleMapHeight(bestX, z))
          : this.sampleMapHeight(bestX, z);

      const rig = createHostileSoldier(100 + i);
      rig.group.position.set(bestX, bestY, z);
      rig.group.rotation.y = Math.PI / 2; // face East (+X) toward outpost
      this.scene.add(rig.group);

      const origColors = rig.bodyMaterials.map((m) => m.color.clone());
      this.soldiers.push({
        id: i,
        rig,
        pos: new THREE.Vector3(bestX, bestY, z),
        targetPos: new THREE.Vector3(bestX, bestY, z),
        phase: Math.random() * Math.PI * 2,
        speed: 0,
        arrived: true,
        fireCooldown: 1.0 + Math.random() * 2.2,
        flashTimer: 0,
        hp: 3,
        dead: false,
        deathProgress: 0,
        flinchTimer: 0,
        onBerm: true,
        origColors,
      });
    }
    this.enemiesTotal = count;
  }

  private fireRifleShot() {
    if (this.phase !== 'berm_combat' || !this.hasGear || this.reloading) return;
    if (this.fireCooldown > 0) return;
    if (this.rifleAmmo <= 0) {
      this.triggerReload();
      return;
    }

    this.rifleAmmo -= 1;
    this.fireCooldown = 0.13;
    this.rifleRecoil = 1.0;
    this.rifleFlashTimer = 0.05;
    this.playerPitch = THREE.MathUtils.clamp(this.playerPitch + 0.018, -1.2, 1.2);
    this.cameraShake = Math.max(this.cameraShake, 0.09);
    this.sound.playRifleShot();

    // Hitscan ray straight through center reticle
    this.raycaster.setFromCamera(_v2.set(0, 0) as unknown as THREE.Vector2, this.camera);
    const origin = this.raycaster.ray.origin.clone();
    const dir = this.raycaster.ray.direction.clone();

    const targets: THREE.Object3D[] = [];
    const lookup = new Map<THREE.Object3D, { soldier: SoldierState; isHead: boolean }>();
    for (let i = 0; i < this.soldiers.length; i++) {
      const s = this.soldiers[i];
      if (s.dead) continue;
      targets.push(s.rig.headHit, s.rig.bodyHit);
      lookup.set(s.rig.headHit, { soldier: s, isHead: true });
      lookup.set(s.rig.bodyHit, { soldier: s, isHead: false });
    }

    // Clip player's rifle ray against solid 3D walls/cover first so shots cannot pass through walls
    const wallHitDist = this.raycastSolidWalls(
      origin.x,
      origin.y,
      origin.z,
      dir.x,
      dir.y,
      dir.z,
      110
    );

    const hits = this.raycaster.intersectObjects(targets, false);
    const maxShotDist = Math.min(110, wallHitDist);
    let endPoint = origin.clone().addScaledVector(dir, maxShotDist);

    const validHit = hits.find((h) => h.distance < wallHitDist - 0.05);
    if (validHit) {
      // Favor headshot if ray hits the same soldier's head volume within tight depth tolerance
      let chosen = validHit;
      const closestMeta = lookup.get(chosen.object);
      if (closestMeta && !closestMeta.isHead) {
        const headCandidate = hits.find((h) => {
          const m = lookup.get(h.object);
          return (
            h.distance < wallHitDist - 0.05 &&
            m &&
            m.soldier === closestMeta.soldier &&
            m.isHead &&
            h.distance - chosen.distance < 0.45
          );
        });
        if (headCandidate) chosen = headCandidate;
      }

      const meta = lookup.get(chosen.object);
      endPoint.copy(chosen.point);

      if (meta && !meta.soldier.dead) {
        const s = meta.soldier;
        const dmg = meta.isHead ? 3 : 1; // 1 headshot or 3 body shots
        s.hp = Math.max(0, s.hp - dmg);
        this.sound.playHitMarker(meta.isHead);
        this.hitMarker = meta.isHead ? 'head' : 'body';
        this.hitMarkerTimer = meta.isHead ? 0.24 : 0.16;

        // Subtle impact puff
        this.spawnParticle(
          chosen.point,
          _v2.set((Math.random() - 0.5) * 1.2, 1.4, (Math.random() - 0.5) * 1.2),
          meta.isHead ? 0xb88b76 : 0xb3a58c,
          0.35,
          0.95,
          0.25,
          0.5,
          0.28
        );

        if (s.hp <= 0) {
          s.dead = true;
          s.rig.muzzleFlash.visible = false;
          if (meta.isHead) this.headshots += 1;
          s.rig.bodyMaterials.forEach((m) => {
            m.color.multiplyScalar(0.68);
          });
        } else {
          s.flinchTimer = 0.16;
          s.rig.bodyMaterials.forEach((m) => {
            m.emissive.setHex(0x6b281c);
            m.emissiveIntensity = 0.65;
          });
        }
      }
    } else if (wallHitDist < 110) {
      // Concrete/cover chip puff at wall contact
      this.spawnParticle(
        endPoint,
        _v2.set((Math.random() - 0.5) * 1.2, 1.2, (Math.random() - 0.5) * 1.2),
        0xc4bcb0,
        0.38,
        1.15,
        0.3,
        0.52,
        0.35
      );
    } else if (this.usingCustomMap && this.heightGrid) {
      // Quick terrain puff on miss
      for (let t = 4; t < maxShotDist; t += 2.2) {
        const rx = origin.x + dir.x * t;
        const ry = origin.y + dir.y * t;
        const rz = origin.z + dir.z * t;
        if (ry <= this.sampleMapHeight(rx, rz)) {
          endPoint.set(rx, ry + 0.08, rz);
          this.spawnParticle(
            endPoint,
            _v2.set(0, 2.2, 0),
            0xbca88b,
            0.65,
            2.1,
            0.55,
            0.55,
            0.52
          );
          break;
        }
      }
    }

    // Brief tracer from muzzle anchor to exact solid impact point
    if (this.rifleVm) {
      this.rifleVm.muzzleAnchor.getWorldPosition(_v1);
      this.fireTracerFrom(_v1, endPoint);
    }

    if (this.rifleAmmo === 0) {
      this.triggerReload();
    }

    this.checkBermCleared();
    this.emitHud();
  }

  private checkBermCleared() {
    if (this.phase !== 'berm_combat' || !this.combatStarted) return;
    const alive = this.soldiers.filter((s) => s.onBerm && !s.dead).length;
    if (alive === 0 && this.enemiesTotal > 0) {
      this.hitMarker = 'none';
      this.hitMarkerTimer = 0;
      this.adsHeld = false;
      this.adsToggle = false;
      this.interactPrompt = '';
      this.setSubtitle('Tariq', 'Berm is clear. Holding position while the drone rearms.', 6.0);
      if (document.pointerLockElement === this.renderer.domElement) {
        try {
          document.exitPointerLock?.();
        } catch {
          // ignore
        }
      }
      this.setPhase('prologue_cleared');
    }
  }

  retryAssault() {
    this.sound.unlock();
    this.playerHp = this.playerMaxHp;
    this.damageFlash = 0;
    this.lastHitWeapon = '';
    this.playerMoving = false;
    this.playerSprinting = false;
    this.losExposedTime = 0;
    this.playerJumpY = 0;
    this.playerVelY = 0;
    this.playerGrounded = true;
    this.crouching = false;
    this.eyeOffset = 1.66;
    this.leanOffset = 0;
    this.leanRoll = 0;
    this.peekUpOffset = 0;
    this.hasGear = true;
    this.rifleAmmo = this.rifleMagSize;
    this.reloading = false;
    this.reloadTimer = 0;
    this.adsHeld = false;
    this.adsToggle = false;
    this.adsBlend = 0;
    this.fireCooldown = 0;
    this.rifleRecoil = 0;
    this.rifleFlashTimer = 0;
    this.hitMarker = 'none';
    this.hitMarkerTimer = 0;
    this.interactPrompt = '';
    this.headshots = 0;
    this.droneRearmSec = 120;
    this.playerPos.set(338.2, MAIN_FLOOR_Y + 1.66, 20.15);
    this.playerYaw = Math.PI;
    this.playerPitch = -0.06;
    if (this.deskProps) this.deskProps.group.visible = false;
    if (this.rifleVm) {
      this.rifleVm.group.visible = true;
      this.rifleVm.muzzleFlash.visible = false;
    }
    if (this.rifleLight) this.rifleLight.intensity = 0;
    this.spawnBermDefenders();
    this.combatStarted = true;
    this.setSubtitle(
      'Command',
      'Back on your feet. Clear the KA shooters on the Berm.',
      4.5
    );
    this.setPhase('berm_combat');
    this.requestPointerLock();
  }

  private raycastSolidWalls(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist: number
  ): number {
    let closest = Infinity;
    for (let i = 0; i < this.wallBoxes.length; i++) {
      const b = this.wallBoxes[i];
      let tmin = 0;
      let tmax = Math.min(maxDist, closest);

      if (Math.abs(dx) < 1e-6) {
        if (ox < b.minX || ox > b.maxX) continue;
      } else {
        const inv = 1 / dx;
        let t1 = (b.minX - ox) * inv;
        let t2 = (b.maxX - ox) * inv;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        tmin = Math.max(tmin, t1);
        tmax = Math.min(tmax, t2);
        if (tmin > tmax) continue;
      }

      if (Math.abs(dy) < 1e-6) {
        if (oy < b.minY || oy > b.maxY) continue;
      } else {
        const inv = 1 / dy;
        let t1 = (b.minY - oy) * inv;
        let t2 = (b.maxY - oy) * inv;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        tmin = Math.max(tmin, t1);
        tmax = Math.min(tmax, t2);
        if (tmin > tmax) continue;
      }

      if (Math.abs(dz) < 1e-6) {
        if (oz < b.minZ || oz > b.maxZ) continue;
      } else {
        const inv = 1 / dz;
        let t1 = (b.minZ - oz) * inv;
        let t2 = (b.maxZ - oz) * inv;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        tmin = Math.max(tmin, t1);
        tmax = Math.min(tmax, t2);
        if (tmin > tmax) continue;
      }

      if (tmax >= 0 && tmin >= 0 && tmin < closest) {
        closest = tmin;
      }
    }
    return closest;
  }

  private segmentHitsWall(x1: number, z1: number, x2: number, z2: number): boolean {
    for (let i = 0; i < this.wallBoxes.length; i++) {
      const b = this.wallBoxes[i];
      // Skip low interior furniture (desk / server racks) inside radio room
      if (b.minX >= 335.5 && b.minZ >= 21.0 && b.maxZ <= 24.4) continue;
      const dx = x2 - x1;
      const dz = z2 - z1;
      let tmin = 0;
      let tmax = 1;
      if (Math.abs(dx) < 1e-6) {
        if (x1 < b.minX || x1 > b.maxX) continue;
      } else {
        const inv = 1 / dx;
        let t1 = (b.minX - x1) * inv;
        let t2 = (b.maxX - x1) * inv;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        tmin = Math.max(tmin, t1);
        tmax = Math.min(tmax, t2);
        if (tmin > tmax) continue;
      }
      if (Math.abs(dz) < 1e-6) {
        if (z1 < b.minZ || z1 > b.maxZ) continue;
      } else {
        const inv = 1 / dz;
        let t1 = (b.minZ - z1) * inv;
        let t2 = (b.maxZ - z1) * inv;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        tmin = Math.max(tmin, t1);
        tmax = Math.min(tmax, t2);
        if (tmin > tmax) continue;
      }
      if (tmax >= 0 && tmin <= 1) return true;
    }
    return false;
  }

  private applyPlayerDamage(amount: number, weapon: string) {
    if (this.phase !== 'berm_combat' || this.playerHp <= 0) return;
    this.playerHp = Math.max(0, this.playerHp - amount);
    this.lastHitWeapon = weapon;
    this.damageFlash = 1.0;
    this.cameraShake = Math.max(this.cameraShake, 0.42);
    this.playerPitch = THREE.MathUtils.clamp(this.playerPitch + 0.045, -1.2, 1.2);
    const fatal = this.playerHp <= 0;
    this.sound.playPlayerHit(fatal);

    if (fatal) {
      this.hitMarker = 'none';
      this.hitMarkerTimer = 0;
      this.adsHeld = false;
      this.adsToggle = false;
      this.reloading = false;
      this.interactPrompt = '';
      this.setSubtitle('', '', 0);
      if (document.pointerLockElement === this.renderer.domElement) {
        try {
          document.exitPointerLock?.();
        } catch {
          // ignore
        }
      }
      this.setPhase('player_dead');
    } else {
      this.emitHud();
    }
  }

  fireCurrentTarget() {
    if (this.phase !== 'drone_play') return;
    if (this.activeMissile || this.impactHoldTimer > 0) return;
    this.sound.unlock();
    if (this.ammo <= 0) return;

    const missileSlotIdx = INITIAL_AMMO - this.ammo;
    const pylonMissile = this.drone.missiles[missileSlotIdx];
    if (pylonMissile) {
      pylonMissile.visible = false;
    }
    const spawnPos = new THREE.Vector3(
      this.dronePos.x,
      this.dronePos.y - 2.2,
      this.dronePos.z
    );

    this.ammo -= 1;
    this.sound.playMissileLaunch();
    this.cameraShake = Math.max(this.cameraShake, 0.55);
    this.missileStaticBurst = 0.65;

    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.2, 1.85, 8),
      new THREE.MeshStandardMaterial({
        color: 0xe6dfd3,
        roughness: 0.35,
        metalness: 0.4,
      })
    );
    mesh.geometry.rotateX(Math.PI / 2);

    const flare = new THREE.Mesh(
      new THREE.SphereGeometry(0.45, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xffb84d })
    );
    flare.position.set(0, 0, -1.05);
    mesh.add(flare);

    mesh.position.copy(spawnPos);
    this.scene.add(mesh);

    const targetId = this.lockedTargetId;
    const targetPoint = this.aimWorldPoint.clone();
    if (targetId !== null) {
      const t = this.technicals[targetId];
      if (t && !t.destroyed) {
        targetPoint.set(t.pos.x, t.pos.y + 0.8, t.pos.z);
      }
    }
    targetPoint.x = THREE.MathUtils.clamp(targetPoint.x, -108, 60);
    targetPoint.z = THREE.MathUtils.clamp(targetPoint.z, -16, 62);
    targetPoint.y = this.sampleMapHeight(targetPoint.x, targetPoint.z) + 0.5;

    const dir = targetPoint.clone().sub(spawnPos).normalize();
    this.missileSpeed = 30;
    this.missileBoosting = false;
    const missile: MissileState = {
      mesh,
      flare,
      pos: spawnPos,
      vel: dir.multiplyScalar(this.missileSpeed),
      targetId,
      targetPoint,
      age: 0,
      trailTimer: 0,
    };
    this.missiles.push(missile);
    this.activeMissile = missile;

    if (this.ammo === 2) {
      this.setSubtitle('Tariq', 'Predator away—guide it onto the target. Hold click/Space to boost.', 3.8);
    } else if (this.ammo === 1) {
      this.setSubtitle('Tariq', 'Second missile live. Last warhead left on the pylon.', 3.5);
    } else if (this.ammo === 0) {
      this.setSubtitle(
        'Tariq',
        'Last missile away. Make it count.',
        3.5
      );
    }
    this.emitHud();
  }

  replayPrologue() {
    this.beginDronePlay();
  }

  returnToTitle() {
    if (document.pointerLockElement === this.renderer.domElement) {
      try {
        document.exitPointerLock();
      } catch {
        // ignore pointer lock restrictions
      }
    }
    if (this.desertMapRoot) this.desertMapRoot.visible = false;
    if (this.bankMapRoot) this.bankMapRoot.visible = false;
    if (this.bankLightsGroup) this.bankLightsGroup.visible = false;
    if (this.fesMapRoot) this.fesMapRoot.visible = false;
    if (this.bike) this.bike.group.visible = false;
    this.ghostMode = false;
    this.onMotorcycle = false;
    this.nearMotorcycle = false;
    this.bikeSpeed = 0;
    this.setPrologueSceneVisible(true);
    this.renderer.toneMappingExposure = 0.85;
    this.skyMat.uniforms.uTop.value.setHex(0x3a4652);
    this.skyMat.uniforms.uMid.value.setHex(0x6d706e);
    this.skyMat.uniforms.uHorizon.value.setHex(0x9f998e);
    this.skyMat.uniforms.uSunColor.value.setHex(0xeae2d6);
    this.hemiLight.intensity = 0.58;
    this.sunLight.position.set(135, 82, 110);
    this.sunLight.target.position.set(270, 4, 18);
    this.rimLight.intensity = 0.30;
    if (this.bloomPass) {
      this.bloomPass.strength = 0.14;
      this.bloomPass.threshold = 1.15;
    }
    this.spawnConvoy();
    this.thermal = false;
    this.applyThermalVisuals();
    this.setSubtitle('', '', 0);
    this.setPhase('title');
  }

  private setPhase(phase: GamePhase) {
    this.phase = phase;
    this.phaseTime = 0;
    this.emitHud();
  }

  private setSubtitle(speaker: string, text: string, duration: number) {
    this.subtitleSpeaker = speaker;
    this.subtitleText = text;
    this.subtitleTimer = duration;
  }

  private applyThermalVisuals() {
    if (this.thermal) {
      this.skyMat.uniforms.uThermal.value = 1;
      this.fog.color.setHex(0x1f2428);
      this.fog.density = 0.0026;
      this.scene.background = new THREE.Color(0x1f2428);
      this.sunLight.intensity = 1.55;
      this.sunLight.color.setHex(0xd8e0e8);
      this.technicals.forEach((t) => {
        if (!t.destroyed) {
          t.rig.bodyMaterials.forEach((m) => {
            m.emissive.setHex(0xfff1d6);
            m.emissiveIntensity = 0.9;
          });
        }
      });
    } else {
      this.skyMat.uniforms.uThermal.value = 0;
      this.fog.color.setHex(0x8e8980);
      this.fog.density = 0.0038;
      this.scene.background = new THREE.Color(0x8e8980);
      this.sunLight.intensity = 1.65;
      this.sunLight.color.setHex(0xe6ddd0);
      this.technicals.forEach((t) => {
        t.rig.bodyMaterials.forEach((m, idx) => {
          m.emissive.setHex(0x000000);
          m.emissiveIntensity = 0;
          if (!t.destroyed) {
            m.color.copy(t.origColors[idx]);
          }
        });
      });
    }
  }

  // ------------------------------------------------------------------
  // INPUT & LIFECYCLE EVENTS
  // ------------------------------------------------------------------

  private onKeyDown = (e: KeyboardEvent) => {
    const code = e.code;
    this.keys.add(code);

    if (this.phase === 'drone_play') {
      if (code === 'Space') {
        e.preventDefault();
        if (!this.activeMissile && this.impactHoldTimer <= 0) {
          this.fireCurrentTarget();
        }
      } else if (code === 'KeyV') {
        this.toggleThermal();
      } else if (code === 'KeyC' && !this.activeMissile) {
        this.toggleCameraMode();
      } else if (code === 'KeyM') {
        this.toggleMute();
      }
    } else if (this.phase === 'disembark') {
      if (code === 'KeyF' || code === 'Space' || code === 'Enter') {
        e.preventDefault();
        this.triggerRemoveVr();
      } else if (code === 'KeyV') {
        this.toggleThermal();
      }
    } else if (this.phase === 'command_room' || this.phase === 'berm_combat') {
      if ((code === 'KeyE' || code === 'KeyF') && !this.hasGear && this.interactPrompt) {
        e.preventDefault();
        this.pickupGear();
      } else if (code === 'KeyR') {
        this.triggerReload();
      } else if (code === 'KeyC') {
        this.crouching = !this.crouching;
      } else if (code === 'Space') {
        e.preventDefault();
        if (this.playerGrounded) {
          this.playerVelY = 7.2;
          this.playerGrounded = false;
          this.crouching = false;
        }
      } else if (code === 'KeyM') {
        this.toggleMute();
      }
    } else if (this.phase === 'explore_prologue' || this.phase === 'explore_bank') {
      if (code === 'KeyK') {
        e.preventDefault();
        this.toggleGhostMode();
      } else if (code === 'KeyC' && !this.ghostMode) {
        this.crouching = !this.crouching;
      } else if (code === 'Space') {
        e.preventDefault();
        if (!this.ghostMode && this.playerGrounded) {
          this.playerVelY = 7.2;
          this.playerGrounded = false;
          this.crouching = false;
        }
      } else if (code === 'KeyM') {
        this.toggleMute();
      }
    } else if (this.phase === 'act1_fes') {
      if (code === 'KeyF') {
        e.preventDefault();
        this.toggleMotorcycle();
      } else if (code === 'KeyT') {
        e.preventDefault();
        this.toggleAct1TopView();
      } else if (code === 'KeyC' && !this.fesTopView && !this.onMotorcycle) {
        this.crouching = !this.crouching;
      } else if (code === 'Space' && !this.fesTopView && !this.onMotorcycle) {
        e.preventDefault();
        if (this.playerGrounded) {
          this.playerVelY = 7.2;
          this.playerGrounded = false;
          this.crouching = false;
        }
      } else if (code === 'KeyM') {
        this.toggleMute();
      }
    } else if (this.phase === 'intro_brother_a' || this.phase === 'intro_brother_b') {
      if (code === 'Space' || code === 'Enter') {
        e.preventDefault();
        this.advanceIntro();
      }
    }
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private onPointerLockChange = () => {
    this.pointerLocked = document.pointerLockElement === this.renderer.domElement;
    this.emitHud();
  };

  private onContextMenu = (e: MouseEvent) => {
    if (
      this.phase === 'command_room' ||
      this.phase === 'berm_combat' ||
      this.phase === 'explore_prologue' ||
      this.phase === 'explore_bank' ||
      this.phase === 'act1_fes'
    ) {
      e.preventDefault();
    }
  };

  private onPointerMove = (e: PointerEvent) => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.pointerNdc.set(
      THREE.MathUtils.clamp(nx, -0.92, 0.92),
      THREE.MathUtils.clamp(ny, -0.88, 0.88)
    );
    this.pointerViewport.x = (this.pointerNdc.x + 1) * 0.5;
    this.pointerViewport.y = (1 - this.pointerNdc.y) * 0.5;

    if (
      this.phase === 'command_room' ||
      this.phase === 'berm_combat' ||
      this.phase === 'explore_prologue' ||
      this.phase === 'explore_bank' ||
      this.phase === 'act1_fes'
    ) {
      if (this.pointerLocked) {
        const sens = this.adsHeld || this.adsToggle ? 0.0016 : 0.0024;
        this.playerYaw -= e.movementX * sens;
        this.playerPitch = THREE.MathUtils.clamp(
          this.playerPitch - e.movementY * sens,
          -1.2,
          1.2
        );
      } else if (this.draggingLook) {
        const dx = e.clientX - this.lastDragX;
        const dy = e.clientY - this.lastDragY;
        this.lastDragX = e.clientX;
        this.lastDragY = e.clientY;
        const sens = this.adsHeld || this.adsToggle ? 0.0026 : 0.004;
        this.playerYaw -= dx * sens;
        this.playerPitch = THREE.MathUtils.clamp(
          this.playerPitch - dy * sens,
          -1.2,
          1.2
        );
      }
    }
  };

  private onPointerDown = (e: PointerEvent) => {
    this.sound.unlock();
    if (this.phase === 'drone_play' && e.button === 0) {
      if (this.activeMissile) {
        this.boostHeldMouse = true;
      } else if (this.impactHoldTimer <= 0) {
        this.fireCurrentTarget();
      }
    } else if (this.phase === 'command_room' || this.phase === 'berm_combat') {
      if (!this.hasGear && this.interactPrompt && e.button === 0) {
        this.pickupGear();
        return;
      }
      if (e.button === 2) {
        this.adsHeld = true;
      } else if (e.button === 0) {
        if (!this.pointerLocked) {
          this.requestPointerLock();
          this.draggingLook = true;
          this.lastDragX = e.clientX;
          this.lastDragY = e.clientY;
        }
        if (this.hasGear) {
          this.fireRifleShot();
        }
      }
    } else if (
      (this.phase === 'act1_fes' ||
        this.phase === 'explore_prologue' ||
        this.phase === 'explore_bank') &&
      e.button === 0
    ) {
      if (!this.pointerLocked) {
        this.requestPointerLock();
        this.draggingLook = true;
        this.lastDragX = e.clientX;
        this.lastDragY = e.clientY;
      }
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    this.draggingLook = false;
    this.boostHeldMouse = false;
    if (e.button === 2) {
      this.adsHeld = false;
    }
  };

  private onWheel = (e: WheelEvent) => {
    if (this.phase === 'act1_fes' && this.fesTopView) {
      e.preventDefault();
      this.fesTopPos.y = THREE.MathUtils.clamp(this.fesTopPos.y + e.deltaY * 0.55, 160, 1300);
    }
  };

  private onResize = () => {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    if (this.composer) {
      this.composer.setSize(width, height);
    }
    if (this.bloomPass) {
      this.bloomPass.resolution.set(width, height);
    }
  };

  private onContextLost = (e: Event) => {
    e.preventDefault();
  };

  private bindEvents() {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    this.renderer.domElement.addEventListener('contextmenu', this.onContextMenu);
    this.renderer.domElement.addEventListener('pointermove', this.onPointerMove);
    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerup', this.onPointerUp);
    this.renderer.domElement.addEventListener('wheel', this.onWheel, {
      passive: true,
    });
    this.renderer.domElement.addEventListener(
      'webglcontextlost',
      this.onContextLost
    );
    window.addEventListener('resize', this.onResize);
  }

  // ------------------------------------------------------------------
  // RENDER LOOP (GPU rAF / Software-WebGL fenceSync afterDraw)
  // ------------------------------------------------------------------

  private scheduleNextFrame() {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      this.afterDraw(() => {
        if (!this.disposed) this.tick();
      });
    } else {
      this.frameId = requestAnimationFrame(() => {
        if (!this.disposed) this.tick();
      });
    }
  }

  private afterDraw(cb: () => void) {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick() {
    const now = performance.now();
    const rawDt = (now - this.lastTimestamp) / 1000;
    this.lastTimestamp = now;
    const dt = Math.min(rawDt, 0.08);

    this.totalTime += dt;
    this.phaseTime += dt;

    if (this.subtitleTimer > 0) {
      this.subtitleTimer -= dt;
      if (this.subtitleTimer <= 0) {
        this.subtitleText = '';
        this.subtitleSpeaker = '';
      }
    }

    if (
      this.phase === 'act1_fes' ||
      this.phase === 'explore_prologue' ||
      this.phase === 'explore_bank'
    ) {
      if (this.phase === 'act1_fes') {
        this.updateFesPlayer(dt);
      } else if (this.phase === 'explore_bank') {
        this.updateExploreBank(dt);
      } else {
        this.updateExplorePrologue(dt);
      }
      this.sound.updateAmbience(false, 0, false, false, dt);

      if (this.composer && this.opticsPass) {
        const u = this.opticsPass.uniforms;
        u.uTime.value = this.totalTime;
        u.uDistort.value = 0.0;
        u.uChroma.value = 0.0005;
        u.uGrain.value = 0.015;
        u.uThermal.value = 0.0;
        u.uSignalLoss.value = 0.0;
        u.uFlash.value = 0.0;
        u.uVignette.value = 0.24;
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }

      this.hudEmitAccum += dt;
      if (this.hudEmitAccum >= 0.08 || this.isSoftwareGl) {
        this.hudEmitAccum = 0;
        this.emitHud();
      }
      this.scheduleNextFrame();
      return;
    }

    this.updateOutpostAnimations(dt);
    this.updateConvoy(dt);
    this.updateMissiles(dt);
    this.updateSoldiers(dt);
    this.updateTracers(dt);
    this.updateParticles(dt);
    this.updateShockwaves(dt);
    this.updateDroneAndCamera(dt);

    // Subtle blowing desert wind haze across the western battlefield
    this.ambientDustTimer -= dt;
    if (this.ambientDustTimer <= 0 && this.mapLoaded) {
      this.ambientDustTimer = 0.36;
      const dx = 145 + Math.random() * 165;
      const dz = -12 + Math.random() * 82;
      _v1.set(dx, this.sampleMapHeight(dx, dz) + 1.4, dz);
      _v2.set(5.5 + Math.random() * 4.0, 0.35, -1.8);
      this.spawnParticle(_v1, _v2, 0x9c9488, 6.2, 15, 4.2, 0.09, 0.12);
    }

    // Decay transient blast point light
    if (this.blastLightPower > 0.1) {
      this.blastLightPower = THREE.MathUtils.damp(this.blastLightPower, 0, 5.5, dt);
      this.blastLight.intensity = this.blastLightPower;
    }

    const alarmActive =
      this.phase === 'disembark' ||
      this.phase === 'vr_removing' ||
      this.phase === 'command_room';
    const inShelter =
      this.phase === 'vr_removing' ||
      this.phase === 'command_room' ||
      (this.phase === 'berm_combat' &&
        this.playerPos.x >= MAIN_MIN_X &&
        this.playerPos.x <= MAIN_MAX_X &&
        this.playerPos.z >= MAIN_MIN_Z &&
        this.playerPos.z <= MAIN_MAX_Z);
    this.sound.updateAmbience(
      this.phase === 'drone_play' || this.phase === 'disembark',
      this.droneVel.length(),
      inShelter,
      alarmActive,
      dt
    );

    if (this.composer && this.opticsPass) {
      const inFpv = this.phase === 'drone_play' || this.phase === 'disembark';
      const u = this.opticsPass.uniforms;
      u.uTime.value = this.totalTime;
      u.uDistort.value = inFpv && this.cameraMode === 'fpv' ? 0.14 : 0.0;
      u.uChroma.value = inFpv
        ? 0.0022 + this.flashExposure * 0.008 + (1 - this.signalQuality) * 0.01
        : 0.0008;
      u.uGrain.value = inFpv ? 0.042 : 0.022;
      u.uThermal.value = this.thermal ? 1.0 : 0.0;
      u.uSignalLoss.value = inFpv
        ? this.phase === 'disembark'
          ? Math.min(1, (1 - this.signalQuality) * 1.15)
          : Math.max(this.missileStaticBurst * 0.72, (1 - this.signalQuality) * 0.4)
        : this.phase === 'vr_removing'
          ? Math.max(0, 1 - this.vrProgress * 1.6)
          : 0;
      u.uFlash.value = this.flashExposure;
      u.uVignette.value = inFpv ? 0.56 : 0.34;
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    this.hudEmitAccum += dt;
    if (this.hudEmitAccum >= 0.06 || this.isSoftwareGl) {
      this.hudEmitAccum = 0;
      this.emitHud();
    }

    this.scheduleNextFrame();
  }

  private updateOutpostAnimations(dt: number) {
    if (this.fallbackOutpost) {
      this.fallbackOutpost.radarDish.rotation.y += dt * 0.65;
      this.fallbackOutpost.allySilhouette.position.y =
        Math.sin(this.totalTime * 1.8) * 0.03;
    }

    // Moroccan flag desert breeze ripple
    if (this.flagMesh && this.flagBaseZ) {
      const attr = this.flagMesh.geometry.attributes.position;
      for (let i = 0; i < attr.count; i++) {
        const x = attr.getX(i);
        const pinFactor = THREE.MathUtils.clamp((x + 1.9) / 3.8, 0, 1);
        const wave =
          Math.sin(this.totalTime * 3.8 - x * 1.9) * 0.22 * pinFactor +
          Math.cos(this.totalTime * 6.2 - x * 2.8) * 0.08 * pinFactor;
        attr.setZ(i, this.flagBaseZ[i] + wave);
      }
      attr.needsUpdate = true;
    }

    // Emergency beacons pulse urgently once disembark begins
    const emergency =
      this.phase === 'disembark' ||
      this.phase === 'vr_removing' ||
      this.phase === 'command_room' ||
      this.phase === 'berm_combat';
    const pulse = emergency
      ? 0.5 + 0.5 * Math.sin(this.totalTime * 7.5)
      : 0.4 + 0.4 * Math.sin(this.totalTime * 1.8);
    this.beaconLights.forEach((l) => {
      l.intensity = emergency ? 5 + pulse * 14 : 0;
    });
    if (this.shelterRedLight) {
      this.shelterRedLight.intensity = emergency ? 7 + pulse * 12 : 2.5;
    }
  }

  private updateConvoy(dt: number) {
    const isSurging =
      this.phase === 'disembark' ||
      this.phase === 'vr_removing' ||
      this.phase === 'command_room' ||
      this.phase === 'berm_combat';
    const isIdleTitle =
      this.phase === 'title' ||
      this.phase === 'intro_brother_a' ||
      this.phase === 'intro_brother_b';

    let maxTruckX = -999;

    for (let i = 0; i < this.technicals.length; i++) {
      const t = this.technicals[i];

      if (t.destroyed) {
        t.smokeTimer -= dt;
        if (t.smokeTimer <= 0) {
          t.smokeTimer = 0.24 + Math.random() * 0.16;
          t.rig.wreckSmokeAnchor.getWorldPosition(_v1);
          _v2.set(
            (Math.random() - 0.5) * 1.4,
            4.2 + Math.random() * 2.2,
            (Math.random() - 0.5) * 1.2
          );
          this.spawnParticle(_v1, _v2, 0x26211d, 1.6, 6.8, 3.6, 0.52, 2.1);
          if (Math.random() > 0.55) {
            this.spawnParticle(
              _v1,
              _v2.set(0, 2.2, 0),
              0xff7c24,
              1.1,
              0.4,
              0.45,
              0.78,
              0.8
            );
          }
        }
        continue;
      }

      // Compute forward speed East (+X) toward the Berm
      let targetSpeed = isIdleTitle
        ? t.baseSpeed * 0.35
        : isSurging
          ? 16.5
          : t.baseSpeed * 1.2;

      const distToStop = t.stopX - t.pos.x;
      if (distToStop <= 0.8) {
        targetSpeed = 0;
      } else if (distToStop < 15) {
        targetSpeed *= distToStop / 15;
      }

      t.speed = THREE.MathUtils.damp(t.speed, targetSpeed, 2.8, dt);

      if (t.speed > 0.15) {
        const dz = t.lateralTargetZ - t.pos.z;
        // East is +PI/2; steering toward +Z decreases yaw toward 0, toward -Z increases yaw toward PI
        const desiredYaw = Math.PI / 2 - THREE.MathUtils.clamp(dz * 0.025, -0.35, 0.35);
        t.yaw = THREE.MathUtils.damp(t.yaw, desiredYaw, 2.6, dt);

        t.pos.x += Math.sin(t.yaw) * t.speed * dt;
        t.pos.z += Math.cos(t.yaw) * t.speed * dt;

        // Loop convoy smoothly back in title/intro scenes so the desert approach stays alive
        if (isIdleTitle && t.pos.x > 250) {
          t.pos.x = 136 - (i % 3) * 6;
        }
      }

      // Ground & align truck slope directly against map.glb raycast surface
      const gy = this.sampleMapHeight(t.pos.x, t.pos.z, _normalArr);
      t.pos.y = gy;
      t.rig.group.position.copy(t.pos);

      _v1.set(_normalArr[0], _normalArr[1], _normalArr[2]);
      _quat.setFromUnitVectors(_up, _v1);
      t.rig.group.quaternion.copy(_quat);
      t.rig.group.rotateY(t.yaw);

      const wheelRot = t.speed * dt * 2.1;
      for (let w = 0; w < t.rig.wheels.length; w++) {
        t.rig.wheels[w].rotation.x += wheelRot;
      }
      t.rig.antenna.rotation.x =
        Math.sin(this.totalTime * 6.5 + t.id) * 0.08 - t.speed * 0.012;
      t.rig.antenna.rotation.z = Math.cos(this.totalTime * 5.2 + t.id) * 0.05;

      // Kick up Sahara dust plumes trailing West (-X) behind tires
      if (t.speed > 1.4) {
        t.dustTimer -= dt;
        if (t.dustTimer <= 0) {
          t.dustTimer = isSurging ? 0.08 : 0.18;
          _v1.set(
            t.pos.x - Math.sin(t.yaw) * 2.5 + (Math.random() - 0.5) * 1.1,
            t.pos.y + 0.9,
            t.pos.z - Math.cos(t.yaw) * 2.5 + (Math.random() - 0.5) * 1.1
          );
          _v2.set(-1.1, 1.4 + Math.random() * 1.3, (Math.random() - 0.5) * 1.6);
          this.spawnParticle(
            _v1,
            _v2,
            0xcba372,
            1.3,
            isSurging ? 6.2 : 4.2,
            2.1,
            isSurging ? 0.44 : 0.28,
            0.9
          );
        }
      }

      if (isSurging && !t.disembarked && distToStop <= 8.5) {
        this.disembarkFromTechnical(t);
      }

      // Truck bed heavy machine gun opens fire toward the Berm shelters
      if (isSurging && t.disembarked) {
        t.fireTimer -= dt;
        if (t.fireTimer <= 0) {
          t.fireTimer = 0.65 + Math.random() * 1.1;
          t.rig.muzzleFlash.visible = true;
          this.fireTracerFrom(
            _v1.set(t.pos.x + 0.4, t.pos.y + 2.15, t.pos.z),
            _v2.set(
              BERM_CREST_X + 2 + Math.random() * 6,
              7.8 + Math.random() * 2.0,
              0 + Math.random() * 38
            )
          );
          if (Math.random() > 0.35) this.sound.playGunshot();
        } else if (t.fireTimer < 0.55 && t.rig.muzzleFlash.visible) {
          t.rig.muzzleFlash.visible = false;
        }
      }

      if (t.pos.x > maxTruckX) maxTruckX = t.pos.x;
    }

    // Trigger disembark if a surviving truck closes within ~34m of the Berm during drone_play
    if (
      this.phase === 'drone_play' &&
      maxTruckX > 254 &&
      this.missiles.length === 0 &&
      !this.activeMissile &&
      this.impactHoldTimer <= 0
    ) {
      this.triggerDisembarkPhase();
    }
  }

  private disembarkFromTechnical(t: TechnicalState) {
    t.disembarked = true;
    t.rig.gunner.visible = true;

    // 3 hostile soldiers jump out and rush East (+X) toward the base of the Berm
    for (let s = 0; s < 3; s++) {
      const rig = createHostileSoldier(t.id * 3 + s);
      const sideOffset = (s - 1) * 1.9;
      const sx = t.pos.x + 2.4 + Math.random() * 1.8;
      const sz = t.pos.z + sideOffset + (Math.random() - 0.5) * 1.2;
      const sy = this.sampleMapHeight(sx, sz);
      rig.group.position.set(sx, sy, sz);
      rig.group.rotation.y = Math.PI / 2;
      this.scene.add(rig.group);

      const targetX = 278.5 + Math.random() * 4.5;
      const targetZ = THREE.MathUtils.clamp(t.pos.z + (s - 1) * 4.2, -2, 40);

      this.soldiers.push({
        id: 500 + t.id * 3 + s,
        rig,
        pos: new THREE.Vector3(sx, sy, sz),
        targetPos: new THREE.Vector3(
          targetX,
          this.sampleMapHeight(targetX, targetZ),
          targetZ
        ),
        phase: Math.random() * Math.PI * 2,
        speed: 4.5 + Math.random() * 1.6,
        arrived: false,
        fireCooldown: 0.6 + Math.random() * 1.6,
        flashTimer: 0,
        hp: 3,
        dead: false,
        deathProgress: 0,
        flinchTimer: 0,
        onBerm: false,
        origColors: rig.bodyMaterials.map((m) => m.color.clone()),
      });
    }
  }

  private triggerDisembarkPhase() {
    if (
      this.phase === 'disembark' ||
      this.phase === 'vr_removing' ||
      this.phase === 'command_room' ||
      this.phase === 'berm_combat' ||
      this.phase === 'prologue_cleared' ||
      this.phase === 'player_dead'
    ) {
      return;
    }
    this.setPhase('disembark');
    this.setSubtitle(
      'Command',
      'Four technicals broke through—they are disembarking below the Berm. Pull off the headset.',
      6.0
    );
  }

  private updateSoldiers(dt: number) {
    for (let i = 0; i < this.soldiers.length; i++) {
      const s = this.soldiers[i];

      if (s.dead) {
        if (s.deathProgress < 1) {
          s.deathProgress = Math.min(1, s.deathProgress + dt * 3.8);
          const ease = 1 - Math.pow(1 - s.deathProgress, 3);
          s.rig.group.rotation.z = -Math.PI * 0.46 * ease;
          s.rig.group.position.y = s.pos.y - 0.12 * ease;
          s.rig.muzzleFlash.visible = false;
        }
        continue;
      }

      if (s.flinchTimer > 0) {
        s.flinchTimer -= dt;
        const flinch = s.flinchTimer / 0.16;
        s.rig.torso.rotation.x = -0.32 * flinch;
        if (s.flinchTimer <= 0) {
          s.rig.torso.rotation.x = 0;
          s.rig.bodyMaterials.forEach((m, idx) => {
            m.emissive.setHex(0x000000);
            m.emissiveIntensity = 0;
            m.color.copy(s.origColors[idx]);
          });
        }
      }

      if (!s.arrived) {
        _v1.subVectors(s.targetPos, s.pos);
        _v1.y = 0;
        const dist = _v1.length();
        if (dist < 1.2) {
          s.arrived = true;
          s.rig.leftLeg.rotation.x = 0;
          s.rig.rightLeg.rotation.x = 0;
        } else {
          _v1.divideScalar(dist);
          s.pos.x += _v1.x * s.speed * dt;
          s.pos.z += _v1.z * s.speed * dt;
          s.pos.y = this.sampleMapHeight(s.pos.x, s.pos.z);
          s.rig.group.position.copy(s.pos);
          s.rig.group.rotation.y = Math.atan2(_v1.x, _v1.z);

          s.phase += dt * 11.5;
          const swing = Math.sin(s.phase) * 0.62;
          s.rig.leftLeg.rotation.x = swing;
          s.rig.rightLeg.rotation.x = -swing;
          s.rig.torso.position.y = 0.85 + Math.abs(Math.cos(s.phase)) * 0.08;
        }
      } else if (s.onBerm) {
        // Face player directly across the yard
        s.rig.group.rotation.y = Math.atan2(
          this.playerPos.x - s.pos.x,
          this.playerPos.z - s.pos.z
        );
        s.rig.torso.position.y = 0.86;
      } else {
        s.rig.group.rotation.y = Math.atan2(BERM_CREST_X - s.pos.x, 18 - s.pos.z);
        s.rig.torso.position.y = 0.72;
      }

      if (s.flashTimer > 0) {
        s.flashTimer -= dt;
        if (s.flashTimer <= 0) s.rig.muzzleFlash.visible = false;
      }

      if (this.phase === 'prologue_cleared' || this.phase === 'player_dead') continue;

      s.fireCooldown -= dt;
      if (s.fireCooldown <= 0) {
        s.fireCooldown = s.onBerm ? 1.8 + Math.random() * 2.4 : 1.1 + Math.random() * 2.1;
        s.rig.muzzleFlash.visible = true;
        s.flashTimer = 0.08;
        if (s.onBerm) {
          const aimX = this.camera.position.x;
          const aimY = this.camera.position.y - 0.1;
          const aimZ = this.camera.position.z;
          const ox = s.pos.x + 0.4;
          const oy = s.pos.y + 1.38;
          const oz = s.pos.z;
          const ddx = aimX - ox;
          const ddy = aimY - oy;
          const ddz = aimZ - oz;
          const totalDist = Math.hypot(ddx, ddy, ddz);
          const wallDist =
            totalDist > 0.1
              ? this.raycastSolidWalls(
                  ox,
                  oy,
                  oz,
                  ddx / totalDist,
                  ddy / totalDist,
                  ddz / totalDist,
                  totalDist
                )
              : Infinity;
          const hasLos = this.phase === 'berm_combat' && wallDist >= totalDist - 0.15;

          let scoredHit = false;
          if (hasLos && this.losExposedTime > 0.65) {
            const dist = Math.hypot(aimX - s.pos.x, aimZ - s.pos.z);
            // Distance-scaled KA accuracy (~13% at typical 35m yard range)
            const distFactor = THREE.MathUtils.clamp(0.24 - (dist - 14) * 0.0042, 0.06, 0.24);
            const crouchMult = this.crouching ? 0.72 : 1.0;
            const stanceMult = this.playerSprinting ? 0.62 : this.playerMoving ? 1.0 : 1.35;
            scoredHit = Math.random() < distFactor * stanceMult * crouchMult;
          }

          if (scoredHit) {
            this.fireTracerFrom(
              _v1.set(ox, oy, oz),
              _v2.set(aimX, aimY, aimZ)
            );
            this.applyPlayerDamage(this.kaDamage, 'KA');
          } else {
            this.fireTracerFrom(
              _v1.set(ox, oy, oz),
              _v2.set(
                aimX + (Math.random() - 0.5) * 6.5,
                aimY - 0.1 + (Math.random() - 0.5) * 1.8,
                aimZ + (Math.random() - 0.5) * 6.5
              )
            );
          }
        } else {
          this.fireTracerFrom(
            _v1.set(s.pos.x + 0.4, s.pos.y + 1.35, s.pos.z),
            _v2.set(
              BERM_CREST_X + 2 + Math.random() * 7,
              7.8 + Math.random() * 2.0,
              0 + Math.random() * 38
            )
          );
        }
        if (Math.random() > 0.52) this.sound.playGunshot();
      }
    }
  }

  private fireTracerFrom(origin: THREE.Vector3, target: THREE.Vector3) {
    if (this.tracers.length > 26) return;
    const speed = 92;
    const dir = _v3.subVectors(target, origin);
    const totalLen = Math.max(0.01, dir.length());
    dir.divideScalar(totalLen);

    // Compute exact stop distance against solid walls and terrain so tracers NEVER clip through cover
    const maxTravel = Math.min(totalLen, 96);
    let stopDist = maxTravel;
    let hitSolid = false;

    const wallDist = this.raycastSolidWalls(
      origin.x,
      origin.y,
      origin.z,
      dir.x,
      dir.y,
      dir.z,
      maxTravel
    );
    if (wallDist < stopDist) {
      stopDist = wallDist;
      hitSolid = true;
    }

    // Coarse terrain height check along the ray segment
    if (this.usingCustomMap && this.heightGrid) {
      for (let t = 2.0; t < stopDist; t += 2.0) {
        const rx = origin.x + dir.x * t;
        const ry = origin.y + dir.y * t;
        const rz = origin.z + dir.z * t;
        if (ry <= this.sampleMapHeight(rx, rz)) {
          stopDist = t;
          hitSolid = true;
          break;
        }
      }
    }

    const stopPos = origin.clone().addScaledVector(dir, stopDist);
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.11, 0.11, Math.min(3.2, Math.max(0.4, stopDist))),
      new THREE.MeshBasicMaterial({ color: 0xffd166 })
    );
    mesh.position.copy(origin);
    mesh.lookAt(stopPos);
    this.scene.add(mesh);

    this.tracers.push({
      mesh,
      pos: origin.clone(),
      vel: dir.clone().multiplyScalar(speed),
      age: 0,
      maxAge: Math.min(0.68, stopDist / speed),
      hitSolid,
      stopPos,
    });
  }

  private updateTracers(dt: number) {
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      tr.age += dt;
      tr.pos.addScaledVector(tr.vel, dt);
      tr.mesh.position.copy(tr.pos);
      if (tr.age >= tr.maxAge) {
        if (tr.hitSolid) {
          this.spawnParticle(
            tr.stopPos,
            _v2.set((Math.random() - 0.5) * 1.4, 1.1, (Math.random() - 0.5) * 1.4),
            0xc8bca6,
            0.35,
            1.1,
            0.25,
            0.48,
            0.32
          );
        }
        this.scene.remove(tr.mesh);
        this.tracers.splice(i, 1);
      }
    }
  }

  private updateMissiles(dt: number) {
    this.missileStaticBurst = THREE.MathUtils.damp(this.missileStaticBurst, 0, 5.5, dt);

    if (this.impactHoldTimer > 0) {
      this.impactHoldTimer -= dt;
      if (this.impactHoldTimer <= 0) {
        this.missileStaticBurst = 0.85;
        if (this.phase === 'drone_play' && this.ammo === 0) {
          this.triggerDisembarkPhase();
        }
      }
    }

    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const m = this.missiles[i];
      m.age += dt;
      const isPlayerGuided = m === this.activeMissile;

      if (isPlayerGuided) {
        // Camera-basis steering so Mouse / WASD always steer intuitively relative to the nose view
        let fwdX = m.targetPoint.x - m.pos.x;
        let fwdZ = m.targetPoint.z - m.pos.z;
        const fLen = Math.hypot(fwdX, fwdZ);
        if (fLen > 0.2) {
          fwdX /= fLen;
          fwdZ /= fLen;
        } else {
          fwdX = -1;
          fwdZ = 0;
        }
        const rightX = -fwdZ;
        const rightZ = fwdX;

        let steerRight = 0;
        let steerFwd = 0;
        if (Math.abs(this.pointerNdc.x) > 0.04) steerRight += this.pointerNdc.x;
        if (Math.abs(this.pointerNdc.y) > 0.04) steerFwd += this.pointerNdc.y;
        if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) steerRight += 1;
        if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) steerRight -= 1;
        if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) steerFwd += 1;
        if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) steerFwd -= 1;

        const steerSpeed = 48;
        m.targetPoint.x += (rightX * steerRight + fwdX * steerFwd) * steerSpeed * dt;
        m.targetPoint.z += (rightZ * steerRight + fwdZ * steerFwd) * steerSpeed * dt;
        m.targetPoint.x = THREE.MathUtils.clamp(m.targetPoint.x, -108, 60);
        m.targetPoint.z = THREE.MathUtils.clamp(m.targetPoint.z, -16, 62);
        m.targetPoint.y = this.sampleMapHeight(m.targetPoint.x, m.targetPoint.z) + 0.5;

        const boost =
          this.boostHeldMouse ||
          this.keys.has('Space') ||
          this.keys.has('ShiftLeft') ||
          this.keys.has('ShiftRight');
        this.missileBoosting = boost;
        const targetSpd = boost ? 68 : 30;
        this.missileSpeed = THREE.MathUtils.damp(this.missileSpeed, targetSpd, 4.5, dt);
        if (boost) {
          this.cameraShake = Math.max(this.cameraShake, 0.22);
        }
      } else if (m.targetId !== null) {
        const t = this.technicals[m.targetId];
        if (t && !t.destroyed) {
          m.targetPoint.set(t.pos.x, t.pos.y + 1.1, t.pos.z);
        }
      }

      _v1.subVectors(m.targetPoint, m.pos);
      const dist = _v1.length();
      const groundAtM = this.sampleMapHeight(m.pos.x, m.pos.z);
      if (isPlayerGuided) {
        this.missileTti = Math.max(0, dist / Math.max(10, this.missileSpeed));
      }

      // Direct proximity check against vehicles for crisp manual hits
      let hitTruckId: number | null = m.targetId;
      let directHit = false;
      for (let k = 0; k < this.technicals.length; k++) {
        const t = this.technicals[k];
        if (!t.destroyed && t.pos.distanceTo(m.pos) < 3.6) {
          hitTruckId = t.id;
          directHit = true;
          break;
        }
      }

      if (directHit || dist < 2.8 || m.age > 9.0 || m.pos.y <= groundAtM + 0.7) {
        this.detonateAt(m.pos, hitTruckId);
        this.scene.remove(m.mesh);
        this.missiles.splice(i, 1);
        if (isPlayerGuided) {
          this.activeMissile = null;
          this.missileBoosting = false;
          this.boostHeldMouse = false;
          this.missileTti = 0;
          this.impactHoldTimer = 1.05;
          this.impactHoldTarget.copy(m.pos);
          this.impactHoldPos.set(m.pos.x + 18, m.pos.y + 24, m.pos.z + 18);
          this.missileStaticBurst = 0.7;
        }
        continue;
      }

      _v1.divideScalar(dist);
      const desiredVel = _v1.multiplyScalar(isPlayerGuided ? this.missileSpeed : 96);
      m.vel.lerp(desiredVel, Math.min(1, dt * (isPlayerGuided ? 6.5 : 7.5)));
      m.pos.addScaledVector(m.vel, dt);
      m.mesh.position.copy(m.pos);
      m.mesh.visible = !isPlayerGuided; // hide nose cylinder from its own camera
      _v2.copy(m.pos).add(m.vel);
      m.mesh.lookAt(_v2);

      m.trailTimer -= dt;
      if (m.trailTimer <= 0) {
        m.trailTimer = 0.03;
        this.spawnParticle(
          m.pos,
          _v3.set(0, 0.8, 0),
          0xe9dfd0,
          0.95,
          3.4,
          1.1,
          0.48,
          0.6
        );
      }
    }
  }

  private detonateAt(pos: THREE.Vector3, targetId: number | null) {
    this.cameraShake = 1.45;
    this.flashExposure = 0.96;
    this.blastLight.position.set(pos.x, pos.y + 4.5, pos.z);
    this.blastLightPower = 180;
    this.blastLight.intensity = 180;
    this.sound.playExplosion(pos.distanceTo(this.dronePos));

    for (let k = 0; k < 22; k++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 2.5 + Math.random() * 13;
      _v1.set(
        Math.cos(ang) * spd,
        7 + Math.random() * 14,
        Math.sin(ang) * spd
      );
      const isFire = k < 6;
      const isDust = k >= 6 && k < 14;
      this.spawnParticle(
        pos,
        _v1,
        isFire ? 0xffc66b : isDust ? 0x9c8669 : 0x221f1c,
        isFire ? 2.2 : 2.6,
        isFire ? 7.5 : isDust ? 12.5 : 13.5,
        isFire ? 0.36 : isDust ? 2.2 : 3.4,
        isFire ? 0.95 : isDust ? 0.58 : 0.68,
        isFire ? 1.8 : isDust ? 1.1 : 3.4
      );
    }

    const swMesh = new THREE.Mesh(
      new THREE.RingGeometry(0.6, 1.8, 28),
      new THREE.MeshBasicMaterial({
        color: 0xf4cfa0,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
      })
    );
    swMesh.rotation.x = -Math.PI / 2;
    swMesh.position.set(pos.x, this.sampleMapHeight(pos.x, pos.z) + 0.35, pos.z);
    this.scene.add(swMesh);
    this.shockwaves.push({ mesh: swMesh, age: 0, maxAge: 0.9, maxRadius: 14 });

    let hitTruck: TechnicalState | null = null;
    if (targetId !== null) {
      const t = this.technicals[targetId];
      if (t && !t.destroyed && t.pos.distanceTo(pos) < 16) {
        hitTruck = t;
      }
    }
    if (!hitTruck) {
      for (const t of this.technicals) {
        if (!t.destroyed && t.pos.distanceTo(pos) < 11.5) {
          hitTruck = t;
          break;
        }
      }
    }

    if (hitTruck) {
      hitTruck.destroyed = true;
      hitTruck.speed = 0;
      this.destroyedCount += 1;
      hitTruck.rig.gunner.visible = false;
      hitTruck.rig.muzzleFlash.visible = false;
      hitTruck.rig.headlights.forEach((h) => {
        h.visible = false;
      });
      hitTruck.rig.bodyMaterials.forEach((m) => {
        m.color.setHex(0x211d1a);
        m.emissive.setHex(0x000000);
        m.roughness = 0.95;
      });
      hitTruck.rig.bodyGroup.rotation.z = (hitTruck.id % 2 === 0 ? 1 : -1) * 0.16;
      hitTruck.rig.bodyGroup.rotation.x = -0.07;
    }
  }

  private updateParticles(dt: number) {
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.sprite.visible) continue;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.sprite.visible = false;
        continue;
      }
      const t = p.age / p.maxAge;
      p.sprite.position.addScaledVector(p.vel, dt);
      p.vel.y += p.rise * dt;
      p.vel.multiplyScalar(0.98);
      const scale = THREE.MathUtils.lerp(p.startScale, p.endScale, t);
      p.sprite.scale.set(scale, scale, 1);
      p.sprite.material.opacity = p.baseOpacity * (1 - t * t);
    }
  }

  private updateShockwaves(dt: number) {
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.age += dt;
      if (sw.age >= sw.maxAge) {
        this.scene.remove(sw.mesh);
        this.shockwaves.splice(i, 1);
        continue;
      }
      const t = sw.age / sw.maxAge;
      const r = 1 + t * sw.maxRadius;
      sw.mesh.scale.set(r, r, 1);
      (sw.mesh.material as THREE.MeshBasicMaterial).opacity = 0.75 * (1 - t);
    }
  }

  private updateDroneAndCamera(dt: number) {
    this.drone.propeller.rotation.z += dt * 36;
    this.drone.navStrobe.visible = Math.floor(this.totalTime * 2.4) % 2 === 0;
    this.cameraShake = THREE.MathUtils.damp(this.cameraShake, 0, 5.2, dt);
    this.flashExposure = THREE.MathUtils.damp(this.flashExposure, 0, 7.5, dt);

    const shakeX = (Math.random() - 0.5) * this.cameraShake * 0.9;
    const shakeY = (Math.random() - 0.5) * this.cameraShake * 0.9;

    if (
      this.phase === 'title' ||
      this.phase === 'intro_brother_a' ||
      this.phase === 'intro_brother_b'
    ) {
      // Sweeping patrol over the Moroccan outpost, Berm shelters, and desert valley facing West
      const sway = Math.sin(this.totalTime * 0.22) * 14;
      this.dronePos.set(300, 34 + Math.sin(this.totalTime * 0.35) * 1.8, 18 + sway * 0.6);
      this.drone.group.visible = true;
      this.drone.group.position.copy(this.dronePos);
      this.drone.group.rotation.set(
        0.04,
        -Math.PI / 2 + Math.cos(this.totalTime * 0.22) * 0.12,
        Math.cos(this.totalTime * 0.22) * 0.14
      );

      if (this.phase === 'intro_brother_a') {
        _v1.set(364, 38, 60);
        _camTarget.set(258, 6, 18);
      } else if (this.phase === 'intro_brother_b') {
        _v1.set(316, 18, 28);
        _camTarget.set(252, 5, 18);
      } else {
        _v1.set(356, 34, 54 + sway * 0.55);
        _camTarget.set(256, 6, 18);
      }
      this.camera.position.lerp(_v1, Math.min(1, dt * 2.2));
      this.camera.lookAt(_camTarget);
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 54, 2.5, dt);
      this.camera.updateProjectionMatrix();
      return;
    }

    if (this.phase === 'drone_play') {
      // Autonomous slow high-altitude loiter orbit (player controls camera gimbal, NOT flight)
      const prevX = this.dronePos.x;
      const prevZ = this.dronePos.z;
      this.loiterAngle += dt * 0.085;
      const orbitX = 228 + Math.cos(this.loiterAngle) * 34;
      const orbitZ = 18 + Math.sin(this.loiterAngle) * 24;
      const orbitY = 78 + Math.sin(this.totalTime * 0.25) * 2.4;
      this.dronePos.set(orbitX, orbitY, orbitZ);
      this.droneVel.set(
        (orbitX - prevX) / Math.max(0.001, dt),
        0,
        (orbitZ - prevZ) / Math.max(0.001, dt)
      );
      this.batteryVolts = Math.max(13.2, this.batteryVolts - 0.008 * dt);
      this.drone.group.visible = false;

      if (this.activeMissile) {
        // MW2 Predator Missile nose camera
        const m = this.activeMissile;
        this.camera.position.set(
          m.pos.x + shakeX * 0.35,
          m.pos.y + shakeY * 0.35,
          m.pos.z
        );
        this.camera.lookAt(m.targetPoint);
        const targetFov = this.missileBoosting ? 68 : 56;
        this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 8, dt);
        this.camera.updateProjectionMatrix();
        this.droneRoll = 0;
        this.dronePitch = -Math.atan2(
          m.pos.y - m.targetPoint.y,
          Math.max(1, Math.hypot(m.pos.x - m.targetPoint.x, m.pos.z - m.targetPoint.z))
        );
        this.droneYaw = Math.atan2(m.targetPoint.z - m.pos.z, m.targetPoint.x - m.pos.x);
        this.signalQuality = 0.94;
        this.lockedTargetId = null;
        return;
      }

      if (this.impactHoldTimer > 0) {
        // Brief dramatic hold over the smoking blast crater
        this.camera.position.set(
          this.impactHoldPos.x + shakeX * 0.55,
          this.impactHoldPos.y + shakeY * 0.55,
          this.impactHoldPos.z
        );
        this.camera.lookAt(this.impactHoldTarget);
        this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 48, 5, dt);
        this.camera.updateProjectionMatrix();
        this.signalQuality = 0.72;
        this.lockedTargetId = null;
        return;
      }

      // Camera-basis gimbal pan via WASD / Arrow keys (and gentle hover edge slew)
      let fwdX = this.camLookTarget.x - this.dronePos.x;
      let fwdZ = this.camLookTarget.z - this.dronePos.z;
      const fLen = Math.hypot(fwdX, fwdZ);
      if (fLen > 0.5) {
        fwdX /= fLen;
        fwdZ /= fLen;
      } else {
        fwdX = -1;
        fwdZ = 0;
      }
      const rightX = -fwdZ;
      const rightZ = fwdX;

      let panR = 0;
      let panF = 0;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) panR += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) panR -= 1;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) panF += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) panF -= 1;

      if (Math.abs(this.pointerNdc.x) > 0.62) {
        panR += (this.pointerNdc.x - Math.sign(this.pointerNdc.x) * 0.62) * 1.6;
      }
      if (Math.abs(this.pointerNdc.y) > 0.62) {
        panF += (this.pointerNdc.y - Math.sign(this.pointerNdc.y) * 0.62) * 1.6;
      }

      const panSpeed = 52;
      this.camLookTarget.x += (rightX * panR + fwdX * panF) * panSpeed * dt;
      this.camLookTarget.z += (rightZ * panR + fwdZ * panF) * panSpeed * dt;
      this.camLookTarget.x = THREE.MathUtils.clamp(this.camLookTarget.x, 125, 294);
      this.camLookTarget.z = THREE.MathUtils.clamp(this.camLookTarget.z, -16, 62);
      this.camLookTarget.y = this.sampleMapHeight(this.camLookTarget.x, this.camLookTarget.z) + 1.2;

      const vibAmp = this.cameraMode === 'fpv' ? 0.03 : 0.012;
      this.camera.position.set(
        this.dronePos.x + Math.sin(this.totalTime * 52) * vibAmp + shakeX * 0.4,
        this.dronePos.y + Math.cos(this.totalTime * 64) * vibAmp + shakeY * 0.4,
        this.dronePos.z
      );
      this.camera.lookAt(this.camLookTarget);

      const targetFov = this.cameraMode === 'fpv' ? 54 : 26;
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 5.2, dt);
      this.camera.updateProjectionMatrix();

      this.droneRoll = 0;
      this.dronePitch = -Math.atan2(
        this.dronePos.y - this.camLookTarget.y,
        Math.max(1, Math.hypot(this.dronePos.x - this.camLookTarget.x, this.dronePos.z - this.camLookTarget.z))
      );
      this.droneYaw = Math.atan2(
        this.camLookTarget.z - this.dronePos.z,
        this.camLookTarget.x - this.dronePos.x
      );
      this.signalQuality = 0.96;

      this.updateLockOn();
      return;
    }

    if (this.phase === 'disembark') {
      // Dramatic hold framing the halted trucks & disembarking squads rushing the Berm
      _v1.set(240 + shakeX, 28 + shakeY, 56);
      _camTarget.set(274, 5, 20);
      this.drone.group.visible = false;
      this.camera.position.lerp(_v1, Math.min(1, dt * 2.2));
      this.camera.lookAt(_camTarget);
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 52, 2.5, dt);
      this.camera.updateProjectionMatrix();

      this.signalQuality = THREE.MathUtils.clamp(1 - this.phaseTime / 5.2, 0.12, 1);
      if (this.phaseTime >= 2.2) {
        this.promptRemoveVr = true;
      }
      if (this.phaseTime >= 8.5) {
        this.triggerRemoveVr();
      }
      return;
    }

    if (this.phase === 'vr_removing') {
      this.drone.group.visible = false;
      const duration = 2.0;
      this.vrProgress = THREE.MathUtils.clamp(this.phaseTime / duration, 0, 1);

      // Wake up seated in the Command Room chair and rise toward standing height facing the desk
      const riseEase = 1 - Math.pow(1 - this.vrProgress, 3);
      _v1.set(338.2, MAIN_FLOOR_Y + 1.19, 20.55);
      _v2.set(338.2, MAIN_FLOOR_Y + 1.66, 20.15);
      this.camera.position.lerpVectors(_v1, _v2, riseEase);
      this.camera.position.x += shakeX * 0.14;
      this.camera.position.y += shakeY * 0.14;
      this.camera.lookAt(338.2, MAIN_FLOOR_Y + 0.86 + (1 - riseEase) * 0.25, 22.0);
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 66, 4, dt);
      this.camera.updateProjectionMatrix();

      if (this.vrProgress >= 1) {
        this.playerPos.set(338.2, MAIN_FLOOR_Y + 1.66, 20.15);
        this.playerYaw = Math.PI;
        this.playerPitch = -0.16;
        this.setPhase('command_room');
      }
      return;
    }

    if (this.phase === 'command_room' || this.phase === 'berm_combat') {
      this.drone.group.visible = false;
      this.updatePlayerAndRifle(dt, shakeX, shakeY);
      return;
    }

    if (this.phase === 'prologue_cleared') {
      this.drone.group.visible = false;
      this.damageFlash = THREE.MathUtils.damp(this.damageFlash, 0, 4.5, dt);
      const breath = Math.sin(this.totalTime * 1.4) * 0.014;
      this.camera.position.set(this.playerPos.x, this.playerPos.y + breath, this.playerPos.z);
      this.camera.rotation.set(
        THREE.MathUtils.damp(this.camera.rotation.x, -0.04, 2.0, dt),
        this.playerYaw,
        0
      );
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 62, 2.5, dt);
      this.camera.updateProjectionMatrix();
      if (this.rifleVm) {
        this.rifleVm.group.position.lerp(_v1.set(0.21, -0.24, -0.34), Math.min(1, dt * 4));
        this.rifleVm.muzzleFlash.visible = false;
      }
      if (this.rifleLight) this.rifleLight.intensity = 0;
      return;
    }

    if (this.phase === 'player_dead') {
      this.drone.group.visible = false;
      this.damageFlash = THREE.MathUtils.damp(this.damageFlash, 0.55, 2.5, dt);
      const floorY = this.sampleMapHeight(this.playerPos.x, this.playerPos.z) + 0.34;
      this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, floorY, 5.0, dt);
      this.camera.rotation.set(
        THREE.MathUtils.damp(this.camera.rotation.x, 0.24, 4.0, dt),
        this.playerYaw,
        THREE.MathUtils.damp(this.camera.rotation.z, -0.48, 4.0, dt)
      );
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 54, 3.0, dt);
      this.camera.updateProjectionMatrix();
      if (this.rifleVm) {
        this.rifleVm.group.position.lerp(_v1.set(0.24, -0.45, -0.36), Math.min(1, dt * 5));
        this.rifleVm.muzzleFlash.visible = false;
      }
      if (this.rifleLight) this.rifleLight.intensity = 0;
    }
  }

  private resolveWallCollisions(
    x: number,
    z: number,
    radius: number,
    boxes: WallBox[] = this.wallBoxes,
    feetY?: number
  ): [number, number] {
    let px = x;
    let pz = z;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      // Allow vaulting/jumping cleanly over low perimeter walls and sandbags when feet clear them
      if (feetY !== undefined && feetY > b.maxY - 0.18) continue;
      const cx = THREE.MathUtils.clamp(px, b.minX, b.maxX);
      const cz = THREE.MathUtils.clamp(pz, b.minZ, b.maxZ);
      const dx = px - cx;
      const dz = pz - cz;
      const distSq = dx * dx + dz * dz;
      if (distSq < radius * radius) {
        if (distSq > 0.00001) {
          const dist = Math.sqrt(distSq);
          const push = radius - dist;
          px += (dx / dist) * push;
          pz += (dz / dist) * push;
        } else {
          // Inside box center fallback: push along shallowest axis
          const penL = px - b.minX;
          const penR = b.maxX - px;
          const penT = pz - b.minZ;
          const penB = b.maxZ - pz;
          const minPen = Math.min(penL, penR, penT, penB);
          if (minPen === penL) px = b.minX - radius;
          else if (minPen === penR) px = b.maxX + radius;
          else if (minPen === penT) pz = b.minZ - radius;
          else pz = b.maxZ + radius;
        }
      }
    }
    return [px, pz];
  }

  private updateFesPlayer(dt: number) {
    // Always coast parked motorcycle to a halt smoothly if not ridden
    if (!this.onMotorcycle && this.bike && Math.abs(this.bikeSpeed) > 0.05) {
      this.bikeSpeed = THREE.MathUtils.damp(this.bikeSpeed, 0, 3.2, dt);
      const bfx = -Math.sin(this.bikeYaw);
      const bfz = -Math.cos(this.bikeYaw);
      const [bx, bz] = this.resolveFesPolygonCollisions(
        this.bikePos.x + bfx * this.bikeSpeed * dt,
        this.bikePos.z + bfz * this.bikeSpeed * dt,
        0.95
      );
      this.bikePos.x = THREE.MathUtils.clamp(bx, FES_BOUNDS.minX, FES_BOUNDS.maxX);
      this.bikePos.z = THREE.MathUtils.clamp(bz, FES_BOUNDS.minZ, FES_BOUNDS.maxZ);
      this.bike.group.position.copy(this.bikePos);
      this.bike.frontWheel.rotation.x -= (this.bikeSpeed / 0.32) * dt;
      this.bike.rearWheel.rotation.x -= (this.bikeSpeed / 0.32) * dt;
      this.bikeLean = THREE.MathUtils.damp(this.bikeLean, 0, 6, dt);
      this.bikeSteer = THREE.MathUtils.damp(this.bikeSteer, 0, 8, dt);
      this.bike.leanPivot.rotation.z = this.bikeLean;
      this.bike.frontFork.rotation.y = this.bikeSteer;
    }

    if (this.fesTopView) {
      // North-up Google Maps style overhead camera matching screenshot orientation (-Z = North, +X = East)
      const panSpeed = this.fesTopPos.y * 0.72;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) this.fesTopPos.z -= panSpeed * dt;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) this.fesTopPos.z += panSpeed * dt;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) this.fesTopPos.x -= panSpeed * dt;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) this.fesTopPos.x += panSpeed * dt;
      if (this.keys.has('KeyQ')) this.fesTopPos.y = Math.min(1300, this.fesTopPos.y + 380 * dt);
      if (this.keys.has('KeyE')) this.fesTopPos.y = Math.max(160, this.fesTopPos.y - 380 * dt);
      this.fesTopPos.x = THREE.MathUtils.clamp(this.fesTopPos.x, FES_BOUNDS.minX, FES_BOUNDS.maxX);
      this.fesTopPos.z = THREE.MathUtils.clamp(this.fesTopPos.z, FES_BOUNDS.minZ, FES_BOUNDS.maxZ);
      this.camera.position.lerp(this.fesTopPos, Math.min(1, dt * 8));
      this.camera.rotation.set(-Math.PI / 2, 0, 0);
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 54, 6, dt);
      this.camera.updateProjectionMatrix();
      return;
    }

    if (this.onMotorcycle && this.bike) {
      this.nearMotorcycle = false;
      const throttle =
        (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) +
        (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? -1 : 0);
      const steerInput =
        (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0) +
        (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? -1 : 0);
      const boosting =
        throttle > 0 && (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'));
      const maxSpeed = boosting ? 48 : 38;

      if (throttle > 0) {
        const accel = boosting ? 28 : 22;
        this.bikeSpeed = Math.min(maxSpeed, this.bikeSpeed + accel * dt);
      } else if (throttle < 0) {
        if (this.bikeSpeed > 0.5) {
          this.bikeSpeed = Math.max(0, this.bikeSpeed - 34 * dt); // crisp front brake
        } else {
          this.bikeSpeed = Math.max(-9, this.bikeSpeed - 12 * dt); // reverse
        }
      } else {
        this.bikeSpeed = THREE.MathUtils.damp(this.bikeSpeed, 0, 1.5, dt);
      }

      // Velocity-scaled turning (works gently at slow speeds, agile at cruising speed)
      const absSpd = Math.abs(this.bikeSpeed);
      if (absSpd > 0.25 && steerInput !== 0) {
        const dirSign = this.bikeSpeed >= 0 ? 1 : -1;
        const speedFactor = THREE.MathUtils.clamp(absSpd / 11, 0.35, 1.15);
        const turnRate = boosting ? 1.55 : 1.95;
        this.bikeYaw += steerInput * turnRate * speedFactor * dt * dirSign;
      }

      const bfx = -Math.sin(this.bikeYaw);
      const bfz = -Math.cos(this.bikeYaw);
      const rawX = this.bikePos.x + bfx * this.bikeSpeed * dt;
      const rawZ = this.bikePos.z + bfz * this.bikeSpeed * dt;
      const [rx, rz] = this.resolveFesPolygonCollisions(rawX, rawZ, 0.92);
      const hitWall = Math.hypot(rx - rawX, rz - rawZ) > 0.01;
      if (hitWall) {
        this.bikeSpeed *= 0.55; // scrub speed on scrape instead of sticking
      }
      this.bikePos.x = THREE.MathUtils.clamp(rx, FES_BOUNDS.minX, FES_BOUNDS.maxX);
      this.bikePos.z = THREE.MathUtils.clamp(rz, FES_BOUNDS.minZ, FES_BOUNDS.maxZ);
      this.playerPos.set(this.bikePos.x, 1.66, this.bikePos.z);
      this.playerYaw = this.bikeYaw;

      // Animate bike lean, handlebar steering, and wheel spin
      const targetLean =
        steerInput * THREE.MathUtils.clamp(absSpd / 16, 0, 1) * 0.42 * (this.bikeSpeed >= 0 ? 1 : -1);
      this.bikeLean = THREE.MathUtils.damp(this.bikeLean, targetLean, 9, dt);
      this.bikeSteer = THREE.MathUtils.damp(this.bikeSteer, steerInput * 0.36, 12, dt);
      this.bike.group.position.copy(this.bikePos);
      this.bike.group.rotation.y = this.bikeYaw;
      this.bike.leanPivot.rotation.z = this.bikeLean;
      this.bike.frontFork.rotation.y = this.bikeSteer;
      this.bike.frontWheel.rotation.x -= (this.bikeSpeed / 0.32) * dt;
      this.bike.rearWheel.rotation.x -= (this.bikeSpeed / 0.32) * dt;

      // Smooth 3rd-person chase camera behind bike with gentle speed FOV
      const camDist = 4.6 + Math.min(1.6, absSpd * 0.035);
      _v1.set(
        this.bikePos.x - bfx * camDist,
        2.35 + Math.min(0.45, absSpd * 0.008),
        this.bikePos.z - bfz * camDist
      );
      this.bikeChaseCamPos.lerp(_v1, Math.min(1, dt * 8.5));
      this.camera.position.copy(this.bikeChaseCamPos);
      this.camera.lookAt(
        this.bikePos.x + bfx * 6.5,
        1.15,
        this.bikePos.z + bfz * 6.5
      );
      const targetFov = 66 + Math.min(12, absSpd * 0.25);
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 5, dt);
      this.camera.updateProjectionMatrix();
      return;
    }

    // Track proximity to parked motorcycle for [F] Ride prompt
    this.nearMotorcycle =
      !!this.bike &&
      Math.hypot(this.playerPos.x - this.bikePos.x, this.playerPos.z - this.bikePos.z) <= 4.5;

    // Keyboard look fallback (ArrowLeft/ArrowRight)
    if (this.keys.has('ArrowLeft')) this.playerYaw += dt * 1.9;
    if (this.keys.has('ArrowRight')) this.playerYaw -= dt * 1.9;

    const fwdX = -Math.sin(this.playerYaw);
    const fwdZ = -Math.cos(this.playerYaw);
    const rightX = Math.cos(this.playerYaw);
    const rightZ = -Math.sin(this.playerYaw);

    let moveF = 0;
    let moveR = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveF += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveF -= 1;
    if (this.keys.has('KeyD')) moveR += 1;
    if (this.keys.has('KeyA')) moveR -= 1;

    const moving = moveF !== 0 || moveR !== 0;
    const sprinting =
      moving &&
      !this.crouching &&
      (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'));
    const moveSpeed = this.crouching ? 4.5 : sprinting ? 18.0 : 8.5;

    if (moving && this.fesLoaded) {
      const len = Math.hypot(moveF, moveR);
      const nx = (fwdX * (moveF / len) + rightX * (moveR / len)) * moveSpeed * dt;
      const nz = (fwdZ * (moveF / len) + rightZ * (moveR / len)) * moveSpeed * dt;
      const [rx, rz] = this.resolveFesPolygonCollisions(
        this.playerPos.x + nx,
        this.playerPos.z + nz,
        0.38
      );
      this.playerPos.x = THREE.MathUtils.clamp(rx, FES_BOUNDS.minX, FES_BOUNDS.maxX);
      this.playerPos.z = THREE.MathUtils.clamp(rz, FES_BOUNDS.minZ, FES_BOUNDS.maxZ);

      if (this.playerGrounded) {
        this.walkBob += dt * (this.crouching ? 6.2 : sprinting ? 12.2 : 8.8);
        this.stepTimer -= dt;
        if (this.stepTimer <= 0) {
          this.stepTimer = this.crouching ? 0.56 : sprinting ? 0.27 : 0.41;
          this.sound.playFootstep(false);
        }
      }
    } else {
      this.stepTimer = 0.08;
    }

    if (!this.playerGrounded || this.playerVelY > 0) {
      this.playerVelY -= 20.5 * dt;
      this.playerJumpY += this.playerVelY * dt;
      if (this.playerJumpY <= 0) {
        this.playerJumpY = 0;
        this.playerVelY = 0;
        this.playerGrounded = true;
      }
    }

    const targetEyeOffset = this.crouching ? 1.02 : 1.66;
    this.eyeOffset = THREE.MathUtils.damp(this.eyeOffset, targetEyeOffset, 12, dt);
    const targetEyeY = this.eyeOffset + this.playerJumpY;
    this.playerPos.y = THREE.MathUtils.damp(this.playerPos.y, targetEyeY, 18, dt);

    const bobY =
      moving && this.fesLoaded && this.playerGrounded
        ? Math.sin(this.walkBob) * (this.crouching ? 0.014 : 0.024)
        : Math.sin(this.totalTime * 1.4) * 0.006;

    this.camera.position.set(this.playerPos.x, this.playerPos.y + bobY, this.playerPos.z);
    this.camera.rotation.set(this.playerPitch, this.playerYaw, 0);
  }

  private updatePlayerAndRifle(dt: number, shakeX: number, shakeY: number) {
    this.droneRearmSec = Math.max(0, this.droneRearmSec - dt);
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    this.rifleRecoil = THREE.MathUtils.damp(this.rifleRecoil, 0, 14, dt);
    this.damageFlash = THREE.MathUtils.damp(this.damageFlash, 0, 4.8, dt);

    if (this.hitMarkerTimer > 0) {
      this.hitMarkerTimer -= dt;
      if (this.hitMarkerTimer <= 0) this.hitMarker = 'none';
    }

    if (this.reloading) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        this.reloading = false;
        this.rifleAmmo = this.rifleMagSize;
      }
    }

    // Track whether the player is actually exposed outside concrete building cover
    const insideMainCheck =
      this.playerPos.x >= MAIN_MIN_X &&
      this.playerPos.x <= MAIN_MAX_X &&
      this.playerPos.z >= MAIN_MIN_Z &&
      this.playerPos.z <= MAIN_MAX_Z;
    if (this.phase === 'berm_combat' && !insideMainCheck) {
      this.losExposedTime += dt;
    } else {
      this.losExposedTime = 0;
    }

    // Keyboard look fallback (ArrowLeft/ArrowRight)
    if (this.keys.has('ArrowLeft')) this.playerYaw += dt * 1.9;
    if (this.keys.has('ArrowRight')) this.playerYaw -= dt * 1.9;

    // Movement basis for camera.rotation.order = 'YXZ'
    const fwdX = -Math.sin(this.playerYaw);
    const fwdZ = -Math.cos(this.playerYaw);
    const rightX = Math.cos(this.playerYaw);
    const rightZ = -Math.sin(this.playerYaw);

    let moveF = 0;
    let moveR = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveF += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveF -= 1;
    if (this.keys.has('KeyD')) moveR += 1;
    if (this.keys.has('KeyA')) moveR -= 1;

    const moving = moveF !== 0 || moveR !== 0;
    const sprinting =
      moving &&
      !this.crouching &&
      (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) &&
      !this.adsHeld;
    this.playerMoving = moving;
    this.playerSprinting = sprinting;
    const moveSpeed = this.crouching ? 4.0 : sprinting ? 9.2 : 6.2;

    if (moving) {
      const len = Math.hypot(moveF, moveR);
      const nx = (fwdX * (moveF / len) + rightX * (moveR / len)) * moveSpeed * dt;
      const nz = (fwdZ * (moveF / len) + rightZ * (moveR / len)) * moveSpeed * dt;
      const feetY = this.playerPos.y - this.eyeOffset;
      const [rx, rz] = this.resolveWallCollisions(
        this.playerPos.x + nx,
        this.playerPos.z + nz,
        0.32,
        this.wallBoxes,
        feetY
      );
      this.playerPos.x = THREE.MathUtils.clamp(rx, 285.0, 351.0);
      this.playerPos.z = THREE.MathUtils.clamp(rz, -5.0, 42.0);

      if (this.playerGrounded) {
        this.walkBob += dt * (this.crouching ? 6.2 : sprinting ? 11.5 : 8.5);
        this.stepTimer -= dt;
        if (this.stepTimer <= 0) {
          this.stepTimer = this.crouching ? 0.58 : sprinting ? 0.31 : 0.44;
          const inside =
            this.playerPos.x >= MAIN_MIN_X &&
            this.playerPos.x <= MAIN_MAX_X &&
            this.playerPos.z >= MAIN_MIN_Z &&
            this.playerPos.z <= MAIN_MAX_Z;
          this.sound.playFootstep(!inside);
        }
      }
    } else {
      this.stepTimer = 0.08;
    }

    const insideMain =
      this.playerPos.x >= MAIN_MIN_X &&
      this.playerPos.x <= MAIN_MAX_X &&
      this.playerPos.z >= MAIN_MIN_Z &&
      this.playerPos.z <= MAIN_MAX_Z;
    const floorY = insideMain ? MAIN_FLOOR_Y : this.sampleMapHeight(this.playerPos.x, this.playerPos.z);

    // Jump gravity & landing physics
    if (!this.playerGrounded || this.playerVelY > 0) {
      this.playerVelY -= 20.5 * dt;
      this.playerJumpY += this.playerVelY * dt;
      const maxJumpInside = 1.25;
      if (insideMain && this.playerJumpY > maxJumpInside) {
        this.playerJumpY = maxJumpInside;
        this.playerVelY = Math.min(0, this.playerVelY);
      }
      if (this.playerJumpY <= 0) {
        this.playerJumpY = 0;
        this.playerVelY = 0;
        this.playerGrounded = true;
      }
    }

    // Smooth crouch / stand eye height
    const targetEyeOffset = this.crouching ? 1.02 : 1.66;
    this.eyeOffset = THREE.MathUtils.damp(this.eyeOffset, targetEyeOffset, 12, dt);
    const targetEyeY = floorY + this.eyeOffset + this.playerJumpY;
    this.playerPos.y = THREE.MathUtils.damp(this.playerPos.y, targetEyeY, 18, dt);

    // ADS state
    const isAds = this.hasGear && !this.reloading && (this.adsHeld || this.adsToggle);

    // Context-sensitive ADS cover lean (left / right) or top-peek when behind solid cover
    let targetLean = 0;
    let targetLeanRoll = 0;
    let targetPeekUp = 0;
    if (isAds && this.playerGrounded) {
      const frontDist = this.raycastSolidWalls(
        this.playerPos.x,
        this.playerPos.y,
        this.playerPos.z,
        fwdX,
        0,
        fwdZ,
        1.55
      );
      if (frontDist < 1.55) {
        const leftSpace = this.raycastSolidWalls(
          this.playerPos.x,
          this.playerPos.y,
          this.playerPos.z,
          -rightX,
          0,
          -rightZ,
          0.9
        );
        const rightSpace = this.raycastSolidWalls(
          this.playerPos.x,
          this.playerPos.y,
          this.playerPos.z,
          rightX,
          0,
          rightZ,
          0.9
        );
        const leftClear =
          leftSpace > 0.72
            ? this.raycastSolidWalls(
                this.playerPos.x - rightX * 0.65,
                this.playerPos.y,
                this.playerPos.z - rightZ * 0.65,
                fwdX,
                0,
                fwdZ,
                3.2
              )
            : 0;
        const rightClear =
          rightSpace > 0.72
            ? this.raycastSolidWalls(
                this.playerPos.x + rightX * 0.65,
                this.playerPos.y,
                this.playerPos.z + rightZ * 0.65,
                fwdX,
                0,
                fwdZ,
                3.2
              )
            : 0;
        const topEyeY = floorY + 1.72;
        const topClear =
          this.crouching || this.eyeOffset < 1.4
            ? this.raycastSolidWalls(
                this.playerPos.x,
                topEyeY,
                this.playerPos.z,
                fwdX,
                0,
                fwdZ,
                3.2
              )
            : 0;

        if (leftClear >= 3.0 && leftClear >= rightClear) {
          targetLean = -0.62;
          targetLeanRoll = 0.13;
        } else if (rightClear >= 3.0) {
          targetLean = 0.62;
          targetLeanRoll = -0.13;
        } else if (topClear >= 3.0) {
          targetPeekUp = Math.max(0, topEyeY - this.playerPos.y);
        } else if (leftClear > rightClear && leftClear > 1.6) {
          targetLean = -0.58;
          targetLeanRoll = 0.12;
        } else if (rightClear > 1.6) {
          targetLean = 0.58;
          targetLeanRoll = -0.12;
        }
      }
    }

    this.leanOffset = THREE.MathUtils.damp(this.leanOffset, targetLean, 13, dt);
    this.leanRoll = THREE.MathUtils.damp(this.leanRoll, targetLeanRoll, 13, dt);
    this.peekUpOffset = THREE.MathUtils.damp(this.peekUpOffset, targetPeekUp, 13, dt);

    const bobY =
      moving && this.playerGrounded
        ? Math.sin(this.walkBob) * (this.crouching ? 0.015 : 0.025)
        : Math.sin(this.totalTime * 1.6) * 0.008;
    this.camera.position.set(
      this.playerPos.x + rightX * this.leanOffset + shakeX * 0.08,
      this.playerPos.y + this.peekUpOffset + bobY + shakeY * 0.08,
      this.playerPos.z + rightZ * this.leanOffset
    );
    this.camera.rotation.set(this.playerPitch, this.playerYaw, this.leanRoll);

    // Desk gear interaction prompt
    if (!this.hasGear && this.playerPos.distanceTo(this.radioDeskPos) < 3.6) {
      this.interactPrompt = 'Pick up VR Headset & Rifle';
    } else {
      this.interactPrompt = '';
    }

    // ADS blend & FOV zoom
    this.adsBlend = THREE.MathUtils.damp(this.adsBlend, isAds ? 1 : 0, 14, dt);
    const targetFov = THREE.MathUtils.lerp(66, 44, this.adsBlend);
    this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 14, dt);
    this.camera.updateProjectionMatrix();

    // Update rifle viewmodel position, bob, reload dip, recoil, and muzzle flash
    if (this.rifleVm) {
      const bobX = moving ? Math.cos(this.walkBob * 0.5) * 0.008 * (1 - this.adsBlend * 0.7) : 0;
      const bobRy = moving ? Math.sin(this.walkBob) * 0.01 * (1 - this.adsBlend * 0.7) : 0;
      const reloadDip = this.reloading ? -0.14 : 0;
      const rx = THREE.MathUtils.lerp(0.21, 0, this.adsBlend) + bobX;
      const ry = THREE.MathUtils.lerp(-0.19, -0.112, this.adsBlend) + bobRy + reloadDip;
      const rz = THREE.MathUtils.lerp(-0.34, -0.22, this.adsBlend) + this.rifleRecoil * 0.055;
      this.rifleVm.group.position.set(rx, ry, rz);
      this.rifleVm.group.rotation.set(
        this.rifleRecoil * 0.08 + (this.reloading ? -0.45 : 0),
        0,
        this.reloading ? 0.35 : 0
      );

      if (this.rifleFlashTimer > 0) {
        this.rifleFlashTimer -= dt;
        this.rifleVm.muzzleFlash.visible = true;
        this.rifleVm.muzzleFlash.rotation.z = Math.random() * Math.PI * 2;
        if (this.rifleLight) this.rifleLight.intensity = 9.0;
      } else {
        this.rifleVm.muzzleFlash.visible = false;
        if (this.rifleLight) this.rifleLight.intensity = 0;
      }
    }
  }

  private updateLockOn() {
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const origin = this.raycaster.ray.origin;
    const dir = this.raycaster.ray.direction;

    if (this.usingCustomMap && this.heightGrid) {
      // Fast O(1) heightfield ray-march + binary refinement (avoids 262k-triangle CPU raycasts)
      let prevT = 0;
      let hitFound = false;
      let t = 8;
      for (let i = 0; i < 48; i++) {
        const rx = origin.x + dir.x * t;
        const ry = origin.y + dir.y * t;
        const rz = origin.z + dir.z * t;
        const gy = this.sampleMapHeight(rx, rz);
        if (ry <= gy) {
          let lo = prevT;
          let hi = t;
          for (let r = 0; r < 5; r++) {
            const mid = (lo + hi) * 0.5;
            const mx = origin.x + dir.x * mid;
            const my = origin.y + dir.y * mid;
            const mz = origin.z + dir.z * mid;
            if (my <= this.sampleMapHeight(mx, mz)) hi = mid;
            else lo = mid;
          }
          const finalT = (lo + hi) * 0.5;
          const fx = origin.x + dir.x * finalT;
          const fz = origin.z + dir.z * finalT;
          this.aimWorldPoint.set(fx, this.sampleMapHeight(fx, fz), fz);
          hitFound = true;
          break;
        }
        prevT = t;
        t += 4.5 + i * 0.12;
        if (t > 320) break;
      }
      if (!hitFound && dir.y < -0.02) {
        const planeT = THREE.MathUtils.clamp((2 - origin.y) / dir.y, 10, 260);
        this.aimWorldPoint.copy(origin).addScaledVector(dir, planeT);
      }
    } else if (this.groundMeshes.length > 0) {
      const hits = this.raycaster.intersectObjects(this.groundMeshes, false);
      if (hits.length > 0) {
        this.aimWorldPoint.copy(hits[0].point);
      }
    }

    let bestId: number | null = null;
    let bestDist = 0.085;
    for (let i = 0; i < this.technicals.length; i++) {
      const t = this.technicals[i];
      if (t.destroyed) continue;
      _proj.copy(t.pos).add(_v3.set(0, 1.3, 0)).project(this.camera);
      if (_proj.z < -1 || _proj.z > 1) continue;
      const sx = (_proj.x + 1) * 0.5;
      const sy = (1 - _proj.y) * 0.5;
      const d = Math.hypot(sx - this.pointerViewport.x, sy - this.pointerViewport.y);
      if (d < bestDist) {
        bestDist = d;
        bestId = t.id;
      }
    }

    this.lockedTargetId = bestId;
    if (bestId !== null && bestId !== this.prevLockedId) {
      this.sound.playLockChirp();
    }
    this.prevLockedId = bestId;
  }

  private emitHud() {
    const targets: TargetProjection[] = [];
    let closest = 999;

    for (let i = 0; i < this.technicals.length; i++) {
      const t = this.technicals[i];
      const dist = Math.round(t.pos.distanceTo(this.dronePos));
      if (!t.destroyed && dist < closest) closest = dist;

      _proj.copy(t.pos).add(_v3.set(0, 1.8, 0)).project(this.camera);
      const inFront = _proj.z >= -1 && _proj.z <= 1;
      targets.push({
        id: t.id,
        x: (_proj.x + 1) * 0.5,
        y: (1 - _proj.y) * 0.5,
        inFront,
        distance: dist,
        destroyed: t.destroyed,
        locked: t.id === this.lockedTargetId,
        disembarked: t.disembarked,
      });
    }

    const srcPos = this.activeMissile ? this.activeMissile.pos : this.dronePos;
    const groundBelow = this.sampleMapHeight(srcPos.x, srcPos.z);
    const agl = Math.max(0, Math.round(srcPos.y - groundBelow));
    const speedKts = this.activeMissile
      ? Math.round(this.missileSpeed * 1.94)
      : Math.round(this.droneVel.length() * 1.94);

    const enemiesAlive = this.soldiers.filter((s) => s.onBerm && !s.dead).length;
    let objectiveText = '';
    const waypoint: WaypointProjection = {
      visible: false,
      x: 0.5,
      y: 0.5,
      distance: 0,
      label: '',
    };

    if (this.phase === 'command_room' || this.phase === 'berm_combat') {
      let targetPt: THREE.Vector3 | null = null;
      let label = '';
      if (!this.hasGear) {
        objectiveText = 'Pick up VR headset and rifle';
        targetPt = this.radioDeskPos;
        label = 'GEAR';
      } else {
        objectiveText = 'Clear hostile infantry on the Berm';
        if (this.playerPos.x >= 335.0 && this.playerPos.z <= MAIN_MAX_Z) {
          targetPt = this.radioDoorPos;
          label = 'EXIT';
        } else if (
          this.playerPos.z < MAIN_MAX_Z - 0.2 &&
          this.playerPos.x >= MAIN_MIN_X &&
          this.playerPos.x <= MAIN_MAX_X
        ) {
          targetPt = this.mainDoorPos;
          label = 'OUT';
        } else if (this.playerPos.x > 304.0) {
          targetPt = this.bermRallyPos;
          label = 'BERM';
        }
      }

      if (targetPt) {
        _proj.copy(targetPt).add(_v3.set(0, 0.45, 0)).project(this.camera);
        const inFront = _proj.z >= -1 && _proj.z <= 1;
        waypoint.visible = true;
        waypoint.distance = Math.max(1, Math.round(this.playerPos.distanceTo(targetPt)));
        waypoint.label = label;
        if (inFront) {
          waypoint.x = THREE.MathUtils.clamp((_proj.x + 1) * 0.5, 0.08, 0.92);
          waypoint.y = THREE.MathUtils.clamp((1 - _proj.y) * 0.5, 0.14, 0.86);
        } else {
          // Keep off-screen marker anchored toward the side facing the objective
          waypoint.x = _proj.x > 0 ? 0.08 : 0.92;
          waypoint.y = 0.5;
        }
      }
    }

    this.onHudUpdate({
      phase: this.phase,
      ammo: this.ammo,
      maxAmmo: INITIAL_AMMO,
      destroyedCount: this.destroyedCount,
      totalTargets: this.technicals.length,
      closestDistance: closest === 999 ? 0 : closest,
      altitude: agl,
      speed: speedKts,
      heading: Math.round((270 + THREE.MathUtils.radToDeg(this.droneYaw) + 360) % 360),
      droneLat: 26.4182 - this.dronePos.z * 0.00011,
      droneLon: -13.1945 + this.dronePos.x * 0.00012,
      batteryVolts: Number(this.batteryVolts.toFixed(1)),
      linkDbm: Math.round(-56 - (1 - this.signalQuality) * 42),
      rollDeg: Math.round(THREE.MathUtils.radToDeg(this.droneRoll)),
      pitchDeg: Math.round(THREE.MathUtils.radToDeg(this.dronePitch)),
      flashExposure: this.flashExposure,
      thermal: this.thermal,
      cameraMode: this.cameraMode,
      signalQuality: this.signalQuality,
      vrProgress: this.vrProgress,
      promptRemoveVr: this.promptRemoveVr,
      subtitleSpeaker: this.subtitleSpeaker,
      subtitleText: this.subtitleText,
      muted: this.sound.isMuted(),
      targets,
      reticle: {
        x: this.pointerViewport.x,
        y: this.pointerViewport.y,
        worldDistance: Math.round(this.aimWorldPoint.distanceTo(this.dronePos)),
        lockedTargetId: this.lockedTargetId,
      },
      elapsed: this.totalTime,
      mapLoaded: this.mapLoaded,
      mapError: this.mapError,
      hasGear: this.hasGear,
      interactPrompt: this.interactPrompt,
      rifleAmmo: this.rifleAmmo,
      rifleMagSize: this.rifleMagSize,
      reloading: this.reloading,
      ads: this.adsHeld || this.adsToggle,
      pointerLocked: this.pointerLocked,
      enemiesAlive,
      enemiesTotal: this.enemiesTotal,
      headshots: this.headshots,
      hitMarker: this.hitMarker,
      droneRearmSec: Math.ceil(this.droneRearmSec),
      objectiveText,
      waypoint,
      playerHp: this.playerHp,
      playerMaxHp: this.playerMaxHp,
      damageFlash: this.damageFlash,
      lastHitWeapon: this.lastHitWeapon,
      enemyWeaponName: 'KA',
      missileActive: this.activeMissile !== null,
      missileBoosting: this.missileBoosting,
      missileImpactHold: this.impactHoldTimer > 0,
      missileTti: Number(this.missileTti.toFixed(1)),
      missileStaticBurst: this.missileStaticBurst,
      act1Loading: this.fesLoading,
      act1Error: this.fesError,
      act1TopView: this.fesTopView,
      onMotorcycle: this.onMotorcycle,
      nearMotorcycle: this.nearMotorcycle,
      bikeSpeedKmh: Math.round(Math.abs(this.bikeSpeed) * 3.6),
      exploreLoading: this.desertLoading,
      exploreError: this.desertError,
      ghostMode: this.ghostMode,
      bankLoading: this.bankLoading,
      bankError: this.bankError,
      bankFloorLabel: this.bankFloorLabel,
    });
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    this.renderer.domElement.removeEventListener('contextmenu', this.onContextMenu);
    this.renderer.domElement.removeEventListener('pointermove', this.onPointerMove);
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.renderer.domElement.removeEventListener('wheel', this.onWheel);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    window.removeEventListener('resize', this.onResize);

    if (this.customMapRoot) {
      this.customMapRoot.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material?.dispose();
          }
        }
      });
    }
    if (this.desertMapRoot) {
      this.desertMapRoot.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material?.dispose();
          }
        }
      });
    }
    if (this.bankMapRoot) {
      this.bankMapRoot.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material?.dispose();
          }
        }
      });
    }
    if (this.fesMapRoot) {
      this.fesMapRoot.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material?.dispose();
          }
        }
      });
    }
    if (this.bike) {
      this.bike.group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material?.dispose();
          }
        }
      });
    }
    this.extraTextures.forEach((t) => t.dispose());
    this.extraTextures = [];

    this.sound.dispose();
    this.textures.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
