export type GamePhase =
  | 'title'
  | 'intro_brother_a'
  | 'intro_brother_b'
  | 'drone_play'
  | 'disembark'
  | 'vr_removing'
  | 'bunker_end';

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
  altitude: 38,
  speed: 0,
  heading: 180,
  droneLat: 26.4182,
  droneLon: -13.1945,
  batteryVolts: 16.4,
  linkDbm: -61,
  rollDeg: 0,
  pitchDeg: -14,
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
};
