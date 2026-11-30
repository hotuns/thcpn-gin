import { adminAtlas, atlasApi as api } from "./atlas-api";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  Compass,
  ExternalLink,
  Maximize2,
  Minimize2,
  Network,
  PanelBottomClose,
  PanelBottomOpen,
  Pause,
  Pin,
  Play,
  RadioTower,
  Signal,
  SignalHigh,
  SignalLow,
  SignalMedium,
  SlidersHorizontal,
} from "lucide-react";
import { formatApiError, type DeviceMapItem } from "@thcpn/api";
import { workspaceQueryKey } from "@thcpn/workspace";
import type { AtlasScreenProps } from "./atlas-screen-props";
import { ATLAS_METRIC_LIMIT } from "./atlas-metric-preferences";
import { reportingCounts } from "./atlas-health";
import { located, seriesSummary } from "./atlas-model";
import { useAtlasDevice } from "./use-atlas-device";
import { EcoTrendViewer } from "./eco-trend-viewer";
import { AnimatedNumber } from "./eco-animated-number";
import { SlidingTabs } from "./atlas-sliding-tabs";
import "./network-ops-screen.css";

const TIME_RANGES = [
  { value: "24", label: "24h" },
  { value: "168", label: "7d" },
  { value: "720", label: "30d" },
] as const;

/**
 * Template 3: 组网拓扑运维 (Network Ops)
 * Tactical Charcoal & Warm Copper-Gold Horizontal Split:
 * - Upper 54%: Unobstructed Panoramic 3D LoRa Topology Map + Quick-Hop Gateway Rail
 * - Lower 46%: Full-Width 3-Column Tactical Command Dock (Node RSSI Matrix + Readout Tiles + Waveform)
 */
export function NetworkOpsScreen(props: AtlasScreenProps) {
  const [dockCollapsed, setDockCollapsed] = useState(() => props.config.layout === "map");
  const [hours, setHours] = useState(() => props.config.trend_hours ?? 24);

  useEffect(() => {
    setDockCollapsed(props.config.layout === "map");
  }, [props.config.layout]);

  useEffect(() => {
    if (props.config.trend_hours) setHours(props.config.trend_hours);
  }, [props.config.trend_hours]);

  const selected = props.selectedDevice;
  const hasCoords = selected ? located(selected) : false;
  const coordLabel = hasCoords
    ? `${Math.abs(selected!.latitude!).toFixed(4)}°${selected!.latitude! >= 0 ? "N" : "S"} · ${Math.abs(selected!.longitude!).toFixed(4)}°${selected!.longitude! >= 0 ? "E" : "W"}`
    : selected?.asset_no || "LORAWAN MESH NETWORK";
  const subtitle =
    props.config.description?.trim() ||
    (selected ? `${selected.name} · ${coordLabel}` : "FIELD TOPOLOGY & SIGNAL COMMAND");
  const isScoped = adminAtlas || Boolean(props.config.site_ids?.length || props.config.device_ids?.length);

  const physical = useMemo(
    () => props.devices.filter((d) => !d.gateway_device_id),
    [props.devices],
  );
  const filteredPhysical = useMemo(
    () =>
      physical.filter(
        (d) =>
          props.kind === "all" ||
          (props.kind === "network"
            ? ["gateway", "gateway_node"].includes(d.device_type)
            : d.device_type === props.kind),
      ),
    [physical, props.kind],
  );

  return (
    <div
      className={`eco-screen nops-screen${dockCollapsed ? " nops-dock-collapsed" : ""}`}
      data-scene="network-ops"
      data-editing={props.editing ? "true" : "false"}
      data-observatory-motion={props.motion.enabled ? "running" : "paused"}
    >
      {/* Top Tactical Command Bar */}
      <header className="nops-header">
        <div className="nops-header-left">
          <button
            type="button"
            className="nops-icon-btn"
            onClick={props.onBack}
            aria-label={props.backLabel}
            title={props.backLabel}
          >
            <ArrowLeft size={16} />
          </button>
          <div className="nops-badge" aria-hidden="true">
            <i />
            <span>TOPOLOGY OPS</span>
          </div>
          {props.viewSwitcher ? (
            props.viewSwitcher(subtitle, true)
          ) : (
            <div className="nops-fallback-title">
              <h1>{props.title}</h1>
              <p>
                <Compass size={11} />
                <span>{subtitle}</span>
              </p>
            </div>
          )}
        </div>

        <div className="nops-header-right">
          {props.config.show_overview !== false && (
            <NetworkTopKpis
              workspaceId={props.workspaceId}
              devices={physical}
              scoped={isScoped}
              motionEnabled={props.motion.enabled}
            />
          )}
          <OpsClock />
          <nav className="nops-actions" aria-label="大屏操作">
            {props.editDeviceAction}
            {props.canManage && (
              <button
                type="button"
                className={`nops-customize-btn${props.editing ? " is-active" : ""}`}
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
              className={`nops-icon-btn${dockCollapsed ? " is-active" : ""}`}
              aria-pressed={dockCollapsed}
              onClick={() => setDockCollapsed((v) => !v)}
              aria-label={dockCollapsed ? "展开观测面板" : "地图专注模式"}
              title={dockCollapsed ? "展开底部指挥舱" : "收起底部指挥舱"}
            >
              {dockCollapsed ? <PanelBottomOpen size={15} /> : <PanelBottomClose size={15} />}
            </button>
            <button
              type="button"
              className="nops-icon-btn"
              onClick={() => window.open(window.location.href, "_blank", "noopener,noreferrer")}
              aria-label="新窗口打开"
            >
              <ExternalLink size={14} />
            </button>
            <button
              type="button"
              className="nops-icon-btn"
              onClick={props.motion.toggle}
              disabled={props.motion.reduced}
              aria-label={props.motion.paused ? "播放动画" : "暂停动画"}
            >
              {props.motion.paused ? <Play size={14} /> : <Pause size={14} />}
            </button>
            <button
              type="button"
              className="nops-icon-btn"
              onClick={props.onFullscreen}
              aria-label={props.presenting ? "退出全屏" : "全屏"}
            >
              {props.presenting ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
          </nav>
        </div>
      </header>

      {/* Upper Stage: Wide Unobstructed Panoramic Topology Map */}
      <div className="nops-map-stage">
        {props.map}

        {/* Floating Quick-Hop Gateway & Category Rail */}
        <div className="nops-quick-rail" aria-label="快速切换网关与站点">
          <div className="nops-kind-chips">
            {(
              [
                ["all", "全部"],
                ["network", "组网站"],
                ["standalone", "标准站"],
                ["carbon_sink", "碳汇"],
              ] as const
            ).map(([k, label]) => (
              <button
                type="button"
                key={k}
                aria-pressed={props.kind === k}
                onClick={() => props.onKindChange(k)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="nops-station-pills">
            {filteredPhysical.slice(0, 8).map((item) => {
              const active = selected?.device_id === item.device_id;
              return (
                <button
                  type="button"
                  key={item.device_id}
                  className={`nops-station-pill${active ? " is-active" : ""}`}
                  onClick={() => props.onSelect(item.device_id)}
                >
                  {item.device_type === "gateway" ? (
                    <Network size={12} />
                  ) : (
                    <RadioTower size={12} />
                  )}
                  <span>{item.name}</span>
                </button>
              );
            })}
          </div>

          <select
            className="nops-sr-select"
            aria-label="选择观测设备"
            value={selected?.device_id ?? ""}
            onChange={(e) => props.onSelect(e.target.value)}
          >
            {filteredPhysical.map((d) => (
              <option key={d.device_id} value={d.device_id}>
                {d.name} · {d.asset_no}
              </option>
            ))}
          </select>
        </div>

        {props.config.show_legend !== false && (
          <div className="nops-legend" aria-label="地图图例">
            <span><i className="nops-lg-gw" />主网关</span>
            <span><i className="nops-lg-node" />林下节点</span>
            <span><i className="nops-lg-arc" />LoRa 射频链路</span>
          </div>
        )}
      </div>

      {/* Lower Stage: Full-Width 3-Column Tactical Command Dock */}
      {!dockCollapsed && (
        <section className="nops-dock" aria-label="组网指挥底舱">
          {selected ? (
            <NetworkBottomDock
              key={selected.device_id}
              {...props}
              device={selected}
              stations={filteredPhysical}
              hours={hours}
              onHoursChange={setHours}
            />
          ) : (
            <div className="nops-dock-empty">
              <Network size={24} />
              <span>选择上方网关或站点以展开拓扑信号与遥测底舱</span>
            </div>
          )}
        </section>
      )}

      {props.warning && (
        <div className="nops-warning" role="alert">
          {props.warning}
        </div>
      )}
      {props.settings}
    </div>
  );
}

function NetworkTopKpis({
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
  const gateways = devices.filter((d) => d.device_type === "gateway").length;
  const fmt = (v: number) => new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 }).format(v);

  return (
    <div className="nops-kpis" aria-label="观测总览">
      <div className="nops-kpi">
        <small>DEVICES</small>
        <strong>
          <AnimatedNumber value={total} enabled={motionEnabled} formatter={fmt} />
        </strong>
      </div>
      <div className="nops-kpi">
        <small>GATEWAYS</small>
        <strong>
          <AnimatedNumber value={gateways} enabled={motionEnabled} formatter={fmt} />
        </strong>
      </div>
      <div className="nops-kpi is-copper">
        <small>REPORTING</small>
        <strong>
          <AnimatedNumber value={reporting} enabled={motionEnabled} formatter={fmt} />
        </strong>
      </div>
    </div>
  );
}

function NetworkBottomDock(
  props: AtlasScreenProps & {
    device: DeviceMapItem;
    stations: DeviceMapItem[];
    hours: number;
    onHoursChange: (h: number) => void;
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

  const { isGateway, nodes, nodeKey, metrics, selected, visible, results, range } = model;
  const nodeIndices =
    nodes.data?.items.flatMap((n) =>
      n.target.kind === "gateway_node" ? [n.target.node_index] : [],
    ) ?? [];
  const nodeRuntime = useQuery({
    queryKey: workspaceQueryKey(
      props.workspaceId,
      "device",
      props.device.device_id,
      "node-runtime",
      nodeIndices.join(","),
    ),
    queryFn: () => api.devices.nodeRuntime(props.device.device_id, nodeIndices),
    enabled: Boolean(isGateway && nodeIndices.length),
    staleTime: 60000,
    retry: false,
  });

  const focusedMetricId = metrics.some((s) => s.id === model.focusedChart)
    ? model.focusedChart
    : visible[0]?.id ?? metrics[0]?.id ?? null;

  return (
    <div className="nops-dock-grid">
      {/* Dock Column 1: Gateway & LoRa Node RSSI Signal Matrix */}
      <div className="nops-col nops-col-topology">
        <header className="nops-col-head">
          <div>
            <span>01 / LINK & NODE MATRIX</span>
            <h3>{isGateway ? `${props.device.name} · 组网节点` : "接入站点矩阵"}</h3>
          </div>
          {isGateway && (
            <select
              className="nops-node-select"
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
        </header>

        <div className="nops-matrix-scroll">
          {isGateway ? (
            <>
              <button
                type="button"
                className={`nops-matrix-row is-gateway${nodeKey === "gateway" ? " is-selected" : ""}`}
                onClick={() => {
                  model.setNodeKey("gateway");
                  props.onSelectNode("gateway");
                }}
              >
                <span className="nops-row-name">
                  <Network size={13} />
                  <b>{props.device.name}（主网关）</b>
                </span>
                <em className="nops-sn">{props.device.asset_no || "GW"}</em>
              </button>
              {nodes.data?.items.map((node) => {
                const rt = nodeRuntime.data?.items.find((i) => i.key === node.key);
                const rssi = rt?.error ? undefined : rt?.rssi;
                const snr = rt?.error ? undefined : rt?.snr;
                const Icon =
                  rssi == null
                    ? Signal
                    : rssi >= -80
                      ? SignalHigh
                      : rssi >= -100
                        ? SignalMedium
                        : SignalLow;
                const active = nodeKey === node.key;
                return (
                  <button
                    type="button"
                    key={node.key}
                    className={`nops-matrix-row${active ? " is-selected" : ""}`}
                    onClick={() => {
                      model.setNodeKey(node.key);
                      props.onSelectNode(node.key);
                    }}
                  >
                    <span className="nops-row-name">
                      <i className="nops-dot" />
                      <b>{node.name}</b>
                    </span>
                    <span className="nops-rssi">
                      <Icon size={13} />
                      {rssi != null ? `${rssi} dBm` : "—"}
                      {snr != null && <small>SNR {snr}</small>}
                    </span>
                    <em className="nops-sn">{node.asset_no || "—"}</em>
                  </button>
                );
              })}
              {nodes.data && nodes.data.items.length === 0 && (
                <p className="nops-muted">该网关下暂无挂载节点</p>
              )}
            </>
          ) : (
            props.stations.map((st) => (
              <button
                type="button"
                key={st.device_id}
                className={`nops-matrix-row${st.device_id === props.device.device_id ? " is-selected" : ""}`}
                onClick={() => props.onSelect(st.device_id)}
              >
                <span className="nops-row-name">
                  <RadioTower size={13} />
                  <b>{st.name}</b>
                </span>
                <em className="nops-sn">{st.asset_no || "—"}</em>
              </button>
            ))
          )}
        </div>
      </div>

      {/* Dock Column 2: Tactical Readout Bricks + Inline Pinning */}
      <div className="nops-col nops-col-readouts">
        <header className="nops-col-head">
          <div>
            <span>02 / TELEMETRY READOUTS</span>
            <h3>核心监测读数</h3>
          </div>
          <small className="nops-pin-count">
            已置顶 {selected.length}/{ATLAS_METRIC_LIMIT}
          </small>
        </header>

        {model.streams.error ? (
          <p className="nops-muted" role="alert">
            {formatApiError(model.streams.error).message}
          </p>
        ) : !metrics.length ? (
          <p className="nops-muted">当前设备暂无遥测指标</p>
        ) : (
          <div className="nops-readout-scroll">
            <div className="nops-brick-grid" aria-label="关注指标">
              {(visible.length ? visible : metrics.slice(0, 4)).map((stream) => {
                const summary = seriesSummary(
                  results.get(stream.id)?.data?.series.find((s) => s.data_stream_id === stream.id),
                );
                const isFocused = focusedMetricId === stream.id;
                return (
                  <button
                    type="button"
                    key={stream.id}
                    className={`nops-brick${isFocused ? " is-focused" : ""}`}
                    onClick={() => model.setFocusedChart(stream.id)}
                  >
                    <span className="nops-brick-label">{stream.name}</span>
                    <strong className="nops-brick-val">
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

            <div className="nops-all-pills">
              {metrics.map((stream) => {
                const pinned = selected.includes(stream.id);
                const limitReached = selected.length >= ATLAS_METRIC_LIMIT;
                return (
                  <button
                    type="button"
                    key={stream.id}
                    className={`nops-pin-pill${pinned ? " is-pinned" : ""}`}
                    disabled={!pinned && limitReached}
                    aria-pressed={pinned}
                    aria-label={pinned ? `取消关注 ${stream.name}` : `关注 ${stream.name}`}
                    onClick={() => model.togglePin(stream.id)}
                  >
                    <Pin size={10} />
                    <span>{stream.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Dock Column 3: Temporal Signal Waveform */}
      {props.config.show_trends !== false && (
        <div className="nops-col nops-col-waveform">
          <header className="nops-col-head">
            <div>
              <span>03 / SIGNAL WAVEFORM</span>
              <h3>时序趋势波形</h3>
            </div>
            <SlidingTabs
              className="nops-time-tabs"
              ariaLabel="时间范围"
              motionEnabled={props.motion.enabled}
              value={String(model.hours)}
              onChange={(v) => model.setHours(Number(v))}
              items={TIME_RANGES.map((r) => ({ value: r.value, label: r.label }))}
            />
          </header>

          <div className="nops-waveform-box">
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
              <p className="nops-muted">选择网关或节点指标以绘制波形</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function OpsClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <time className="nops-clock" dateTime={now.toISOString()}>
      <span>{now.toLocaleTimeString("zh-CN", { hour12: false })}</span>
    </time>
  );
}
