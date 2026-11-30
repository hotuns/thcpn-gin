import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  Activity,
  ArrowLeft,
  BatteryCharging,
  Camera,
  CloudRain,
  Compass,
  Cpu,
  Crosshair,
  Download,
  Droplets,
  Info,
  Layers3,
  Leaf,
  Maximize2,
  Minimize2,
  Mountain,
  Map as MapIcon,
  Orbit,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Play,
  Plane,
  Radio,
  RadioTower,
  RotateCcw,
  Satellite,
  SkipBack,
  SlidersHorizontal,
  StepBack,
  StepForward,
  Thermometer,
  Trees,
} from "lucide-react";
import { Slider as SliderPrimitive } from "radix-ui";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useLocale } from "@thcpn/i18n";
import { usePlatformReturn } from "../../app/platform-navigation";
import { useObservatoryMotion } from "../../shared/observatory/observatory-motion";
import { useSceneReveal } from "../../shared/hooks/use-scene-reveal";
import { SlidingTabs } from "../atlas/atlas-sliding-tabs";
import { AnimatedNumber } from "../atlas/eco-animated-number";
import {
  digitalPlotPacks,
  getDigitalPlotPack,
  type HabitatStratum,
  type ObservationTier,
  type PlotDeviceKind,
  type PlotDeviceSpec,
  type PlotMetricSpec,
} from "./digital-plot-pack";
import {
  advanceFrame,
  flightAt,
  frameDate,
  inputDate,
  metricColor,
  packMeanReading,
  packReading,
} from "./digital-plot-model";
import {
  applyParcelOverrides,
  parseParcelOverrides,
  parcelStorageKeyForPack,
  type ParcelOverrides,
} from "./parcel-model";
import type { DigitalPlotMapHandle } from "./digital-plot-map";
import "../atlas/eco-palette.css";
import "./digital-plot.css";

const DigitalPlotMap = lazy(() =>
  import("./digital-plot-map").then((m) => ({ default: m.DigitalPlotMap })),
);
const DigitalPlotWorkbench = lazy(() =>
  import("./digital-plot-workbench").then((m) => ({ default: m.DigitalPlotWorkbench })),
);

type StageMode = "3d" | "compare" | "survey";
type MobileTab = "stage" | "parcels" | "profile" | "timeline";

function MetricIcon({
  id,
  stratum,
  size = 15,
}: {
  id: string;
  stratum: HabitatStratum;
  size?: number;
}) {
  if (id === "dbhGrowth") return <Trees size={size} aria-hidden="true" />;
  if (id === "sapFlow") return <Activity size={size} aria-hidden="true" />;
  if (id === "ndvi") return <Satellite size={size} aria-hidden="true" />;
  if (id === "canopyCover") return <Plane size={size} aria-hidden="true" />;
  if (id === "moisture") return <Droplets size={size} aria-hidden="true" />;
  if (id === "temperature" || id === "soilTemp") return <Thermometer size={size} aria-hidden="true" />;
  if (id === "rainfall") return <CloudRain size={size} aria-hidden="true" />;
  if (stratum === "soil") return <Droplets size={size} aria-hidden="true" />;
  return <Leaf size={size} aria-hidden="true" />;
}

function DeviceKindIcon({ kind, size = 14 }: { kind: PlotDeviceKind; size?: number }) {
  switch (kind) {
    case "weather_hub":
      return <RadioTower size={size} aria-hidden="true" />;
    case "dbh_sensor":
      return <Trees size={size} aria-hidden="true" />;
    case "sap_flow":
      return <Activity size={size} aria-hidden="true" />;
    case "soil_probe":
      return <Droplets size={size} aria-hidden="true" />;
    case "phenocam":
      return <Camera size={size} aria-hidden="true" />;
    case "lora_node":
      return <Radio size={size} aria-hidden="true" />;
  }
}

export function DigitalPlotPage() {
  const { back } = usePlatformReturn();
  const { locale, t } = useLocale();
  const isEn = locale.startsWith("en");
  const d = (key: string) => t(`digitalPlot.${key}`);
  const motion = useObservatoryMotion();
  const revealed = useSceneReveal();

  const [packId, setPackId] = useState(() => digitalPlotPacks[0].id);
  const pack = useMemo(() => getDigitalPlotPack(packId), [packId]);
  const storageKey = parcelStorageKeyForPack(pack.id);

  const [overrides, setOverrides] = useState<ParcelOverrides>(() =>
    parseParcelOverrides(localStorage.getItem(storageKey), pack),
  );
  useEffect(() => {
    setOverrides(parseParcelOverrides(localStorage.getItem(storageKey), pack));
  }, [storageKey, pack]);

  const parcels = useMemo(() => applyParcelOverrides(pack, overrides), [pack, overrides]);

  const [stageMode, setStageMode] = useState<StageMode>("3d");
  const [hudCollapsed, setHudCollapsed] = useState(false);
  const [mobileTab, setMobileTab] = useState<MobileTab>("stage");
  const [fxOpen, setFxOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);

  const [activeTier, setActiveTier] = useState<ObservationTier>("air");
  const [tierSeq, setTierSeq] = useState(0);
  const [selected, setSelected] = useState(() => parcels[2]?.id ?? parcels[0]?.id ?? "P01");
  const [focusedDeviceId, setFocusedDeviceId] = useState<string>("");
  const [metric, setMetric] = useState(() => pack.metrics[0]?.id ?? "dbhGrowth");
  const [heatmap, setHeatmap] = useState(true);
  const [tilted, setTilted] = useState(true);
  const [frame, setFrame] = useState(() => pack.timeline.lastFrame);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [flightId, setFlightId] = useState("auto");
  const [opacity, setOpacity] = useState(42);
  const [reset, setReset] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [screenError, setScreenError] = useState(false);

  const [layers, setLayers] = useState({
    satelliteGrid: true,
    aerial: true,
    uavCorridor: true,
    heat: true,
    boundaries: true,
    stations: true,
    models: true,
    columns: false,
    links: true,
    tour: false,
  });

  const mapRef = useRef<DigitalPlotMapHandle>(null);
  const fxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!fxOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (fxRef.current && !fxRef.current.contains(e.target as Node)) {
        setFxOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [fxOpen]);

  useEffect(() => {
    if (!playing || stageMode !== "3d") return;
    const timer = window.setInterval(
      () => setFrame((f) => advanceFrame(pack, f)),
      1000 / speed,
    );
    return () => window.clearInterval(timer);
  }, [playing, speed, stageMode, pack]);

  useEffect(() => {
    if (frame >= pack.timeline.lastFrame) setPlaying(false);
  }, [frame, pack.timeline.lastFrame]);

  useEffect(() => {
    document.body.classList.add("atlas-route", "digital-plot-route");
    const onFs = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFs);
    return () => {
      document.removeEventListener("fullscreenchange", onFs);
      document.body.classList.remove("atlas-route", "digital-plot-route");
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => undefined);
      }
    };
  }, []);

  const focusedParcel = parcels.find((p) => p.id === selected) ?? parcels[0];
  const subplotDevices = useMemo(
    () =>
      focusedParcel
        ? pack.devices.filter((dev) => dev.parcelId === focusedParcel.id)
        : [],
    [pack.devices, focusedParcel],
  );

  const activeSpec: PlotMetricSpec =
    pack.metrics.find((m) => m.id === metric) ?? pack.metrics[0];
  const activeFlight =
    flightId === "auto"
      ? flightAt(pack, frame)
      : pack.flights.find((f) => f.id === flightId) ?? pack.flights[0];

  const totalArea = useMemo(
    () => parcels.reduce((sum, p) => sum + p.area, 0),
    [parcels],
  );

  // Ranked subplots by current metric value (descending) for Spatial Gradient Leaderboard
  const rankedParcels = useMemo(
    () =>
      [...parcels].sort(
        (a, b) =>
          packReading(pack, b, frame, activeSpec.id) -
          packReading(pack, a, frame, activeSpec.id),
      ),
    [parcels, pack, frame, activeSpec.id],
  );

  const dualChartData = useMemo(() => {
    if (!focusedParcel) return [];
    const windowLen = Math.min(frame, 6 * 24) + 1;
    const startFrame = Math.max(0, frame - 6 * 24);
    return Array.from({ length: windowLen }, (_, idx) => {
      const f = startFrame + idx;
      return {
        time: frameDate(pack, f).getTime(),
        subplot: packReading(pack, focusedParcel, f, activeSpec.id),
        mean: packMeanReading(pack, parcels, f, activeSpec.id),
      };
    });
  }, [pack, focusedParcel, parcels, frame, activeSpec.id]);

  const dayAnchors = useMemo(() => {
    const days = Math.floor(pack.timeline.lastFrame / 24) + 1;
    return Array.from({ length: days }, (_, idx) => {
      const f = Math.min(pack.timeline.lastFrame, idx * 24);
      const dt = frameDate(pack, f);
      return {
        dayIndex: idx,
        frame: f,
        label: `${String(dt.getMonth() + 1).padStart(2, "0")}/${String(dt.getDate()).padStart(2, "0")}`,
      };
    });
  }, [pack]);

  const switchTier = (tier: ObservationTier) => {
    setFocusedDeviceId("");
    setActiveTier(tier);
    setTierSeq((n) => n + 1);
    if (tier === "sky") {
      setLayers((prev) => ({ ...prev, satelliteGrid: true }));
    } else if (tier === "air") {
      setLayers((prev) => ({ ...prev, aerial: true, uavCorridor: true }));
    } else if (tier === "ground") {
      setLayers((prev) => ({ ...prev, stations: true, models: true }));
    }
  };

  const handleSelectParcel = (id: string) => {
    setSelected(id);
    setFocusedDeviceId("");
    if (mobileTab === "parcels") setMobileTab("profile");
  };

  const handleSelectDevice = (dev: PlotDeviceSpec) => {
    if (focusedDeviceId === dev.id) {
      setFocusedDeviceId("");
      return;
    }
    setSelected(dev.parcelId);
    setFocusedDeviceId(dev.id);
    setActiveTier("ground");
    if (dev.metricIds[0]) {
      setMetric(dev.metricIds[0]);
    }
  };

  const jump = (targetFrame: number) => {
    setPlaying(false);
    setFrame(Math.max(0, Math.min(pack.timeline.lastFrame, targetFrame)));
  };

  const toggleFullscreen = async () => {
    setScreenError(false);
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      setScreenError(true);
    }
  };

  const persistOverrides = (next: ParcelOverrides) => {
    localStorage.setItem(storageKey, JSON.stringify(next));
    setOverrides(next);
  };

  const formatChartTime = (ts: number, detailed = false) =>
    new Date(ts).toLocaleString(locale, {
      timeZone: "Asia/Shanghai",
      month: "2-digit",
      day: "2-digit",
      ...(detailed ? { hour: "2-digit", minute: "2-digit", hour12: false } : {}),
    });

  const allStrataGroups: Array<{ key: HabitatStratum; title: string; items: PlotMetricSpec[] }> = [
    {
      key: "canopy",
      title: d("stratumCanopy"),
      items: pack.metrics.filter((m) => m.stratum === "canopy"),
    },
    {
      key: "atmosphere",
      title: d("stratumAtmosphere"),
      items: pack.metrics.filter((m) => m.stratum === "atmosphere"),
    },
    {
      key: "soil",
      title: d("stratumSoil"),
      items: pack.metrics.filter((m) => m.stratum === "soil"),
    },
  ];
  const strataGroups = allStrataGroups.filter((g) => g.items.length > 0);

  const isShown = revealed || !motion.enabled;

  return (
    <div
      className={`eco-screen dp-screen${hudCollapsed ? " dp-hud-collapsed" : ""}`}
      data-stage-mode={stageMode}
      data-tier={activeTier}
      data-mobile-tab={mobileTab}
      data-observatory-motion={motion.enabled ? "running" : "paused"}
    >
      {/* Full-Bleed Central Stage: Tianditu Satellite + UAV Mosaic + Three.js 3D */}
      <div className="dp-stage-layer">
        {stageMode === "3d" ? (
          <Suspense fallback={<div className="dp-stage-overlay" role="status">{d("loading")}</div>}>
            <DigitalPlotMap
              ref={mapRef}
              pack={pack}
              parcels={parcels}
              selected={selected}
              focusedDeviceId={focusedDeviceId || undefined}
              activeTier={activeTier}
              tierSeq={tierSeq}
              frame={frame}
              metric={activeSpec.id}
              heatmap={heatmap}
              tilted={tilted}
              hudCollapsed={hudCollapsed}
              satelliteGrid={layers.satelliteGrid}
              uavCorridor={layers.uavCorridor}
              boundaries={layers.boundaries}
              stations={layers.stations}
              heat={layers.heat}
              aerial={layers.aerial}
              models={layers.models}
              columns={layers.columns}
              links={layers.links}
              tour={layers.tour}
              opacity={opacity}
              flight={activeFlight}
              reset={reset}
              motionPaused={!motion.enabled}
              onSelect={handleSelectParcel}
              onSelectDevice={handleSelectDevice}
            />
          </Suspense>
        ) : (
          <Suspense fallback={<div className="dp-stage-overlay" role="status">{d("loading")}</div>}>
            <DigitalPlotWorkbench
              mode={stageMode}
              pack={pack}
              parcels={parcels}
              selected={selected}
              onSelectParcel={handleSelectParcel}
              hasOverrides={Object.keys(overrides).length > 0}
              onSaveParcel={(id, ring) => persistOverrides({ ...overrides, [id]: ring })}
              onBatchImportParcels={(imported) =>
                persistOverrides({ ...overrides, ...imported })
              }
              onResetOverrides={() => {
                localStorage.removeItem(storageKey);
                setOverrides({});
              }}
            />
          </Suspense>
        )}
      </div>

      <div className="dp-vignette" aria-hidden="true" />

      {/* Top Floating Command Capsule */}
      <header className={`dp-masthead${isShown ? " is-revealed" : ""}`}>
        <div className="dp-masthead-left">
          <button
            type="button"
            className="obs-icon-btn"
            onClick={back}
            aria-label={d("back")}
            title={d("back")}
          >
            <ArrowLeft size={17} />
          </button>
          <div className="obs-live-badge" aria-hidden="true">
            <span className="obs-live-dot" />
          </div>
          <div className="dp-heading">
            <div className="dp-heading-row">
              {digitalPlotPacks.length > 1 ? (
                <select
                  className="dp-pack-select"
                  aria-label="切换数字样地数据包"
                  value={pack.id}
                  onChange={(e) => setPackId(e.target.value)}
                >
                  {digitalPlotPacks.map((p) => (
                    <option key={p.id} value={p.id}>
                      {isEn ? p.nameEn : p.nameZh}
                    </option>
                  ))}
                </select>
              ) : (
                <h1>{isEn ? pack.nameEn : pack.nameZh}</h1>
              )}
              <span className={`dp-pack-badge${pack.isDemo ? " is-demo" : " is-real"}`}>
                {d(pack.isDemo ? "demo" : "realPack")}
              </span>
            </div>
            <p>
              <Compass size={11} aria-hidden="true" />
              <span>{isEn ? pack.ecosystemEn : pack.ecosystemZh}</span>
            </p>
          </div>
        </div>

        {/* Center Stage Mode Switcher: 3D Sandbox <-> Swipe Compare <-> Boundary Survey */}
        <div className="dp-masthead-center">
          <SlidingTabs
            className="dp-mode-tabs"
            ariaLabel="数字样地空间模式"
            motionEnabled={motion.enabled}
            value={stageMode}
            onChange={(next) => {
              setPlaying(false);
              setStageMode(next as StageMode);
            }}
            items={[
              { value: "3d", label: d("mode3d") },
              { value: "compare", label: d("modeCompare") },
              { value: "survey", label: d("modeSurvey") },
            ]}
          />
        </div>

        <div className="dp-masthead-right">
          {stageMode === "3d" && (
            <>
              <div className="dp-fx-anchor" ref={fxRef}>
                <button
                  type="button"
                  className={`dp-pill-trigger${fxOpen ? " is-active" : ""}`}
                  aria-expanded={fxOpen}
                  onClick={() => setFxOpen((v) => !v)}
                >
                  <SlidersHorizontal size={14} />
                  <span>{d("layersAndFx")}</span>
                </button>

                {fxOpen && (
                  <div className="dp-fx-popover" role="dialog" aria-label={d("layersAndFx")}>
                    <div className="dp-fx-quick-row">
                      <button
                        type="button"
                        className={`dp-glass-btn${tilted ? " is-active" : ""}`}
                        onClick={() => setTilted((v) => !v)}
                      >
                        {tilted ? <Mountain size={13} /> : <MapIcon size={13} />}
                        <span>{d(tilted ? "threePerspective" : "threePlan")}</span>
                      </button>
                      <button
                        type="button"
                        className="dp-glass-btn"
                        onClick={() => {
                          setFocusedDeviceId("");
                          setReset((n) => n + 1);
                        }}
                      >
                        <Crosshair size={13} />
                        <span>{d("locate")}</span>
                      </button>
                    </div>

                    <div className="dp-fx-group">
                      <h4>
                        <Layers3 size={12} />
                        {d("layers")}
                      </h4>
                      {(
                        [
                          ["satelliteGrid", "satelliteGridLayer"],
                          ["aerial", "aerial"],
                          ["uavCorridor", "uavCorridorLayer"],
                          ["boundaries", "boundaries"],
                          ["stations", "stationLayer"],
                          ["heat", "heat"],
                        ] as const
                      ).map(([k, labelKey]) => (
                        <FxSwitch
                          key={k}
                          label={d(labelKey)}
                          checked={layers[k]}
                          onChange={(val) => setLayers((prev) => ({ ...prev, [k]: val }))}
                        />
                      ))}

                      <div className="dp-opacity-control">
                        <div>
                          <span>{d("opacity")}</span>
                          <b>{opacity}%</b>
                        </div>
                        <SliderPrimitive.Root
                          className="dp-slider"
                          aria-label={d("opacity")}
                          min={0}
                          max={100}
                          step={1}
                          value={[opacity]}
                          onValueChange={(vals) => setOpacity(vals[0])}
                        >
                          <SliderPrimitive.Track className="dp-slider-track">
                            <SliderPrimitive.Range className="dp-slider-range" />
                          </SliderPrimitive.Track>
                          <SliderPrimitive.Thumb className="dp-slider-thumb" />
                        </SliderPrimitive.Root>
                      </div>
                    </div>

                    <div className="dp-fx-group">
                      <h4>{d("fxTitle")}</h4>
                      {(
                        [
                          ["models", "model3d"],
                          ["columns", "column3d"],
                          ["links", "link3d"],
                          ["tour", "autoTour"],
                        ] as const
                      ).map(([k, labelKey]) => (
                        <FxSwitch
                          key={k}
                          label={d(labelKey)}
                          checked={layers[k]}
                          onChange={(val) => setLayers((prev) => ({ ...prev, [k]: val }))}
                        />
                      ))}
                    </div>

                    <button
                      type="button"
                      className="dp-glass-btn is-full is-primary"
                      onClick={() => void mapRef.current?.exportSnapshot()}
                    >
                      <Download size={13} />
                      <span>{d("export3dPng")}</span>
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                className={`obs-icon-btn${hudCollapsed ? " is-active" : ""}`}
                aria-pressed={hudCollapsed}
                aria-label={d(hudCollapsed ? "expandHud" : "collapseHud")}
                title={d(hudCollapsed ? "expandHud" : "collapseHud")}
                onClick={() => setHudCollapsed((v) => !v)}
              >
                {hudCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
              </button>
            </>
          )}

          <button
            type="button"
            className="obs-icon-btn"
            onClick={motion.toggle}
            disabled={motion.reduced}
            aria-label={motion.paused ? "播放动画" : "暂停动画"}
          >
            {motion.paused ? <Play size={15} /> : <Pause size={15} />}
          </button>

          <button
            type="button"
            className="obs-icon-btn"
            onClick={() => void toggleFullscreen()}
            aria-label={d(fullscreen ? "exitFullscreen" : "fullscreen")}
            title={d(fullscreen ? "exitFullscreen" : "fullscreen")}
          >
            {fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        </div>
      </header>

      {screenError && (
        <div role="alert" className="dp-wb-banner is-error">
          {d("fullscreenError")}
        </div>
      )}

      {/* 3D Sandbox Floating Analysis Decks & Sky-Air-Ground Navigator */}
      {stageMode === "3d" && (
        <>
          {/* Top-Center Sky-Air-Ground (天·空·地) Multi-Scale Camera & Sensing Capsule */}
          <nav
            className="dp-tier-capsule"
            data-collapsed={hudCollapsed}
            aria-label="天空地观测尺度切换"
          >
            <div className="dp-tier-buttons" role="group">
              {(
                [
                  {
                    tier: "sky" as const,
                    label: d("tierSky"),
                    sub: d("tierSkySub"),
                    icon: <Orbit size={14} aria-hidden="true" />,
                  },
                  {
                    tier: "air" as const,
                    label: d("tierAir"),
                    sub: d("tierAirSub"),
                    icon: <Plane size={14} aria-hidden="true" />,
                  },
                  {
                    tier: "ground" as const,
                    label: d("tierGround"),
                    sub: d("tierGroundSub"),
                    icon: <Cpu size={14} aria-hidden="true" />,
                  },
                ]
              ).map((item) => {
                const active = activeTier === item.tier;
                return (
                  <button
                    type="button"
                    key={item.tier}
                    aria-pressed={active}
                    className={`dp-tier-btn is-${item.tier}${active ? " is-active" : ""}`}
                    onClick={() => switchTier(item.tier)}
                    title={item.sub}
                  >
                    <span className="dp-tier-icon">{item.icon}</span>
                    <span className="dp-tier-text">
                      <strong>{item.label}</strong>
                      <small>{item.sub}</small>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="dp-interp-switch">
              <button
                type="button"
                aria-pressed={heatmap}
                onClick={() => setHeatmap(true)}
              >
                {d("heatmap")}
              </button>
              <button
                type="button"
                aria-pressed={!heatmap}
                onClick={() => setHeatmap(false)}
              >
                {d("classification")}
              </button>
            </div>
          </nav>

          {/* Left Deck: Sky-Air-Ground Summary + Subplot Spatial Gradient Leaderboard */}
          <aside
            className="dp-deck dp-left-deck"
            data-collapsed={hudCollapsed}
            aria-label={d("directory")}
          >
            <section className="dp-glass-card dp-summary-strip">
              <div>
                <small>{d("area")}</small>
                <strong>
                  {totalArea.toFixed(1)}
                  <em>ha</em>
                </strong>
              </div>
              <div>
                <small>{d("parcels")}</small>
                <strong>{String(parcels.length).padStart(2, "0")}</strong>
              </div>
              <div>
                <small>{d("stations")}</small>
                <strong>{String(pack.devices.length).padStart(2, "0")}</strong>
              </div>
              <div>
                <small>{d("archive")}</small>
                <strong>{String(pack.flights.length).padStart(2, "0")}</strong>
              </div>
            </section>

            <section className="dp-glass-card dp-gradient-card">
              <header className="dp-card-head">
                <div>
                  <h2>{d("directory")}</h2>
                  <small>{d("gradientHint")}</small>
                </div>
                <em>
                  {isEn ? activeSpec.nameEn : activeSpec.nameZh}
                  {activeSpec.unit ? ` (${activeSpec.unit})` : ""}
                </em>
              </header>

              {/* Quick Metric Selector Strip */}
              <div className="dp-deck-metric-chips" role="group" aria-label="空间着色指标">
                {pack.metrics.map((m) => {
                  const active = m.id === activeSpec.id;
                  return (
                    <button
                      type="button"
                      key={m.id}
                      aria-pressed={active}
                      className={`dp-mini-metric${active ? " is-active" : ""}`}
                      style={{ "--m-accent": m.accent } as CSSProperties}
                      onClick={() => setMetric(m.id)}
                    >
                      <MetricIcon id={m.id} stratum={m.stratum} size={11} />
                      <span>{isEn ? m.nameEn : m.nameZh}</span>
                    </button>
                  );
                })}
              </div>

              <div className="dp-parcel-list">
                {rankedParcels.map((p, rankIdx) => {
                  const val = packReading(pack, p, frame, activeSpec.id);
                  const pct = Math.max(
                    6,
                    Math.min(
                      100,
                      ((val - activeSpec.min) /
                        Math.max(1e-6, activeSpec.max - activeSpec.min)) *
                        100,
                    ),
                  );
                  const color = metricColor(val, activeSpec);
                  const active = p.id === selected;
                  return (
                    <button
                      type="button"
                      key={p.id}
                      aria-pressed={active}
                      className={`dp-parcel-item${active ? " is-selected" : ""}`}
                      onClick={() => handleSelectParcel(p.id)}
                    >
                      <div className="dp-parcel-top">
                        <span className="dp-parcel-code" style={{ borderColor: color }}>
                          {p.id}
                        </span>
                        <span className="dp-parcel-title">
                          <strong>{isEn ? p.nameEn : p.nameZh}</strong>
                          <small>
                            #{rankIdx + 1} · {p.area.toFixed(2)} ha · {p.deviceCount} {d("deviceUnit")}
                          </small>
                        </span>
                        <b className="dp-parcel-val" style={{ color }}>
                          {val.toFixed(activeSpec.digits)}
                          <small>{activeSpec.unit}</small>
                        </b>
                      </div>
                      <div className="dp-gradient-bar" aria-hidden="true">
                        <span style={{ width: `${pct}%`, background: color }} />
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          </aside>

          {/* Right Deck: Installed Subplot Device Suite + Sky-Air-Ground Vertical Profile + Trend */}
          {focusedParcel && (
            <aside
              className="dp-deck dp-right-deck"
              data-collapsed={hudCollapsed}
              aria-label={d("selected")}
            >
              <section className="dp-glass-card dp-profile-card">
                <header className="dp-focused-head">
                  <div>
                    <span className="dp-eyebrow">{d("selected")}</span>
                    <h2>
                      {focusedParcel.id} · {isEn ? focusedParcel.nameEn : focusedParcel.nameZh}
                    </h2>
                    <small>
                      {isEn ? focusedParcel.habitatEn : focusedParcel.habitatZh} ·{" "}
                      {focusedParcel.area.toFixed(2)} ha · {subplotDevices.length} {d("deviceUnit")}
                    </small>
                  </div>
                  <span className="dp-station-orb" title={focusedParcel.stationId}>
                    <RadioTower size={16} />
                  </span>
                </header>

                {/* Installed Subplot Ground Equipment Suite */}
                <div className="dp-device-suite" aria-label={d("subplotDevicesTitle")}>
                  <div className="dp-suite-head">
                    <div>
                      <strong>{d("subplotDevicesTitle")}</strong>
                      <small>{d("subplotDevicesHint")}</small>
                    </div>
                    {focusedDeviceId && (
                      <button
                        type="button"
                        className="dp-reset-focus-btn"
                        onClick={() => {
                          setFocusedDeviceId("");
                          switchTier("ground");
                        }}
                      >
                        <RotateCcw size={11} />
                        <span>{d("clearDeviceFocus")}</span>
                      </button>
                    )}
                  </div>

                  <div className="dp-device-grid">
                    {subplotDevices.map((dev) => {
                      const isFocused = focusedDeviceId === dev.id;
                      return (
                        <button
                          type="button"
                          key={dev.id}
                          aria-pressed={isFocused}
                          className={`dp-device-chip kind-${dev.kind}${isFocused ? " is-focused" : ""}`}
                          onClick={() => handleSelectDevice(dev)}
                        >
                          <span className="dp-device-chip-icon">
                            <DeviceKindIcon kind={dev.kind} size={14} />
                          </span>
                          <span className="dp-device-chip-body">
                            <span className="dp-device-chip-title">
                              <strong>{isEn ? dev.nameEn : dev.nameZh}</strong>
                              <i className="dp-online-dot" aria-label={d("deviceOnline")} />
                            </span>
                            <small>
                              <code>{dev.id}</code> · <BatteryCharging size={10} /> {dev.batteryPct}% · {dev.intervalMin}m
                            </small>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Vertical Ecological Strata: Canopy & Physiology -> Atmosphere -> Root Soil */}
                <div className="dp-strata-stack" aria-label={d("stratumProfile")}>
                  {strataGroups.map((group) => (
                    <div key={group.key} className="dp-stratum-block" data-stratum={group.key}>
                      <span className="dp-stratum-label">{group.title}</span>
                      <div className="dp-stratum-metrics">
                        {group.items.map((m) => {
                          const val = packReading(pack, focusedParcel, frame, m.id);
                          const mean = packMeanReading(pack, parcels, frame, m.id);
                          const delta = val - mean;
                          const deltaSign = delta >= 0 ? "+" : "";
                          const isFocusedMetric = m.id === activeSpec.id;
                          return (
                            <button
                              type="button"
                              key={m.id}
                              className={`dp-stratum-row${isFocusedMetric ? " is-active" : ""}`}
                              style={{ "--m-accent": m.accent } as CSSProperties}
                              onClick={() => setMetric(m.id)}
                            >
                              <span className="dp-stratum-icon">
                                <MetricIcon id={m.id} stratum={m.stratum} size={14} />
                              </span>
                              <span className="dp-stratum-copy">
                                <span className="dp-stratum-title-line">
                                  <strong>{isEn ? m.nameEn : m.nameZh}</strong>
                                  <em className={`dp-source-tag is-${m.sourceTier}`}>
                                    {isEn ? m.sourceLabelEn : m.sourceLabelZh}
                                  </em>
                                </span>
                                <small>
                                  {d("vsMean")} {deltaSign}
                                  {delta.toFixed(m.digits)}
                                  {m.unit}
                                </small>
                              </span>
                              <b className="dp-stratum-num">
                                <AnimatedNumber
                                  value={val}
                                  enabled={motion.enabled}
                                  formatter={(n) => n.toFixed(m.digits)}
                                />
                                <small>{m.unit}</small>
                              </b>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Subplot vs Plot Mean Dual-Series Trend Chart */}
                <div className="dp-dual-trend">
                  <div className="dp-trend-head">
                    <h3>
                      {isEn ? activeSpec.nameEn : activeSpec.nameZh} · {d("trend")}
                    </h3>
                    <div className="dp-trend-legend">
                      <span>
                        <i style={{ background: activeSpec.accent }} />
                        {d("selectedSeries")}
                      </span>
                      <span>
                        <i className="is-dashed" />
                        {d("meanSeries")}
                      </span>
                    </div>
                  </div>

                  <div className="dp-chart-box">
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart
                        data={dualChartData}
                        margin={{ top: 8, right: 8, left: -12, bottom: 0 }}
                      >
                        <defs>
                          <linearGradient id="dp-subplot-fill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor={activeSpec.accent} stopOpacity={0.34} />
                            <stop offset="100%" stopColor={activeSpec.accent} stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid stroke="rgba(255,255,255,0.07)" strokeDasharray="2 4" vertical={false} />
                        <XAxis
                          dataKey="time"
                          type="number"
                          domain={["dataMin", "dataMax"]}
                          tickFormatter={(v) => formatChartTime(v)}
                          tick={{ fill: "#94a3b8", fontSize: 11 }}
                          axisLine={false}
                          tickLine={false}
                          tickCount={4}
                        />
                        <YAxis
                          domain={[activeSpec.min, activeSpec.max]}
                          tick={{ fill: "#94a3b8", fontSize: 11 }}
                          axisLine={false}
                          tickLine={false}
                          tickCount={4}
                        />
                        <Tooltip
                          labelFormatter={(v) => formatChartTime(Number(v), true)}
                          contentStyle={{
                            background: "rgba(8, 15, 22, 0.94)",
                            border: "1px solid rgba(255,255,255,0.16)",
                            borderRadius: 10,
                            color: "#f1f5f9",
                            fontSize: 12,
                          }}
                        />
                        <Area
                          isAnimationActive={false}
                          type="monotone"
                          dataKey="subplot"
                          name={d("selectedSeries")}
                          unit={activeSpec.unit}
                          stroke={activeSpec.accent}
                          fill="url(#dp-subplot-fill)"
                          strokeWidth={2}
                        />
                        <Line
                          isAnimationActive={false}
                          type="monotone"
                          dataKey="mean"
                          name={d("meanSeries")}
                          unit={activeSpec.unit}
                          stroke="#94a3b8"
                          strokeWidth={1.5}
                          strokeDasharray="4 3"
                          dot={false}
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </section>
            </aside>
          )}

          {/* Color Ramp Spatial Legend */}
          {layers.heat && (
            <div className="dp-ramp-legend" data-collapsed={hudCollapsed}>
              <div className="dp-ramp-head">
                <strong>
                  {isEn ? activeSpec.nameEn : activeSpec.nameZh}
                  {activeSpec.unit ? ` (${activeSpec.unit})` : ""}
                </strong>
                <small>{d(heatmap ? "estimated" : "parcelEstimate")}</small>
              </div>
              <div className="dp-ramp-bar" />
              <div className="dp-ramp-ticks">
                {[0, 0.25, 0.5, 0.75, 1].map((n) => (
                  <span key={n}>
                    {Number(
                      (activeSpec.min + (activeSpec.max - activeSpec.min) * n).toFixed(
                        activeSpec.digits,
                      ),
                    )}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Bottom Floating Timeline & UAV Flight Capsule */}
          <section className="dp-timeline-dock" aria-label={d("history")}>
            <div className="dp-transport-controls">
              <button
                type="button"
                className="dp-round-btn"
                aria-label={d("restart")}
                title={d("restart")}
                onClick={() => jump(0)}
              >
                <SkipBack size={14} />
              </button>
              <button
                type="button"
                className="dp-round-btn"
                aria-label={d("previous")}
                disabled={frame === 0}
                onClick={() => jump(frame - 1)}
              >
                <StepBack size={14} />
              </button>
              <button
                type="button"
                className="dp-play-btn"
                aria-label={d(playing ? "pause" : "play")}
                onClick={() => {
                  if (!playing && frame >= pack.timeline.lastFrame) setFrame(0);
                  setPlaying((v) => !v);
                }}
              >
                {playing ? <Pause size={16} /> : <Play size={16} />}
              </button>
              <button
                type="button"
                className="dp-round-btn"
                aria-label={d("next")}
                disabled={frame >= pack.timeline.lastFrame}
                onClick={() => jump(frame + 1)}
              >
                <StepForward size={14} />
              </button>
              <select
                className="dp-speed-select"
                aria-label={d("speed")}
                value={String(speed)}
                onChange={(e) => setSpeed(Number(e.target.value))}
              >
                {[1, 2, 4].map((s) => (
                  <option key={s} value={String(s)}>
                    {s}×
                  </option>
                ))}
              </select>
            </div>

            <div className="dp-scrubber-area">
              <div className="dp-scrubber-top">
                <time>{inputDate(pack, frame).replace("T", " ")}</time>
                <div className="dp-day-chips">
                  {dayAnchors.map((anchor) => (
                    <button
                      type="button"
                      key={anchor.dayIndex}
                      aria-current={Math.floor(frame / 24) === anchor.dayIndex ? "date" : undefined}
                      onClick={() => jump(anchor.frame)}
                    >
                      {anchor.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="dp-scrubber-track-wrap">
                <SliderPrimitive.Root
                  className="dp-slider"
                  aria-label={d("scrub")}
                  min={0}
                  max={pack.timeline.lastFrame}
                  step={1}
                  value={[frame]}
                  onValueChange={(vals) => jump(vals[0])}
                >
                  <SliderPrimitive.Track className="dp-slider-track">
                    <SliderPrimitive.Range className="dp-slider-range" />
                  </SliderPrimitive.Track>
                  <SliderPrimitive.Thumb className="dp-slider-thumb" aria-label={d("scrub")} />
                </SliderPrimitive.Root>

                <div className="dp-flight-anchors">
                  {pack.flights.map((f) => (
                    <button
                      type="button"
                      key={f.id}
                      style={{ left: `${(f.frame / pack.timeline.lastFrame) * 100}%` }}
                      title={`${d("flightMarker")} · ${f.date}`}
                      aria-label={`${d("flightMarker")} ${f.date}`}
                      onClick={() => jump(f.frame)}
                    >
                      ◆
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="dp-flight-picker">
              <select
                aria-label="选择正射航次"
                value={flightId}
                onChange={(e) => {
                  setFlightId(e.target.value);
                  setLayers((prev) => ({ ...prev, aerial: true }));
                }}
              >
                <option value="auto">{d("followFlight")}</option>
                {pack.flights.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.date} · {isEn ? f.labelEn : f.labelZh}
                  </option>
                ))}
              </select>

              <button
                type="button"
                className={`dp-round-btn${infoOpen ? " is-active" : ""}`}
                aria-label={d("source")}
                title={d("source")}
                onClick={() => setInfoOpen((v) => !v)}
              >
                <Info size={14} />
              </button>
            </div>

            {infoOpen && (
              <div className="dp-provenance-popover" role="note">
                <p>{isEn ? pack.disclaimerEn : pack.disclaimerZh}</p>
                {pack.sourceUrl && (
                  <a href={pack.sourceUrl} target="_blank" rel="noreferrer">
                    {isEn ? pack.sourceCreditEn : pack.sourceCreditZh} ↗
                  </a>
                )}
              </div>
            )}
          </section>

          {/* Mobile View Switcher */}
          <nav className="dp-mobile-dock" aria-label="移动端面板切换">
            {(
              [
                ["stage", "沙盘"],
                ["parcels", "样方"],
                ["profile", "设备与剖面"],
                ["timeline", "回放"],
              ] as const
            ).map(([k, label]) => (
              <button
                type="button"
                key={k}
                aria-pressed={mobileTab === k}
                onClick={() => setMobileTab(k)}
              >
                {label}
              </button>
            ))}
          </nav>
        </>
      )}
    </div>
  );
}

function FxSwitch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={`dp-fx-switch${checked ? " is-on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span>{label}</span>
      <i className="dp-fx-track" aria-hidden="true">
        <b />
      </i>
    </button>
  );
}
