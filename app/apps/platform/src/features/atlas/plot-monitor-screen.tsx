import { adminAtlas, atlasApi as api } from "./atlas-api";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  Camera,
  Compass,
  ExternalLink,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Pin,
  Play,
  RadioTower,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { formatApiError, isMeasurement, type DeviceMapItem } from "@thcpn/api";
import { workspaceQueryKey } from "@thcpn/workspace";
import type { AtlasScreenProps } from "./atlas-screen-props";
import { ATLAS_METRIC_LIMIT } from "./atlas-metric-preferences";
import { reportingCounts } from "./atlas-health";
import { located, seriesSummary } from "./atlas-model";
import { useAtlasDevice } from "./use-atlas-device";
import { EcoTrendViewer } from "./eco-trend-viewer";
import { AtlasMedia } from "./atlas-media";
import { AnimatedNumber } from "./eco-animated-number";
import { SlidingTabs } from "./atlas-sliding-tabs";
import "./plot-monitor-screen.css";

const TIME_RANGES = [
  { value: "24", label: "24小时" },
  { value: "168", label: "7天" },
  { value: "720", label: "30天" },
] as const;

const DEVICE_TYPES = [
  { kind: "all", label: "全部" },
  { kind: "standalone", label: "标准站" },
  { kind: "network", label: "组网" },
  { kind: "carbon_sink", label: "碳汇" },
  { kind: "camera", label: "监控" },
] as const;

/**
 * Template 2: 样地精细监测 (Plot Monitor)
 * Light Ivory Archival Paper & Pine Green 3-Column Scientific Bento Workbench:
 * - Top Editorial Header + Full-width Horizontal KPI Ribbon
 * - Left: Station & Node Ledger
 * - Center: Framed Spatial Map (top) + Wide Multi-Metric Analytical Time-Series Chart (bottom)
 * - Right: Pinned Spotlight & Full Observation Ledger + Field Imagery Strip
 */
export function PlotMonitorScreen(props: AtlasScreenProps) {
  const [mapPriority, setMapPriority] = useState(() => props.config.layout === "map");
  const [hours, setHours] = useState(() => props.config.trend_hours ?? 168);
  const [search, setSearch] = useState("");

  useEffect(() => {
    setMapPriority(props.config.layout === "map");
  }, [props.config.layout]);

  useEffect(() => {
    if (props.config.trend_hours) setHours(props.config.trend_hours);
  }, [props.config.trend_hours]);

  const selected = props.selectedDevice;
  const hasCoords = selected ? located(selected) : false;
  const coordLabel = hasCoords
    ? `${Math.abs(selected!.latitude!).toFixed(4)}°${selected!.latitude! >= 0 ? "N" : "S"} · ${Math.abs(selected!.longitude!).toFixed(4)}°${selected!.longitude! >= 0 ? "E" : "W"}`
    : selected?.asset_no || "ECOLOGICAL PLOT RESEARCH";
  const subtitle =
    props.config.description?.trim() ||
    (selected ? `${selected.name} · ${coordLabel}` : "FIELD NOTES · 样地长期生态定位观测");
  const isScoped = adminAtlas || Boolean(props.config.site_ids?.length || props.config.device_ids?.length);
  const showOverview = props.config.show_overview !== false && !mapPriority;

  const physical = useMemo(
    () => props.devices.filter((d) => !d.gateway_device_id),
    [props.devices],
  );
  const q = search.trim().toLocaleLowerCase();
  const filteredDevices = useMemo(
    () =>
      physical.filter(
        (d) =>
          (props.kind === "all" ||
            (props.kind === "network"
              ? ["gateway", "gateway_node"].includes(d.device_type)
              : d.device_type === props.kind)) &&
          (!q || `${d.name} ${d.asset_no ?? ""}`.toLocaleLowerCase().includes(q)),
      ),
    [physical, props.kind, q],
  );

  return (
    <div
      className={`eco-screen pm-screen${mapPriority ? " pm-map-priority" : ""}`}
      data-scene="plot-monitor"
      data-editing={props.editing ? "true" : "false"}
      data-observatory-motion={props.motion.enabled ? "running" : "paused"}
    >
      {/* Row 1: Light Ivory Editorial Masthead */}
      <header className="pm-header">
        <div className="pm-header-left">
          <button
            type="button"
            className="pm-icon-btn"
            onClick={props.onBack}
            aria-label={props.backLabel}
            title={props.backLabel}
          >
            <ArrowLeft size={16} />
          </button>
          <div className="pm-edition-mark" aria-hidden="true">
            <span>RESEARCH</span>
            <b>PLOT</b>
          </div>
          <div className="pm-switcher-wrap">
            {props.viewSwitcher ? (
              props.viewSwitcher(subtitle, true)
            ) : (
              <div className="pm-fallback-title">
                <h1>{props.title}</h1>
                <p>
                  <Compass size={11} />
                  <span>{subtitle}</span>
                </p>
              </div>
            )}
          </div>
        </div>

        <div className="pm-header-right">
          {showOverview && (
            <PlotInlineKpis
              workspaceId={props.workspaceId}
              devices={physical}
              scoped={isScoped}
              motionEnabled={props.motion.enabled}
            />
          )}
          <PlotClock />
          <nav className="pm-actions" aria-label="大屏操作">
            {props.editDeviceAction}
            {props.canManage && (
              <button
                type="button"
                className={`pm-customize-btn${props.editing ? " is-active" : ""}`}
                aria-pressed={Boolean(props.editing)}
                onClick={props.onEdit}
                aria-label="编辑大屏"
              >
                <SlidersHorizontal size={14} />
                <span>{props.editing ? "收起编辑" : "自定义"}</span>
              </button>
            )}
            <button
              type="button"
              className={`pm-icon-btn${mapPriority ? " is-active" : ""}`}
              aria-pressed={mapPriority}
              onClick={() => setMapPriority((v) => !v)}
              aria-label={mapPriority ? "展开观测面板" : "地图专注模式"}
              title={mapPriority ? "展开观测面板" : "地图专注模式"}
            >
              {mapPriority ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
            </button>
            <button
              type="button"
              className="pm-icon-btn"
              onClick={() => window.open(window.location.href, "_blank", "noopener,noreferrer")}
              aria-label="新窗口打开"
              title="新窗口打开"
            >
              <ExternalLink size={14} />
            </button>
            <button
              type="button"
              className="pm-icon-btn"
              onClick={props.motion.toggle}
              disabled={props.motion.reduced}
              aria-label={props.motion.paused ? "播放动画" : "暂停动画"}
            >
              {props.motion.paused ? <Play size={14} /> : <Pause size={14} />}
            </button>
            <button
              type="button"
              className="pm-icon-btn"
              onClick={props.onFullscreen}
              aria-label={props.presenting ? "退出全屏" : "全屏"}
            >
              {props.presenting ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
          </nav>
        </div>
      </header>

      {/* Row 2: 3-Column Bento Analytical Workbench */}
      <div className="pm-workbench">
        {!mapPriority && (
          <aside className="pm-card pm-catalog" aria-label="样地站点目录">
            <div className="pm-card-head">
              <div>
                <span className="pm-eyebrow">01 / STATION INDEX</span>
                <h2>样地与观测站</h2>
              </div>
              <em className="pm-count-badge">{filteredDevices.length}</em>
            </div>

            <div className="pm-type-pills" role="group" aria-label="设备类型">
              {DEVICE_TYPES.map((item) => (
                <button
                  type="button"
                  key={item.kind}
                  aria-pressed={props.kind === item.kind}
                  onClick={() => props.onKindChange(item.kind)}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <label className="pm-search">
              <Search size={13} />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="检索站点名称或资产号"
                aria-label="搜索设备"
              />
              {search && (
                <button type="button" onClick={() => setSearch("")} aria-label="清空">
                  <X size={12} />
                </button>
              )}
            </label>

            {/* Hidden select preserves accessibility & test compatibility */}
            <select
              className="pm-sr-select"
              aria-label="选择观测设备"
              value={selected?.device_id ?? ""}
              onChange={(e) => props.onSelect(e.target.value)}
            >
              {filteredDevices.map((d) => (
                <option key={d.device_id} value={d.device_id}>
                  {d.name} · {d.asset_no}
                </option>
              ))}
            </select>

            <div className="pm-station-list">
              {filteredDevices.map((item) => {
                const active = selected?.device_id === item.device_id;
                return (
                  <button
                    type="button"
                    key={item.device_id}
                    className={`pm-station-row${active ? " is-active" : ""}`}
                    aria-pressed={active}
                    onClick={() => props.onSelect(item.device_id)}
                  >
                    <div className="pm-station-row-main">
                      <strong>{item.name}</strong>
                      <small>{item.asset_no || "—"}</small>
                    </div>
                    <span className="pm-station-tag">
                      {item.device_type === "gateway"
                        ? "组网"
                        : item.device_type === "carbon_sink"
                          ? "碳汇"
                          : item.device_type === "camera"
                            ? "监控"
                            : "标准"}
                    </span>
                  </button>
                );
              })}
              {filteredDevices.length === 0 && (
                <p className="pm-empty-note">当前筛选条件下无站点</p>
              )}
            </div>
          </aside>
        )}

        {selected ? (
          <PlotCenterAndLedger
            key={selected.device_id}
            {...props}
            device={selected}
            hours={hours}
            onHoursChange={setHours}
            mapPriority={mapPriority}
          />
        ) : (
          <>
            <main className="pm-center-stage">
              <section className="pm-card pm-map-card" style={{ flex: 1 }}>
                <div className="pm-card-head">
                  <div>
                    <span className="pm-eyebrow">02 / SPATIAL FIELD</span>
                    <h2>样地空间分布</h2>
                  </div>
                </div>
                <div className="pm-map-frame">{props.map}</div>
              </section>
            </main>
            {!mapPriority && (
              <aside className="pm-card pm-ledger">
                <div className="pm-empty-box">
                  <RadioTower size={26} />
                  <span>从左侧台账或地图选择站点查看长期序列</span>
                </div>
              </aside>
            )}
          </>
        )}
      </div>

      {props.warning && (
        <div className="pm-warning" role="alert">
          {props.warning}
        </div>
      )}
      {props.settings}
    </div>
  );
}

function PlotInlineKpis({
  workspaceId,
  devices,
  scoped,
  motionEnabled,
}: {
  workspaceId: string;
  devices: DeviceMapItem[];
  scoped: boolean;
  motionEnabled: boolean;
}) {
  const ids = useMemo(() => devices.map((d) => d.device_id).sort(), [devices]);
  const overview = useQuery({
    queryKey: workspaceQueryKey(workspaceId, "dashboard", "7"),
    queryFn: () => api.dashboard(workspaceId, 7),
    enabled: !scoped,
    staleTime: 30000,
    retry: false,
  });
  const runtime = useQuery({
    queryKey: workspaceQueryKey(workspaceId, "atlas", "runtime", ids.join(",")),
    queryFn: () => api.devices.runtime(ids),
    enabled: scoped && ids.length > 0,
    staleTime: 60000,
    retry: false,
  });

  const counts = reportingCounts(ids, runtime.data, Date.now());
  const total = scoped ? devices.length : overview.data?.devices.total;
  const reporting = scoped
    ? runtime.data && !runtime.isError && counts.unknown < counts.total
      ? counts.normal
      : undefined
    : overview.data?.devices.reporting;
  const daily = scoped ? undefined : overview.data?.records.today.value;
  const ratio =
    total && reporting != null ? (reporting / Math.max(1, total)) * 100 : undefined;
  const fmt = (v: number) => new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 }).format(v);

  return (
    <div className="pm-inline-kpis" aria-label="观测总览">
      {[
        { label: "接入站点", value: total, fmt },
        { label: "正常上报", value: reporting, fmt },
        ...(!scoped ? [{ label: "今日记录", value: daily, fmt }] : []),
        {
          label: "在线率",
          value: ratio,
          fmt: (v: number) => `${v.toFixed(0)}%`,
        },
      ].map((stat) => (
        <div className="pm-inline-kpi" key={stat.label}>
          <span>{stat.label}</span>
          <strong>
            <AnimatedNumber value={stat.value} enabled={motionEnabled} formatter={stat.fmt} />
          </strong>
        </div>
      ))}
    </div>
  );
}

function PlotCenterAndLedger(
  props: AtlasScreenProps & {
    device: DeviceMapItem;
    hours: number;
    onHoursChange: (h: number) => void;
    mapPriority: boolean;
  },
) {
  const model = useAtlasDevice({
    device: props.device,
    workspaceId: props.workspaceId,
    config: props.config,
    boardId: props.boardId,
    selectedNodeKey: props.selectedNodeKey,
    onNodeChange: props.onSelectNode,
    hours: props.hours,
    onHoursChange: props.onHoursChange,
    onLivePinCodes: props.onLivePinCodes,
  });

  const [assetPhotos, setAssetPhotos] = useState(false);
  const { metrics, selected, visible, results, range, nodes, isGateway, nodeKey } = model;
  const showTrends = props.config.show_trends !== false && !props.mapPriority;
  const showImages = props.config.show_images !== false;

  const focusedMetricId = metrics.some((s) => s.id === model.focusedChart)
    ? model.focusedChart
    : visible[0]?.id ?? metrics[0]?.id ?? null;

  const imageStreams = useMemo(
    () =>
      (model.node?.streams ?? (isGateway && nodeKey !== "gateway" ? [] : model.catalog)).filter(
        (s) =>
          s.type === "image" &&
          s.status === "active" &&
          (model.node || s.device_id === model.imageDevice),
      ),
    [model.node, isGateway, nodeKey, model.catalog, model.imageDevice],
  );
  const restrictToStreams =
    model.node?.target.kind === "gateway_node" ||
    (isGateway && nodeKey !== "gateway" && !model.node);

  return (
    <>
      <main className="pm-center-stage">
        {/* Center Upper: Framed Analytical Field Map */}
        <section className="pm-card pm-map-card">
          <div className="pm-card-head">
            <div>
              <span className="pm-eyebrow">02 / SPATIAL PLOT FIELD</span>
              <h2>
                样地空间定位 · <em>{props.device.name}</em>
              </h2>
            </div>
            {props.config.show_legend !== false && (
              <div className="pm-inline-legend" aria-label="地图图例">
                <span><i className="pm-dot-gw" />网关</span>
                <span><i className="pm-dot-node" />节点</span>
                <span><i className="pm-dot-link" />链路</span>
              </div>
            )}
          </div>
          <div className="pm-map-frame">{props.map}</div>
        </section>

        {/* Center Lower: Wide-Format Multi-Metric Analytical Time-Series Plot */}
        {showTrends && (
          <section className="pm-card pm-chart-card" aria-label="多指标趋势分析">
            <div className="pm-card-head">
              <div>
                <span className="pm-eyebrow">03 / TEMPORAL TIME-SERIES</span>
                <h2>多指标时序对比曲线</h2>
              </div>
              <SlidingTabs
                className="pm-time-tabs"
                ariaLabel="时间范围"
                motionEnabled={props.motion.enabled}
                value={String(model.hours)}
                onChange={(v) => model.setHours(Number(v))}
                items={TIME_RANGES.map((r) => ({ value: r.value, label: r.label }))}
              />
            </div>
            <div className="pm-chart-stage">
              {metrics.length > 0 ? (
                <EcoTrendViewer
                  fullHeight
                  motionEnabled={props.motion.enabled}
                  streams={metrics}
                  results={results}
                  range={range}
                  focusedId={focusedMetricId}
                  onFocus={model.setFocusedChart}
                  compareIds={model.compareIds}
                  onToggleCompare={model.toggleCompare}
                />
              ) : (
                <div className="pm-empty-box">暂无时序指标数据</div>
              )}
            </div>
          </section>
        )}
      </main>

      {/* Right Column: Observation Ledger + Inline Pinning + Field Imagery */}
      {!props.mapPriority && (
        <aside className="pm-card pm-ledger" aria-label="观测实测台账">
          <div className="pm-card-head">
            <div>
              <span className="pm-eyebrow">04 / OBSERVATION LEDGER</span>
              <h2>实测指标台账</h2>
            </div>
            {isGateway && (
              <select
                className="pm-node-select"
                aria-label="选择节点"
                value={nodeKey}
                onChange={(e) => {
                  model.setNodeKey(e.target.value);
                  model.setChosen(null);
                  props.onSelectNode(e.target.value);
                }}
              >
                <option value="gateway">网关本体</option>
                {nodes.data?.items.map((n) => (
                  <option key={n.key} value={n.key}>
                    {n.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {model.streams.error || nodes.error ? (
            <p className="pm-empty-note" role="alert">
              {formatApiError(model.streams.error ?? nodes.error).message}
            </p>
          ) : !metrics.length ? (
            <div className="pm-empty-box">当前站点暂无观测指标</div>
          ) : (
            <div className="pm-ledger-scroll">
              {visible.length > 0 && (
                <div className="pm-spotlight-grid" aria-label="关注指标">
                  {visible.map((stream) => {
                    const summary = seriesSummary(
                      results.get(stream.id)?.data?.series.find((s) => s.data_stream_id === stream.id),
                    );
                    const isFocused = focusedMetricId === stream.id;
                    return (
                      <button
                        type="button"
                        key={stream.id}
                        className={`pm-spotlight-tile${isFocused ? " is-focused" : ""}`}
                        onClick={() => model.setFocusedChart(stream.id)}
                      >
                        <span className="pm-tile-name">{stream.name}</span>
                        <strong className="pm-tile-val">
                          <AnimatedNumber
                            value={summary.latest?.value}
                            enabled={props.motion.enabled}
                          />
                          <small>{stream.unit}</small>
                        </strong>
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="pm-table-section">
                <div className="pm-subhead">
                  <span>全部采集与状态指标 ({metrics.length})</span>
                  <small>点击曲线切换 · 图钉置顶</small>
                </div>
                {metrics
                  .slice()
                  .sort((a, b) => Number(isMeasurement(b)) - Number(isMeasurement(a)))
                  .map((stream) => {
                    const summary = seriesSummary(
                      results.get(stream.id)?.data?.series.find((s) => s.data_stream_id === stream.id),
                    );
                    const pinned = selected.includes(stream.id);
                    const limitReached = selected.length >= ATLAS_METRIC_LIMIT;
                    return (
                      <div
                        key={stream.id}
                        className={`pm-metric-row${focusedMetricId === stream.id ? " is-focused" : ""}`}
                      >
                        <button
                          type="button"
                          className="pm-metric-main"
                          onClick={() => model.setFocusedChart(stream.id)}
                        >
                          <span className="pm-metric-label">{stream.name}</span>
                          <strong className="pm-metric-num">
                            <AnimatedNumber
                              value={summary.latest?.value}
                              enabled={props.motion.enabled}
                            />
                            <small>{stream.unit}</small>
                          </strong>
                        </button>
                        <button
                          type="button"
                          className={`pm-pin-btn${pinned ? " is-pinned" : ""}`}
                          aria-pressed={pinned}
                          disabled={!pinned && limitReached}
                          aria-label={pinned ? `取消关注 ${stream.name}` : `关注 ${stream.name}`}
                          onClick={() => model.togglePin(stream.id)}
                        >
                          <Pin size={12} />
                        </button>
                      </div>
                    );
                  })}
              </div>

              {showImages && (
                <div className="pm-media-section" data-testid="filmstrip">
                  <div className="pm-subhead">
                    <span>样地实景影像</span>
                    <button
                      type="button"
                      className="pm-photo-mode-btn"
                      onClick={() => setAssetPhotos((v) => !v)}
                    >
                      <Camera size={12} />
                      {assetPhotos ? "切换采集图" : "查看资产照"}
                    </button>
                  </div>
                  <div className="pm-media-box">
                    <AtlasMedia
                      key={`${nodeKey}:${assetPhotos}`}
                      appearance="atlas"
                      workspaceId={props.workspaceId}
                      deviceId={assetPhotos ? props.device.device_id : model.imageDevice}
                      assetDeviceId={props.device.device_id}
                      streams={imageStreams}
                      restrictToStreams={restrictToStreams}
                      range={range}
                      asset={assetPhotos}
                      pageSize={2}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </aside>
      )}
    </>
  );
}

function PlotClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <time className="pm-clock" dateTime={now.toISOString()}>
      <small>
        {now.getFullYear()}.{String(now.getMonth() + 1).padStart(2, "0")}.
        {String(now.getDate()).padStart(2, "0")}
      </small>
      <span>{now.toLocaleTimeString("zh-CN", { hour12: false })}</span>
    </time>
  );
}
