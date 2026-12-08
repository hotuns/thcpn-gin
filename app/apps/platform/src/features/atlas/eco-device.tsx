import { useEffect, useId, useMemo, useState, type CSSProperties } from "react";
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  LineChart,
  Pause,
  Pin,
  Play,
  Video,
} from "lucide-react";
import { formatApiError, isMeasurement, type DataStream, type TelemetryPoint } from "@thcpn/api";
import { AnimatedNumber } from "./eco-animated-number";
import { ATLAS_METRIC_LIMIT } from "./atlas-metric-preferences";
import { isCameraStation, numberLabel, seriesSummary } from "./atlas-model";
import { AtlasCameraPlayer } from "./atlas-camera-player";
import { EcoTrendViewer } from "./eco-trend-viewer";
import { useAtlasDevice, type AtlasDeviceOptions } from "./use-atlas-device";
import { SlidingTabs } from "./atlas-sliding-tabs";
import { ecoMetricColor } from "./eco-palette";
import "./eco-device.css";

const TIME_RANGES = [
  { value: "24", label: "24小时" },
  { value: "168", label: "7天" },
  { value: "720", label: "30天" },
] as const;

const CURVES_PER_PAGE = 3;
const CAROUSEL_INTERVAL_MS = 6000;

type InspectorTab = "readings" | "trends" | "video";
type CurveGroupFilter = "all" | "measurement" | "status";

export function EcoDeviceInspector(
  props: AtlasDeviceOptions & { motionEnabled?: boolean; revealed?: boolean },
) {
  const { device, config, onNodeChange } = props;
  const isCamera = isCameraStation(device);
  const model = useAtlasDevice(props);
  const { nodeKey, nodes, metrics, selected, visible, results, range, streams, isGateway } = model;
  const [viewTab, setViewTab] = useState<InspectorTab>(() =>
    isCamera
      ? "video"
      : config.default_inspector_tab === "trends"
        ? "trends"
        : "readings",
  );

  useEffect(() => {
    setViewTab(
      isCamera
        ? "video"
        : config.default_inspector_tab === "trends"
          ? "trends"
          : "readings",
    );
  }, [config.default_inspector_tab, isCamera, device.device_id]);

  const showTrends = config.show_trends !== false;
  const activeTab: InspectorTab =
    isCamera && !metrics.length
      ? "video"
      : !showTrends && viewTab === "trends"
        ? "readings"
        : viewTab;
  const focusedMetricId = metrics.some((stream) => stream.id === model.focusedChart)
    ? model.focusedChart
    : visible[0]?.id ?? metrics[0]?.id ?? null;

  const measurementMetrics = useMemo(() => metrics.filter(isMeasurement), [metrics]);
  const statusMetrics = useMemo(() => metrics.filter((stream) => !isMeasurement(stream)), [metrics]);
  const orderedMetrics = useMemo(
    () => [...measurementMetrics, ...statusMetrics],
    [measurementMetrics, statusMetrics],
  );

  const openTrendFor = (streamId: string) => {
    model.setFocusedChart(streamId);
    if (showTrends) setViewTab("trends");
  };

  return (
    <section
      className="eco-inspector eco-device-inspector t-panel-slide"
      data-open={(props.revealed ?? true) || !props.motionEnabled}
      data-inspector-tab={activeTab}
    >
      <div className="obs-inspector-top">
        <div className="obs-section-head">
          <h2 className="eco-panel-title eco-section-heading">
            {isCamera && activeTab === "video" ? "监控实时画面" : "设备采集数据"}
          </h2>
        </div>

        <div className="eco-device-toolbar">
          <div className="eco-device-identity" title={device.name}>
            <span className="obs-identity-name">{device.name}</span>
            {isCamera && device.asset_no && (
              <>
                <span className="obs-identity-sep">·</span>
                <span className="obs-identity-asset">{device.asset_no}</span>
              </>
            )}
            {isGateway && (
              <>
                <span className="obs-identity-sep">/</span>
                <select
                  aria-label="选择节点"
                  value={nodeKey}
                  onChange={(event) => {
                    model.setNodeKey(event.target.value);
                    model.setChosen(null);
                    onNodeChange?.(event.target.value);
                  }}
                >
                  <option value="gateway">网关概况</option>
                  {nodes.data?.items.map((item) => (
                    <option key={item.key} value={item.key}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </>
            )}
          </div>

          {(!isCamera || activeTab !== "video") && (
            <SlidingTabs
              className="eco-time-pills"
              ariaLabel="时间范围"
              motionEnabled={props.motionEnabled}
              value={String(model.hours)}
              onChange={(value) => model.setHours(Number(value))}
              items={TIME_RANGES.map((item) => ({ value: item.value, label: item.label }))}
            />
          )}
        </div>

        {((!isCamera && showTrends) || (isCamera && metrics.length > 0)) && (
          <SlidingTabs
            className={`obs-inspector-tabs${isCamera && showTrends ? " is-triple" : ""}`}
            ariaLabel="观测视图切换"
            motionEnabled={props.motionEnabled}
            value={activeTab}
            onChange={(next) => setViewTab(next as InspectorTab)}
            items={[
              ...(isCamera
                ? [
                    {
                      value: "video" as const,
                      label: (
                        <>
                          <Video size={13} aria-hidden="true" />
                          <span>视频</span>
                        </>
                      ),
                    },
                  ]
                : []),
              {
                value: "readings" as const,
                label: (
                  <>
                    <Activity size={13} aria-hidden="true" />
                    <span>读数</span>
                    <em className="obs-tab-count">{metrics.length}</em>
                  </>
                ),
              },
              ...(showTrends
                ? [
                    {
                      value: "trends" as const,
                      label: (
                        <>
                          <LineChart size={13} aria-hidden="true" />
                          <span>趋势</span>
                          {model.compareIds.length > 0 && (
                            <em className="obs-tab-count">+{model.compareIds.length}</em>
                          )}
                        </>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        )}
      </div>

      {/* Body switches cleanly between Live Camera, Readings (spotlight + curve carousel), and Trends */}
      <div className={`obs-inspector-body${activeTab === "trends" ? " is-trends" : ""}`}>
        {activeTab === "video" && isCamera ? (
          <AtlasCameraPlayer device={device} />
        ) : streams.error || nodes.error ? (
          <div className="eco-data-state" role="alert">
            {formatApiError(streams.error ?? nodes.error).message}
          </div>
        ) : streams.isLoading || (nodeKey !== "gateway" && nodes.isLoading) ? (
          <div className="eco-data-state" role="status">
            正在加载…
          </div>
        ) : !metrics.length ? (
          <div className="eco-data-state">暂无采集指标</div>
        ) : activeTab === "readings" ? (
          <>
            {/* Top Pinned Spotlight Cards */}
            {visible.length > 0 && (
              <div className="eco-observation-list" aria-label="关注指标">
                {visible.map((stream, index) => {
                  const result = results.get(stream.id);
                  const summary = seriesSummary(
                    result?.data?.series.find((series) => series.data_stream_id === stream.id),
                  );
                  const active = focusedMetricId === stream.id;
                  const accent = ecoMetricColor(stream.unit);
                  return (
                    <button
                      type="button"
                      key={stream.id}
                      className="eco-observation-row"
                      aria-pressed={active}
                      style={
                        {
                          "--metric-accent": accent,
                          animationDelay: `${index * 30}ms`,
                        } as CSSProperties
                      }
                      onClick={() => openTrendFor(stream.id)}
                    >
                      <span className="eco-observation-name">
                        <i className="obs-metric-dot" aria-hidden="true" />
                        <span>{stream.name}</span>
                      </span>
                      <strong className="eco-observation-value">
                        {result?.isFetching && !summary.latest ? (
                          "…"
                        ) : (
                          <AnimatedNumber
                            value={summary.latest?.value}
                            enabled={props.motionEnabled ?? false}
                          />
                        )}
                        <small>{stream.unit}</small>
                      </strong>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Multi-Curve Metric Carousel */}
            <MetricCurveCarousel
              key={`${device.device_id}:${nodeKey}`}
              allStreams={orderedMetrics}
              measurementStreams={measurementMetrics}
              statusStreams={statusMetrics}
              selectedIds={selected}
              focusedId={focusedMetricId}
              results={results}
              range={range}
              motionEnabled={props.motionEnabled ?? true}
              onInspect={openTrendFor}
              onTogglePin={model.togglePin}
            />
          </>
        ) : (
          <EcoTrendViewer
            fullHeight
            motionEnabled={props.motionEnabled}
            streams={metrics}
            results={results}
            range={range}
            focusedId={focusedMetricId}
            onFocus={model.setFocusedChart}
            compareIds={model.compareIds}
            onToggleCompare={model.toggleCompare}
          />
        )}
      </div>
    </section>
  );
}

function MetricCurveCarousel({
  allStreams,
  measurementStreams,
  statusStreams,
  selectedIds,
  focusedId,
  results,
  range,
  motionEnabled,
  onInspect,
  onTogglePin,
}: {
  allStreams: DataStream[];
  measurementStreams: DataStream[];
  statusStreams: DataStream[];
  selectedIds: string[];
  focusedId: string | null;
  results: ReturnType<typeof useAtlasDevice>["results"];
  range: { start: string; end: string };
  motionEnabled: boolean;
  onInspect: (id: string) => void;
  onTogglePin: (id: string) => boolean;
}) {
  const [groupFilter, setGroupFilter] = useState<CurveGroupFilter>("all");
  const [page, setPage] = useState(0);
  const [autoPlay, setAutoPlay] = useState(true);
  const [pausedByHover, setPausedByHover] = useState(false);

  const hasBothGroups = measurementStreams.length > 0 && statusStreams.length > 0;
  const activeFilter: CurveGroupFilter = hasBothGroups ? groupFilter : "all";
  const activeStreams =
    activeFilter === "measurement"
      ? measurementStreams
      : activeFilter === "status"
        ? statusStreams
        : allStreams;

  const pageCount = Math.max(1, Math.ceil(activeStreams.length / CURVES_PER_PAGE));
  const safePage = Math.min(page, pageCount - 1);

  useEffect(() => {
    setPage(0);
  }, [activeFilter]);

  useEffect(() => {
    if (page >= pageCount) setPage(0);
  }, [page, pageCount]);

  const shouldRotate = pageCount > 1 && autoPlay && motionEnabled && !pausedByHover;

  useEffect(() => {
    if (!shouldRotate) return;
    const timer = window.setInterval(() => {
      setPage((current) => (current + 1) % pageCount);
    }, CAROUSEL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [shouldRotate, pageCount]);

  const pageStreams = activeStreams.slice(
    safePage * CURVES_PER_PAGE,
    safePage * CURVES_PER_PAGE + CURVES_PER_PAGE,
  );
  const limitReached = selectedIds.length >= ATLAS_METRIC_LIMIT;
  const multiDay = Date.parse(range.end) - Date.parse(range.start) > 86400000;
  const formatAxisTime = (iso: string) => {
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return "";
    return multiDay
      ? new Date(ms).toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" })
      : new Date(ms).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  };
  const startLabel = formatAxisTime(range.start);
  const endLabel = formatAxisTime(range.end);

  return (
    <section
      className="obs-curve-deck"
      aria-label="指标曲线列表"
      data-rotating={shouldRotate ? "true" : "false"}
      onMouseEnter={() => setPausedByHover(true)}
      onMouseLeave={() => setPausedByHover(false)}
      onFocus={() => setPausedByHover(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setPausedByHover(false);
        }
      }}
    >
      <header className="obs-curve-deck-head">
        <div className="obs-curve-deck-title">
          <h3>指标曲线</h3>
          <small>{activeStreams.length}</small>
          {hasBothGroups && (
            <div className="obs-curve-filter" role="group" aria-label="指标分组筛选">
              {(
                [
                  { id: "all", label: "全部" },
                  { id: "measurement", label: "观测" },
                  { id: "status", label: "状态" },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={activeFilter === item.id}
                  onClick={() => setGroupFilter(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {pageCount > 1 && (
          <div className="obs-curve-controls">
            <button
              type="button"
              className={`obs-curve-ctrl-btn${autoPlay ? " is-active" : ""}`}
              aria-pressed={autoPlay}
              aria-label={autoPlay ? "暂停轮播" : "自动轮播"}
              title={autoPlay ? "暂停自动轮播" : "开启自动轮播"}
              onClick={() => setAutoPlay((v) => !v)}
            >
              {autoPlay ? <Pause size={11} /> : <Play size={11} />}
            </button>
            <div className="obs-curve-pager">
              <button
                type="button"
                aria-label="上一组"
                onClick={() => setPage((current) => (current - 1 + pageCount) % pageCount)}
              >
                <ChevronLeft size={13} />
              </button>
              <span>
                {safePage + 1} / {pageCount}
              </span>
              <button
                type="button"
                aria-label="下一组"
                onClick={() => setPage((current) => (current + 1) % pageCount)}
              >
                <ChevronRight size={13} />
              </button>
            </div>
          </div>
        )}
      </header>

      <div key={`${activeFilter}-${safePage}`} className="obs-curve-stack">
        {pageStreams.map((stream) => {
          const result = results.get(stream.id);
          const summary = seriesSummary(
            result?.data?.series.find((series) => series.data_stream_id === stream.id),
          );
          const pinned = selectedIds.includes(stream.id);
          const focused = focusedId === stream.id;
          const color = ecoMetricColor(stream.unit);
          const isLoading = Boolean(result?.isFetching && !summary.points.length);

          return (
            <article
              key={stream.id}
              className="obs-curve-card"
              data-pinned={pinned}
              data-focused={focused}
              style={{ "--metric-accent": color } as CSSProperties}
            >
              <div className="obs-curve-card-head">
                <button
                  type="button"
                  className="obs-curve-card-trigger"
                  onClick={() => onInspect(stream.id)}
                  title={`查看「${stream.name}」详细趋势`}
                >
                  <i className="obs-metric-dot" aria-hidden="true" />
                  <span className="obs-curve-card-name">{stream.name}</span>
                  {!isMeasurement(stream) && <em className="obs-curve-tag">状态</em>}
                </button>
                <div className="obs-curve-card-meta">
                  <span className="obs-curve-card-value">
                    <strong>
                      {isLoading && !summary.latest ? (
                        "…"
                      ) : (
                        <AnimatedNumber value={summary.latest?.value} enabled={motionEnabled} />
                      )}
                    </strong>
                    {stream.unit && <small>{stream.unit}</small>}
                  </span>
                  <button
                    type="button"
                    className="obs-pin-btn"
                    aria-pressed={pinned}
                    disabled={!pinned && limitReached}
                    aria-label={pinned ? `取消关注 ${stream.name}` : `关注 ${stream.name}`}
                    title={
                      pinned
                        ? "取消顶部关注"
                        : limitReached
                          ? `最多关注 ${ATLAS_METRIC_LIMIT} 项指标`
                          : "设为顶部关注"
                    }
                    onClick={() => onTogglePin(stream.id)}
                  >
                    <Pin size={12} />
                  </button>
                </div>
              </div>

              <button
                type="button"
                className="obs-curve-plot-btn"
                aria-label={`查看 ${stream.name} 趋势曲线`}
                onClick={() => onInspect(stream.id)}
              >
                <MetricCurveChart
                  points={summary.points}
                  min={summary.min}
                  max={summary.max}
                  color={color}
                  loading={isLoading}
                  startLabel={startLabel}
                  endLabel={endLabel}
                />
              </button>
            </article>
          );
        })}
      </div>

      {pageCount > 1 && (
        <div className="obs-curve-dots" role="tablist" aria-label="曲线轮播页码">
          {Array.from({ length: pageCount }, (_, index) => (
            <button
              key={index}
              type="button"
              role="tab"
              aria-selected={index === safePage}
              aria-label={`第 ${index + 1} 组指标曲线`}
              className={`obs-curve-dot${index === safePage ? " is-active" : ""}`}
              onClick={() => setPage(index)}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function buildSmoothPath(coords: ReadonlyArray<readonly [number, number]>): string {
  if (coords.length === 0) return "";
  if (coords.length === 1) return `M ${coords[0][0].toFixed(1)} ${coords[0][1].toFixed(1)}`;
  let d = `M ${coords[0][0].toFixed(1)} ${coords[0][1].toFixed(1)}`;
  for (let i = 0; i < coords.length - 1; i += 1) {
    const p0 = coords[Math.max(0, i - 1)];
    const p1 = coords[i];
    const p2 = coords[i + 1];
    const p3 = coords[Math.min(coords.length - 1, i + 2)];
    const cp1x = p1[0] + (p2[0] - p0[0]) / 6;
    const cp1y = p1[1] + (p2[1] - p0[1]) / 6;
    const cp2x = p2[0] - (p3[0] - p1[0]) / 6;
    const cp2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d;
}

function MetricCurveChart({
  points,
  min,
  max,
  color,
  loading,
  startLabel,
  endLabel,
}: {
  points: TelemetryPoint[];
  min?: number;
  max?: number;
  color: string;
  loading: boolean;
  startLabel: string;
  endLabel: string;
}) {
  const gradientId = useId();

  const w = 280;
  const h = 68;
  const padTop = 8;
  const padBottom = 8;
  const plotH = h - padTop - padBottom;

  const sampled = useMemo(() => {
    const maxSamples = 40;
    if (points.length <= maxSamples) return points;
    return Array.from({ length: maxSamples }, (_, idx) => {
      const pos = Math.round((idx / (maxSamples - 1)) * (points.length - 1));
      return points[pos];
    });
  }, [points]);

  if (loading) {
    return (
      <div className="obs-curve-canvas is-empty">
        <div className="obs-curve-grid-bg" aria-hidden="true" />
        <span className="obs-curve-empty-label">正在加载曲线…</span>
      </div>
    );
  }

  if (sampled.length === 0) {
    return (
      <div className="obs-curve-canvas is-empty">
        <div className="obs-curve-grid-bg" aria-hidden="true" />
        <span className="obs-curve-empty-label">当前时段暂无曲线数据</span>
        {(startLabel || endLabel) && (
          <div className="obs-curve-axis-x" aria-hidden="true">
            <span>{startLabel}</span>
            <span>{endLabel}</span>
          </div>
        )}
      </div>
    );
  }

  const values = sampled.map((p) => p.value);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo;

  const coords: Array<readonly [number, number]> =
    sampled.length === 1
      ? [
          [0, h / 2],
          [w, h / 2],
        ]
      : sampled.map((p, idx) => {
          const x = (idx / (sampled.length - 1)) * w;
          const y =
            span === 0
              ? h / 2
              : padTop + plotH - ((p.value - lo) / span) * plotH;
          return [x, y] as const;
        });

  const linePath = buildSmoothPath(coords);
  const last = coords[coords.length - 1];
  const areaPath = `${linePath} L ${w} ${h} L 0 ${h} Z`;

  return (
    <div className="obs-curve-canvas">
      <div className="obs-curve-plot-area">
        <svg
          className="obs-curve-svg"
          viewBox={`0 0 ${w} ${h}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity="0.32" />
              <stop offset="85%" stopColor={color} stopOpacity="0.04" />
              <stop offset="100%" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          <line
            x1="0"
            y1={padTop}
            x2={w}
            y2={padTop}
            stroke="rgba(255,255,255,0.06)"
            strokeDasharray="3 4"
          />
          <line
            x1="0"
            y1={h / 2}
            x2={w}
            y2={h / 2}
            stroke="rgba(255,255,255,0.06)"
            strokeDasharray="3 4"
          />
          <line
            x1="0"
            y1={h - padBottom}
            x2={w}
            y2={h - padBottom}
            stroke="rgba(255,255,255,0.07)"
            strokeDasharray="3 4"
          />
          <path d={areaPath} fill={`url(#${gradientId})`} />
          <path
            d={linePath}
            fill="none"
            stroke={color}
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <span
          className="obs-curve-live-dot"
          aria-hidden="true"
          style={{
            left: `${(last[0] / w) * 100}%`,
            top: `${(last[1] / h) * 100}%`,
            background: color,
          }}
        />
      </div>
      <div className="obs-curve-axis-y" aria-hidden="true">
        <span>{numberLabel(max)}</span>
        <span>{numberLabel(min)}</span>
      </div>
      {(startLabel || endLabel) && (
        <div className="obs-curve-axis-x" aria-hidden="true">
          <span>{startLabel}</span>
          <span>{endLabel}</span>
        </div>
      )}
    </div>
  );
}
