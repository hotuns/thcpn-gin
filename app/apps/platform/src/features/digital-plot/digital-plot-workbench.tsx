import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { Map as MapLibreMap, LngLatBounds, type StyleSpecification } from "maplibre-gl";
import Compare from "@maplibre/maplibre-gl-compare";
import "@maplibre/maplibre-gl-compare/style.css";
import {
  Check,
  Download,
  Eye,
  EyeOff,
  FileJson,
  MousePointer,
  Pentagon,
  RotateCcw,
  Ruler,
  Upload,
} from "lucide-react";
import { useLocale } from "@thcpn/i18n";
import { createMapDraw, type MapDraw } from "../../shared/maps/map-draw-session";
import {
  comparisonCanvas,
  downloadBlob,
  exportCanvas,
  geometryMeasure,
} from "../../shared/maps/map-tools-model";
import { validParcelRing, type ParcelOverrides } from "./parcel-model";
import { createPlotSatelliteStyle } from "./digital-plot-basemap";
import type { DigitalPlotPack, PlotFlightSpec, ResolvedParcel } from "./digital-plot-pack";

function buildFlightStyle(
  pack: DigitalPlotPack,
  flight: PlotFlightSpec,
  parcels: ResolvedParcel[],
): StyleSpecification {
  const b = pack.bounds;
  const grid = flight.grid ?? pack.baseImagery.grid;
  const sat = flight.simulatedTone?.saturation ?? 0;
  const bri = flight.simulatedTone?.brightness ?? 1;
  const satBase = createPlotSatelliteStyle({ withLabels: true, dimmed: true });

  const sources: StyleSpecification["sources"] = {
    ...satBase.sources,
    preview: {
      type: "image",
      url: flight.previewUrl || pack.baseImagery.previewUrl,
      coordinates: [
        [b[0], b[3]],
        [b[2], b[3]],
        [b[2], b[1]],
        [b[0], b[1]],
      ],
    },
    ...(grid
      ? {
          aerial: {
            type: "raster",
            tiles: [grid.tiles],
            bounds: [b[0], b[1], b[2], b[3]],
            scheme: "xyz",
            tileSize: grid.tileSize,
            minzoom: grid.minzoom,
            maxzoom: grid.maxzoom,
          },
        }
      : {}),
    parcels: {
      type: "geojson",
      data: {
        type: "FeatureCollection",
        features: parcels.map((p) => ({
          type: "Feature",
          properties: { id: p.id, label: `${p.id}` },
          geometry: { type: "Polygon", coordinates: [p.coordinates] },
        })),
      },
    },
  };

  const rasterIds = grid ? (["preview", "aerial"] as const) : (["preview"] as const);
  const satImageryLayers = satBase.layers.filter((l) => l.id !== "tianditu-labels");
  const satLabelLayers = satBase.layers.filter((l) => l.id === "tianditu-labels");

  return {
    version: 8,
    sources,
    layers: [
      ...satImageryLayers,
      ...rasterIds.map((id) => ({
        id,
        type: "raster" as const,
        source: id,
        paint: {
          "raster-saturation": sat,
          "raster-brightness-max": bri,
          "raster-fade-duration": 0,
        },
      })),
      ...satLabelLayers,
      {
        id: "parcel-fill",
        type: "fill",
        source: "parcels",
        paint: { "fill-color": "#34d399", "fill-opacity": 0.1 },
      },
      {
        id: "parcel-line",
        type: "line",
        source: "parcels",
        paint: { "line-color": "#6ee7b7", "line-width": 2 },
      },
    ],
  };
}

export type DigitalPlotWorkbenchProps = {
  mode: "compare" | "survey";
  pack: DigitalPlotPack;
  parcels: ResolvedParcel[];
  selected: string;
  onSelectParcel: (id: string) => void;
  hasOverrides: boolean;
  onSaveParcel: (id: string, ring: number[][]) => void;
  onBatchImportParcels: (next: ParcelOverrides) => void;
  onResetOverrides: () => void;
};

export function DigitalPlotWorkbench({
  mode,
  pack,
  parcels,
  selected,
  onSelectParcel,
  hasOverrides,
  onSaveParcel,
  onBatchImportParcels,
  onResetOverrides,
}: DigitalPlotWorkbenchProps) {
  const { locale, t } = useLocale();
  const isEn = locale.startsWith("en");
  const d = (key: string) => t(`digitalPlot.${key}`);

  const host = useRef<HTMLDivElement>(null);
  const beforeHost = useRef<HTMLDivElement>(null);
  const afterHost = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const afterMap = useRef<MapLibreMap | null>(null);
  const draw = useRef<MapDraw | null>(null);
  const comparison = useRef<Compare | null>(null);

  const [mounted, setMounted] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [measure, setMeasure] = useState("");
  const [tool, setTool] = useState<"select" | "polygon" | "linestring">("select");

  const [beforeId, setBeforeId] = useState(() => pack.flights[0]?.id ?? "");
  const [afterId, setAfterId] = useState(
    () => pack.flights[pack.flights.length - 1]?.id ?? pack.flights[0]?.id ?? "",
  );
  const [split, setSplit] = useState(50);
  const [showBoundaries, setShowBoundaries] = useState(true);

  const splitRef = useRef(split);
  splitRef.current = split;
  const latestRef = useRef({ parcels, selected, pack });
  latestRef.current = { parcels, selected, pack };

  const attach = useCallback((node: HTMLDivElement | null) => {
    host.current = node;
    setMounted(Boolean(node));
  }, []);

  const loadSelectedIntoDraw = useCallback(() => {
    const session = draw.current;
    if (!session) return;
    session.clear();
    const target =
      latestRef.current.parcels.find((p) => p.id === latestRef.current.selected) ??
      latestRef.current.parcels[0];
    if (!target) return;
    const id = session.getFeatureId();
    const result = session.addFeatures([
      {
        type: "Feature",
        id,
        properties: { mode: "polygon" },
        geometry: {
          type: "Polygon",
          coordinates: [
            target.coordinates.map((pt) => pt.map((v) => Number(v.toFixed(9)))),
          ],
        },
      },
    ]);
    if (result.some((r) => !r.valid)) {
      throw new Error(
        result
          .filter((r) => !r.valid)
          .map((r) => r.reason)
          .join("; "),
      );
    }
    session.setMode("select");
    session.selectFeature(id);
    setTool("select");
  }, []);

  // Reload editable polygon whenever user clicks a different subplot in Survey mode
  useEffect(() => {
    if (mode !== "survey" || !ready || !draw.current) return;
    try {
      loadSelectedIntoDraw();
      setError("");
    } catch {
      setError("样方几何载入失败");
    }
  }, [selected, parcels, mode, ready, loadSelectedIntoDraw]);

  useEffect(() => {
    if (!mounted || !host.current || !beforeHost.current) return;
    let disposed = false;
    let readyCount = 0;
    setReady(false);
    setError("");
    setNotice("");

    const b = pack.bounds;
    const firstFlight = pack.flights.find((f) => f.id === beforeId) ?? pack.flights[0];
    const lastFlight =
      pack.flights.find((f) => f.id === afterId) ??
      pack.flights[pack.flights.length - 1] ??
      firstFlight;

    const markReady = () => {
      readyCount += 1;
      if (readyCount >= (mode === "compare" ? 2 : 1) && !disposed) {
        setReady(true);
      }
    };

    try {
      const initOptions = {
        center: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] as [number, number],
        zoom: 16,
        attributionControl: false as const,
        canvasContextAttributes: { preserveDrawingBuffer: true },
      };

      const primary = new MapLibreMap({
        ...initOptions,
        container: beforeHost.current,
        style: buildFlightStyle(
          pack,
          mode === "compare" ? firstFlight : lastFlight,
          parcels,
        ),
      });
      map.current = primary;

      primary.fitBounds(
        new LngLatBounds([b[0], b[1]], [b[2], b[3]]),
        {
          padding: mode === "survey" ? { top: 96, bottom: 96, left: 310, right: 48 } : 90,
          duration: 0,
        },
      );

      const attachFallback = (target: MapLibreMap) => {
        const failed = new WeakSet<MapLibreMap>();
        target.on("sourcedata", (ev) => {
          if (
            !disposed &&
            !failed.has(target) &&
            ev.sourceId === "aerial" &&
            ev.isSourceLoaded &&
            target.getLayer("preview")
          ) {
            target.setLayoutProperty("preview", "visibility", "none");
          }
        });
        target.on("error", (ev) => {
          if (disposed) return;
          const sourceId = "sourceId" in ev ? String(ev.sourceId) : "";
          if (sourceId === "aerial") {
            failed.add(target);
            if (target.getLayer("preview")) {
              target.setLayoutProperty("preview", "visibility", "visible");
            }
            if (target.getLayer("aerial")) {
              target.setLayoutProperty("aerial", "visibility", "none");
            }
            setNotice(d("aerialUnavailable"));
          }
        });
      };

      attachFallback(primary);

      primary.on("load", () => {
        if (disposed) return;
        markReady();
        if (mode === "survey") {
          try {
            draw.current = createMapDraw(primary);
            draw.current.on("change", () => {
              const snap =
                draw.current
                  ?.getSnapshot()
                  .filter((f) => !f.properties.midPoint && !f.properties.selectionPoint)
                  .map((f) => geometryMeasure(f))
                  .filter(Boolean)
                  .join(" · ") ?? "";
              setMeasure(snap);
            });
            loadSelectedIntoDraw();
          } catch (err) {
            setError(err instanceof Error ? err.message : "矢量测绘引擎初始化失败");
          }
        }
      });

      if (mode === "compare" && afterHost.current) {
        const secondary = new MapLibreMap({
          ...initOptions,
          container: afterHost.current,
          style: buildFlightStyle(pack, lastFlight, parcels),
        });
        afterMap.current = secondary;
        attachFallback(secondary);
        secondary.on("load", () => {
          if (!disposed) markReady();
        });
        secondary.jumpTo({ center: primary.getCenter(), zoom: primary.getZoom() });
        comparison.current = new Compare(primary, secondary, host.current);
        comparison.current.on("slideend", (ev) => {
          if (!disposed && host.current) {
            setSplit(Math.round((ev.currentPosition / host.current.clientWidth) * 100));
          }
        });
      }

      const observer = new ResizeObserver(() => {
        primary.resize();
        afterMap.current?.resize();
        if (comparison.current && host.current) {
          comparison.current.setSlider((host.current.clientWidth * splitRef.current) / 100);
        }
      });
      observer.observe(host.current);

      return () => {
        disposed = true;
        observer.disconnect();
        draw.current?.stop();
        draw.current = null;
        comparison.current?.remove();
        comparison.current = null;
        primary.remove();
        afterMap.current?.remove();
        map.current = null;
        afterMap.current = null;
      };
    } catch (err) {
      disposed = true;
      setError(err instanceof Error ? err.message : d("mapError"));
    }
  }, [mode, mounted, pack.id]);

  // Update flight style / tone dynamically when user switches Flight A or Flight B
  useEffect(() => {
    if (!ready || mode !== "compare") return;
    const applyFlight = (target: MapLibreMap | null, id: string) => {
      if (!target?.isStyleLoaded()) return;
      const flight = pack.flights.find((f) => f.id === id) ?? pack.flights[0];
      if (!flight) return;
      const sat = flight.simulatedTone?.saturation ?? 0;
      const bri = flight.simulatedTone?.brightness ?? 1;
      for (const layerId of ["preview", "aerial"]) {
        if (target.getLayer(layerId)) {
          target.setPaintProperty(layerId, "raster-saturation", sat);
          target.setPaintProperty(layerId, "raster-brightness-max", bri);
        }
      }
    };
    applyFlight(map.current, beforeId);
    applyFlight(afterMap.current, afterId);
  }, [beforeId, afterId, ready, mode, pack.flights]);

  const toggleBoundaryLayer = () => {
    const next = !showBoundaries;
    setShowBoundaries(next);
    for (const m of [map.current, afterMap.current]) {
      if (!m?.isStyleLoaded()) continue;
      for (const layerId of ["parcel-line", "parcel-fill"]) {
        if (m.getLayer(layerId)) {
          m.setLayoutProperty(layerId, "visibility", next ? "visible" : "none");
        }
      }
    }
  };

  const switchSurveyTool = (nextTool: "select" | "polygon" | "linestring") => {
    setError("");
    setNotice("");
    if (nextTool === "select") {
      try {
        loadSelectedIntoDraw();
      } catch {
        setError("样方边界加载失败");
      }
    } else {
      draw.current?.clear();
      draw.current?.setMode(nextTool);
      setTool(nextTool);
    }
  };

  const handleSaveParcel = () => {
    setError("");
    const polygons =
      draw.current
        ?.getSnapshot()
        .filter(
          (f) =>
            f.geometry.type === "Polygon" &&
            !f.properties.midPoint &&
            !f.properties.selectionPoint,
        ) ?? [];
    const ring =
      polygons.length === 1 && polygons[0].geometry.type === "Polygon"
        ? polygons[0].geometry.coordinates[0]
        : null;
    if (!validParcelRing(ring, pack)) {
      setError("请保留单个不自交的闭合多边形（面积 > 1㎡ 且位于样地周边有效范围内）");
      return;
    }
    try {
      onSaveParcel(selected, ring);
      setNotice(d("surveySavedToast"));
    } catch {
      setError("浏览器存储受限，无法写入本机边界缓存");
    }
  };

  const handleExportGeoJson = () => {
    const geojson = {
      type: "FeatureCollection",
      name: pack.id,
      features: parcels.map((p) => ({
        type: "Feature",
        properties: {
          id: p.id,
          nameZh: p.nameZh,
          nameEn: p.nameEn,
          habitatZh: p.habitatZh,
          habitatEn: p.habitatEn,
          stationId: p.stationId,
          area_ha: Number(p.area.toFixed(4)),
        },
        geometry: {
          type: "Polygon",
          coordinates: [p.coordinates],
        },
      })),
    };
    downloadBlob(
      new Blob([JSON.stringify(geojson, null, 2)], { type: "application/geo+json" }),
      `${pack.id}-parcels.geojson`,
    );
  };

  const handleImportGeoJson = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError("");
    try {
      const parsed = JSON.parse(await file.text()) as {
        features?: Array<{
          properties?: { id?: string };
          geometry?: { type?: string; coordinates?: unknown[] };
        }>;
      };
      const updates: ParcelOverrides = {};
      for (const f of parsed.features ?? []) {
        const id = f.properties?.id;
        const ring = f.geometry?.type === "Polygon" ? f.geometry.coordinates?.[0] : null;
        if (id && parcels.some((p) => p.id === id) && validParcelRing(ring, pack)) {
          updates[id] = ring;
        }
      }
      if (!Object.keys(updates).length) {
        setError("未在 GeoJSON 中匹配到有效样方 ID（如 P01~P08）或闭合多边形");
        return;
      }
      onBatchImportParcels(updates);
      setNotice(`已成功导入 ${Object.keys(updates).length} 个样方边界`);
    } catch {
      setError("GeoJSON 文件解析失败，请检查格式");
    }
  };

  const beforeFlight = pack.flights.find((f) => f.id === beforeId) ?? pack.flights[0];
  const afterFlight =
    pack.flights.find((f) => f.id === afterId) ?? pack.flights[pack.flights.length - 1];

  return (
    <div className={`dp-in-place-workbench is-${mode}`}>
      {/* Full-bleed MapLibre Stage */}
      <div className="dp-wb-canvas-wrap" ref={attach}>
        <div className="dp-wb-map" ref={beforeHost} />
        {mode === "compare" && <div className="dp-wb-map" ref={afterHost} />}
      </div>

      {/* Mode A: In-Place Fullscreen Swipe Comparison HUD */}
      {mode === "compare" && (
        <>
          <div className="dp-compare-badge is-left">
            <span>A · {d("compareFlightA")}</span>
            <select
              aria-label={d("compareFlightA")}
              value={beforeId}
              onChange={(e) => setBeforeId(e.target.value)}
            >
              {pack.flights.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.date} · {isEn ? f.labelEn : f.labelZh}
                </option>
              ))}
            </select>
          </div>

          <div className="dp-compare-badge is-right">
            <span>B · {d("compareFlightB")}</span>
            <select
              aria-label={d("compareFlightB")}
              value={afterId}
              onChange={(e) => setAfterId(e.target.value)}
            >
              {pack.flights.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.date} · {isEn ? f.labelEn : f.labelZh}
                </option>
              ))}
            </select>
          </div>

          <footer className="dp-wb-bottom-dock">
            <div className="dp-compare-slider-group">
              <span>A ({beforeFlight?.date})</span>
              <input
                type="range"
                aria-label="卷帘分割比例"
                min={0}
                max={100}
                value={split}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setSplit(next);
                  if (host.current) {
                    comparison.current?.setSlider((host.current.clientWidth * next) / 100);
                  }
                }}
              />
              <span>B ({afterFlight?.date})</span>
            </div>

            <div className="dp-wb-dock-actions">
              <button
                type="button"
                className="dp-glass-btn"
                onClick={toggleBoundaryLayer}
              >
                {showBoundaries ? <Eye size={14} /> : <EyeOff size={14} />}
                <span>{d("boundaries")}</span>
              </button>
              <button
                type="button"
                className="dp-glass-btn is-primary"
                disabled={!ready}
                onClick={async () => {
                  if (!map.current || !afterMap.current) return;
                  try {
                    const title = isEn ? pack.nameEn : pack.nameZh;
                    await exportCanvas(
                      comparisonCanvas(
                        map.current.getCanvas(),
                        afterMap.current.getCanvas(),
                        split,
                      ),
                      `${pack.id}-compare.png`,
                      `${title} · ${beforeFlight?.date} vs ${afterFlight?.date}`,
                    );
                  } catch {
                    setError("对比图导出失败");
                  }
                }}
              >
                <Download size={14} />
                <span>{d("compareExportPng")}</span>
              </button>
            </div>
            {pack.isDemo && <small className="dp-wb-note">{d("compareSimulatedNote")}</small>}
          </footer>
        </>
      )}

      {/* Mode B: In-Place Fullscreen Subplot Vector Survey & GeoJSON Studio */}
      {mode === "survey" && (
        <>
          <aside className="dp-survey-sidebar" aria-label="测绘样方选择">
            <div className="dp-card-head">
              <h3>选择要测绘的样方</h3>
              <em>{parcels.length}</em>
            </div>
            <div className="dp-survey-parcel-list">
              {parcels.map((p) => {
                const active = p.id === selected;
                return (
                  <button
                    type="button"
                    key={p.id}
                    className={`dp-survey-parcel-btn${active ? " is-active" : ""}`}
                    onClick={() => onSelectParcel(p.id)}
                  >
                    <strong>{p.id}</strong>
                    <span>{isEn ? p.nameEn : p.nameZh}</span>
                    <em>{p.area.toFixed(2)} ha</em>
                  </button>
                );
              })}
            </div>
            {hasOverrides && (
              <button
                type="button"
                className="dp-glass-btn is-full"
                onClick={() => {
                  onResetOverrides();
                  setNotice("已恢复数据包原始样方边界");
                }}
              >
                <RotateCcw size={13} />
                <span>{d("surveyResetAll")}</span>
              </button>
            )}
          </aside>

          <footer className="dp-wb-bottom-dock is-survey">
            <div className="dp-survey-tools" role="group" aria-label="测绘工具">
              <button
                type="button"
                className={`dp-glass-btn${tool === "select" ? " is-active" : ""}`}
                disabled={!ready}
                onClick={() => switchSurveyTool("select")}
              >
                <MousePointer size={14} />
                <span>{d("surveyEditVertex")}</span>
              </button>
              <button
                type="button"
                className={`dp-glass-btn${tool === "polygon" ? " is-active" : ""}`}
                disabled={!ready}
                onClick={() => switchSurveyTool("polygon")}
              >
                <Pentagon size={14} />
                <span>{d("surveyRedraw")}</span>
              </button>
              <button
                type="button"
                className={`dp-glass-btn${tool === "linestring" ? " is-active" : ""}`}
                disabled={!ready}
                onClick={() => switchSurveyTool("linestring")}
              >
                <Ruler size={14} />
                <span>{d("surveyMeasureDist")}</span>
              </button>

              {tool !== "select" && (
                <>
                  <button
                    type="button"
                    className="dp-glass-btn is-primary"
                    onClick={() => {
                      if (draw.current?.finishDrawing()) {
                        setTool("select");
                        setError("");
                      } else {
                        setError("请至少点击 3 个顶点闭合多边形（测距需至少 2 个点）");
                      }
                    }}
                  >
                    <Check size={14} />
                    <span>{d("surveyFinish")}</span>
                  </button>
                  <button
                    type="button"
                    className="dp-glass-btn"
                    onClick={() => switchSurveyTool("select")}
                  >
                    <span>{d("surveyCancel")}</span>
                  </button>
                </>
              )}
            </div>

            {measure && (
              <output className="dp-measure-pill" aria-live="polite">
                {measure}
              </output>
            )}

            <div className="dp-wb-dock-actions">
              <input
                ref={fileInputRef}
                type="file"
                accept=".geojson,.json,application/geo+json,application/json"
                hidden
                onChange={handleImportGeoJson}
              />
              <button
                type="button"
                className="dp-glass-btn"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={13} />
                <span>{d("surveyImportGeoJson")}</span>
              </button>
              <button
                type="button"
                className="dp-glass-btn"
                onClick={handleExportGeoJson}
              >
                <FileJson size={13} />
                <span>{d("surveyExportGeoJson")}</span>
              </button>
              <button
                type="button"
                className="dp-glass-btn is-primary"
                disabled={!ready || tool !== "select"}
                onClick={handleSaveParcel}
              >
                <Check size={14} />
                <span>{d("surveySaveParcel")}</span>
              </button>
            </div>
          </footer>
        </>
      )}

      {notice && (
        <div className="dp-wb-banner is-info" role="status">
          {notice}
        </div>
      )}
      {error && (
        <div className="dp-wb-banner is-error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
