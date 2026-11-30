// SPDX-License-Identifier: GPL-3.0-or-later
// Hybrid Sky-Air-Ground Spatial Stage:
// - Sky: Tianditu Satellite (`img_w` + `cia_w`) macro basemap + 10m/30m remote-sensing swath grid
// - Air: 2cm UAV orthophoto mosaic + S-pattern survey corridor + 3D quadcopter & scan frustum
// - Ground: 3D raised subplot terraces, IDW heat field, per-subplot sensor suites (DBH, Sap Flow,
//   3-Depth Soil Probe, PhenoCam, LoRa Nodes, Micro-Met Gateway Hub), and LoRa fly-lines.
import * as THREE from "three";
import {
  LngLatBounds,
  Map as MapLibreMap,
  MercatorCoordinate,
  type CustomLayerInterface,
  type CustomRenderMethodInput,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { CSS2DObject, CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { mapTheme } from "../../vendor/three-scope-map/mapTheme";
import {
  createChaseLight,
  createFlyLine,
  createSideGradientMaterial,
} from "../../vendor/three-scope-map/effects";
import { createPlotSatelliteStyle } from "./digital-plot-basemap";
import { loadTileGridMosaic } from "./digital-plot-imagery";
import { buildFieldPixels } from "./digital-plot-field";
import { containsPoint, metricColor, packReading } from "./digital-plot-model";
import { buildGroundDeviceModel, uavDroneModel } from "./digital-plot-station-model";
import {
  createPackProjector,
  parcelBottom,
  parcelTop,
  safeOuterContour,
  type PackProjector,
} from "./digital-plot-geometry";
import { computeParcelBounds } from "./parcel-model";
import type {
  DigitalPlotPack,
  ObservationTier,
  PlotDeviceSpec,
  PlotFlightSpec,
  ResolvedParcel,
} from "./digital-plot-pack";

export type DigitalPlotMapProps = {
  pack: DigitalPlotPack;
  parcels: ResolvedParcel[];
  selected: string;
  focusedDeviceId?: string;
  activeTier?: ObservationTier;
  tierSeq?: number;
  frame: number;
  metric: string;
  heatmap: boolean;
  boundaries: boolean;
  stations: boolean;
  heat: boolean;
  aerial: boolean;
  satelliteGrid?: boolean;
  uavCorridor?: boolean;
  opacity: number;
  flight?: PlotFlightSpec;
  tilted: boolean;
  hudCollapsed?: boolean;
  reset: number;
  onSelect: (id: string) => void;
  onSelectDevice?: (device: PlotDeviceSpec) => void;
  motionPaused?: boolean;
  models?: boolean;
  columns?: boolean;
  links?: boolean;
  tour?: boolean;
};

type SceneState = DigitalPlotMapProps & {
  locale: string;
  stationLabel: string;
};

type Feature = {
  group: THREE.Group;
  top: THREE.Mesh;
  overlay: THREE.Mesh;
  edge: THREE.Line;
  material: THREE.MeshStandardMaterial;
  edgeMaterial: THREE.LineBasicMaterial;
  label: HTMLButtonElement;
  value: HTMLElement;
};

type DeviceSceneNode = {
  spec: PlotDeviceSpec;
  anchor: THREE.Group;
  hitbox: THREE.Mesh;
  focusRing: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  badge: HTMLButtonElement;
  model?: THREE.Group;
};

type Callbacks = {
  ready: () => void;
  imageError: () => void;
  imageFallback?: () => void;
  contextLost: () => void;
};

const UAV_ALTITUDE_Z = 88;

export class DigitalPlotScene {
  private state: SceneState;
  private projector: PackProjector;
  private map!: MapLibreMap;
  private scene = new THREE.Scene();
  private camera = new THREE.Camera();
  private renderer?: THREE.WebGLRenderer;
  private labels = new CSS2DRenderer();
  private observer?: ResizeObserver;
  private modelMatrix = new THREE.Matrix4();
  private mvpMatrix = new THREE.Matrix4();
  private hasValidMvp = false;

  private features = new Map<string, Feature>();
  private deviceNodes = new Map<string, DeviceSceneNode>();
  private groundGroup = new THREE.Group();
  private skyGridGroup = new THREE.Group();
  private airGroup = new THREE.Group();
  private uavWaypoints: THREE.Vector3[] = [];
  private uavRig?: THREE.Group;
  private uavRotors: THREE.Mesh[] = [];
  private uavBadgeEl?: HTMLButtonElement;

  private flyLines = new THREE.Group();
  private flyMaterials: THREE.ShaderMaterial[] = [];
  private ripples: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>[] = [];
  private boundaries = new THREE.Group();
  private chase!: ReturnType<typeof createChaseLight>;
  private heatMaterial = new THREE.MeshBasicMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    side: THREE.DoubleSide,
  });
  private heatTexture?: THREE.DataTexture;
  private imageTexture?: THREE.Texture;
  private activeImageryKey = "";
  private imageLoaded = false;
  private imageryAbort = new AbortController();

  private animation = 0;
  private disposed = false;
  private hoveredParcel = "";
  private hoveredDevice = "";
  private raycaster = new THREE.Raycaster();
  private reducedMotion =
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  private firstFrame = false;
  private lastFrame = 0;
  private ambientTime = 0;
  private modelObjects: THREE.Group[] = [];
  private turbines: THREE.Group[] = [];
  private columns = new Map<string, THREE.Mesh<THREE.BoxGeometry, THREE.MeshStandardMaterial>>();
  private userInteractingUntil = 0;

  constructor(
    private host: HTMLDivElement,
    initial: SceneState,
    private callbacks: Callbacks,
  ) {
    this.state = initial;
    this.projector = createPackProjector(initial.pack.bounds);

    try {
      this.computeMercatorModelMatrix(initial.pack.bounds);
      this.buildSceneGraph(initial);

      const mapContainer = document.createElement("div");
      mapContainer.className = "dp-maplibre-host";
      host.append(mapContainer);

      this.labels.domElement.className = "dp-three-label-layer";
      host.append(this.labels.domElement);

      const [minLng, minLat, maxLng, maxLat] = initial.pack.bounds;
      const centerLng = (minLng + maxLng) / 2;
      const centerLat = (minLat + maxLat) / 2;

      this.map = new MapLibreMap({
        container: mapContainer,
        style: createPlotSatelliteStyle({ withLabels: true }),
        center: [centerLng, centerLat],
        zoom: 17.5,
        pitch: initial.tilted ? 54 : 0,
        bearing: initial.tilted ? -16 : 0,
        minZoom: 4,
        maxZoom: 21.5,
        maxPitch: 70,
        canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true },
        attributionControl: { compact: true },
      });

      this.map.on("load", () => {
        if (this.disposed) return;
        this.installUavGroundRaster(initial.pack, initial.flight);
        this.map.addLayer(this.createCustomLayer());
        this.loadImageryForFlight(initial.flight);
        this.update(this.state);
        this.fitToTier(this.state.activeTier ?? "air", false);
      });

      this.map.on("mousemove", this.onMapMouseMove);
      this.map.on("click", this.onMapClick);
      this.map.on("mousedown", this.pauseAutoOrbit);
      this.map.on("wheel", this.pauseAutoOrbit);
      this.map.on("touchstart", this.pauseAutoOrbit);
      this.map.getCanvas().addEventListener("webglcontextlost", this.onContextLost);

      document.addEventListener("visibilitychange", this.onVisibility);
      this.observer = new ResizeObserver(this.resize);
      this.observer.observe(host);
      this.resize();
      this.animation = requestAnimationFrame(this.animate);
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  private computeMercatorModelMatrix(bounds: readonly [number, number, number, number]) {
    const originLng = (bounds[0] + bounds[2]) / 2;
    const originLat = (bounds[1] + bounds[3]) / 2;
    const mcOrigin = MercatorCoordinate.fromLngLat([originLng, originLat], 0);
    const mcWest = MercatorCoordinate.fromLngLat([bounds[0], originLat], 0);
    const mcEast = MercatorCoordinate.fromLngLat([bounds[2], originLat], 0);
    // 500 scene units correspond to exact plot East-West width
    const scale = (mcEast.x - mcWest.x) / 500;
    this.modelMatrix
      .makeTranslation(mcOrigin.x, mcOrigin.y, mcOrigin.z)
      .scale(new THREE.Vector3(scale, -scale, scale));
  }

  private installUavGroundRaster(pack: DigitalPlotPack, flight?: PlotFlightSpec) {
    const b = pack.bounds;
    const grid = flight?.grid ?? pack.baseImagery.grid;
    const previewUrl = flight?.previewUrl || pack.baseImagery.previewUrl;
    const beforeId = this.map.getLayer("tianditu-labels") ? "tianditu-labels" : undefined;

    if (!this.map.getSource("uav-preview-src")) {
      this.map.addSource("uav-preview-src", {
        type: "image",
        url: previewUrl,
        coordinates: [
          [b[0], b[3]],
          [b[2], b[3]],
          [b[2], b[1]],
          [b[0], b[1]],
        ],
      });
      this.map.addLayer(
        {
          id: "uav-preview-ground",
          type: "raster",
          source: "uav-preview-src",
          paint: {
            "raster-opacity": this.state.aerial ? 0.92 : 0,
            "raster-fade-duration": 0,
          },
        },
        beforeId,
      );
    }

    if (grid && !this.map.getSource("uav-tiles-src")) {
      this.map.addSource("uav-tiles-src", {
        type: "raster",
        tiles: [grid.tiles],
        bounds: [b[0], b[1], b[2], b[3]],
        scheme: "xyz",
        tileSize: grid.tileSize,
        minzoom: grid.minzoom,
        maxzoom: grid.maxzoom,
      });
      this.map.addLayer(
        {
          id: "uav-tiles-ground",
          type: "raster",
          source: "uav-tiles-src",
          paint: {
            "raster-opacity": this.state.aerial ? 0.96 : 0,
            "raster-fade-duration": 0,
          },
        },
        beforeId,
      );
    }
  }

  private updateGroundRasterVisibility() {
    if (!this.map?.isStyleLoaded()) return;
    const sat = this.state.flight?.simulatedTone?.saturation ?? 0;
    const bri = this.state.flight?.simulatedTone?.brightness ?? 1;
    for (const id of ["uav-preview-ground", "uav-tiles-ground"]) {
      if (this.map.getLayer(id)) {
        this.map.setPaintProperty(id, "raster-opacity", this.state.aerial ? 0.94 : 0);
        this.map.setPaintProperty(id, "raster-saturation", sat);
        this.map.setPaintProperty(id, "raster-brightness-max", bri);
      }
    }
  }

  private createCustomLayer(): CustomLayerInterface {
    return {
      id: "digital-plot-3d-stage",
      type: "custom",
      renderingMode: "3d",
      onAdd: (map, gl) => {
        this.renderer = new THREE.WebGLRenderer({
          canvas: map.getCanvas(),
          context: gl,
          antialias: true,
        });
        this.renderer.autoClear = false;
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      },
      render: (_gl, options: CustomRenderMethodInput) => {
        if (!this.renderer || this.disposed) return;
        const mainMatrix = new THREE.Matrix4().fromArray(
          options.defaultProjectionData.mainMatrix as unknown as ArrayLike<number>,
        );
        this.mvpMatrix.copy(mainMatrix).multiply(this.modelMatrix);
        this.camera.projectionMatrix.copy(this.mvpMatrix);
        this.camera.projectionMatrixInverse.copy(this.mvpMatrix).invert();
        this.hasValidMvp = true;

        this.syncZoomDependentLabels();

        this.renderer.resetState();
        this.renderer.render(this.scene, this.camera);
        this.renderer.resetState();

        this.labels.render(this.scene, this.camera);

        if (!this.firstFrame && this.host.clientWidth > 0 && this.host.clientHeight > 0) {
          this.firstFrame = true;
          this.callbacks.ready();
        }
      },
    };
  }

  private buildSceneGraph(initial: SceneState) {
    this.scene.add(new THREE.AmbientLight(mapTheme.ambientLight, 2.05));
    const sun = new THREE.DirectionalLight(mapTheme.directionalLight, 2.55);
    sun.position.set(180, -260, 480);
    this.scene.add(sun);

    const fieldBounds = computeParcelBounds(initial.parcels);

    // 1. Ground Subplot Relief Slabs + IDW Overlay + Metric Columns
    for (const plot of initial.parcels) {
      const geometry = this.projector.parcelGeometry(
        plot,
        initial.pack.bounds,
        fieldBounds,
      );
      const group = new THREE.Group();
      const material = new THREE.MeshStandardMaterial({
        color: mapTheme.surfaceBase,
        roughness: 0.84,
        metalness: 0.1,
        emissive: mapTheme.surfaceEmissive,
        emissiveIntensity: 0.28,
        transparent: true,
        opacity: 0.94,
        side: THREE.DoubleSide,
      });
      const top = new THREE.Mesh(geometry.top, material);
      top.position.z = parcelTop;
      top.userData.plotId = plot.id;
      const side = new THREE.Mesh(geometry.side, createSideGradientMaterial(0.84));
      const overlay = new THREE.Mesh(geometry.heat, this.heatMaterial);
      overlay.position.z = parcelTop + 0.28;
      overlay.renderOrder = 8;

      const edgeMaterial = new THREE.LineBasicMaterial({
        color: mapTheme.accentSoft,
        transparent: true,
        opacity: 0.72,
      });
      const edge = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(
          plot.coordinates.map((p) => this.projector.project(p, parcelTop + 0.55)),
        ),
        edgeMaterial,
      );

      const label = document.createElement("button");
      label.type = "button";
      label.className = "dp-three-label";
      const name = document.createElement("strong");
      name.textContent = plot.id;
      const value = document.createElement("small");
      label.append(name, value);
      label.onclick = (ev) => {
        ev.stopPropagation();
        this.state.onSelect(plot.id);
      };
      const labelObject = new CSS2DObject(label);
      labelObject.position.copy(this.projector.project(plot.center, parcelTop + 4.5));
      group.add(top, side, overlay, edge, labelObject);

      const column = new THREE.Mesh(
        new THREE.BoxGeometry(5.6, 5.6, 1),
        new THREE.MeshStandardMaterial({
          color: mapTheme.accent,
          emissive: mapTheme.accent,
          emissiveIntensity: 0.68,
          transparent: true,
          opacity: 0.78,
        }),
      );
      column.position.copy(this.projector.project(plot.center, parcelTop));
      column.position.x += 16;
      group.add(column);
      this.columns.set(plot.id, column);

      this.features.set(plot.id, {
        group,
        top,
        overlay,
        edge,
        material,
        edgeMaterial,
        label,
        value,
      });
      this.scene.add(group);
    }

    // Outer chase boundary
    const outerContour = safeOuterContour(initial.parcels, initial.pack);
    this.chase = createChaseLight(
      outerContour.slice(0, -1).map((p) => this.projector.project(p, parcelTop + 0.9)),
    );
    this.boundaries.add(this.chase.mesh);
    for (const z of [parcelTop + 0.4, parcelBottom]) {
      this.boundaries.add(
        new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(
            outerContour.map((p) => this.projector.project(p, z)),
          ),
          new THREE.LineBasicMaterial({
            color: mapTheme.accentSoft,
            transparent: true,
            opacity: z === parcelBottom ? 0.35 : 0.78,
          }),
        ),
      );
    }
    this.scene.add(this.boundaries);

    // 2. Sky Tier: Macro 10m/30m Satellite Remote-Sensing Swath Grid on Tianditu terrain
    this.buildSkyGridLayer();

    // 3. Air Tier: UAV S-Pattern Survey Flight Corridor + 3D Drone & Multispectral Scan Frustum
    this.buildAirUavLayer();

    // 4. Ground Tier: Per-Subplot In-Situ Sensor Suites + LoRa Convergence FlyLines
    this.buildGroundDevices(initial.pack);

    this.scene.add(this.skyGridGroup, this.airGroup, this.groundGroup, this.flyLines);
  }

  private buildSkyGridLayer() {
    // 1.4 km × 1.1 km regional satellite pixel lattice around the plot at z = 0.8
    const halfW = 620;
    const halfH = 480;
    const step = 40;
    const pts: THREE.Vector3[] = [];
    for (let x = -halfW; x <= halfW; x += step) {
      pts.push(new THREE.Vector3(x, -halfH, 0.8), new THREE.Vector3(x, halfH, 0.8));
    }
    for (let y = -halfH; y <= halfH; y += step) {
      pts.push(new THREE.Vector3(-halfW, y, 0.8), new THREE.Vector3(halfW, y, 0.8));
    }
    const gridLines = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({
        color: "#38bdf8",
        transparent: true,
        opacity: 0.22,
      }),
    );

    // Highlighted outer satellite target frame + corner brackets
    const framePts = [
      new THREE.Vector3(-halfW, -halfH, 1.2),
      new THREE.Vector3(halfW, -halfH, 1.2),
      new THREE.Vector3(halfW, halfH, 1.2),
      new THREE.Vector3(-halfW, halfH, 1.2),
      new THREE.Vector3(-halfW, -halfH, 1.2),
    ];
    const outerFrame = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(framePts),
      new THREE.LineBasicMaterial({
        color: "#38bdf8",
        transparent: true,
        opacity: 0.62,
      }),
    );

    // Target UAV ortho zone inner reticle on the satellite ground
    const innerPts = [
      new THREE.Vector3(-252, -202, 1.4),
      new THREE.Vector3(252, -202, 1.4),
      new THREE.Vector3(252, 202, 1.4),
      new THREE.Vector3(-252, 202, 1.4),
      new THREE.Vector3(-252, -202, 1.4),
    ];
    const innerFrame = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(innerPts),
      new THREE.LineBasicMaterial({
        color: "#34d399",
        transparent: true,
        opacity: 0.65,
      }),
    );

    this.skyGridGroup.add(gridLines, outerFrame, innerFrame);
  }

  private buildAirUavLayer() {
    // S-pattern photogrammetric survey flight lines hovering at UAV_ALTITUDE_Z (~110m AGL)
    const lanesY = [125, 42, -42, -125];
    const waypoints: THREE.Vector3[] = [];
    lanesY.forEach((y, idx) => {
      const left = new THREE.Vector3(-185, y, UAV_ALTITUDE_Z);
      const right = new THREE.Vector3(185, y, UAV_ALTITUDE_Z);
      if (idx % 2 === 0) waypoints.push(left, right);
      else waypoints.push(right, left);
    });
    this.uavWaypoints = waypoints;

    const corridorGeo = new THREE.BufferGeometry().setFromPoints(waypoints);
    const corridorLine = new THREE.Line(
      corridorGeo,
      new THREE.LineDashedMaterial({
        color: "#38bdf8",
        dashSize: 8,
        gapSize: 5,
        transparent: true,
        opacity: 0.68,
      }),
    );
    corridorLine.computeLineDistances();

    // Vertical drop-lines at start/end of corridor to anchor altitude perception
    const dropPts = [
      waypoints[0],
      new THREE.Vector3(waypoints[0].x, waypoints[0].y, parcelTop),
      waypoints[waypoints.length - 1],
      new THREE.Vector3(
        waypoints[waypoints.length - 1].x,
        waypoints[waypoints.length - 1].y,
        parcelTop,
      ),
    ];
    const dropLines = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(dropPts),
      new THREE.LineBasicMaterial({
        color: "#38bdf8",
        transparent: true,
        opacity: 0.25,
      }),
    );

    const drone = uavDroneModel(UAV_ALTITUDE_Z);
    drone.group.position.copy(waypoints[2]);
    this.uavRig = drone.group;
    this.uavRotors = drone.rotors;

    const uavBadge = document.createElement("button");
    uavBadge.type = "button";
    uavBadge.className = "dp-three-uav-badge";
    uavBadge.textContent = "UAV · 2cm";
    this.uavBadgeEl = uavBadge;
    const uavLabel = new CSS2DObject(uavBadge);
    uavLabel.position.set(0, 0, 11);
    drone.group.add(uavLabel);

    this.airGroup.add(corridorLine, dropLines, drone.group);
  }

  private buildGroundDevices(pack: DigitalPlotPack) {
    // Central hub coordinate for LoRa telemetry convergence lines
    const hubSpec =
      pack.devices.find((d) => d.kind === "weather_hub") ?? pack.devices[0];
    const hubPos = hubSpec
      ? this.projector.project(hubSpec.coordinate, parcelTop + 21)
      : new THREE.Vector3(0, 0, parcelTop + 21);

    // Track subplots that have both DBH & Sap Flow so they co-mount on one sample tree
    const dbhParcels = new Set(
      pack.devices.filter((d) => d.kind === "dbh_sensor").map((d) => d.parcelId),
    );
    const sapParcels = new Set(
      pack.devices.filter((d) => d.kind === "sap_flow").map((d) => d.parcelId),
    );

    pack.devices.forEach((dev, index) => {
      const anchor = new THREE.Group();
      anchor.userData.plotId = dev.parcelId;
      anchor.userData.deviceId = dev.id;
      anchor.position.copy(this.projector.project(dev.coordinate, parcelTop + 0.35));

      // Co-mount sap_flow onto the subplot's monitored DBH tree if DBH is already rendered
      const coMountedSapFlow = dev.kind === "sap_flow" && dbhParcels.has(dev.parcelId);
      let modelGroup: THREE.Group | undefined;
      if (!coMountedSapFlow) {
        const built = buildGroundDeviceModel(dev.kind, sapParcels.has(dev.parcelId));
        modelGroup = built.group;
        this.modelObjects.push(built.group);
        if (built.turbine) this.turbines.push(built.turbine);
        anchor.add(built.group);
      }

      // Invisible raycast hitbox cylinder for easy clicking in 3D
      const hitbox = new THREE.Mesh(
        new THREE.CylinderGeometry(4.2, 4.2, 16, 8),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      hitbox.rotation.x = Math.PI / 2;
      hitbox.position.set(0, 0, 8);
      hitbox.userData.deviceId = dev.id;
      hitbox.userData.plotId = dev.parcelId;

      // Focus highlight ring on ground
      const focusRing = new THREE.Mesh(
        new THREE.RingGeometry(2.8, 3.8, 36),
        new THREE.MeshBasicMaterial({
          color: dev.kind === "weather_hub" ? "#fbbf24" : "#34d399",
          transparent: true,
          opacity: 0.72,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      focusRing.position.z = 0.45;
      focusRing.userData.phase = (index % 8) / 8;
      if (dev.kind === "weather_hub" || dev.kind === "lora_node") {
        this.ripples.push(focusRing);
      }

      const badge = document.createElement("button");
      badge.type = "button";
      badge.className = `dp-three-device dp-dev-${dev.kind}`;
      badge.textContent = dev.id;
      badge.dataset.device = dev.id;
      badge.onclick = (ev) => {
        ev.stopPropagation();
        this.state.onSelect(dev.parcelId);
        this.state.onSelectDevice?.(dev);
      };
      const labelObj = new CSS2DObject(badge);
      labelObj.position.set(
        0,
        0,
        dev.kind === "weather_hub" ? 25 : dev.kind === "soil_probe" ? 7.5 : 15,
      );

      anchor.add(hitbox, focusRing, labelObj);
      this.groundGroup.add(anchor);
      this.deviceNodes.set(dev.id, {
        spec: dev,
        anchor,
        hitbox,
        focusRing,
        badge,
        model: modelGroup,
      });

      // LoRa wireless telemetry arc from each subplot's primary node to the central Weather Hub
      if (dev.kind === "lora_node" && hubSpec && dev.parcelId !== hubSpec.parcelId) {
        const nodeTop = this.projector.project(dev.coordinate, parcelTop + 11.5);
        const { line, material } = createFlyLine(hubPos, nodeTop, index * 0.053);
        this.flyLines.add(line);
        this.flyMaterials.push(material);
      }
    });
  }

  private syncZoomDependentLabels() {
    if (!this.map) return;
    const zoom = this.map.getZoom();
    const showParcels = zoom >= 15.2;
    const showDeviceBadges = zoom >= 18.25;

    for (const [id, feature] of this.features) {
      const scale = THREE.MathUtils.clamp((zoom - 14.5) / 3.2, 0.76, 1.08);
      feature.label.style.display = showParcels ? "" : "none";
      feature.label.style.transform = `scale(${scale.toFixed(2)})`;
      if (id === this.state.selected) feature.label.style.zIndex = "5";
      else feature.label.style.zIndex = "2";
    }

    for (const [devId, node] of this.deviceNodes) {
      const isFocused = this.state.focusedDeviceId === devId;
      const isPrimaryHub = node.spec.kind === "weather_hub";
      const visible =
        this.state.stations &&
        (isFocused || (isPrimaryHub && zoom >= 16.6) || (showDeviceBadges && node.spec.kind !== "sap_flow"));
      node.badge.style.display = visible ? "" : "none";
      node.badge.classList.toggle("is-focused", isFocused);
    }

    if (this.uavBadgeEl) {
      const isEn = this.state.locale.startsWith("en");
      const fl = this.state.flight;
      this.uavBadgeEl.textContent = fl
        ? `🛸 ${isEn ? fl.labelEn : fl.labelZh.slice(0, 4)} · ${fl.gsdCm}cm`
        : "🛸 UAV · 2cm";
      this.uavBadgeEl.style.display =
        this.state.uavCorridor !== false && zoom >= 15.8 ? "" : "none";
    }
  }

  private loadImageryForFlight(flight?: PlotFlightSpec) {
    const grid = flight?.grid ?? this.state.pack.baseImagery.grid;
    const previewUrl = flight?.previewUrl ?? this.state.pack.baseImagery.previewUrl;
    const imageryKey = grid ? grid.tiles : previewUrl;
    if (imageryKey === this.activeImageryKey && this.imageLoaded) {
      this.updateImage();
      return;
    }
    this.activeImageryKey = imageryKey;
    this.imageryAbort.abort();
    this.imageryAbort = new AbortController();
    const signal = this.imageryAbort.signal;

    const applyLoaded = (texture: THREE.Texture) => {
      if (this.disposed || signal.aborted) {
        texture.dispose();
        return;
      }
      texture.colorSpace = THREE.SRGBColorSpace;
      if (this.renderer) {
        texture.anisotropy = Math.min(this.renderer.capabilities.getMaxAnisotropy(), 8);
      }
      this.imageTexture?.dispose();
      this.imageTexture = texture;
      this.imageLoaded = true;
      this.updateImage();
      this.map?.triggerRepaint();
    };

    if (grid) {
      void loadTileGridMosaic(grid, signal)
        .then((canvas) => {
          applyLoaded(new THREE.CanvasTexture(canvas));
          this.host.dataset.imagery = "pack-tiles";
        })
        .catch(() => {
          if (this.disposed || signal.aborted) return;
          new THREE.TextureLoader().load(
            previewUrl,
            (tex) => {
              applyLoaded(tex);
              if (!this.disposed) {
                this.host.dataset.imagery = "pack-preview";
                this.callbacks.imageFallback?.();
              }
            },
            undefined,
            () => {
              if (!this.disposed) {
                this.host.dataset.imagery = "unavailable";
                this.callbacks.imageError();
              }
            },
          );
        });
    } else {
      new THREE.TextureLoader().load(
        previewUrl,
        (tex) => {
          applyLoaded(tex);
          if (!this.disposed) this.host.dataset.imagery = "pack-preview";
        },
        undefined,
        () => {
          if (!this.disposed) {
            this.host.dataset.imagery = "unavailable";
            this.callbacks.imageError();
          }
        },
      );
    }
  }

  private updateImage() {
    const show = Boolean(this.state.aerial && this.state.flight && this.imageLoaded);
    const brightness = this.state.flight?.simulatedTone?.brightness ?? 1;
    for (const feature of this.features.values()) {
      const nextMap = show ? this.imageTexture! : null;
      if (feature.material.map !== nextMap) {
        feature.material.map = nextMap;
        feature.material.needsUpdate = true;
      }
      feature.material.color.set(show ? "#b6c7b0" : mapTheme.surfaceBase);
      if (show) feature.material.color.multiplyScalar(brightness);
      feature.material.opacity = show ? 0.96 : 0.72;
    }
    this.updateGroundRasterVisibility();
  }

  update(state: SceneState) {
    if (this.disposed) return;
    const previous = this.state;
    this.state = state;

    if (previous.flight?.id !== state.flight?.id) {
      this.loadImageryForFlight(state.flight);
    }

    if (
      !this.heatTexture ||
      previous.frame !== state.frame ||
      previous.metric !== state.metric ||
      previous.heatmap !== state.heatmap
    ) {
      const pixels = buildFieldPixels(
        state.pack,
        state.parcels,
        state.frame,
        state.metric,
        state.heatmap,
      );
      if (this.heatTexture) {
        (this.heatTexture.image.data as Uint8Array).set(pixels);
        this.heatTexture.needsUpdate = true;
      } else {
        const texture = new THREE.DataTexture(new Uint8Array(pixels), 240, 168);
        texture.flipY = true;
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.minFilter = THREE.LinearFilter;
        texture.magFilter = THREE.LinearFilter;
        texture.needsUpdate = true;
        this.heatMaterial.map = texture;
        this.heatMaterial.needsUpdate = true;
        this.heatTexture = texture;
      }
    }

    this.heatMaterial.opacity = (state.opacity / 100) * 0.82;
    const spec =
      state.pack.metrics.find((m) => m.id === state.metric) ?? state.pack.metrics[0];
    const isEn = state.locale.startsWith("en");

    state.parcels.forEach((plot) => {
      const feature = this.features.get(plot.id);
      if (!feature || !spec) return;
      const val = packReading(state.pack, plot, state.frame, state.metric);
      feature.overlay.visible = state.heat;
      feature.edge.visible = state.boundaries || state.selected === plot.id;
      feature.label.setAttribute("aria-pressed", String(state.selected === plot.id));
      feature.label.setAttribute("aria-label", plot.id);
      feature.label.title = `${plot.id} · ${isEn ? plot.nameEn : plot.nameZh}`;
      feature.value.textContent = `${val.toFixed(spec.digits)}${spec.unit}`;
      feature.label.classList.toggle("is-selected", state.selected === plot.id);

      const column = this.columns.get(plot.id);
      if (column) {
        const norm = Math.max(
          0,
          Math.min(1, (val - spec.min) / Math.max(1e-6, spec.max - spec.min)),
        );
        const height = 4 + norm * 48;
        column.scale.z = height;
        column.position.z = parcelTop + height / 2;
        column.material.color.set(metricColor(val, spec));
        column.material.emissive.copy(column.material.color);
        column.visible = state.columns === true && state.heat;
      }
    });

    this.skyGridGroup.visible = state.satelliteGrid !== false;
    this.airGroup.visible = state.uavCorridor !== false;
    this.groundGroup.visible = state.stations;
    this.flyLines.visible = state.stations && state.links !== false;
    this.modelObjects.forEach((model) => {
      model.visible = state.models !== false;
    });
    this.boundaries.visible = state.boundaries;

    // Highlight focused device ring
    for (const [devId, node] of this.deviceNodes) {
      const focused = state.focusedDeviceId === devId;
      node.badge.title = `${dev.label(node.spec, isEn)}`;
      if (!this.ripples.includes(node.focusRing)) {
        node.focusRing.visible = focused || node.spec.parcelId === state.selected;
        node.focusRing.material.opacity = focused ? 0.95 : 0.36;
        node.focusRing.scale.setScalar(focused ? 1.45 : 0.9);
      }
    }

    this.updateImage();

    // Camera transitions
    if (previous.focusedDeviceId !== state.focusedDeviceId && state.focusedDeviceId) {
      const targetDev = this.deviceNodes.get(state.focusedDeviceId)?.spec;
      if (targetDev) this.flyToDevice(targetDev);
    } else if (
      previous.tierSeq !== state.tierSeq ||
      (previous.activeTier !== state.activeTier && state.activeTier)
    ) {
      this.fitToTier(state.activeTier ?? "air", true);
    } else if (previous.reset !== state.reset) {
      this.fitToTier(state.activeTier ?? "air", true);
    } else if (previous.tilted !== state.tilted) {
      this.map?.easeTo({
        pitch: state.tilted ? 54 : 0,
        bearing: state.tilted ? -16 : 0,
        duration: this.motionDuration(520),
      });
    } else if (previous.hudCollapsed !== state.hudCollapsed) {
      this.map?.easeTo({
        padding: this.cameraPadding(),
        duration: this.motionDuration(360),
      });
    } else if (
      previous.selected !== state.selected &&
      state.activeTier === "ground" &&
      !state.focusedDeviceId
    ) {
      this.fitToTier("ground", true);
    }

    this.map?.triggerRepaint();
  }

  private motionDuration(ms: number) {
    return this.reducedMotion || this.state.motionPaused ? 0 : ms;
  }

  private cameraPadding() {
    if (this.host.clientWidth < 900 || this.state.hudCollapsed) {
      return { top: 76, bottom: 108, left: 40, right: 40 };
    }
    return { top: 84, bottom: 118, left: 340, right: 360 };
  }

  private fitToTier(tier: ObservationTier, animate: boolean) {
    if (!this.map) return;
    const duration = animate ? this.motionDuration(780) : 0;
    const b = this.state.pack.bounds;
    const centerLng = (b[0] + b[2]) / 2;
    const centerLat = (b[1] + b[3]) / 2;

    if (tier === "sky") {
      // Macro Satellite Overview: see broad Tianditu landforms + 10m RS grid + plot target
      this.map.flyTo({
        center: [centerLng, centerLat],
        zoom: 15.15,
        pitch: this.state.tilted ? 30 : 0,
        bearing: this.state.tilted ? -8 : 0,
        padding: this.cameraPadding(),
        duration,
      });
      return;
    }

    if (tier === "ground") {
      // Micro Ground In-Situ Close-Up: zoom right into the selected subplot's sensor suite
      const plot =
        this.state.parcels.find((p) => p.id === this.state.selected) ??
        this.state.parcels[0];
      const targetCenter = plot ? plot.center : ([centerLng, centerLat] as [number, number]);
      this.map.flyTo({
        center: targetCenter,
        zoom: 19.05,
        pitch: this.state.tilted ? 62 : 0,
        bearing: this.state.tilted ? -22 : 0,
        padding: this.cameraPadding(),
        duration,
      });
      return;
    }

    // Meso Air UAV Survey View: frame entire 2cm orthophoto + S-corridor + all 8 subplots
    this.map.fitBounds(new LngLatBounds([b[0], b[1]], [b[2], b[3]]), {
      padding: this.cameraPadding(),
      maxZoom: 18.2,
      pitch: this.state.tilted ? 52 : 0,
      bearing: this.state.tilted ? -16 : 0,
      duration,
    });
  }

  private flyToDevice(device: PlotDeviceSpec) {
    if (!this.map) return;
    this.map.flyTo({
      center: device.coordinate,
      zoom: 19.85,
      pitch: this.state.tilted ? 65 : 0,
      bearing: this.state.tilted ? -28 : 0,
      padding: this.cameraPadding(),
      duration: this.motionDuration(680),
    });
  }

  private resize = () => {
    const width = this.host.clientWidth;
    const height = this.host.clientHeight;
    if (!width || !height || this.disposed) return;
    this.labels.setSize(width, height);
    this.map?.resize();
  };

  private pickSceneAtPoint(x: number, y: number): { deviceId?: string; plotId?: string } {
    if (!this.hasValidMvp) return {};
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    const ndcX = (x / width) * 2 - 1;
    const ndcY = -(y / height) * 2 + 1;

    const inv = this.mvpMatrix.clone().invert();
    const near = new THREE.Vector4(ndcX, ndcY, -1, 1).applyMatrix4(inv);
    const far = new THREE.Vector4(ndcX, ndcY, 0.6, 1).applyMatrix4(inv);
    if (Math.abs(near.w) < 1e-9 || Math.abs(far.w) < 1e-9) return {};
    near.divideScalar(near.w);
    far.divideScalar(far.w);

    this.raycaster.ray.origin.set(near.x, near.y, near.z);
    this.raycaster.ray.direction
      .set(far.x - near.x, far.y - near.y, far.z - near.z)
      .normalize();

    if (this.state.stations) {
      const hitboxes = [...this.deviceNodes.values()].map((n) => n.hitbox);
      const devHit = this.raycaster.intersectObjects(hitboxes, false)[0];
      if (devHit) {
        return {
          deviceId: devHit.object.userData.deviceId as string,
          plotId: devHit.object.userData.plotId as string,
        };
      }
    }

    const tops = [...this.features.values()].map((f) => f.top);
    const plotHit = this.raycaster.intersectObjects(tops, false)[0];
    if (plotHit) {
      return { plotId: plotHit.object.userData.plotId as string };
    }
    return {};
  }

  private onMapMouseMove = (event: { point: { x: number; y: number } }) => {
    const hit = this.pickSceneAtPoint(event.point.x, event.point.y);
    const prevPlot = this.hoveredParcel;
    const prevDev = this.hoveredDevice;
    this.hoveredParcel = hit.plotId ?? "";
    this.hoveredDevice = hit.deviceId ?? "";
    if (this.map) {
      this.map.getCanvas().style.cursor =
        this.hoveredDevice || this.hoveredParcel ? "pointer" : "";
    }
    if (prevPlot !== this.hoveredParcel || prevDev !== this.hoveredDevice) {
      this.map?.triggerRepaint();
    }
  };

  private onMapClick = (event: {
    point: { x: number; y: number };
    lngLat: { lng: number; lat: number };
  }) => {
    const hit = this.pickSceneAtPoint(event.point.x, event.point.y);
    if (hit.deviceId) {
      const node = this.deviceNodes.get(hit.deviceId);
      if (node) {
        this.state.onSelect(node.spec.parcelId);
        this.state.onSelectDevice?.(node.spec);
        return;
      }
    }
    if (hit.plotId) {
      this.state.onSelect(hit.plotId);
      return;
    }
    // Fallback geographic polygon check on ground plane
    const geoHit = this.state.parcels.find((p) =>
      containsPoint(p, event.lngLat.lng, event.lngLat.lat),
    );
    if (geoHit) {
      this.state.onSelect(geoHit.id);
    }
  };

  private pauseAutoOrbit = () => {
    this.userInteractingUntil = performance.now() + 8000;
  };

  private onContextLost = (event: Event) => {
    event.preventDefault();
    this.callbacks.contextLost();
    cancelAnimationFrame(this.animation);
  };

  private onVisibility = () => {
    cancelAnimationFrame(this.animation);
    if (!document.hidden && !this.disposed) {
      this.animation = requestAnimationFrame(this.animate);
    }
  };

  private updateUavPosition(time: number) {
    if (!this.uavRig || this.uavWaypoints.length < 2) return;
    if (this.reducedMotion || this.state.motionPaused) {
      // Snap cleanly along corridor by active flight index
      const flightIdx = Math.max(
        0,
        this.state.pack.flights.findIndex((f) => f.id === this.state.flight?.id),
      );
      const wpIdx = Math.min(this.uavWaypoints.length - 2, flightIdx * 2 + 1);
      const a = this.uavWaypoints[wpIdx];
      const b = this.uavWaypoints[wpIdx + 1];
      this.uavRig.position.lerpVectors(a, b, 0.45);
      return;
    }

    const totalSegs = this.uavWaypoints.length - 1;
    const cycle = ((time * 0.09) % 2);
    const pingPong = cycle <= 1 ? cycle : 2 - cycle;
    const scaled = pingPong * totalSegs;
    const seg = Math.min(totalSegs - 1, Math.floor(scaled));
    const frac = scaled - seg;
    this.uavRig.position.lerpVectors(
      this.uavWaypoints[seg],
      this.uavWaypoints[seg + 1],
      frac,
    );
    this.uavRig.position.z = UAV_ALTITUDE_Z + Math.sin(time * 2.2) * 1.2;
  }

  private animate = (now: number) => {
    if (this.disposed || document.hidden) return;
    this.animation = requestAnimationFrame(this.animate);
    if (now - this.lastFrame < 1000 / 30) return;
    const delta = this.lastFrame ? Math.min((now - this.lastFrame) / 1000, 0.1) : 0;
    this.lastFrame = now;

    const moving = !this.reducedMotion && !this.state.motionPaused;
    if (moving) this.ambientTime += delta;
    const time = this.ambientTime;

    this.turbines.forEach((turbine, index) => {
      turbine.rotation.z = time * (1.4 + index * 0.12);
    });
    this.uavRotors.forEach((rotor, idx) => {
      rotor.rotation.z = time * (idx % 2 === 0 ? 12 : -12);
    });
    this.updateUavPosition(time);

    if (
      moving &&
      this.state.tour === true &&
      this.state.tilted &&
      now > this.userInteractingUntil &&
      this.map
    ) {
      this.map.setBearing((this.map.getBearing() + delta * 4.5) % 360);
    }

    let needsLiftRepaint = false;
    for (const [id, feature] of this.features) {
      const active = id === this.state.selected || id === this.hoveredParcel;
      const targetZ = active ? 3.4 : 0;
      const nextZ = this.reducedMotion
        ? targetZ
        : THREE.MathUtils.lerp(feature.group.position.z, targetZ, 0.22);
      if (Math.abs(nextZ - feature.group.position.z) > 0.01) needsLiftRepaint = true;
      feature.group.position.z = nextZ;
      feature.edgeMaterial.opacity = active ? 1 : 0.52;
      feature.material.emissiveIntensity = active ? 0.65 : 0.25;
    }

    for (const node of this.deviceNodes.values()) {
      const lift = this.features.get(node.spec.parcelId)?.group.position.z ?? 0;
      node.anchor.position.z = parcelTop + 0.35 + lift;
    }

    this.chase.update(time);
    this.flyMaterials.forEach((material) => {
      material.uniforms.uTime.value = time;
    });
    this.ripples.forEach((ripple) => {
      const progress = (time * 0.52 + (ripple.userData.phase as number)) % 1;
      ripple.scale.setScalar(0.9 + progress * 2.4);
      ripple.material.opacity = 0.62 * (1 - progress);
    });

    if (moving || needsLiftRepaint) {
      this.map?.triggerRepaint();
    }
  };

  snapshot() {
    if (!this.map) throw new Error("Map unavailable");
    this.map.triggerRepaint();
    const mapCanvas = this.map.getCanvas();
    const canvas = document.createElement("canvas");
    canvas.width = mapCanvas.width;
    canvas.height = mapCanvas.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Snapshot canvas unavailable");
    ctx.fillStyle = "#040a0e";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(mapCanvas, 0, 0);

    const scale = canvas.width / Math.max(1, this.host.clientWidth);
    for (const [id, feature] of this.features) {
      const object = feature.group.children.find((child) => child instanceof CSS2DObject);
      if (!object) continue;
      const point = object.getWorldPosition(new THREE.Vector3()).project(this.camera);
      if (point.z < -1 || point.z > 1) continue;
      const x = ((point.x + 1) / 2) * canvas.width;
      const y = ((1 - point.y) / 2) * canvas.height;
      ctx.fillStyle = "#071b2bea";
      ctx.fillRect(x - 36 * scale, y - 20 * scale, 72 * scale, 40 * scale);
      ctx.strokeStyle =
        id === this.state.selected ? mapTheme.accent : mapTheme.accentSoft;
      ctx.strokeRect(x - 36 * scale, y - 20 * scale, 72 * scale, 40 * scale);
      ctx.fillStyle = mapTheme.labelText;
      ctx.font = `${11 * scale}px system-ui`;
      ctx.textAlign = "center";
      ctx.fillText(id, x, y - 4 * scale);
      ctx.fillText(feature.value.textContent ?? "", x, y + 11 * scale);
    }
    return canvas;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.imageryAbort.abort();
    cancelAnimationFrame(this.animation);
    this.observer?.disconnect();
    document.removeEventListener("visibilitychange", this.onVisibility);

    if (this.map) {
      this.map.getCanvas()?.removeEventListener("webglcontextlost", this.onContextLost);
      this.map.remove();
    }

    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    this.scene.traverse((object) => {
      if (object instanceof THREE.Mesh || object instanceof THREE.Line) {
        geometries.add(object.geometry);
        (Array.isArray(object.material) ? object.material : [object.material]).forEach((m) =>
          materials.add(m),
        );
      }
      if (object instanceof CSS2DObject) object.element.remove();
    });
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
    if (!materials.has(this.heatMaterial)) this.heatMaterial.dispose();
    this.heatTexture?.dispose();
    this.imageTexture?.dispose();
    this.renderer?.dispose();
    this.labels.domElement.remove();
    this.scene.clear();
  }
}

const dev = {
  label(spec: PlotDeviceSpec, isEn: boolean) {
    return `${spec.id} · ${isEn ? spec.nameEn : spec.nameZh} (${spec.modelCode})`;
  },
};
