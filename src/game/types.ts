export type GamePhase =
  | 'title'
  | 'intro_brother_a'
  | 'intro_brother_b'
  | 'drone_play'
  | 'disembark'
  | 'vr_removing'
  | 'command_room'
  | 'berm_combat'
  | 'prologue_cleared'
  | 'player_dead'
  | 'explore_prologue'
  | 'explore_bank'
  | 'act1_fes';

export interface TargetProjection {
  id: number;
  x: number; // viewport 0..1
  y: number; // viewport 0..1
  inFront: boolean;
  distance: number;
  destroyed: boolean;
  locked: boolean;
  disembarked: boolean;
}

export interface ReticleProjection {
  x: number; // viewport 0..1
  y: number; // viewport 0..1
  worldDistance: number;
  lockedTargetId: number | null;
}

export interface WaypointProjection {
  visible: boolean;
  x: number; // viewport 0..1
  y: number; // viewport 0..1
  distance: number;
  label: string;
}

export interface HudSnapshot {
  phase: GamePhase;
  ammo: number;
  maxAmmo: number;
  destroyedCount: number;
  totalTargets: number;
  closestDistance: number;
  altitude: number;
  speed: number;
  heading: number;
  droneLat: number;
  droneLon: number;
  batteryVolts: number;
  linkDbm: number;
  rollDeg: number;
  pitchDeg: number;
  flashExposure: number; // 0..1 brief sensor flare on explosion
  thermal: boolean;
  cameraMode: 'fpv' | 'zoom';
  signalQuality: number; // 0..1
  vrProgress: number; // 0..1 during vr_removing
  promptRemoveVr: boolean;
  subtitleSpeaker: string;
  subtitleText: string;
  muted: boolean;
  targets: TargetProjection[];
  reticle: ReticleProjection;
  elapsed: number;
  mapLoaded: boolean;
  mapError: string | null;
  // Command room & on-foot Berm combat
  hasGear: boolean;
  interactPrompt: string;
  rifleAmmo: number;
  rifleMagSize: number;
  reloading: boolean;
  ads: boolean;
  pointerLocked: boolean;
  enemiesAlive: number;
  enemiesTotal: number;
  headshots: number;
  hitMarker: 'none' | 'body' | 'head';
  droneRearmSec: number;
  objectiveText: string;
  waypoint: WaypointProjection;
  // Player HP & enemy KA rifle damage
  playerHp: number;
  playerMaxHp: number;
  damageFlash: number; // 0..1
  lastHitWeapon: string;
  enemyWeaponName: string;
  // MW2-style Predator guided missile camera state
  missileActive: boolean;
  missileBoosting: boolean;
  missileImpactHold: boolean;
  missileTti: number; // seconds to impact
  missileStaticBurst: number; // 0..1 brief feed cut static
  // Act 1 Downtown Fes exploration state
  act1Loading: boolean;
  act1Error: string | null;
  act1TopView: boolean;
  onMotorcycle: boolean;
  nearMotorcycle: boolean;
  bikeSpeedKmh: number;
  // Explore Prologue (desert_map.glb preview with ghost mode)
  exploreLoading: boolean;
  exploreError: string | null;
  ghostMode: boolean;
  // Explore Bank (moorish_bank.glb multi-floor greybox with ghost mode)
  bankLoading: boolean;
  bankError: string | null;
  bankFloorLabel: string;
}

export const INTRO_CARDS = {
  brotherA: {
    kicker: 'Prologue · Casablanca',
    name: 'Youssef — Older Brother',
    role: 'Cybersecurity Engineer',
    body: 'He can read a broken network faster than most architects can draw one. Still, every inbox holds the same polite silence—another closed door, another month without work.',
  },
  brotherB: {
    kicker: 'Prologue · The Southern Wall',
    name: 'Tariq — Younger Brother',
    role: 'Infantry · Forward Drone Operator',
    body: 'Hundreds of kilometers south across the Sahara, Tariq serves behind the sand berm. Tonight the radar caught movement beyond the dunes—before the battle that would end his service.',
  },
};

export const INITIAL_HUD_SNAPSHOT: HudSnapshot = {
  phase: 'title',
  ammo: 3,
  maxAmmo: 3,
  destroyedCount: 0,
  totalTargets: 7,
  closestDistance: 185,
  altitude: 78,
  speed: 14,
  heading: 270,
  droneLat: 26.4182,
  droneLon: -13.1945,
  batteryVolts: 16.4,
  linkDbm: -61,
  rollDeg: 0,
  pitchDeg: -52,
  flashExposure: 0,
  thermal: false,
  cameraMode: 'fpv',
  signalQuality: 1,
  vrProgress: 0,
  promptRemoveVr: false,
  subtitleSpeaker: '',
  subtitleText: '',
  muted: false,
  targets: [],
  reticle: {
    x: 0.5,
    y: 0.5,
    worldDistance: 120,
    lockedTargetId: null,
  },
  elapsed: 0,
  mapLoaded: false,
  mapError: null,
  hasGear: false,
  interactPrompt: '',
  rifleAmmo: 30,
  rifleMagSize: 30,
  reloading: false,
  ads: false,
  pointerLocked: false,
  enemiesAlive: 0,
  enemiesTotal: 0,
  headshots: 0,
  hitMarker: 'none',
  droneRearmSec: 120,
  objectiveText: '',
  waypoint: {
    visible: false,
    x: 0.5,
    y: 0.5,
    distance: 0,
    label: '',
  },
  playerHp: 100,
  playerMaxHp: 100,
  damageFlash: 0,
  lastHitWeapon: '',
  enemyWeaponName: 'KA',
  missileActive: false,
  missileBoosting: false,
  missileImpactHold: false,
  missileTti: 0,
  missileStaticBurst: 0,
  act1Loading: false,
  act1Error: null,
  act1TopView: false,
  onMotorcycle: false,
  nearMotorcycle: false,
  bikeSpeedKmh: 0,
  exploreLoading: false,
  exploreError: null,
  ghostMode: false,
  bankLoading: false,
  bankError: null,
  bankFloorLabel: 'GF · LOBBY & TELLERS',
};
