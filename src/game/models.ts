import * as THREE from 'three';
import { ProceduralTextureSet } from './textures';
import { BERM_Z, groundHeightAt } from './terrain';

export interface DroneRig {
  group: THREE.Group;
  propeller: THREE.Group;
  gimbal: THREE.Group;
  missiles: THREE.Mesh[];
  navStrobe: THREE.Mesh;
}

export interface TechnicalRig {
  group: THREE.Group;
  bodyGroup: THREE.Group;
  wheels: THREE.Mesh[];
  turret: THREE.Group;
  gunner: THREE.Group;
  antenna: THREE.Mesh;
  headlights: THREE.Mesh[];
  bodyMaterials: THREE.MeshStandardMaterial[];
  muzzleFlash: THREE.Mesh;
  wreckSmokeAnchor: THREE.Object3D;
}

export interface SoldierRig {
  group: THREE.Group;
  leftLeg: THREE.Mesh;
  rightLeg: THREE.Mesh;
  torso: THREE.Group;
  muzzleFlash: THREE.Mesh;
  headHit: THREE.Mesh;
  bodyHit: THREE.Mesh;
  bodyMaterials: THREE.MeshStandardMaterial[];
}

export interface RifleViewModel {
  group: THREE.Group;
  muzzleAnchor: THREE.Object3D;
  muzzleFlash: THREE.Mesh;
}

export interface DeskGearProps {
  group: THREE.Group;
  vrHeadset: THREE.Group;
  rifle: THREE.Group;
}

export interface OutpostRig {
  group: THREE.Group;
  radarDish: THREE.Group;
  flagMesh: THREE.Mesh;
  beaconLights: THREE.PointLight[];
  beaconBulbs: THREE.Mesh[];
  bunkerRedLight: THREE.PointLight;
  bunkerMonitor: THREE.Mesh;
  allySilhouette: THREE.Group;
  bunkerOrigin: THREE.Vector3;
}

/** Multi-part MQ-style armed UAV (visible during title/intro flybys) */
export function createBattleDrone(): DroneRig {
  const group = new THREE.Group();

  const hullMat = new THREE.MeshStandardMaterial({
    color: 0x5c6064,
    roughness: 0.45,
    metalness: 0.46,
  });
  const darkMetal = new THREE.MeshStandardMaterial({
    color: 0x222528,
    roughness: 0.36,
    metalness: 0.78,
  });
  const missileMat = new THREE.MeshStandardMaterial({
    color: 0xcbc6bc,
    roughness: 0.4,
    metalness: 0.32,
  });
  const strobeMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
  const lensMat = new THREE.MeshPhysicalMaterial({
    color: 0x0b171d,
    roughness: 0.08,
    metalness: 0.25,
    clearcoat: 1,
    reflectivity: 0.9,
  });

  const fuselage = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28, 0.36, 3.9, 14),
    hullMat
  );
  fuselage.rotation.x = Math.PI / 2;
  fuselage.scale.set(1.15, 1, 0.74);
  fuselage.castShadow = true;
  group.add(fuselage);

  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.35, 14, 10), hullMat);
  nose.scale.set(1.02, 0.7, 2.1);
  nose.position.set(0, 0.04, 1.88);
  group.add(nose);

  const satDome = new THREE.Mesh(new THREE.SphereGeometry(0.33, 12, 8), hullMat);
  satDome.scale.set(0.95, 0.54, 2.0);
  satDome.position.set(0, 0.2, 0.92);
  group.add(satDome);

  const wings = new THREE.Mesh(new THREE.BoxGeometry(8.8, 0.08, 0.88), hullMat);
  wings.position.set(0, 0.06, 0.15);
  wings.castShadow = true;
  group.add(wings);

  for (const s of [-1, 1]) {
    const tail = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.065, 0.5), hullMat);
    tail.position.set(s * 0.65, 0.44, -1.68);
    tail.rotation.z = s * 0.52;
    tail.rotation.y = -s * 0.12;
    group.add(tail);
  }

  const gimbal = new THREE.Group();
  gimbal.position.set(0, -0.34, 1.42);
  const gimbalBall = new THREE.Mesh(new THREE.SphereGeometry(0.23, 12, 10), darkMetal);
  gimbal.add(gimbalBall);
  const lens = new THREE.Mesh(
    new THREE.CylinderGeometry(0.1, 0.1, 0.18, 12),
    lensMat
  );
  lens.rotation.x = Math.PI / 2;
  lens.position.set(0, -0.02, 0.18);
  gimbal.add(lens);
  group.add(gimbal);

  const propeller = new THREE.Group();
  propeller.position.set(0, 0.02, -2.06);
  const spinner = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.34, 10), darkMetal);
  spinner.rotation.x = -Math.PI / 2;
  propeller.add(spinner);
  const blade = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.09, 0.03), darkMetal);
  propeller.add(blade);
  group.add(propeller);

  const missileSlots = [
    new THREE.Vector3(-1.35, -0.26, 0.25),
    new THREE.Vector3(1.35, -0.26, 0.25),
    new THREE.Vector3(0, -0.28, -0.15),
  ];
  const missiles: THREE.Mesh[] = [];
  missileSlots.forEach((slot) => {
    const pylon = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.22, 0.42),
      darkMetal
    );
    pylon.position.set(slot.x, slot.y + 0.18, slot.z);
    group.add(pylon);
    const m = new THREE.Mesh(
      new THREE.CylinderGeometry(0.065, 0.075, 1.05, 8),
      missileMat
    );
    m.rotation.x = Math.PI / 2;
    m.position.copy(slot);
    group.add(m);
    missiles.push(m);
  });

  const navStrobe = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 8), strobeMat);
  navStrobe.position.set(0, 0.56, -1.82);
  group.add(navStrobe);

  return { group, propeller, gimbal, missiles, navStrobe };
}

/**
 * Detailed desert technical pickup truck (Hilux-style armored utility):
 * wheel arches, front slat grille, side mirrors, whip antenna, spare tire,
 * fuel cans, roll cage, DShK tripod gun w/ ammo box, dusty weathered paint.
 */
export function createTechnicalTruck(
  variant: number,
  textures: ProceduralTextureSet
): TechnicalRig {
  const group = new THREE.Group();
  const bodyGroup = new THREE.Group();
  group.add(bodyGroup);

  // Authentic muted North African vehicle paints
  const paintPalette = [0x8f826f, 0x625c53, 0xb8ad9b, 0x4d4c46, 0x7e6d5a];
  const paintMat = new THREE.MeshStandardMaterial({
    map: textures.metalDustyAlbedo,
    color: paintPalette[variant % paintPalette.length],
    roughness: 0.74,
    metalness: 0.22,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x1e1d1b,
    roughness: 0.56,
    metalness: 0.62,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x171615,
    roughness: 0.94,
    metalness: 0.04,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0x7a756c,
    roughness: 0.38,
    metalness: 0.74,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x11181c,
    roughness: 0.14,
    metalness: 0.18,
    clearcoat: 0.85,
  });
  const rustMat = new THREE.MeshStandardMaterial({
    color: 0x4f3928,
    roughness: 0.88,
    metalness: 0.35,
  });
  const tarpMat = new THREE.MeshStandardMaterial({
    color: 0x5c5342,
    roughness: 0.95,
    metalness: 0,
  });
  const headlightMat = new THREE.MeshBasicMaterial({ color: 0xf7e3b5 });
  const clothMat = new THREE.MeshStandardMaterial({ color: 0x35312a, roughness: 0.92 });
  const scarfMat = new THREE.MeshStandardMaterial({
    color: variant % 2 === 0 ? 0x5f2d26 : 0x625543,
    roughness: 0.94,
  });

  // Ground contact shadow
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(3.7, 6.4),
    new THREE.MeshBasicMaterial({
      map: textures.contactShadow,
      transparent: true,
      depthWrite: false,
      opacity: 0.82,
    })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.05;
  group.add(shadowPlane);

  // Underbody ladder chassis frame
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.36, 4.95), trimMat);
  chassis.position.set(0, 0.62, 0);
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  bodyGroup.add(chassis);

  // Front hood with slight slope + wheel arch fenders
  const hood = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.54, 1.56), paintMat);
  hood.position.set(0, 1.04, 1.58);
  hood.rotation.x = 0.04;
  hood.castShadow = true;
  bodyGroup.add(hood);

  // Recessed dark radiator grille & slat bars
  const grilleRecess = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.34, 0.08), trimMat);
  grilleRecess.position.set(0, 1.02, 2.36);
  bodyGroup.add(grilleRecess);
  for (let b = -1; b <= 1; b++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.035, 0.1), rimMat);
    slat.position.set(0, 1.02 + b * 0.09, 2.37);
    bodyGroup.add(slat);
  }

  // Heavy welded front bull-bar bumper
  const bumper = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.24, 0.26), trimMat);
  bumper.position.set(0, 0.76, 2.46);
  bodyGroup.add(bumper);
  for (const s of [-0.55, 0.55]) {
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.56, 6), trimMat);
    bar.position.set(s, 1.06, 2.52);
    bodyGroup.add(bar);
  }
  const bullTop = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.15, 6), trimMat);
  bullTop.rotation.z = Math.PI / 2;
  bullTop.position.set(0, 1.32, 2.52);
  bodyGroup.add(bullTop);

  const headlights: THREE.Mesh[] = [];
  for (const s of [-1, 1]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.16, 0.08), headlightMat);
    hl.position.set(s * 0.72, 1.05, 2.37);
    bodyGroup.add(hl);
    headlights.push(hl);
  }

  // Tapered double-cab body
  const cabLower = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.62, 1.62), paintMat);
  cabLower.position.set(0, 1.06, 0.18);
  cabLower.castShadow = true;
  bodyGroup.add(cabLower);

  const cabUpper = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.62, 1.38), paintMat);
  cabUpper.position.set(0, 1.6, 0.12);
  cabUpper.castShadow = true;
  bodyGroup.add(cabUpper);

  // Side mirrors
  for (const s of [-1, 1]) {
    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.16, 0.12), trimMat);
    mirror.position.set(s * 1.02, 1.44, 0.72);
    bodyGroup.add(mirror);
  }

  // Roof rack tray + flexible whip radio antenna
  const rack = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.08, 1.02), trimMat);
  rack.position.set(0, 1.94, 0.1);
  bodyGroup.add(rack);

  const antenna = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.022, 2.15, 5),
    trimMat
  );
  antenna.position.set(-0.76, 2.85, -0.5);
  bodyGroup.add(antenna);

  // Windshield & side window strips
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.48, 0.08), glassMat);
  windshield.position.set(0, 1.61, 0.84);
  windshield.rotation.x = -0.26;
  bodyGroup.add(windshield);

  for (const s of [-1, 1]) {
    const sideWin = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.4, 0.96), glassMat);
    sideWin.position.set(s * 0.87, 1.61, 0.14);
    bodyGroup.add(sideWin);
  }

  // Wheel arch flares (4 corners)
  const archCoords: [number, number][] = [
    [-0.95, 1.56],
    [0.95, 1.56],
    [-0.95, -1.45],
    [0.95, -1.45],
  ];
  archCoords.forEach(([ax, az]) => {
    const flare = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.16, 1.06), trimMat);
    flare.position.set(ax, 0.98, az);
    bodyGroup.add(flare);
  });

  // Cargo flatbed + raised side walls + tailgate + cargo props
  const bedFloor = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.14, 2.08), rustMat);
  bedFloor.position.set(0, 0.88, -1.5);
  bodyGroup.add(bedFloor);

  for (const s of [-1, 1]) {
    const side = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.58, 2.1), paintMat);
    side.position.set(s * 0.89, 1.18, -1.5);
    side.castShadow = true;
    bodyGroup.add(side);
  }
  const tailgate = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.58, 0.13), paintMat);
  tailgate.position.set(0, 1.18, -2.5);
  bodyGroup.add(tailgate);

  // Spare tire tucked against cab rear wall inside bed
  const spare = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.24, 12), tireMat);
  spare.rotation.z = Math.PI / 2;
  spare.position.set(-0.62, 1.18, -0.78);
  bodyGroup.add(spare);

  // Fuel jerry cans + rolled canvas tarp
  const jerryCan = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.42, 0.18), rustMat);
  jerryCan.position.set(0.65, 1.14, -0.76);
  bodyGroup.add(jerryCan);
  const tarpRoll = new THREE.Mesh(
    new THREE.CylinderGeometry(0.16, 0.16, 1.12, 8),
    tarpMat
  );
  tarpRoll.rotation.z = Math.PI / 2;
  tarpRoll.position.set(0, 1.06, -2.26);
  bodyGroup.add(tarpRoll);

  // Welded roll bar cage behind cab
  for (const s of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1.05, 6), trimMat);
    post.position.set(s * 0.82, 1.56, -0.62);
    bodyGroup.add(post);
  }
  const crossBar = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1.68, 6), trimMat);
  crossBar.rotation.z = Math.PI / 2;
  crossBar.position.set(0, 2.05, -0.62);
  bodyGroup.add(crossBar);

  // Heavy tripod DShK 12.7mm machine gun + ammo box
  const turret = new THREE.Group();
  turret.position.set(0, 0.96, -1.5);
  const tripodPole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.1, 1.06, 8), trimMat);
  tripodPole.position.y = 0.52;
  turret.add(tripodPole);
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 0.86), trimMat);
  receiver.position.set(0, 1.12, 0.16);
  turret.add(receiver);
  const ammoBox = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.2, 0.34), tarpMat);
  ammoBox.position.set(-0.22, 1.08, 0.18);
  turret.add(ammoBox);
  const barrel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.028, 0.042, 1.32, 8),
    trimMat
  );
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 1.14, 1.05);
  turret.add(barrel);

  const muzzleFlash = new THREE.Mesh(
    new THREE.ConeGeometry(0.22, 0.78, 6),
    new THREE.MeshBasicMaterial({
      color: 0xffd570,
      transparent: true,
      opacity: 0.92,
    })
  );
  muzzleFlash.rotation.x = Math.PI / 2;
  muzzleFlash.position.set(0, 1.14, 1.85);
  muzzleFlash.visible = false;
  turret.add(muzzleFlash);
  bodyGroup.add(turret);

  // Bed gunner silhouette
  const gunner = new THREE.Group();
  gunner.position.set(0, 0.96, -1.96);
  const gTorso = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.6, 0.26), clothMat);
  gTorso.position.y = 0.68;
  gunner.add(gTorso);
  const gHead = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), scarfMat);
  gHead.position.y = 1.12;
  gunner.add(gHead);
  bodyGroup.add(gunner);

  // 4 rugged off-road tires with deep rims
  const wheels: THREE.Mesh[] = [];
  const wheelGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.35, 16);
  wheelGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.23, 0.23, 0.37, 10);
  rimGeo.rotateZ(Math.PI / 2);
  archCoords.forEach(([wx, wz]) => {
    const w = new THREE.Mesh(wheelGeo, tireMat);
    w.position.set(wx > 0 ? 1.02 : -1.02, 0.46, wz);
    w.castShadow = true;
    const rim = new THREE.Mesh(rimGeo, rimMat);
    w.add(rim);
    group.add(w);
    wheels.push(w);
  });

  const wreckSmokeAnchor = new THREE.Object3D();
  wreckSmokeAnchor.position.set(0, 1.55, 0.6);
  bodyGroup.add(wreckSmokeAnchor);

  return {
    group,
    bodyGroup,
    wheels,
    turret,
    gunner,
    antenna,
    headlights,
    bodyMaterials: [paintMat, trimMat],
    muzzleFlash,
    wreckSmokeAnchor,
  };
}

/** Realistic human-proportioned hostile infantry silhouette */
export function createHostileSoldier(seed: number): SoldierRig {
  const group = new THREE.Group();

  const gearMat = new THREE.MeshStandardMaterial({
    color: seed % 2 === 0 ? 0x3b352d : 0x4b4439,
    roughness: 0.92,
  });
  const vestMat = new THREE.MeshStandardMaterial({
    color: 0x26241f,
    roughness: 0.86,
  });
  const scarfMat = new THREE.MeshStandardMaterial({
    color: seed % 3 === 0 ? 0x6f2f28 : 0x8a795f,
    roughness: 0.94,
  });
  const rifleMat = new THREE.MeshStandardMaterial({
    color: 0x181716,
    roughness: 0.45,
    metalness: 0.72,
  });

  const leftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.86, 0.17), gearMat);
  leftLeg.position.set(-0.11, 0.43, 0);
  leftLeg.castShadow = true;
  group.add(leftLeg);

  const rightLeg = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.86, 0.17), gearMat);
  rightLeg.position.set(0.11, 0.43, 0);
  rightLeg.castShadow = true;
  group.add(rightLeg);

  const torso = new THREE.Group();
  torso.position.y = 0.86;
  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.56, 0.24), gearMat);
  chest.position.y = 0.28;
  chest.castShadow = true;
  torso.add(chest);

  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, 0.28), vestMat);
  plate.position.y = 0.32;
  torso.add(plate);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.145, 10, 10), scarfMat);
  head.position.y = 0.7;
  head.castShadow = true;
  torso.add(head);

  const rifle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.11, 0.88), rifleMat);
  rifle.position.set(0.2, 0.34, 0.38);
  torso.add(rifle);

  const muzzleFlash = new THREE.Mesh(
    new THREE.ConeGeometry(0.11, 0.36, 6),
    new THREE.MeshBasicMaterial({
      color: 0xffd068,
      transparent: true,
      opacity: 0.92,
    })
  );
  muzzleFlash.rotation.x = Math.PI / 2;
  muzzleFlash.position.set(0.2, 0.34, 0.92);
  muzzleFlash.visible = false;
  torso.add(muzzleFlash);

  // Explicit raycast hit volumes for 1-shot headshot / 3-shot body shot accuracy
  const hitMat = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const headHit = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 8), hitMat);
  headHit.position.set(0, 0.72, 0);
  torso.add(headHit);

  const bodyHit = new THREE.Mesh(new THREE.BoxGeometry(0.68, 1.38, 0.56), hitMat);
  bodyHit.position.set(0, -0.05, 0);
  torso.add(bodyHit);

  group.add(torso);
  return {
    group,
    leftLeg,
    rightLeg,
    torso,
    muzzleFlash,
    headHit,
    bodyHit,
    bodyMaterials: [gearMat, vestMat, scarfMat],
  };
}

/** Realistic matte-parkerized assault rifle viewmodel attached to the FPS camera */
export function createFirstPersonRifle(): RifleViewModel {
  const group = new THREE.Group();

  const receiverMat = new THREE.MeshStandardMaterial({
    color: 0x26282a,
    roughness: 0.42,
    metalness: 0.72,
  });
  const polymerMat = new THREE.MeshStandardMaterial({
    color: 0x1d1e20,
    roughness: 0.78,
    metalness: 0.12,
  });
  const fdeMat = new THREE.MeshStandardMaterial({
    color: 0x6b5f4c,
    roughness: 0.76,
    metalness: 0.15,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x3b3d40,
    roughness: 0.35,
    metalness: 0.85,
  });

  // Receiver & upper picatinny rail (nose points down -Z)
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.088, 0.34), receiverMat);
  group.add(receiver);
  const rail = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.014, 0.48), steelMat);
  rail.position.set(0, 0.05, -0.08);
  group.add(rail);

  // Handguard (flat dark earth tactical shroud)
  const handguard = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.068, 0.3), fdeMat);
  handguard.position.set(0, 0.008, -0.32);
  group.add(handguard);

  // Barrel & muzzle brake
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.28, 8), steelMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.016, -0.58);
  group.add(barrel);
  const brake = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.045, 8), receiverMat);
  brake.rotation.x = Math.PI / 2;
  brake.position.set(0, 0.016, -0.71);
  group.add(brake);

  // Holographic sight housing + subtle crisp red dot
  const opticFrame = new THREE.Group();
  opticFrame.position.set(0, 0.085, -0.02);
  const opticBase = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.018, 0.095), receiverMat);
  opticFrame.add(opticBase);
  for (const s of [-1, 1]) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.042, 0.062), polymerMat);
    wall.position.set(s * 0.019, 0.026, 0);
    opticFrame.add(wall);
  }
  const opticTop = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.006, 0.062), polymerMat);
  opticTop.position.set(0, 0.048, 0);
  opticFrame.add(opticTop);
  const dot = new THREE.Mesh(
    new THREE.SphereGeometry(0.0028, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0xff3b24 })
  );
  dot.position.set(0, 0.028, -0.01);
  opticFrame.add(dot);
  group.add(opticFrame);

  // Curved magazine & pistol grip & stock
  const mag = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.16, 0.056), polymerMat);
  mag.position.set(0, -0.105, -0.11);
  mag.rotation.x = 0.22;
  group.add(mag);

  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.11, 0.044), polymerMat);
  grip.position.set(0, -0.085, 0.075);
  grip.rotation.x = -0.3;
  group.add(grip);

  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.095, 0.22), fdeMat);
  stock.position.set(0, -0.008, 0.26);
  group.add(stock);

  // Support gloved hand gripping handguard
  const gloveMat = new THREE.MeshStandardMaterial({ color: 0x3b352c, roughness: 0.9 });
  const leftHand = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.055, 0.12), gloveMat);
  leftHand.position.set(-0.022, -0.024, -0.27);
  leftHand.rotation.z = 0.2;
  group.add(leftHand);

  const muzzleAnchor = new THREE.Object3D();
  muzzleAnchor.position.set(0, 0.016, -0.74);
  group.add(muzzleAnchor);

  const muzzleFlash = new THREE.Mesh(
    new THREE.ConeGeometry(0.065, 0.24, 6),
    new THREE.MeshBasicMaterial({
      color: 0xffd27a,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    })
  );
  muzzleFlash.rotation.x = -Math.PI / 2;
  muzzleFlash.position.set(0, 0.016, -0.82);
  muzzleFlash.visible = false;
  group.add(muzzleFlash);

  return { group, muzzleAnchor, muzzleFlash };
}

/** VR goggles + service rifle resting on the Radio/Server room desk */
export function createDeskGearProps(): DeskGearProps {
  const group = new THREE.Group();

  const vrHeadset = new THREE.Group();
  vrHeadset.position.set(-0.48, 0.06, 0.02);
  vrHeadset.rotation.y = 0.35;
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(0.24, 0.11, 0.15),
    new THREE.MeshStandardMaterial({ color: 0x1e2022, roughness: 0.48, metalness: 0.35 })
  );
  vrHeadset.add(body);
  const strap = new THREE.Mesh(
    new THREE.TorusGeometry(0.115, 0.014, 6, 16, Math.PI * 1.25),
    new THREE.MeshStandardMaterial({ color: 0x2f2f2e, roughness: 0.85 })
  );
  strap.rotation.x = Math.PI / 2;
  strap.rotation.z = -Math.PI * 0.12;
  strap.position.set(0, 0, -0.04);
  vrHeadset.add(strap);
  const led = new THREE.Mesh(
    new THREE.SphereGeometry(0.01, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0xffaa33 })
  );
  led.position.set(0.08, 0.02, 0.08);
  vrHeadset.add(led);
  group.add(vrHeadset);

  const rifle = createFirstPersonRifle().group;
  rifle.position.set(0.32, 0.055, -0.04);
  rifle.rotation.set(0, -Math.PI / 2 + 0.18, Math.PI / 2);
  rifle.scale.setScalar(1.05);
  group.add(rifle);

  return { group, vrHeadset, rifle };
}

/** Realistic Moroccan Southern Wall outpost, HESCO bastions, concertina wire, tire tracks, desert rocks/scrub & bunker interior */
export function createOutpostStructures(
  textures: ProceduralTextureSet,
  isSoftwareGl: boolean
): OutpostRig {
  const group = new THREE.Group();

  const concreteMat = new THREE.MeshStandardMaterial({
    map: textures.concreteAlbedo,
    roughnessMap: textures.concreteRough,
    roughness: 0.92,
    metalness: 0.04,
  });
  const darkConcreteMat = new THREE.MeshStandardMaterial({
    map: textures.concreteAlbedo,
    color: 0x544d43,
    roughness: 0.94,
    metalness: 0.03,
  });
  const hescoMat = new THREE.MeshStandardMaterial({
    map: textures.hescoAlbedo,
    roughness: 0.95,
    metalness: 0.08,
  });
  const sandbagMat = new THREE.MeshStandardMaterial({
    map: textures.sandbagAlbedo,
    roughness: 0.96,
    metalness: 0,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x454642,
    roughness: 0.44,
    metalness: 0.74,
  });
  const wireMat = new THREE.MeshStandardMaterial({
    color: 0x626462,
    roughness: 0.48,
    metalness: 0.78,
  });
  const crateMat = new THREE.MeshStandardMaterial({
    color: 0x565a42,
    roughness: 0.88,
    metalness: 0.08,
  });
  const khakiMat = new THREE.MeshStandardMaterial({
    color: 0xa79272,
    roughness: 0.8,
    metalness: 0.08,
  });

  // ------------------------------------------------------------------
  // 1. CENTRAL COMMAND BUNKER (slit faces South +Z over live battlefield)
  // ------------------------------------------------------------------
  const baseH = groundHeightAt(0, BERM_Z) - 0.15;
  const bunkerOrigin = new THREE.Vector3(0, baseH, -1.6);

  const bunker = new THREE.Group();
  bunker.position.copy(bunkerOrigin);
  group.add(bunker);

  const floor = new THREE.Mesh(new THREE.BoxGeometry(10.8, 0.5, 7.6), darkConcreteMat);
  floor.position.set(0, -0.25, 0);
  floor.receiveShadow = true;
  bunker.add(floor);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(11.6, 0.65, 8.6), concreteMat);
  roof.position.set(0, 3.35, 0.45);
  roof.castShadow = true;
  roof.receiveShadow = true;
  bunker.add(roof);

  // Steel I-beam ceiling joists inside bunker
  for (const bx of [-3.2, -1.1, 1.1, 3.2]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.24, 7.4), steelMat);
    beam.position.set(bx, 2.94, 0.1);
    bunker.add(beam);
  }

  const backWall = new THREE.Mesh(new THREE.BoxGeometry(10.8, 3.4, 0.6), darkConcreteMat);
  backWall.position.set(0, 1.5, -3.55);
  bunker.add(backWall);

  for (const s of [-1, 1]) {
    const sideWall = new THREE.Mesh(new THREE.BoxGeometry(0.6, 3.4, 7.6), darkConcreteMat);
    sideWall.position.set(s * 5.1, 1.5, 0);
    bunker.add(sideWall);
  }

  const frontLower = new THREE.Mesh(new THREE.BoxGeometry(10.8, 1.32, 0.85), concreteMat);
  frontLower.position.set(0, 0.66, 3.55);
  frontLower.castShadow = true;
  frontLower.receiveShadow = true;
  bunker.add(frontLower);

  const frontUpper = new THREE.Mesh(new THREE.BoxGeometry(10.8, 0.82, 0.92), concreteMat);
  frontUpper.position.set(0, 2.75, 3.58);
  frontUpper.castShadow = true;
  bunker.add(frontUpper);

  for (const px of [-4.6, -2.5, 2.5, 4.6]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.15, 0.82), concreteMat);
    pillar.position.set(px, 1.88, 3.55);
    bunker.add(pillar);
  }

  // Roof sandbags
  const roofBagGeo = new THREE.BoxGeometry(0.95, 0.34, 0.56);
  for (let i = -5; i <= 5; i++) {
    const bag = new THREE.Mesh(roofBagGeo, sandbagMat);
    bag.position.set(i * 0.98, 3.84, 3.9);
    bag.rotation.y = (i % 2 === 0 ? 1 : -1) * 0.08;
    bag.castShadow = true;
    bunker.add(bag);
  }

  // Field operator desk
  const desk = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.1, 1.15), steelMat);
  desk.position.set(0, 0.92, 2.48);
  bunker.add(desk);
  for (const lx of [-1.45, 1.45]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.92, 0.95), steelMat);
    leg.position.set(lx, 0.46, 2.48);
    bunker.add(leg);
  }

  // Pelican-style drone control case on desk center
  const ctrlCase = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.12, 0.42), steelMat);
  ctrlCase.position.set(0.05, 1.03, 2.45);
  ctrlCase.rotation.y = 0.08;
  bunker.add(ctrlCase);

  // Tactical monitor facing directly toward the operator camera
  const monitorHousing = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.62, 0.12), steelMat);
  monitorHousing.position.set(-1.12, 1.29, 2.38);
  monitorHousing.rotation.y = -0.35;
  bunker.add(monitorHousing);

  const bunkerMonitor = new THREE.Mesh(
    new THREE.PlaneGeometry(0.8, 0.5),
    new THREE.MeshBasicMaterial({ map: textures.monitorScreen })
  );
  bunkerMonitor.position.set(-1.092, 1.29, 2.312);
  bunkerMonitor.rotation.y = Math.PI - 0.35;
  bunker.add(bunkerMonitor);

  // Combat helmet & Moroccan mint tea glass
  const helmet = new THREE.Mesh(
    new THREE.SphereGeometry(0.18, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.6),
    crateMat
  );
  helmet.position.set(1.18, 0.97, 2.42);
  helmet.rotation.y = -0.5;
  bunker.add(helmet);

  const teaGlass = new THREE.Mesh(
    new THREE.CylinderGeometry(0.045, 0.036, 0.11, 10),
    new THREE.MeshStandardMaterial({
      color: 0xc99640,
      roughness: 0.22,
      metalness: 0.12,
      transparent: true,
      opacity: 0.78,
    })
  );
  teaGlass.position.set(-0.52, 1.025, 2.28);
  bunker.add(teaGlass);

  // Ammo crates inside bunker
  for (let i = 0; i < 3; i++) {
    const crate = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.52, 0.58), crateMat);
    crate.position.set(2.85 + (i % 2) * 0.35, 0.26 + Math.floor(i / 2) * 0.52, 1.8 - (i % 2) * 0.45);
    crate.rotation.y = i * 0.18 - 0.2;
    bunker.add(crate);
  }

  const bunkerRedLight = new THREE.PointLight(0xff4228, 9, 14, 1.6);
  bunkerRedLight.position.set(0, 2.85, 1.15);
  bunker.add(bunkerRedLight);

  // Teammate bracing by right observation slit
  const allySilhouette = new THREE.Group();
  allySilhouette.position.set(1.86, 0, 2.82);
  allySilhouette.rotation.y = -0.25;
  const allyBody = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.7, 0.28), crateMat);
  allyBody.position.y = 1.04;
  allySilhouette.add(allyBody);
  const allyHead = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 10), crateMat);
  allyHead.position.y = 1.54;
  allySilhouette.add(allyHead);
  const allyRifle = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.11, 0.92), steelMat);
  allyRifle.position.set(-0.18, 1.24, 0.48);
  allySilhouette.add(allyRifle);
  bunker.add(allySilhouette);

  // ------------------------------------------------------------------
  // 2. HESCO BASTION FLANKS, PILLBOXES & CONCERTINA RAZOR WIRE
  // ------------------------------------------------------------------
  const dummy = new THREE.Object3D();

  // Flanking HESCO bastion blocks right along the central berm crest
  const hescoGeo = new THREE.BoxGeometry(2.1, 1.9, 1.6);
  const hescoX: number[] = [];
  for (let x = -28; x <= 28; x += 2.2) {
    if (Math.abs(x) < 6.5) continue;
    hescoX.push(x);
  }
  const hescoInst = new THREE.InstancedMesh(hescoGeo, hescoMat, hescoX.length);
  hescoX.forEach((hx, idx) => {
    const hy = groundHeightAt(hx, 2.6);
    dummy.position.set(hx, hy + 0.72, 2.6);
    dummy.rotation.set(0, Math.sin(hx * 0.3) * 0.04, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    hescoInst.setMatrixAt(idx, dummy.matrix);
  });
  hescoInst.instanceMatrix.needsUpdate = true;
  hescoInst.computeBoundingSphere();
  hescoInst.castShadow = !isSoftwareGl;
  hescoInst.receiveShadow = true;
  group.add(hescoInst);

  // Pillboxes
  const pillboxPositions = [-68, -34, 34, 68];
  const beaconLights: THREE.PointLight[] = [];
  const beaconBulbs: THREE.Mesh[] = [];
  pillboxPositions.forEach((px) => {
    const py = groundHeightAt(px, BERM_Z) - 0.25;
    const pb = new THREE.Group();
    pb.position.set(px, py, 0.4);
    const box = new THREE.Mesh(new THREE.BoxGeometry(7.2, 2.8, 5.2), concreteMat);
    box.position.y = 1.4;
    box.castShadow = true;
    box.receiveShadow = true;
    pb.add(box);
    const roofSlab = new THREE.Mesh(new THREE.BoxGeometry(8.0, 0.48, 6.0), darkConcreteMat);
    roofSlab.position.y = 3.0;
    roofSlab.castShadow = true;
    pb.add(roofSlab);
    const slit = new THREE.Mesh(
      new THREE.BoxGeometry(4.4, 0.48, 0.35),
      new THREE.MeshBasicMaterial({ color: 0x16120e })
    );
    slit.position.set(0, 1.85, 2.55);
    pb.add(slit);
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.24, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xff3b24 })
    );
    bulb.position.set(0, 3.45, 0);
    pb.add(bulb);
    beaconBulbs.push(bulb);
    if (Math.abs(px) < 40 && !isSoftwareGl) {
      const pLight = new THREE.PointLight(0xff3b24, 0, 26, 1.6);
      pLight.position.set(0, 4.1, 1.2);
      pb.add(pLight);
      beaconLights.push(pLight);
    }
    group.add(pb);
  });

  // Outer perimeter razor-wire fence posts + coiled concertina rings (Z = 22.5)
  const postGeo = new THREE.CylinderGeometry(0.06, 0.075, 1.6, 6);
  const fenceCount = 48;
  const fenceInst = new THREE.InstancedMesh(postGeo, steelMat, fenceCount);
  for (let i = 0; i < fenceCount; i++) {
    const fx = -118 + i * 5;
    const fy = groundHeightAt(fx, 22.5);
    dummy.position.set(fx, fy + 0.72, 22.5);
    dummy.rotation.set(0, 0, (i % 2 === 0 ? 1 : -1) * 0.06);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    fenceInst.setMatrixAt(i, dummy.matrix);
  }
  fenceInst.instanceMatrix.needsUpdate = true;
  fenceInst.computeBoundingSphere();
  group.add(fenceInst);

  // Concertina razor wire coils spanning the front line
  const coilGeo = new THREE.TorusGeometry(0.68, 0.035, 6, 16);
  const coilCount = 135;
  const coilInst = new THREE.InstancedMesh(coilGeo, wireMat, coilCount);
  for (let i = 0; i < coilCount; i++) {
    const cx = -116 + i * 1.73;
    const cy = groundHeightAt(cx, 22.1);
    dummy.position.set(cx, cy + 0.62, 22.1 + Math.sin(i * 1.7) * 0.14);
    dummy.rotation.set(0.2, Math.PI * 0.36 + (i % 2) * 0.28, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    coilInst.setMatrixAt(i, dummy.matrix);
  }
  coilInst.instanceMatrix.needsUpdate = true;
  coilInst.computeBoundingSphere();
  group.add(coilInst);

  // ------------------------------------------------------------------
  // 3. COMPACTED DESERT TIRE TRACK ROAD LEADING SOUTH TOWARD ENEMY
  // ------------------------------------------------------------------
  const trackGeo = new THREE.PlaneGeometry(7.2, 215, 6, 56);
  trackGeo.rotateX(-Math.PI / 2);
  const tPos = trackGeo.attributes.position;
  for (let i = 0; i < tPos.count; i++) {
    const localX = tPos.getX(i);
    const localZ = tPos.getZ(i) + 128;
    const curveX = Math.sin(localZ * 0.015) * 14 - 4;
    const wx = localX + curveX;
    tPos.setX(i, wx);
    tPos.setZ(i, localZ);
    tPos.setY(i, groundHeightAt(wx, localZ) + 0.06);
  }
  trackGeo.computeVertexNormals();
  const trackMesh = new THREE.Mesh(
    trackGeo,
    new THREE.MeshStandardMaterial({
      map: textures.tireTrackAlbedo,
      transparent: true,
      depthWrite: false,
      roughness: 0.96,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  trackMesh.receiveShadow = true;
  group.add(trackMesh);

  // ------------------------------------------------------------------
  // 4. NORTH COMPOUND: RADAR, MAST, HANGARS, FLAG, PARKED PATROL TRUCKS
  // ------------------------------------------------------------------
  const radarTower = new THREE.Group();
  const rY = groundHeightAt(-24, -22);
  radarTower.position.set(-24, rY, -22);
  const rBase = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 2.7, 13, 8), steelMat);
  rBase.position.y = 6.5;
  rBase.castShadow = true;
  radarTower.add(rBase);

  const radarDish = new THREE.Group();
  radarDish.position.set(0, 13.8, 0);
  radarDish.add(new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.2, 0.6), steelMat));
  const dishBar = new THREE.Mesh(
    new THREE.BoxGeometry(5.6, 1.25, 0.24),
    new THREE.MeshStandardMaterial({ color: 0xc8c2b7, roughness: 0.48, metalness: 0.28 })
  );
  dishBar.position.y = 0.85;
  radarDish.add(dishBar);
  radarTower.add(radarDish);
  group.add(radarTower);

  const mastY = groundHeightAt(24, -18);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.42, 24, 6), steelMat);
  mast.position.set(24, mastY + 12, -18);
  mast.castShadow = true;
  group.add(mast);
  const mastLight = new THREE.Mesh(
    new THREE.SphereGeometry(0.3, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xff3b30 })
  );
  mastLight.position.set(24, mastY + 24.3, -18);
  group.add(mastLight);
  beaconBulbs.push(mastLight);

  // Moroccan flag
  const flagX = 11;
  const flagZ = -9;
  const flagY = groundHeightAt(flagX, flagZ);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 13, 8), steelMat);
  pole.position.set(flagX, flagY + 6.5, flagZ);
  group.add(pole);

  const flagMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(4.2, 2.6, 10, 4),
    new THREE.MeshStandardMaterial({
      map: textures.moroccoFlag,
      roughness: 0.9,
      side: THREE.DoubleSide,
    })
  );
  flagMesh.position.set(flagX + 2.15, flagY + 11.4, flagZ);
  group.add(flagMesh);

  // Barracks & compound buildings
  const shelterSpecs: [number, number, number, number, number][] = [
    [-42, -32, 13, 3.6, 7.2],
    [-10, -40, 15, 4.0, 8.0],
    [32, -30, 12, 3.4, 6.8],
    [10, -28, 7.2, 3.0, 4.6],
  ];
  shelterSpecs.forEach(([sx, sz, w, h, d]) => {
    const sy = groundHeightAt(sx, sz);
    const sh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), khakiMat);
    sh.position.set(sx, sy + h / 2 - 0.1, sz);
    sh.castShadow = true;
    sh.receiveShadow = true;
    group.add(sh);
    const shRoof = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.4, 0.35, d + 0.4),
      darkConcreteMat
    );
    shRoof.position.set(sx, sy + h + 0.05, sz);
    group.add(shRoof);
  });

  // ------------------------------------------------------------------
  // 5. NATURAL DESERT ROCK CLUSTERS & HARDY SCRUB TUFTS
  // ------------------------------------------------------------------
  const rockGeo = new THREE.DodecahedronGeometry(1.15, 1);
  const rockMat = new THREE.MeshStandardMaterial({
    color: 0x8f7c66,
    roughness: 0.96,
    metalness: 0.03,
  });
  const rockCount = 190;
  const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const tint = new THREE.Color();
  for (let i = 0; i < rockCount; i++) {
    const rx = (rand() - 0.5) * 340;
    const rz = 26 + rand() * 245;
    const clearRoad = Math.abs(rx) < 38 && rz < 175;
    const finalX = clearRoad ? rx + (rx >= 0 ? 48 : -48) : rx;
    const ry = groundHeightAt(finalX, rz);
    const s = 0.35 + rand() * 2.1;
    dummy.position.set(finalX, ry + s * 0.16, rz);
    dummy.rotation.set(rand() * 0.5, rand() * Math.PI * 2, rand() * 0.4);
    dummy.scale.set(
      s * (0.95 + rand() * 0.65),
      s * (0.34 + rand() * 0.28),
      s * (0.85 + rand() * 0.55)
    );
    dummy.updateMatrix();
    rockInst.setMatrixAt(i, dummy.matrix);
    // Muted hamada rock palette (gray-taupe basalt & dry sandstone)
    tint.setHSL(0.08 + (rand() - 0.5) * 0.03, 0.16, 0.36 + (rand() - 0.5) * 0.18);
    rockInst.setColorAt(i, tint);
  }
  rockInst.instanceMatrix.needsUpdate = true;
  if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
  rockInst.computeBoundingSphere();
  rockInst.receiveShadow = true;
  group.add(rockInst);

  // Sparse hardy dry desert scrub bushes along wadi margins
  const scrubGeo = new THREE.IcosahedronGeometry(0.45, 0);
  const scrubMat = new THREE.MeshStandardMaterial({
    color: 0x5c5b43,
    roughness: 0.98,
    metalness: 0,
  });
  const scrubCount = 140;
  const scrubInst = new THREE.InstancedMesh(scrubGeo, scrubMat, scrubCount);
  for (let i = 0; i < scrubCount; i++) {
    const wx = (rand() - 0.5) * 260;
    const wz = 28 + rand() * 225;
    const wy = groundHeightAt(wx, wz);
    const sc = 0.55 + rand() * 1.1;
    dummy.position.set(wx, wy + sc * 0.18, wz);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    dummy.scale.set(sc * 1.3, sc * 0.58, sc * 1.2);
    dummy.updateMatrix();
    scrubInst.setMatrixAt(i, dummy.matrix);
    tint.setHSL(0.14 + (rand() - 0.5) * 0.04, 0.18, 0.3 + rand() * 0.12);
    scrubInst.setColorAt(i, tint);
  }
  scrubInst.instanceMatrix.needsUpdate = true;
  if (scrubInst.instanceColor) scrubInst.instanceColor.needsUpdate = true;
  scrubInst.computeBoundingSphere();
  group.add(scrubInst);

  return {
    group,
    radarDish,
    flagMesh,
    beaconLights,
    beaconBulbs,
    bunkerRedLight,
    bunkerMonitor,
    allySilhouette,
    bunkerOrigin,
  };
}

export interface MotorcycleRig {
  group: THREE.Group;     // yaw + world position (nose faces -Z)
  leanPivot: THREE.Group; // visual lean roll into turns
  frontFork: THREE.Group; // handlebar + front wheel steer pivot
  frontWheel: THREE.Mesh;
  rearWheel: THREE.Mesh;
}

/** Minimal gritty matte street/dual-sport motorcycle for Downtown Fes (nose points -Z) */
export function createMotorcycle(): MotorcycleRig {
  const group = new THREE.Group();
  const leanPivot = new THREE.Group();
  group.add(leanPivot);

  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x1e2022,
    roughness: 0.62,
    metalness: 0.55,
    envMapIntensity: 0.25,
  });
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x5c241d, // muted gritty Moroccan crimson-rust tank
    roughness: 0.5,
    metalness: 0.25,
    envMapIntensity: 0.28,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x121314,
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.1,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0x5a5d60,
    roughness: 0.38,
    metalness: 0.78,
    envMapIntensity: 0.35,
  });
  const seatMat = new THREE.MeshStandardMaterial({
    color: 0x181715,
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.1,
  });

  // Tire helper (cylinder aligned with X axis so rolling rotates around X)
  const makeWheel = (radius: number, width: number) => {
    const geo = new THREE.CylinderGeometry(radius, radius, width, 18);
    geo.rotateZ(Math.PI / 2);
    const wheel = new THREE.Mesh(geo, tireMat);
    const rim = new THREE.Mesh(
      (() => {
        const g = new THREE.CylinderGeometry(radius * 0.56, radius * 0.56, width + 0.015, 10);
        g.rotateZ(Math.PI / 2);
        return g;
      })(),
      metalMat
    );
    wheel.add(rim);
    return wheel;
  };

  const rearWheel = makeWheel(0.32, 0.16);
  rearWheel.position.set(0, 0.32, 0.72);
  leanPivot.add(rearWheel);

  // Chassis / engine block / swingarm
  const engine = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.36, 0.56), frameMat);
  engine.position.set(0, 0.44, 0.02);
  leanPivot.add(engine);

  const swingarm = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.08, 0.62), metalMat);
  swingarm.position.set(0, 0.34, 0.45);
  leanPivot.add(swingarm);

  // Exhaust pipe (right side)
  const exhaustGeo = new THREE.CylinderGeometry(0.045, 0.055, 0.78, 8);
  exhaustGeo.rotateX(Math.PI / 2);
  const exhaust = new THREE.Mesh(exhaustGeo, metalMat);
  exhaust.position.set(0.22, 0.4, 0.48);
  exhaust.rotation.x = -0.14;
  leanPivot.add(exhaust);

  // Fuel tank & seat & tail fairing
  const tank = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.24, 0.58), bodyMat);
  tank.position.set(0, 0.80, -0.18);
  tank.rotation.x = -0.12;
  leanPivot.add(tank);

  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.11, 0.66), seatMat);
  seat.position.set(0, 0.73, 0.34);
  seat.rotation.x = 0.08;
  leanPivot.add(seat);

  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 0.42), bodyMat);
  tail.position.set(0, 0.78, 0.76);
  tail.rotation.x = 0.22;
  leanPivot.add(tail);

  // Taillight
  const tailLight = new THREE.Mesh(
    new THREE.BoxGeometry(0.14, 0.06, 0.04),
    new THREE.MeshBasicMaterial({ color: 0xc93529 })
  );
  tailLight.position.set(0, 0.82, 0.97);
  leanPivot.add(tailLight);

  // Pivoting front steering assembly (fork + handlebars + headlight + front wheel)
  const frontFork = new THREE.Group();
  frontFork.position.set(0, 0.82, -0.46);
  leanPivot.add(frontFork);

  for (const s of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.022, 0.64, 8), metalMat);
    leg.position.set(s * 0.11, -0.26, -0.14);
    leg.rotation.x = -0.34;
    frontFork.add(leg);
  }

  const handlebar = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.76, 8), frameMat);
  handlebar.rotation.z = Math.PI / 2;
  handlebar.position.set(0, 0.14, 0.04);
  frontFork.add(handlebar);

  const headHousing = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.16), frameMat);
  headHousing.position.set(0, 0.02, -0.14);
  frontFork.add(headHousing);

  const headlight = new THREE.Mesh(
    new THREE.BoxGeometry(0.13, 0.09, 0.03),
    new THREE.MeshBasicMaterial({ color: 0xe8dfca })
  );
  headlight.position.set(0, 0.02, -0.22);
  frontFork.add(headlight);

  const frontWheel = makeWheel(0.32, 0.13);
  frontWheel.position.set(0, -0.50, -0.26);
  frontFork.add(frontWheel);

  return { group, leanPivot, frontFork, frontWheel, rearWheel };
}

