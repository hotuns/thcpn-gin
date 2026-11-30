import area from "@turf/area";
import type { FeatureCollection, Polygon } from "geojson";

export type HabitatStratum = "canopy" | "atmosphere" | "soil";

/** Sky-Air-Ground integrated ecological sensing tier */
export type ObservationTier = "sky" | "air" | "ground";

/** Ground in-situ sensing equipment types in IES Watch hardware catalog */
export type PlotDeviceKind =
  | "weather_hub"
  | "dbh_sensor"
  | "sap_flow"
  | "soil_probe"
  | "phenocam"
  | "lora_node";

export type PlotMetricSpec = {
  id: string;
  nameZh: string;
  nameEn: string;
  unit: string;
  min: number;
  max: number;
  digits: number;
  stratum: HabitatStratum;
  sourceTier: ObservationTier;
  deviceKind?: PlotDeviceKind;
  sourceLabelZh: string;
  sourceLabelEn: string;
  accent: string;
};

export type PlotImageryGrid = {
  tiles: string;
  z: number;
  x: number;
  y: number;
  columns: number;
  rows: number;
  tileSize: number;
  minzoom: number;
  maxzoom: number;
};

export type PlotFlightSpec = {
  id: string;
  labelZh: string;
  labelEn: string;
  date: string;
  frame: number;
  altitudeM: number;
  gsdCm: number;
  previewUrl: string;
  /** Optional independent XYZ tile source for real multi-temporal UAV flights */
  grid?: PlotImageryGrid;
  /** Tone simulation used only when demonstrating swipe comparison on a single orthophoto */
  simulatedTone?: { saturation: number; brightness: number };
};

export type ParcelProperties = {
  id: string;
  nameZh: string;
  nameEn: string;
  habitatZh: string;
  habitatEn: string;
  stationId?: string;
};

export type PlotStationSpec = {
  id: string;
  parcelId: string;
  coordinate: [number, number];
};

export type PlotDeviceSpec = {
  id: string;
  parcelId: string;
  kind: PlotDeviceKind;
  modelCode: string;
  nameZh: string;
  nameEn: string;
  coordinate: [number, number];
  status: "online" | "standby";
  batteryPct: number;
  intervalMin: number;
  metricIds: string[];
};

export type SatellitePassSpec = {
  platformZh: string;
  platformEn: string;
  resolutionM: number;
  revisitDays: number;
  gridStepM: number;
};

export type DigitalPlotPack = {
  id: string;
  nameZh: string;
  nameEn: string;
  ecosystemZh: string;
  ecosystemEn: string;
  isDemo: boolean;
  disclaimerZh: string;
  disclaimerEn: string;
  sourceCreditZh: string;
  sourceCreditEn: string;
  sourceUrl?: string;
  bounds: readonly [number, number, number, number];
  satellite: SatellitePassSpec;
  baseImagery: {
    previewUrl: string;
    grid?: PlotImageryGrid;
  };
  parcelsGeoJson: FeatureCollection<Polygon, ParcelProperties>;
  stations: PlotStationSpec[];
  devices: PlotDeviceSpec[];
  metrics: PlotMetricSpec[];
  timeline: {
    startIso: string;
    lastFrame: number;
  };
  flights: PlotFlightSpec[];
  /** Optional real hourly series keyed by `${parcelId}:${metricId}` */
  series?: Record<string, number[]>;
  readValue: (parcelIndex: number, frame: number, metricId: string) => number;
};

export type ResolvedParcel = {
  id: string;
  index: number;
  nameZh: string;
  nameEn: string;
  habitatZh: string;
  habitatEn: string;
  area: number;
  station: boolean;
  stationId?: string;
  deviceCount: number;
  center: [number, number];
  coordinates: [number, number][];
};

export function tileLongitude(x: number, z: number) {
  return (x / 2 ** z) * 360 - 180;
}

export function tileLatitude(y: number, z: number) {
  return (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;
}

export function gridBounds(grid: PlotImageryGrid): readonly [number, number, number, number] {
  return [
    tileLongitude(grid.x, grid.z),
    tileLatitude(grid.y + grid.rows, grid.z),
    tileLongitude(grid.x + grid.columns, grid.z),
    tileLatitude(grid.y, grid.z),
  ] as const;
}

function normalizedToCoord(
  bounds: readonly [number, number, number, number],
  nx: number,
  ny: number,
): [number, number] {
  return [
    bounds[0] + (nx / 100) * (bounds[2] - bounds[0]),
    bounds[3] - (ny / 100) * (bounds[3] - bounds[1]),
  ];
}

export function resolvePackParcels(pack: DigitalPlotPack): ResolvedParcel[] {
  return pack.parcelsGeoJson.features.map((feature, index) => {
    const rawRing = feature.geometry.coordinates[0] ?? [];
    const closed =
      rawRing.length > 0 &&
      (rawRing[0][0] !== rawRing[rawRing.length - 1][0] ||
        rawRing[0][1] !== rawRing[rawRing.length - 1][1])
        ? [...rawRing, rawRing[0]]
        : rawRing;
    const coordinates = closed.map(([lng, lat]) => [lng, lat] as [number, number]);
    const vertices = coordinates.slice(0, -1);
    const center: [number, number] = vertices.length
      ? [
          vertices.reduce((sum, p) => sum + p[0], 0) / vertices.length,
          vertices.reduce((sum, p) => sum + p[1], 0) / vertices.length,
        ]
      : [(pack.bounds[0] + pack.bounds[2]) / 2, (pack.bounds[1] + pack.bounds[3]) / 2];
    const stationSpec = pack.stations.find((s) => s.parcelId === feature.properties.id);
    const parcelDevices = pack.devices.filter((d) => d.parcelId === feature.properties.id);
    return {
      id: feature.properties.id,
      index,
      nameZh: feature.properties.nameZh,
      nameEn: feature.properties.nameEn,
      habitatZh: feature.properties.habitatZh,
      habitatEn: feature.properties.habitatEn,
      area: area({ type: "Polygon", coordinates: [coordinates] }) / 10000,
      station: Boolean(stationSpec) || parcelDevices.length > 0,
      stationId: stationSpec?.id ?? feature.properties.stationId,
      deviceCount: parcelDevices.length,
      center,
      coordinates,
    };
  });
}

// ============================================================================
// Built-in Pack 1: Sky-Air-Ground Arid Shrubland Sample Pack
// Combines Tianditu macro satellite + 2cm UAV orthophoto + per-subplot ground
// sensor suites (DBH dendrometer, thermal sap flow, multi-depth soil probe,
// PhenoCam, LoRa telemetry nodes, and central micro-meteorological hub).
// ============================================================================

const DEMO_UAV_GRID: PlotImageryGrid = {
  tiles: "https://tiles-map.oss-cn-beijing.aliyuncs.com/%E9%9D%92%E6%B5%B7/%E7%BA%A2%E6%9F%B3%E6%9E%97/{z}/{x}/{y}.png",
  z: 18,
  x: 199854,
  y: 101083,
  columns: 5,
  rows: 4,
  tileSize: 256,
  minzoom: 12,
  maxzoom: 22,
};

const DEMO_BOUNDS = gridBounds(DEMO_UAV_GRID);

type DemoParcelEquipPreset = {
  id: string;
  nameZh: string;
  nameEn: string;
  habitatZh: string;
  habitatEn: string;
  ringPct: [number, number][];
  equipKinds: PlotDeviceKind[];
};

const DEMO_PARCEL_SPECS: DemoParcelEquipPreset[] = [
  {
    id: "P01",
    nameZh: "灌丛核心密生样方",
    nameEn: "Dense Shrub Core",
    habitatZh: "高盖度优势灌丛核心带",
    habitatEn: "High-cover canopy core",
    ringPct: [[23, 19], [38, 14], [45, 22], [43, 34], [31, 38], [19, 30]],
    equipKinds: ["dbh_sensor", "sap_flow", "soil_probe", "phenocam", "lora_node"],
  },
  {
    id: "P02",
    nameZh: "灌丛疏生观测样方",
    nameEn: "Sparse Shrub Plot",
    habitatZh: "中盖度斑块灌丛生境",
    habitatEn: "Patchy shrubland",
    ringPct: [[45, 22], [61, 20], [72, 29], [65, 39], [54, 38], [43, 34]],
    equipKinds: ["dbh_sensor", "sap_flow", "soil_probe", "lora_node"],
  },
  {
    id: "P03",
    nameZh: "灌草交错中心样方",
    nameEn: "Central Ecotone Hub",
    habitatZh: "群落演替过渡带 · 样地主站",
    habitatEn: "Succession ecotone · Central hub",
    ringPct: [[43, 34], [54, 38], [65, 39], [63, 51], [50, 56], [39, 48], [31, 38]],
    equipKinds: ["weather_hub", "dbh_sensor", "sap_flow", "soil_probe"],
  },
  {
    id: "P04",
    nameZh: "风沙固定监测样方",
    nameEn: "Sand-Fixation Plot",
    habitatZh: "半固定沙丘固沙灌丛",
    habitatEn: "Semi-fixed dune shrub",
    ringPct: [[72, 29], [82, 37], [84, 49], [76, 56], [63, 51], [65, 39]],
    equipKinds: ["dbh_sensor", "sap_flow", "soil_probe", "lora_node"],
  },
  {
    id: "P05",
    nameZh: "林缘水分梯度样方",
    nameEn: "Edge Moisture Plot",
    habitatZh: "灌丛边缘水分敏感带",
    habitatEn: "Moisture-sensitive edge",
    ringPct: [[19, 30], [31, 38], [39, 48], [33, 60], [19, 54], [14, 43]],
    equipKinds: ["dbh_sensor", "sap_flow", "soil_probe", "lora_node"],
  },
  {
    id: "P06",
    nameZh: "植被封育恢复样方",
    nameEn: "Enclosure Restoration",
    habitatZh: "人工封育自然恢复区",
    habitatEn: "Natural restoration zone",
    ringPct: [[19, 54], [33, 60], [36, 72], [28, 79], [17, 68]],
    equipKinds: ["dbh_sensor", "sap_flow", "soil_probe", "phenocam", "lora_node"],
  },
  {
    id: "P07",
    nameZh: "地表结皮演化样方",
    nameEn: "Biocrust Evolution",
    habitatZh: "生物土壤结皮与幼株区",
    habitatEn: "Biological soil crust",
    ringPct: [[39, 48], [50, 56], [63, 51], [66, 68], [52, 79], [36, 72], [33, 60]],
    equipKinds: ["dbh_sensor", "soil_probe", "lora_node"],
  },
  {
    id: "P08",
    nameZh: "裸地本底对照样方",
    nameEn: "Bare Ground Control",
    habitatZh: "无木本植被空白对照",
    habitatEn: "Unvegetated bare control",
    ringPct: [[63, 51], [76, 56], [80, 72], [67, 86], [52, 79], [66, 68]],
    equipKinds: ["soil_probe", "lora_node"],
  },
];

const DEVICE_CATALOG: Record<
  PlotDeviceKind,
  {
    prefix: string;
    modelCode: string;
    nameZh: string;
    nameEn: string;
    intervalMin: number;
    metricIds: string[];
    offset: [number, number];
  }
> = {
  weather_hub: {
    prefix: "GW",
    modelCode: "IES-MetHub-G1",
    nameZh: "微气象组网网关主站",
    nameEn: "Micro-Met Gateway Hub",
    intervalMin: 5,
    metricIds: ["temperature", "rainfall"],
    offset: [-0.022, 0.026],
  },
  dbh_sensor: {
    prefix: "DBH",
    modelCode: "IES-DBH-Band",
    nameZh: "树木胸径微变化仪",
    nameEn: "DBH Dendrometer",
    intervalMin: 15,
    metricIds: ["dbhGrowth"],
    offset: [0.026, 0.022],
  },
  sap_flow: {
    prefix: "SF",
    modelCode: "IES-SapFlow-TDP",
    nameZh: "树干液流监测仪",
    nameEn: "Thermal Sap Flow",
    intervalMin: 15,
    metricIds: ["sapFlow"],
    offset: [0.032, 0.016],
  },
  soil_probe: {
    prefix: "SOIL",
    modelCode: "IES-Soil-3L",
    nameZh: "三层土壤温湿度探针",
    nameEn: "3-Depth Soil Probe",
    intervalMin: 10,
    metricIds: ["moisture", "soilTemp"],
    offset: [0.018, -0.028],
  },
  phenocam: {
    prefix: "CAM",
    modelCode: "IES-PhenoCam-P2",
    nameZh: "林冠物候监测相机",
    nameEn: "Canopy PhenoCam",
    intervalMin: 60,
    metricIds: ["canopyCover"],
    offset: [-0.03, -0.02],
  },
  lora_node: {
    prefix: "NODE",
    modelCode: "IES-LoRa-N1",
    nameZh: "样方无线采集终端",
    nameEn: "LoRa Telemetry Node",
    intervalMin: 10,
    metricIds: ["moisture", "soilTemp"],
    offset: [-0.024, 0.024],
  },
};

const demoFeatures = DEMO_PARCEL_SPECS.map((spec, idx) => {
  const closed = [...spec.ringPct, spec.ringPct[0]].map(([nx, ny]) =>
    normalizedToCoord(DEMO_BOUNDS, nx, ny),
  );
  const stationId = `N${String(idx + 1).padStart(2, "0")}`;
  return {
    type: "Feature" as const,
    properties: {
      id: spec.id,
      nameZh: spec.nameZh,
      nameEn: spec.nameEn,
      habitatZh: spec.habitatZh,
      habitatEn: spec.habitatEn,
      stationId,
    },
    geometry: {
      type: "Polygon" as const,
      coordinates: [closed],
    },
  };
});

const spanLng = DEMO_BOUNDS[2] - DEMO_BOUNDS[0];
const spanLat = DEMO_BOUNDS[3] - DEMO_BOUNDS[1];

const demoDevices: PlotDeviceSpec[] = [];
const demoStations: PlotStationSpec[] = [];

demoFeatures.forEach((feature, parcelIdx) => {
  const spec = DEMO_PARCEL_SPECS[parcelIdx];
  const verts = feature.geometry.coordinates[0].slice(0, -1);
  const cx = verts.reduce((s, p) => s + p[0], 0) / verts.length;
  const cy = verts.reduce((s, p) => s + p[1], 0) / verts.length;
  const num = String(parcelIdx + 1).padStart(2, "0");

  // Primary telemetry node coordinate per subplot (weather_hub on P03, lora_node on others)
  const primaryKind = spec.equipKinds.includes("weather_hub") ? "weather_hub" : "lora_node";
  const primaryOffset = DEVICE_CATALOG[primaryKind].offset;
  demoStations.push({
    id: feature.properties.stationId!,
    parcelId: spec.id,
    coordinate: [cx + spanLng * primaryOffset[0], cy + spanLat * primaryOffset[1]],
  });

  spec.equipKinds.forEach((kind, kIdx) => {
    const meta = DEVICE_CATALOG[kind];
    demoDevices.push({
      id: `${meta.prefix}-${num}`,
      parcelId: spec.id,
      kind,
      modelCode: meta.modelCode,
      nameZh: meta.nameZh,
      nameEn: meta.nameEn,
      coordinate: [
        cx + spanLng * meta.offset[0],
        cy + spanLat * meta.offset[1],
      ],
      status: "online",
      batteryPct: Math.min(99, 86 + ((parcelIdx * 5 + kIdx * 3) % 14)),
      intervalMin: meta.intervalMin,
      metricIds: meta.metricIds,
    });
  });
});

// Ecological gradient weights per subplot P01..P08 (P01 dense shrub -> P08 bare control)
const BIOMASS_WEIGHT = [1.0, 0.72, 0.84, 0.56, 0.66, 0.79, 0.38, 0.0];
const MOISTURE_BASE = [29.4, 23.2, 26.8, 18.6, 25.5, 27.1, 21.0, 14.2];

export const desertShrubDemoPack: DigitalPlotPack = {
  id: "desert-shrub-demo",
  nameZh: "荒漠灌丛数字样地",
  nameEn: "Arid Shrubland Digital Plot",
  ecosystemZh: "天空地一体化原位观测 · 示例数据包",
  ecosystemEn: "Sky-Air-Ground Integrated Plot · Sample Pack",
  isDemo: true,
  disclaimerZh:
    "当前加载为天空地协同示例数据包：外围广域底图接入天地图卫星影像，核心靶区镶嵌示例无人机 2cm 正射切片；样方边界、每样方原位设备（胸径仪/树干液流计/多层土壤探针/微气象站）及时序读数为演示模拟数据，后期可直接替换为实测样地数据包。",
  disclaimerEn:
    "Sky-Air-Ground sample pack: Tianditu macro satellite basemap inlaid with sample 2cm UAV orthophoto tiles, paired with simulated subplot boundaries and in-situ ground sensor suites (DBH, sap flow, multi-depth soil probes, and micro-met hub).",
  sourceCreditZh: "天地图卫星底图 + 示例无人机正射切片 + 原位传感模拟序列",
  sourceCreditEn: "Tianditu Satellite + Sample UAV Mosaic + Simulated In-Situ Sensors",
  sourceUrl: "https://tiles-map.oss-cn-beijing.aliyuncs.com/datalist.json",
  bounds: DEMO_BOUNDS,
  satellite: {
    platformZh: "天地图广域卫星 + 10m 多光谱遥感格网",
    platformEn: "Tianditu Satellite + 10m Multispectral Grid",
    resolutionM: 10,
    revisitDays: 5,
    gridStepM: 30,
  },
  baseImagery: {
    previewUrl: "/digital-plot/hongliulin-preview.jpg",
    grid: DEMO_UAV_GRID,
  },
  parcelsGeoJson: {
    type: "FeatureCollection",
    features: demoFeatures,
  },
  stations: demoStations,
  devices: demoDevices,
  metrics: [
    {
      id: "dbhGrowth",
      nameZh: "树木胸径微增量",
      nameEn: "DBH Micro-Growth",
      unit: "mm",
      min: 0,
      max: 2.6,
      digits: 2,
      stratum: "canopy",
      sourceTier: "ground",
      deviceKind: "dbh_sensor",
      sourceLabelZh: "胸径生长仪",
      sourceLabelEn: "DBH Sensor",
      accent: "#34d399",
    },
    {
      id: "sapFlow",
      nameZh: "树干液流速率",
      nameEn: "Sap Flow Rate",
      unit: "g/h",
      min: 0,
      max: 165,
      digits: 1,
      stratum: "canopy",
      sourceTier: "ground",
      deviceKind: "sap_flow",
      sourceLabelZh: "树干液流计",
      sourceLabelEn: "Sap Flow",
      accent: "#2dd4bf",
    },
    {
      id: "canopyCover",
      nameZh: "航测冠层盖度",
      nameEn: "UAV Canopy Cover",
      unit: "%",
      min: 4,
      max: 86,
      digits: 1,
      stratum: "canopy",
      sourceTier: "air",
      deviceKind: "phenocam",
      sourceLabelZh: "无人机 2cm",
      sourceLabelEn: "UAV 2cm",
      accent: "#4ade80",
    },
    {
      id: "ndvi",
      nameZh: "遥感植被指数 NDVI",
      nameEn: "Satellite NDVI",
      unit: "",
      min: 0.16,
      max: 0.84,
      digits: 2,
      stratum: "canopy",
      sourceTier: "sky",
      sourceLabelZh: "卫星遥感 10m",
      sourceLabelEn: "Sat 10m",
      accent: "#a3e635",
    },
    {
      id: "temperature",
      nameZh: "近地空气温度",
      nameEn: "Air Temp",
      unit: "°C",
      min: 11,
      max: 30,
      digits: 1,
      stratum: "atmosphere",
      sourceTier: "ground",
      deviceKind: "weather_hub",
      sourceLabelZh: "微气象主站",
      sourceLabelEn: "Met Hub",
      accent: "#fbbf24",
    },
    {
      id: "rainfall",
      nameZh: "日累计降雨量",
      nameEn: "Daily Rainfall",
      unit: "mm",
      min: 0,
      max: 24,
      digits: 1,
      stratum: "atmosphere",
      sourceTier: "ground",
      deviceKind: "weather_hub",
      sourceLabelZh: "微气象主站",
      sourceLabelEn: "Met Hub",
      accent: "#38bdf8",
    },
    {
      id: "moisture",
      nameZh: "根系土壤含水量",
      nameEn: "Soil Moisture",
      unit: "%",
      min: 12,
      max: 36,
      digits: 1,
      stratum: "soil",
      sourceTier: "ground",
      deviceKind: "soil_probe",
      sourceLabelZh: "多层土壤探针",
      sourceLabelEn: "Soil Probe",
      accent: "#22d3ee",
    },
    {
      id: "soilTemp",
      nameZh: "浅层土壤温度",
      nameEn: "Soil Temp (20cm)",
      unit: "°C",
      min: 10,
      max: 25,
      digits: 1,
      stratum: "soil",
      sourceTier: "ground",
      deviceKind: "soil_probe",
      sourceLabelZh: "多层土壤探针",
      sourceLabelEn: "Soil Probe",
      accent: "#fb923c",
    },
  ],
  timeline: {
    startIso: "2026-10-02T00:00:00+08:00",
    lastFrame: 6 * 24 + 14,
  },
  flights: [
    {
      id: "flight-1",
      labelZh: "一期航测（季初模拟）",
      labelEn: "Flight 01 (Early)",
      date: "2026-10-02",
      frame: 10,
      altitudeM: 110,
      gsdCm: 2.0,
      previewUrl: "/digital-plot/hongliulin-preview.jpg",
      simulatedTone: { saturation: -0.35, brightness: 0.76 },
    },
    {
      id: "flight-2",
      labelZh: "二期航测（雨后模拟）",
      labelEn: "Flight 02 (Post-Rain)",
      date: "2026-10-03",
      frame: 34,
      altitudeM: 115,
      gsdCm: 2.0,
      previewUrl: "/digital-plot/hongliulin-preview.jpg",
      simulatedTone: { saturation: -0.12, brightness: 0.86 },
    },
    {
      id: "flight-3",
      labelZh: "三期航测（盛期原彩）",
      labelEn: "Flight 03 (Peak)",
      date: "2026-10-06",
      frame: 106,
      altitudeM: 115,
      gsdCm: 1.8,
      previewUrl: "/digital-plot/hongliulin-preview.jpg",
      simulatedTone: { saturation: 0.12, brightness: 1.0 },
    },
  ],
  readValue(index: number, frame: number, metricId: string) {
    const hour = frame % 24;
    const biomass = BIOMASS_WEIGHT[index] ?? 0.5;
    const soilBase = MOISTURE_BASE[index] ?? 22;
    const sunCurve = Math.max(0, Math.sin(((hour - 6.5) / 13) * Math.PI));
    const diurnalTemp = Math.sin(((hour - 8.5) / 24) * Math.PI * 2);
    const rainPulse = Math.exp(-Math.pow((frame - 32) / 18, 2));
    const wave = Math.sin(frame / 21 + index * 0.75);

    // P07 has juvenile shrubs (no TDP sap flow installed); P08 is bare control (no woody stems)
    const hasSapFlow = index <= 5;

    const map: Record<string, number> = {
      dbhGrowth:
        biomass <= 0
          ? 0
          : Math.max(
              0.04,
              biomass * (0.42 + (frame / 158) * 1.65 + rainPulse * 0.28 - sunCurve * 0.11),
            ),
      sapFlow: !hasSapFlow
        ? 0
        : Math.max(
            2.4 * biomass,
            biomass * (14 + sunCurve * 138 * (0.85 + rainPulse * 0.2) + wave * 6),
          ),
      canopyCover: Math.max(5.2, 6.5 + biomass * 73.5 + (frame / 158) * 2.4 * biomass),
      ndvi: Math.min(0.84, 0.19 + biomass * 0.58 + (frame / 158) * 0.04 + wave * 0.012),
      temperature: 19.6 + diurnalTemp * 5.4 - biomass * 1.4 + wave * 0.6,
      rainfall: Math.max(0, rainPulse * 19.5 + Math.max(0, wave) * 2.1 - index * 0.08),
      moisture: Math.min(35.8, soilBase + rainPulse * 5.6 + (frame / 140) * 1.4 + wave * 0.9),
      soilTemp: 16.8 + Math.sin(((hour - 11) / 24) * Math.PI * 2) * 3.1 - biomass * 1.2,
    };
    const spec = this.metrics.find((m) => m.id === metricId);
    const raw = map[metricId] ?? 0;
    return Number(raw.toFixed(spec?.digits ?? 1));
  },
};

export const digitalPlotPacks: readonly DigitalPlotPack[] = [desertShrubDemoPack];

export function getDigitalPlotPack(packId?: string): DigitalPlotPack {
  return digitalPlotPacks.find((p) => p.id === packId) ?? digitalPlotPacks[0];
}
