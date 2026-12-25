import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SoundEngine } from './audio';
import {
  createBattleDrone,
  createHostileSoldier,
  createOutpostStructures,
  createTechnicalTruck,
  DroneRig,
  OutpostRig,
  SoldierRig,
  TechnicalRig,
} from './models';
import {
  BERM_Z,
  groundHeightAt,
  groundNormalAt,
  MAX_DRONE_Z,
  MIN_DRONE_Z,
  PLAY_HALF_WIDTH,
} from './terrain';
import { createProceduralTextures, ProceduralTextureSet } from './textures';
import { GamePhase, HudSnapshot, TargetProjection } from './types';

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
      col = mix(vec3(lum), col, 0.62);
      col = mix(col * vec3(0.94, 0.96, 1.0), col * vec3(1.02, 1.0, 0.96), smoothstep(0.22, 0.78, lum));
      // Crisp filmic S-curve contrast without crushing detail
      col = clamp((col - 0.5) * 1.12 + 0.49, 0.0, 1.0);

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
  stopZ: number;
  lateralTargetX: number;
  destroyed: boolean;
  disembarked: boolean;
  dustTimer: number;
  smokeTimer: number;
  fireTimer: number;
  origColors: THREE.Color[];
  lockedPulse: number;
}

interface SoldierState {
  rig: SoldierRig;
  pos: THREE.Vector3;
  targetPos: THREE.Vector3;
  phase: number;
  speed: number;
  arrived: boolean;
  fireCooldown: number;
  flashTimer: number;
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
  private sound: SoundEngine;

  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private blastLight: THREE.PointLight;
  private blastLightPower = 0;
  private ambientDustTimer = 0;
  private skyMesh: THREE.Mesh;
  private fog: THREE.FogExp2;

  private drone: DroneRig;
  private outpost: OutpostRig;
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

  // Drone kinematics
  private dronePos = new THREE.Vector3(0, 38, 28);
  private droneVel = new THREE.Vector3();
  private droneYaw = 0; // 0 faces South (+Z)
  private dronePitch = 0;
  private droneRoll = 0;
  private cameraShake = 0;

  // Input state
  private keys = new Set<string>();
  private pointerNdc = new THREE.Vector2(0, -0.06);
  private pointerViewport = { x: 0.5, y: 0.53 };
  private raycaster = new THREE.Raycaster();
  private terrainMesh!: THREE.Mesh;
  private aimWorldPoint = new THREE.Vector3(0, 0, 140);
  private lockedTargetId: number | null = null;
  private prevLockedId: number | null = null;
  private bunkerLookYaw = 0;
  private bunkerLookPitch = 0;
  private draggingLook = false;
  private lastDragX = 0;
  private lastDragY = 0;

  // Loop management
  private frameId = 0;
  private disposed = false;
  private lastTimestamp = 0;
  private hudEmitAccum = 0;
  private skyMat!: THREE.ShaderMaterial;

  // Flag geometry original Z positions for wind wave
  private flagBaseZ: Float32Array;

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
    this.renderer.toneMappingExposure = 0.94;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2)
    );
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.fog = new THREE.FogExp2(0x8e8980, 0.0041);
    this.scene.fog = this.fog;
    this.scene.background = new THREE.Color(0x8e8980);

    this.camera = new THREE.PerspectiveCamera(72, width / height, 0.25, 1100);
    this.camera.position.set(0, 44, 4);

    // Studio RoomEnvironment reflection map on every device
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.textures = createProceduralTextures(this.renderer);
    this.sound = new SoundEngine();

    // Harsh gritty overcast dusk warfare lighting (high contrast shadows, desaturated cool sky)
    this.hemiLight = new THREE.HemisphereLight(0x7c8a96, 0x3b352c, 0.72);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xe5ddd2, 2.25);
    this.sunLight.position.set(-130, 62, 85);
    if (!this.isSoftwareGl) {
      this.sunLight.castShadow = true;
      this.sunLight.shadow.mapSize.set(2048, 2048);
      this.sunLight.shadow.camera.near = 20;
      this.sunLight.shadow.camera.far = 420;
      this.sunLight.shadow.camera.left = -160;
      this.sunLight.shadow.camera.right = 160;
      this.sunLight.shadow.camera.top = 190;
      this.sunLight.shadow.camera.bottom = -130;
      this.sunLight.shadow.bias = -0.0005;
      this.sunLight.shadow.normalBias = 0.05;
    }
    this.scene.add(this.sunLight);

    const rimLight = new THREE.DirectionalLight(0x748594, 0.45);
    rimLight.position.set(95, 38, -125);
    this.scene.add(rimLight);

    // Dynamic transient blast light illuminating desert dunes & wrecks on impact
    this.blastLight = new THREE.PointLight(0xff8f3d, 0, 120, 1.35);
    this.scene.add(this.blastLight);

    this.skyMesh = this.buildSkyDome();
    this.scene.add(this.skyMesh);

    this.buildTerrain();
    this.outpost = createOutpostStructures(this.textures, this.isSoftwareGl);
    this.scene.add(this.outpost.group);

    // Cache flag vertices for smooth desert wind ripple
    const flagAttr = this.outpost.flagMesh.geometry.attributes.position;
    this.flagBaseZ = new Float32Array(flagAttr.count);
    for (let i = 0; i < flagAttr.count; i++) {
      this.flagBaseZ[i] = flagAttr.getZ(i);
    }

    this.drone = createBattleDrone();
    this.drone.group.position.copy(this.dronePos);
    this.scene.add(this.drone.group);

    this.initParticlePool();
    this.spawnConvoy();

    if (!this.isSoftwareGl) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(width, height),
        0.46,
        0.38,
        0.82
      );
      this.composer.addPass(this.bloomPass);
      this.opticsPass = new ShaderPass(TacticalOpticsShader);
      this.composer.addPass(this.opticsPass);
      this.composer.addPass(new OutputPass());
      this.renderer.compile(this.scene, this.camera);
    }

    this.bindEvents();
    this.emitHud();

    this.lastTimestamp = performance.now();
    this.scheduleNextFrame();
  }

  private buildSkyDome(): THREE.Mesh {
    const geo = new THREE.SphereGeometry(620, 32, 20);
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTop: { value: new THREE.Color(0x3a4652) },
        uMid: { value: new THREE.Color(0x6d706e) },
        uHorizon: { value: new THREE.Color(0x9f998e) },
        uSunDir: { value: new THREE.Vector3(-0.68, 0.25, 0.48).normalize() },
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
          col += uSunColor * pow(sunDot, 22.0) * 0.42;
          col += uSunColor * pow(sunDot, 180.0) * 0.85;
          vec3 irCol = vec3(mix(0.2, 0.06, h));
          col = mix(col, irCol, uThermal);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    return new THREE.Mesh(geo, this.skyMat);
  }

  private buildTerrain() {
    const sizeX = 680;
    const sizeZ = 660;
    const segX = 116;
    const segZ = 116;
    const geo = new THREE.PlaneGeometry(sizeX, sizeZ, segX, segZ);
    geo.rotateX(-Math.PI / 2);

    const posAttr = geo.attributes.position;
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const z = posAttr.getZ(i) + 60; // Shift terrain center slightly South (+Z)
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

    this.terrainMesh = new THREE.Mesh(geo, mat);
    this.terrainMesh.receiveShadow = true;
    this.scene.add(this.terrainMesh);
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

    this.missiles.forEach((m) => {
      this.scene.remove(m.mesh);
    });
    this.missiles = [];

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

    // 7 technical pickup trucks advancing in a spread tactical desert column
    const formations: [number, number, number, number][] = [
      // [startX, startZ, stopZ, lateralTargetX]
      [-48, 178, 43, -38],
      [-28, 162, 37, -21],
      [-9, 186, 40, -6],
      [11, 169, 36, 9],
      [31, 182, 42, 23],
      [49, 174, 46, 39],
      [-2, 206, 49, 1],
    ];

    formations.forEach(([sx, sz, stopZ, tx], i) => {
      const rig = createTechnicalTruck(i, this.textures);
      const y = groundHeightAt(sx, sz);
      rig.group.position.set(sx, y, sz);
      rig.group.rotation.y = Math.PI; // facing North (-Z) toward the Berm
      this.scene.add(rig.group);

      const origColors = rig.bodyMaterials.map((m) => m.color.clone());
      const baseSpeed = 4.6 + (i % 3) * 0.65;

      this.technicals.push({
        id: i,
        rig,
        pos: new THREE.Vector3(sx, y, sz),
        yaw: Math.PI,
        baseSpeed,
        speed: baseSpeed,
        stopZ,
        lateralTargetX: tx,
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
    this.bunkerLookYaw = 0;
    this.bunkerLookPitch = 0;

    this.drone.missiles.forEach((m) => {
      m.visible = true;
    });
    this.drone.group.visible = true;
  }

  // ------------------------------------------------------------------
  // PUBLIC CONTROLS FOR REACT UI
  // ------------------------------------------------------------------

  startIntro() {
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
    this.sound.unlock();
    this.beginDronePlay();
  }

  beginDronePlay() {
    this.sound.unlock();
    this.spawnConvoy();
    this.dronePos.set(0, 38, 32);
    this.droneVel.set(0, 0, 0);
    this.droneYaw = 0;
    this.dronePitch = -0.22;
    this.droneRoll = 0;
    this.batteryVolts = 16.4;
    this.flashExposure = 0;
    this.cameraMode = 'fpv';
    this.thermal = false;
    this.applyThermalVisuals();
    this.setPhase('drone_play');
    this.setSubtitle(
      'Command',
      'Seven technicals crossing the south flats. Three warheads left—pick your targets.',
      6.2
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
      'Feed is down... they are right on the wire.',
      3.5
    );
    this.setPhase('vr_removing');
  }

  fireCurrentTarget() {
    if (this.phase !== 'drone_play') return;
    this.sound.unlock();
    if (this.ammo <= 0) return;

    const missileSlotIdx = INITIAL_AMMO - this.ammo;
    const pylonMissile = this.drone.missiles[missileSlotIdx];
    if (pylonMissile) {
      pylonMissile.visible = false;
    }
    const lateralOffset = missileSlotIdx === 0 ? -0.9 : missileSlotIdx === 1 ? 0.9 : 0;
    const spawnPos = new THREE.Vector3(
      this.dronePos.x + lateralOffset,
      this.dronePos.y - 1.15,
      this.dronePos.z + 1.2
    );

    this.ammo -= 1;
    this.sound.playMissileLaunch();
    this.cameraShake = Math.max(this.cameraShake, 0.45);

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
        targetPoint.copy(t.pos);
        targetPoint.y += 1.2;
      }
    }

    const dir = targetPoint.clone().sub(spawnPos).normalize();
    this.missiles.push({
      mesh,
      flare,
      pos: spawnPos,
      vel: dir.multiplyScalar(78),
      targetId,
      targetPoint,
      age: 0,
      trailTimer: 0,
    });

    if (this.ammo === 2) {
      this.setSubtitle('Tariq', 'One away. Two left on the wing.', 3.4);
    } else if (this.ammo === 1) {
      this.setSubtitle('Tariq', 'Second strike away—last missile remaining.', 3.4);
    } else if (this.ammo === 0) {
      this.setSubtitle(
        'Tariq',
        'Ordnance dry. Wait—the rest are breaking hard toward the wall.',
        4.6
      );
    }
    this.emitHud();
  }

  replayPrologue() {
    this.beginDronePlay();
  }

  returnToTitle() {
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
      this.fog.density = 0.0028;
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
      this.fog.density = 0.0041;
      this.scene.background = new THREE.Color(0x8e8980);
      this.sunLight.intensity = 2.25;
      this.sunLight.color.setHex(0xe5ddd2);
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
        this.fireCurrentTarget();
      } else if (code === 'KeyV') {
        this.toggleThermal();
      } else if (code === 'KeyC') {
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

    if (this.phase === 'bunker_end' && this.draggingLook) {
      const dx = e.clientX - this.lastDragX;
      const dy = e.clientY - this.lastDragY;
      this.lastDragX = e.clientX;
      this.lastDragY = e.clientY;
      this.bunkerLookYaw = THREE.MathUtils.clamp(
        this.bunkerLookYaw - dx * 0.004,
        -0.78,
        0.78
      );
      this.bunkerLookPitch = THREE.MathUtils.clamp(
        this.bunkerLookPitch - dy * 0.003,
        -0.25,
        0.24
      );
    }
  };

  private onPointerDown = (e: PointerEvent) => {
    this.sound.unlock();
    if (this.phase === 'drone_play' && e.button === 0) {
      this.fireCurrentTarget();
    } else if (this.phase === 'bunker_end') {
      this.draggingLook = true;
      this.lastDragX = e.clientX;
      this.lastDragY = e.clientY;
    }
  };

  private onPointerUp = () => {
    this.draggingLook = false;
  };

  private onWheel = (e: WheelEvent) => {
    if (this.phase !== 'drone_play') return;
    this.dronePos.y = THREE.MathUtils.clamp(
      this.dronePos.y + Math.sign(e.deltaY) * 3.5,
      20,
      86
    );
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

    this.updateOutpostAnimations(dt);
    this.updateConvoy(dt);
    this.updateMissiles(dt);
    this.updateSoldiers(dt);
    this.updateTracers(dt);
    this.updateParticles(dt);
    this.updateShockwaves(dt);
    this.updateDroneAndCamera(dt);

    // Subtle blowing desert wind haze across the battlefield
    this.ambientDustTimer -= dt;
    if (this.ambientDustTimer <= 0) {
      this.ambientDustTimer = 0.36;
      const dx = (Math.random() - 0.5) * 180;
      const dz = 18 + Math.random() * 175;
      _v1.set(dx, groundHeightAt(dx, dz) + 1.4, dz);
      _v2.set(6.5 + Math.random() * 4.5, 0.35, -1.2);
      this.spawnParticle(_v1, _v2, 0x9c9488, 6.5, 16, 4.2, 0.09, 0.12);
    }

    // Decay transient blast point light
    if (this.blastLightPower > 0.1) {
      this.blastLightPower = THREE.MathUtils.damp(this.blastLightPower, 0, 5.5, dt);
      this.blastLight.intensity = this.blastLightPower;
    }

    const alarmActive =
      this.phase === 'disembark' ||
      this.phase === 'vr_removing' ||
      this.phase === 'bunker_end';
    this.sound.updateAmbience(
      this.phase === 'drone_play' || this.phase === 'disembark',
      this.droneVel.length(),
      this.phase === 'bunker_end' || this.phase === 'vr_removing',
      alarmActive,
      dt
    );

    if (this.composer && this.opticsPass) {
      const inFpv = this.phase === 'drone_play' || this.phase === 'disembark';
      const u = this.opticsPass.uniforms;
      u.uTime.value = this.totalTime;
      u.uDistort.value = inFpv && this.cameraMode === 'fpv' ? 0.14 : 0.0;
      u.uChroma.value = inFpv ? 0.0022 + this.flashExposure * 0.008 + (1 - this.signalQuality) * 0.01 : 0.0008;
      u.uGrain.value = inFpv ? 0.042 : 0.022;
      u.uThermal.value = this.thermal ? 1.0 : 0.0;
      u.uSignalLoss.value = inFpv
        ? this.phase === 'disembark'
          ? Math.min(1, (1 - this.signalQuality) * 1.15)
          : Math.max(0, (1 - this.signalQuality) * 0.4)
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
    // Rotating radar dish
    this.outpost.radarDish.rotation.y += dt * 0.65;

    // Moroccan flag desert breeze ripple
    const attr = this.outpost.flagMesh.geometry.attributes.position;
    for (let i = 0; i < attr.count; i++) {
      const x = attr.getX(i);
      const pinFactor = THREE.MathUtils.clamp((x + 2.1) / 4.2, 0, 1);
      const wave =
        Math.sin(this.totalTime * 3.8 - x * 1.9) * 0.24 * pinFactor +
        Math.cos(this.totalTime * 6.2 - x * 2.8) * 0.08 * pinFactor;
      attr.setZ(i, this.flagBaseZ[i] + wave);
    }
    attr.needsUpdate = true;

    // Outpost warning beacons pulse urgently once disembark begins
    const emergency =
      this.phase === 'disembark' ||
      this.phase === 'vr_removing' ||
      this.phase === 'bunker_end';
    const pulse = emergency ? 0.5 + 0.5 * Math.sin(this.totalTime * 7.5) : 0.4 + 0.4 * Math.sin(this.totalTime * 1.8);
    this.outpost.beaconLights.forEach((l) => {
      l.intensity = emergency ? 4 + pulse * 14 : 0;
    });
    this.outpost.bunkerRedLight.intensity = emergency ? 8 + pulse * 14 : 3.5;

    // Slight tense sway on ally inside bunker
    this.outpost.allySilhouette.position.y =
      Math.sin(this.totalTime * (emergency ? 4.5 : 1.5)) * 0.03;
  }

  private updateConvoy(dt: number) {
    const isSurging =
      this.phase === 'disembark' ||
      this.phase === 'vr_removing' ||
      this.phase === 'bunker_end';
    const isIdleTitle =
      this.phase === 'title' ||
      this.phase === 'intro_brother_a' ||
      this.phase === 'intro_brother_b';

    let closestZ = 999;

    for (let i = 0; i < this.technicals.length; i++) {
      const t = this.technicals[i];

      if (t.destroyed) {
        // Persistent rising black oil/fuel smoke column
        t.smokeTimer -= dt;
        if (t.smokeTimer <= 0) {
          t.smokeTimer = 0.24 + Math.random() * 0.16;
          t.rig.wreckSmokeAnchor.getWorldPosition(_v1);
          _v2.set(
            (Math.random() - 0.5) * 1.4,
            4.2 + Math.random() * 2.2,
            (Math.random() - 0.5) * 1.2
          );
          this.spawnParticle(
            _v1,
            _v2,
            0x26211d,
            1.6,
            6.8,
            3.6,
            0.52,
            2.1
          );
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

      // Compute forward speed
      let targetSpeed = isIdleTitle
        ? t.baseSpeed * 0.32
        : isSurging
          ? 17.5
          : t.baseSpeed * 1.25;

      const distToStop = t.pos.z - t.stopZ;
      if (distToStop <= 0.8) {
        targetSpeed = 0;
      } else if (distToStop < 16) {
        targetSpeed *= distToStop / 16;
      }

      t.speed = THREE.MathUtils.damp(t.speed, targetSpeed, 2.8, dt);

      if (t.speed > 0.15) {
        const dx = t.lateralTargetX - t.pos.x;
        const desiredYaw = Math.PI + THREE.MathUtils.clamp(dx * 0.015, -0.35, 0.35);
        t.yaw = THREE.MathUtils.damp(t.yaw, desiredYaw, 2.5, dt);

        t.pos.x += Math.sin(t.yaw) * t.speed * dt;
        t.pos.z += Math.cos(t.yaw) * t.speed * dt;

        // Loop convoy smoothly back in title screen so background never runs dry
        if (isIdleTitle && t.pos.z < 105) {
          t.pos.z = 210;
        }
      }

      // Ground & align truck slope to dunes
      const gy = groundHeightAt(t.pos.x, t.pos.z);
      t.pos.y = gy;
      t.rig.group.position.copy(t.pos);

      groundNormalAt(t.pos.x, t.pos.z, _normalArr);
      _v1.set(_normalArr[0], _normalArr[1], _normalArr[2]);
      _quat.setFromUnitVectors(_up, _v1);
      t.rig.group.quaternion.copy(_quat);
      t.rig.group.rotateY(t.yaw);

      // Spin rugged wheels proportionally to travel speed & sway whip antenna
      const wheelRot = t.speed * dt * 2.1;
      for (let w = 0; w < t.rig.wheels.length; w++) {
        t.rig.wheels[w].rotation.x += wheelRot;
      }
      t.rig.antenna.rotation.x = Math.sin(this.totalTime * 6.5 + t.id) * 0.08 - t.speed * 0.012;
      t.rig.antenna.rotation.z = Math.cos(this.totalTime * 5.2 + t.id) * 0.05;

      // Kick up rolling Sahara dust plumes behind tires
      if (t.speed > 1.4) {
        t.dustTimer -= dt;
        if (t.dustTimer <= 0) {
          t.dustTimer = isSurging ? 0.08 : 0.18;
          _v1.set(
            t.pos.x - Math.sin(t.yaw) * 2.4 + (Math.random() - 0.5) * 1.1,
            t.pos.y + 0.9,
            t.pos.z - Math.cos(t.yaw) * 2.4 + (Math.random() - 0.5) * 1.1
          );
          _v2.set(
            (Math.random() - 0.5) * 1.6,
            1.4 + Math.random() * 1.4,
            1.1
          );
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

      // Disembark troops when halted during disembark phase (or close to berm)
      if (isSurging && !t.disembarked && distToStop <= 8.5) {
        this.disembarkFromTechnical(t);
      }

      // Truck bed heavy machine gun opens fire once disembarked
      if (isSurging && t.disembarked) {
        t.fireTimer -= dt;
        if (t.fireTimer <= 0) {
          t.fireTimer = 0.65 + Math.random() * 1.1;
          t.rig.muzzleFlash.visible = true;
          this.fireTracerFrom(
            _v1.set(t.pos.x, t.pos.y + 2.15, t.pos.z - 0.4),
            _v2.set((Math.random() - 0.5) * 16, groundHeightAt(0, BERM_Z) + 2.4 + Math.random() * 1.5, 0)
          );
          if (Math.random() > 0.35) this.sound.playGunshot();
        } else if (t.fireTimer < 0.55 && t.rig.muzzleFlash.visible) {
          t.rig.muzzleFlash.visible = false;
        }
      }

      if (t.pos.z < closestZ) closestZ = t.pos.z;
    }

    // Trigger disembark if a surviving truck breaches close during drone_play before all missiles spent
    if (this.phase === 'drone_play' && closestZ < 58 && this.missiles.length === 0) {
      this.triggerDisembarkPhase();
    }
  }

  private disembarkFromTechnical(t: TechnicalState) {
    t.disembarked = true;
    t.rig.gunner.visible = true;

    // 3 hostile soldiers jump out from each surviving truck and advance toward the berm
    for (let s = 0; s < 3; s++) {
      const rig = createHostileSoldier(t.id * 3 + s);
      const sideOffset = (s - 1) * 1.9;
      const sx = t.pos.x + sideOffset + (Math.random() - 0.5) * 1.2;
      const sz = t.pos.z - 2.6 - Math.random() * 2.2;
      const sy = groundHeightAt(sx, sz);
      rig.group.position.set(sx, sy, sz);
      rig.group.rotation.y = Math.PI;
      this.scene.add(rig.group);

      const targetX = t.pos.x * 0.72 + (s - 1) * 5.2;
      const targetZ = 18 + Math.random() * 10;

      this.soldiers.push({
        rig,
        pos: new THREE.Vector3(sx, sy, sz),
        targetPos: new THREE.Vector3(targetX, groundHeightAt(targetX, targetZ), targetZ),
        phase: Math.random() * Math.PI * 2,
        speed: 4.5 + Math.random() * 1.8,
        arrived: false,
        fireCooldown: 0.6 + Math.random() * 1.6,
        flashTimer: 0,
      });
    }
  }

  private triggerDisembarkPhase() {
    if (this.phase === 'disembark' || this.phase === 'vr_removing' || this.phase === 'bunker_end') {
      return;
    }
    this.setPhase('disembark');
    this.setSubtitle(
      'Command',
      'Four technicals made it through—they are disembarking on the wire. Get off the VR feed and grab your rifle.',
      6.0
    );
  }

  private updateSoldiers(dt: number) {
    for (let i = 0; i < this.soldiers.length; i++) {
      const s = this.soldiers[i];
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
          s.pos.y = groundHeightAt(s.pos.x, s.pos.z);
          s.rig.group.position.copy(s.pos);
          s.rig.group.rotation.y = Math.atan2(_v1.x, _v1.z);

          // Procedural run stride animation
          s.phase += dt * 11.5;
          const swing = Math.sin(s.phase) * 0.62;
          s.rig.leftLeg.rotation.x = swing;
          s.rig.rightLeg.rotation.x = -swing;
          s.rig.torso.position.y = 0.85 + Math.abs(Math.cos(s.phase)) * 0.08;
        }
      } else {
        s.rig.group.rotation.y = Math.atan2(-s.pos.x, -s.pos.z);
        s.rig.torso.position.y = 0.72; // slight firing crouch
      }

      if (s.flashTimer > 0) {
        s.flashTimer -= dt;
        if (s.flashTimer <= 0) s.rig.muzzleFlash.visible = false;
      }

      s.fireCooldown -= dt;
      if (s.fireCooldown <= 0) {
        s.fireCooldown = 1.1 + Math.random() * 2.1;
        s.rig.muzzleFlash.visible = true;
        s.flashTimer = 0.08;
        this.fireTracerFrom(
          _v1.set(s.pos.x, s.pos.y + 1.35, s.pos.z - 0.5),
          _v2.set((Math.random() - 0.5) * 18, groundHeightAt(0, BERM_Z) + 2.2 + Math.random() * 1.4, -0.5)
        );
        if (Math.random() > 0.55) this.sound.playGunshot();
      }
    }
  }

  private fireTracerFrom(origin: THREE.Vector3, target: THREE.Vector3) {
    if (this.tracers.length > 26) return;
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.11, 0.11, 3.2),
      new THREE.MeshBasicMaterial({ color: 0xffd166 })
    );
    mesh.position.copy(origin);
    mesh.lookAt(target);
    this.scene.add(mesh);
    const dir = _v3.subVectors(target, origin).normalize();
    this.tracers.push({
      mesh,
      pos: origin.clone(),
      vel: dir.clone().multiplyScalar(92),
      age: 0,
      maxAge: 0.65,
    });
  }

  private updateTracers(dt: number) {
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      tr.age += dt;
      tr.pos.addScaledVector(tr.vel, dt);
      tr.mesh.position.copy(tr.pos);
      if (tr.age >= tr.maxAge) {
        this.scene.remove(tr.mesh);
        this.tracers.splice(i, 1);
      }
    }
  }

  private updateMissiles(dt: number) {
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const m = this.missiles[i];
      m.age += dt;

      if (m.targetId !== null) {
        const t = this.technicals[m.targetId];
        if (t && !t.destroyed) {
          m.targetPoint.set(t.pos.x, t.pos.y + 1.1, t.pos.z);
        }
      }

      _v1.subVectors(m.targetPoint, m.pos);
      const dist = _v1.length();
      if (dist < 3.6 || m.age > 5.0 || m.pos.y <= groundHeightAt(m.pos.x, m.pos.z) + 0.6) {
        this.detonateAt(m.pos, m.targetId);
        this.scene.remove(m.mesh);
        this.missiles.splice(i, 1);
        continue;
      }

      _v1.divideScalar(dist);
      m.vel.lerp(_v1.multiplyScalar(96), Math.min(1, dt * 7.5));
      m.pos.addScaledVector(m.vel, dt);
      m.mesh.position.copy(m.pos);
      _v2.copy(m.pos).add(m.vel);
      m.mesh.lookAt(_v2);

      m.trailTimer -= dt;
      if (m.trailTimer <= 0) {
        m.trailTimer = 0.025;
        this.spawnParticle(
          m.pos,
          _v3.set(0, 0.8, 0),
          0xe9dfd0,
          0.95,
          3.4,
          1.1,
          0.52,
          0.6
        );
      }
    }

    // Once all 3 missiles have detonated, transition cleanly into the disembark sequence
    if (
      this.phase === 'drone_play' &&
      this.ammo === 0 &&
      this.missiles.length === 0
    ) {
      this.triggerDisembarkPhase();
    }
  }

  private detonateAt(pos: THREE.Vector3, targetId: number | null) {
    this.cameraShake = 1.45;
    this.flashExposure = 0.96;
    this.blastLight.position.set(pos.x, pos.y + 4.5, pos.z);
    this.blastLightPower = 180;
    this.blastLight.intensity = 180;
    this.sound.playExplosion(pos.distanceTo(this.dronePos));

    // Realistic gritty dirt/soot blast column + hot brief core flash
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

    // Expanding horizontal shockwave dust ring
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
    swMesh.position.set(pos.x, groundHeightAt(pos.x, pos.z) + 0.35, pos.z);
    this.scene.add(swMesh);
    this.shockwaves.push({ mesh: swMesh, age: 0, maxAge: 0.9, maxRadius: 14 });

    // Check direct hit OR generous blast radius (11.5m)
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
      // Dramatic wreck tilt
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
      // Sweeping cinematic patrol over the Southern Wall overlooking the Sahara flats
      const sway = Math.sin(this.totalTime * 0.22) * 18;
      this.dronePos.set(sway, 38 + Math.sin(this.totalTime * 0.35) * 2.2, 16);
      this.drone.group.visible = true;
      this.drone.group.position.copy(this.dronePos);
      this.drone.group.rotation.set(
        0.05,
        Math.cos(this.totalTime * 0.22) * 0.14,
        -Math.cos(this.totalTime * 0.22) * 0.18
      );

      if (this.phase === 'intro_brother_a') {
        _v1.set(-34, 48, -12);
        _camTarget.set(18, 8, 120);
      } else {
        _v1.set(sway * 0.72 - 14, 45, -2);
        _camTarget.set(sway * 0.3, 6, 118);
      }
      this.camera.position.lerp(_v1, Math.min(1, dt * 2.2));
      this.camera.lookAt(_camTarget);
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 54, 2.5, dt);
      this.camera.updateProjectionMatrix();
      return;
    }

    if (this.phase === 'drone_play') {
      // Realistic first-person FPV / recon-strike drone flight
      let moveX = 0;
      let moveZ = 0;
      let moveY = 0;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveX += 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveX -= 1;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveZ += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveZ -= 1;
      if (this.keys.has('KeyE')) moveY += 1;
      if (this.keys.has('KeyQ')) moveY -= 1;

      const maxSpd = 42;
      this.droneVel.x = THREE.MathUtils.damp(this.droneVel.x, moveX * maxSpd, 4.2, dt);
      this.droneVel.z = THREE.MathUtils.damp(this.droneVel.z, moveZ * maxSpd, 4.2, dt);
      this.droneVel.y = THREE.MathUtils.damp(this.droneVel.y, moveY * 24, 4.5, dt);

      // Gentle battery drain under throttle
      const throttleLoad = 0.014 + this.droneVel.length() * 0.0008;
      this.batteryVolts = Math.max(13.2, this.batteryVolts - throttleLoad * dt);

      this.dronePos.addScaledVector(this.droneVel, dt);
      this.dronePos.x = THREE.MathUtils.clamp(this.dronePos.x, -PLAY_HALF_WIDTH, PLAY_HALF_WIDTH);
      this.dronePos.z = THREE.MathUtils.clamp(this.dronePos.z, MIN_DRONE_Z, MAX_DRONE_Z);
      const minFloor = groundHeightAt(this.dronePos.x, this.dronePos.z) + 14;
      this.dronePos.y = THREE.MathUtils.clamp(this.dronePos.y, minFloor, 94);

      // True FPV horizon roll & nose-dive pitch inertia (like real war-footage quadcopter feeds)
      const targetRoll = this.cameraMode === 'fpv' ? -this.droneVel.x * 0.0065 : -this.droneVel.x * 0.0018;
      const targetPitch = this.cameraMode === 'fpv' ? -0.22 - this.droneVel.z * 0.003 : -0.24;
      this.droneRoll = THREE.MathUtils.damp(this.droneRoll, targetRoll, 6.2, dt);
      this.dronePitch = THREE.MathUtils.damp(this.dronePitch, targetPitch, 5.5, dt);
      this.droneYaw = THREE.MathUtils.damp(this.droneYaw, this.droneVel.x * 0.0035, 4.5, dt);

      // Hide exterior drone mesh completely in first-person FPV feed
      this.drone.group.visible = false;

      // Subtle motor vibration micro-jitter proportional to speed
      const vibAmp = this.cameraMode === 'fpv' ? 0.04 + this.droneVel.length() * 0.0015 : 0.015;
      const vibX = Math.sin(this.totalTime * 68) * vibAmp + shakeX * 0.55;
      const vibY = Math.cos(this.totalTime * 81) * vibAmp + shakeY * 0.55;

      this.camera.position.set(
        this.dronePos.x + vibX,
        this.dronePos.y + vibY,
        this.dronePos.z
      );

      // Aim smoothly across terrain toward pointer with authentic FPV forward-down look
      const panScaleX = this.cameraMode === 'fpv' ? 42 : 34;
      const panScaleY = this.cameraMode === 'fpv' ? 24 : 18;
      _camTarget.set(
        this.dronePos.x - this.pointerNdc.x * panScaleX,
        Math.max(-2, this.dronePos.y * 0.14 - 4 + this.pointerNdc.y * panScaleY),
        this.dronePos.z + (this.cameraMode === 'fpv' ? 92 : 112)
      );
      this.camera.lookAt(_camTarget);
      // Apply real physical FPV bank roll around camera forward axis
      this.camera.rotateZ(this.droneRoll);

      const targetFov = this.cameraMode === 'fpv' ? 72 : 31;
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 5.2, dt);
      this.camera.updateProjectionMatrix();

      // Dynamic realistic RSSI link variation (dips slightly when flying far or very low)
      const distPenalty = Math.max(0, (this.dronePos.z - 60) * 0.08);
      const lowAltPenalty = this.dronePos.y < 24 ? (24 - this.dronePos.y) * 0.9 : 0;
      this.signalQuality = THREE.MathUtils.clamp(
        1 - (distPenalty + lowAltPenalty) * 0.012,
        0.58,
        1
      );

      this.updateLockOn();
      return;
    }

    if (this.phase === 'disembark') {
      // Hold dramatic elevated feed focused on surviving technicals disembarking near the Berm
      _v1.set(16 + shakeX, 34 + shakeY, 82);
      _camTarget.set(0, 3, 32);
      this.drone.group.visible = false;
      this.camera.position.lerp(_v1, Math.min(1, dt * 2.2));
      this.camera.lookAt(_camTarget);
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 52, 2.5, dt);
      this.camera.updateProjectionMatrix();

      // Degrade VR drone video feed tension smoothly, prompt user to remove headset
      this.signalQuality = THREE.MathUtils.clamp(1 - this.phaseTime / 5.2, 0.12, 1);
      if (this.phaseTime >= 2.2) {
        this.promptRemoveVr = true;
      }
      // Also auto-proceed after ~8.5s so narrative flows smoothly even without pressing F
      if (this.phaseTime >= 8.5) {
        this.triggerRemoveVr();
      }
      return;
    }

    if (this.phase === 'vr_removing') {
      this.drone.group.visible = false;
      const duration = 2.0;
      this.vrProgress = THREE.MathUtils.clamp(this.phaseTime / duration, 0, 1);

      // Snap camera inside the sandbagged central command bunker looking South out the slit
      const b = this.outpost.bunkerOrigin;
      const riseEase = 1 - Math.pow(1 - this.vrProgress, 3);
      this.camera.position.set(
        b.x + shakeX * 0.25,
        b.y + 1.48 + riseEase * 0.16 + shakeY * 0.25,
        b.z + 1.38
      );
      this.camera.lookAt(b.x, b.y + 1.72 + (1 - riseEase) * 0.25, b.z + 45);
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 64, 4, dt);
      this.camera.updateProjectionMatrix();

      if (this.vrProgress >= 1) {
        this.setPhase('bunker_end');
      }
      return;
    }

    if (this.phase === 'bunker_end') {
      this.drone.group.visible = false;
      const b = this.outpost.bunkerOrigin;
      const breath = Math.sin(this.totalTime * 1.6) * 0.015;
      this.camera.position.set(
        b.x + shakeX * 0.12,
        b.y + 1.64 + breath + shakeY * 0.12,
        b.z + 1.38
      );
      const lookX = Math.sin(this.bunkerLookYaw) * 40;
      const lookY = b.y + 1.7 + Math.sin(this.bunkerLookPitch) * 20;
      const lookZ = b.z + Math.cos(this.bunkerLookYaw) * 40;
      this.camera.lookAt(lookX, lookY, lookZ);
    }
  }

  private updateLockOn() {
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObject(this.terrainMesh, false);
    if (hits.length > 0) {
      this.aimWorldPoint.copy(hits[0].point);
    }

    // Screen-space magnetic lock check against active technicals
    let bestId: number | null = null;
    let bestDist = 0.085; // ~8.5% screen radius generous lock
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

    const groundBelow = groundHeightAt(this.dronePos.x, this.dronePos.z);
    const agl = Math.max(0, Math.round(this.dronePos.y - groundBelow));
    const speedKts = Math.round(this.droneVel.length() * 1.94);

    this.onHudUpdate({
      phase: this.phase,
      ammo: this.ammo,
      maxAmmo: INITIAL_AMMO,
      destroyedCount: this.destroyedCount,
      totalTargets: this.technicals.length,
      closestDistance: closest === 999 ? 0 : closest,
      altitude: agl,
      speed: speedKts,
      heading: Math.round((180 - THREE.MathUtils.radToDeg(this.droneYaw) + 360) % 360),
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
    });
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.renderer.domElement.removeEventListener('pointermove', this.onPointerMove);
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.renderer.domElement.removeEventListener('wheel', this.onWheel);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    window.removeEventListener('resize', this.onResize);
    this.sound.dispose();
    this.textures.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
