// SPDX-License-Identifier: GPL-3.0-or-later
// Procedural Three.js 3D hardware & aerial models for Sky-Air-Ground Digital Plot:
// 1. Central Micro-Meteorological Gateway Hub (`weather_hub`)
// 2. Monitored Tree/Shrub Stem + DBH Band Dendrometer (`dbh_sensor`) + Thermal Sap Flow (`sap_flow`)
// 3. 3-Depth Soil Moisture & Temperature Probe (`soil_probe`)
// 4. Canopy PhenoCam Mast (`phenocam`)
// 5. Subplot LoRa Telemetry Node (`lora_node`)
// 6. Multi-Rotor Survey UAV + Multispectral Downward Scan Frustum (`air`)
import * as THREE from "three";
import { mapTheme } from "../../vendor/three-scope-map/mapTheme";
import type { PlotDeviceKind } from "./digital-plot-pack";

const sharedMaterials = () => ({
  metal: new THREE.MeshStandardMaterial({
    color: "#dbeafe",
    metalness: 0.68,
    roughness: 0.32,
  }),
  dark: new THREE.MeshStandardMaterial({
    color: "#0f222d",
    metalness: 0.35,
    roughness: 0.58,
  }),
  solar: new THREE.MeshStandardMaterial({
    color: "#0ea5e9",
    metalness: 0.45,
    roughness: 0.28,
    emissive: "#0284c7",
    emissiveIntensity: 0.22,
  }),
  emeraldGlow: new THREE.MeshStandardMaterial({
    color: "#34d399",
    metalness: 0.35,
    roughness: 0.3,
    emissive: "#10b981",
    emissiveIntensity: 0.55,
  }),
  cyanGlow: new THREE.MeshStandardMaterial({
    color: "#22d3ee",
    metalness: 0.4,
    roughness: 0.28,
    emissive: "#06b6d4",
    emissiveIntensity: 0.55,
  }),
  amberGlow: new THREE.MeshStandardMaterial({
    color: "#fbbf24",
    metalness: 0.45,
    roughness: 0.32,
    emissive: "#f59e0b",
    emissiveIntensity: 0.48,
  }),
  trunk: new THREE.MeshStandardMaterial({
    color: "#7c583c",
    roughness: 0.88,
    metalness: 0.06,
  }),
  foliage: new THREE.MeshStandardMaterial({
    color: "#228b57",
    roughness: 0.78,
    metalness: 0.05,
    emissive: "#064e3b",
    emissiveIntensity: 0.22,
  }),
});

export function weatherStationModel() {
  const group = new THREE.Group();
  const m = sharedMaterials();
  const add = (
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
  ) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  };

  add(new THREE.BoxGeometry(7.2, 7.2, 1.2), m.dark, 0, 0, 0.6);
  const mast = add(new THREE.CylinderGeometry(0.5, 0.78, 23, 10), m.metal, 0, 0, 12);
  mast.rotation.x = Math.PI / 2;

  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const p = new THREE.Vector3(Math.cos(a) * 4.2, Math.sin(a) * 4.2, 0.8);
    const q = new THREE.Vector3(0, 0, 10);
    const leg = add(
      new THREE.CylinderGeometry(0.24, 0.24, p.distanceTo(q), 6),
      m.metal,
      (p.x + q.x) / 2,
      (p.y + q.y) / 2,
      5.4,
    );
    leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), q.clone().sub(p).normalize());
  }

  const solar = add(new THREE.BoxGeometry(8.2, 5.6, 0.45), m.solar, 4.2, 0, 12);
  solar.rotation.y = -0.48;
  add(new THREE.BoxGeometry(3.2, 2.5, 4.8), m.dark, -1.8, 0, 7.8);

  // Multi-plate radiation shield
  for (let i = 0; i < 5; i++) {
    const disk = add(
      new THREE.CylinderGeometry(2.1, 2.1, 0.36, 14),
      m.metal,
      -3.4,
      0,
      13.5 + i * 0.68,
    );
    disk.rotation.x = Math.PI / 2;
  }

  // LoRa Omni Gateway Antenna
  const omni = add(new THREE.CylinderGeometry(0.22, 0.28, 7.5, 8), m.cyanGlow, -2.6, 0, 23.5);
  omni.rotation.x = Math.PI / 2;

  add(new THREE.BoxGeometry(11.5, 0.5, 0.5), m.metal, 0, 0, 21);
  const turbine = new THREE.Group();
  turbine.position.set(4.8, 0, 23.2);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(4, 0.26, 0.26), m.metal);
    arm.position.set(Math.cos(a) * 2, Math.sin(a) * 2, 0);
    arm.rotation.z = a;
    const cup = new THREE.Mesh(new THREE.SphereGeometry(1.0, 10, 6, 0, Math.PI), m.solar);
    cup.position.set(Math.cos(a) * 4, Math.sin(a) * 4, 0);
    cup.rotation.z = a;
    turbine.add(arm, cup);
  }
  group.add(turbine);
  return { group, turbine };
}

/**
 * Monitored woody stem with metallic DBH dendrometer band ring (`dbh_sensor`)
 * and optional thermal dissipation sap-flow sensor collar (`sap_flow`).
 */
export function treePhysiologyModel(includeSapFlow: boolean) {
  const group = new THREE.Group();
  const m = sharedMaterials();

  // Root collar pad
  const pad = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.6, 0.5, 14), m.dark);
  pad.rotation.x = Math.PI / 2;
  pad.position.set(0, 0, 0.25);
  group.add(pad);

  // Main trunk + secondary shrub stems (Z-up)
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.45, 10.5, 10), m.trunk);
  trunk.rotation.x = Math.PI / 2;
  trunk.position.set(0, 0, 5.4);
  group.add(trunk);

  // Crown foliage clusters
  const crownOffsets: Array<[number, number, number, number]> = [
    [0, 0, 12.2, 4.4],
    [-2.4, 1.6, 10.8, 3.2],
    [2.3, -1.4, 11.1, 3.4],
    [0.6, 2.2, 11.4, 2.9],
  ];
  for (const [cx, cy, cz, radius] of crownOffsets) {
    const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(radius, 1), m.foliage);
    crown.scale.set(1, 1, 0.76);
    crown.position.set(cx, cy, cz);
    group.add(crown);
  }

  // DBH Band Dendrometer ring at breast height (z = 4.6) + transducer box
  const dbhRing = new THREE.Mesh(new THREE.TorusGeometry(1.38, 0.24, 10, 24), m.emeraldGlow);
  dbhRing.position.set(0, 0, 4.6);
  const dbhBox = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.2, 1.6), m.metal);
  dbhBox.position.set(1.55, 0, 4.6);
  group.add(dbhRing, dbhBox);

  // Thermal Sap-Flow TDP dual-needle shield & logger at z = 6.8
  if (includeSapFlow) {
    const sfCollar = new THREE.Mesh(new THREE.CylinderGeometry(1.32, 1.38, 1.5, 14), m.cyanGlow);
    sfCollar.rotation.x = Math.PI / 2;
    sfCollar.position.set(0, 0, 6.9);
    const sfBox = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.4, 1.8), m.dark);
    sfBox.position.set(-1.55, 0.3, 6.9);
    group.add(sfCollar, sfBox);
  }

  return group;
}

/** 3-Depth Soil Moisture, Temperature & EC Tubular Probe (`soil_probe`) */
export function soilProbeModel() {
  const group = new THREE.Group();
  const m = sharedMaterials();

  const collar = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.4, 0.6, 16), m.dark);
  collar.rotation.x = Math.PI / 2;
  collar.position.set(0, 0, 0.3);

  const probeTube = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 4.8, 12), m.metal);
  probeTube.rotation.x = Math.PI / 2;
  probeTube.position.set(0, 0, 2.5);

  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.85, 1.2, 12), m.cyanGlow);
  cap.rotation.x = Math.PI / 2;
  cap.position.set(0, 0, 5.1);

  // 3 depth ring markers
  for (const z of [1.4, 2.6, 3.8]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.64, 0.1, 8, 18), m.cyanGlow);
    ring.position.set(0, 0, z);
    group.add(ring);
  }

  group.add(collar, probeTube, cap);
  return group;
}

/** Canopy PhenoCam pole (`phenocam`) */
export function phenocamModel() {
  const group = new THREE.Group();
  const m = sharedMaterials();

  const base = new THREE.Mesh(new THREE.BoxGeometry(3.2, 3.2, 0.8), m.dark);
  base.position.set(0, 0, 0.4);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.48, 14, 10), m.metal);
  pole.rotation.x = Math.PI / 2;
  pole.position.set(0, 0, 7.2);

  const camHousing = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.8, 1.8), m.metal);
  camHousing.position.set(1.1, 0, 14.2);
  camHousing.rotation.y = 0.35;

  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.8, 12), m.amberGlow);
  lens.rotation.z = Math.PI / 2;
  lens.position.set(2.7, 0, 13.8);

  group.add(base, pole, camHousing, lens);
  return group;
}

/** Subplot LoRa Telemetry Node (`lora_node`) */
export function loraNodeModel() {
  const group = new THREE.Group();
  const m = sharedMaterials();

  const base = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 2.1, 0.7, 12), m.dark);
  base.rotation.x = Math.PI / 2;
  base.position.set(0, 0, 0.35);

  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.42, 10.5, 8), m.metal);
  mast.rotation.x = Math.PI / 2;
  mast.position.set(0, 0, 5.5);

  const box = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.6, 2.6), m.dark);
  box.position.set(0, -0.6, 6.2);

  const solar = new THREE.Mesh(new THREE.BoxGeometry(3.8, 2.8, 0.32), m.solar);
  solar.position.set(1.4, 0, 8.4);
  solar.rotation.y = -0.45;

  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.65, 10, 10), m.emeraldGlow);
  beacon.position.set(0, 0, 11.2);

  group.add(base, mast, box, solar, beacon);
  return group;
}

export function buildGroundDeviceModel(
  kind: PlotDeviceKind,
  parcelHasSapFlow: boolean,
): { group: THREE.Group; turbine?: THREE.Group } {
  switch (kind) {
    case "weather_hub":
      return weatherStationModel();
    case "dbh_sensor":
      return { group: treePhysiologyModel(parcelHasSapFlow) };
    case "sap_flow": {
      // Sap flow is co-mounted on the monitored tree when DBH is present;
      // if standalone, render a sap-flow monitored stem.
      return { group: treePhysiologyModel(true) };
    }
    case "soil_probe":
      return { group: soilProbeModel() };
    case "phenocam":
      return { group: phenocamModel() };
    case "lora_node":
      return { group: loraNodeModel() };
  }
}

/**
 * Air-tier Multi-Rotor Survey UAV + Multispectral Downward Scan Frustum
 */
export function uavDroneModel(altitudeZ: number) {
  const group = new THREE.Group();
  const rotors: THREE.Mesh[] = [];
  const m = sharedMaterials();

  // Drone fuselage
  const body = new THREE.Mesh(new THREE.BoxGeometry(9.5, 6.5, 2.8), m.dark);
  const canopy = new THREE.Mesh(new THREE.SphereGeometry(3.2, 12, 8), m.cyanGlow);
  canopy.scale.set(1.2, 0.9, 0.55);
  canopy.position.set(0, 0, 1.4);

  // Multispectral gimbal pod underneath
  const gimbal = new THREE.Mesh(new THREE.SphereGeometry(2.1, 12, 10), m.metal);
  gimbal.position.set(0, 0, -2.1);

  const droneRig = new THREE.Group();
  droneRig.add(body, canopy, gimbal);

  // 4 diagonal quadcopter arms + spinning rotor discs
  const armAngles = [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75];
  for (const angle of armAngles) {
    const rx = Math.cos(angle) * 10.5;
    const ry = Math.sin(angle) * 10.5;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(11.5, 0.9, 0.8), m.metal);
    arm.position.set(rx * 0.5, ry * 0.5, 0.2);
    arm.rotation.z = angle;

    const motor = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 1.6, 10), m.dark);
    motor.rotation.x = Math.PI / 2;
    motor.position.set(rx, ry, 0.7);

    const rotor = new THREE.Mesh(
      new THREE.RingGeometry(1.2, 5.2, 24),
      new THREE.MeshBasicMaterial({
        color: "#38bdf8",
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    rotor.position.set(rx, ry, 1.6);
    rotors.push(rotor);
    droneRig.add(arm, motor, rotor);
  }

  // Downward multispectral scan cone / pyramid from drone down to parcel surface
  const frustumHeight = Math.max(20, altitudeZ - 7);
  const coneGeo = new THREE.ConeGeometry(42, frustumHeight, 4, 1, true);
  coneGeo.rotateX(-Math.PI / 2);
  coneGeo.rotateZ(Math.PI / 4);
  const cone = new THREE.Mesh(
    coneGeo,
    new THREE.MeshBasicMaterial({
      color: mapTheme.accent,
      transparent: true,
      opacity: 0.13,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  cone.position.set(0, 0, -frustumHeight / 2 - 2);

  // Wireframe edges for the scan footprint on the ground
  const half = 29.7;
  const footZ = -frustumHeight - 1.5;
  const footprintPts = [
    new THREE.Vector3(-half, -half, footZ),
    new THREE.Vector3(half, -half, footZ),
    new THREE.Vector3(half, half, footZ),
    new THREE.Vector3(-half, half, footZ),
    new THREE.Vector3(-half, -half, footZ),
  ];
  const footprint = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(footprintPts),
    new THREE.LineBasicMaterial({
      color: "#34d399",
      transparent: true,
      opacity: 0.78,
    }),
  );

  group.add(droneRig, cone, footprint);
  return { group, rotors };
}
