import { deviceBusinessCategories, resolveDeviceBusinessType, formatApiError, type DeviceMapItem } from "@thcpn/api";
import { useLocale } from "@thcpn/i18n";
import { isAtlasStation, matchesAtlasCategory } from "./atlas-model";
import { atlasApi as api } from "./atlas-api";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { TopologyGlyph } from "@thcpn/device-map";
import { workspaceQueryKey } from "@thcpn/workspace";
import {
  Activity,
  ArrowLeft,
  ChevronRight,
  Database,
  Gauge,
  RadioTower,
  Search,
  Signal,
  SignalHigh,
  SignalLow,
  SignalMedium,
  X,
} from "lucide-react";
import { reportingCounts } from "./atlas-health";
import { ObservatoryAutoScroll } from "../../shared/observatory/observatory-motion";
import { AnimatedNumber } from "./eco-animated-number";
import { SlidingTabs } from "./atlas-sliding-tabs";
import "./eco-directory.css";

const types = deviceBusinessCategories.filter(kind => kind !== "all");

function DeviceKindIcon({ type, size = 16 }: { type: string; size?: number }) {
  return <TopologyGlyph type={type} size={size} />;
}

export function EcoDirectory({
  workspaceId,
  devices,
  selectedDevice,
  selectedNodeKey,
  onSelect,
  onSelectNode,
  kind,
  onKindChange,
  scoped = false,
  showOverview = true,
  motionEnabled = false,
  revealed = true,
}: {
  workspaceId: string;
  devices: DeviceMapItem[];
  selectedDevice?: DeviceMapItem;
  selectedNodeKey: string;
  onSelect: (id: string) => void;
  onSelectNode: (key: string) => void;
  kind: string;
  onKindChange: (kind: string) => void;
  scoped?: boolean;
  showOverview?: boolean;
  motionEnabled?: boolean;
  revealed?: boolean;
}) {
  const [search, setSearch] = useState("");
  const { t } = useLocale();
  const physical = useMemo(() => devices.filter(isAtlasStation), [devices]);
  const ids = physical.map((device) => device.device_id).sort();

  const overview = useQuery({
    queryKey: workspaceQueryKey(workspaceId, "dashboard", "7"),
    queryFn: () => api.dashboard(workspaceId, 7),
    enabled: !scoped,
    staleTime: 30000,
    refetchInterval: (query) => Math.max(5, Math.min(300, query.state.data?.refresh_interval_seconds ?? 30)) * 1000,
    retry: false,
  });

  const runtime = useQuery({
    queryKey: workspaceQueryKey(workspaceId, "atlas", "runtime", ids.join(",")),
    queryFn: () => api.devices.runtime(ids),
    enabled: scoped && ids.length > 0,
    staleTime: 60000,
    refetchInterval: 60000,
    retry: false,
  });

  const counts = reportingCounts(ids, runtime.data, Date.now());
  const total = scoped ? physical.length : overview.data?.devices.total;
  const workspaceReportingUnknown =
    overview.data &&
    overview.data.devices.reporting === 0 &&
    overview.data.devices.total > overview.data.devices.inactive &&
    overview.data.devices.unknown >= overview.data.devices.total - overview.data.devices.inactive;
  const reporting = scoped
    ? runtime.data && !runtime.isError && counts.unknown < counts.total
      ? counts.normal
      : undefined
    : workspaceReportingUnknown
      ? undefined
      : overview.data?.devices.reporting;
  const daily = scoped ? undefined : overview.data?.records.today.value;
  const unknown = scoped ? counts.unknown : overview.data?.devices.unknown;
  const ratio = total && reporting != null && unknown === 0 ? (reporting / total) * 100 : undefined;
  const format = (value: number) => new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 }).format(value);

  const gateway = selectedDevice?.device_type === "gateway" ? selectedDevice : undefined;
  const nodes = useQuery({
    queryKey: workspaceQueryKey(workspaceId, "atlas", gateway?.device_id ?? "", "nodes"),
    queryFn: () => api.devices.nodes(gateway!.device_id),
    enabled: Boolean(gateway),
    staleTime: 60000,
    retry: false,
  });
  const indices =
    nodes.data?.items.flatMap((node) => (node.target.kind === "gateway_node" ? [node.target.node_index] : [])) ?? [];
  const nodeRuntime = useQuery({
    queryKey: workspaceQueryKey(workspaceId, "device", gateway?.device_id ?? "", "node-runtime", indices.join(",")),
    queryFn: () => api.devices.nodeRuntime(gateway!.device_id, indices),
    enabled: Boolean(gateway && indices.length),
    staleTime: 60000,
    refetchInterval: 60000,
    retry: false,
  });

  const term = search.trim().toLocaleLowerCase();
  const choices = physical.filter(
    (device) =>
      matchesAtlasCategory(device, kind) &&
      (!term || `${device.name} ${device.asset_no ?? ""}`.toLocaleLowerCase().includes(term)),
  );
  const options =
    selectedDevice && !choices.some((device) => device.device_id === selectedDevice.device_id)
      ? [selectedDevice, ...choices]
      : choices;

  const distribution = types.map(kind => ({
    kind, label: t(`platform:deviceList.category.${kind}`),
    count: physical.filter(device => matchesAtlasCategory(device, kind)).length,
  }));
  const distributionSum = Math.max(1, distribution.reduce((sum, item) => sum + item.count, 0));

  const reportingNodesCount = (nodes.data?.items ?? []).filter((node) => {
    const reading = nodeRuntime.data?.items.find((item) => item.key === node.key);
    const sampled = reading?.sampled_at ? Date.parse(reading.sampled_at) : NaN;
    return !reading?.error && !nodeRuntime.isError && Number.isFinite(sampled) && Date.now() - sampled <= 86400000 && sampled <= Date.now();
  }).length;

  const error = (scoped ? runtime.error : overview.error) || nodes.error || nodeRuntime.error;
  const retry = () => {
    if (scoped) void runtime.refetch();
    else void overview.refetch();
    if (gateway) void nodes.refetch();
    if (indices.length) void nodeRuntime.refetch();
  };

  return (
    <aside className="eco-directory" data-motion={motionEnabled ? "running" : "paused"}>
      {/* Compact Ecological Overview & Spectrum Bar */}
      {showOverview && (
        <section className="eco-panel eco-overview t-panel-slide" data-open={revealed || !motionEnabled} aria-label="观测总览">
          <div className="obs-section-head">
            <h2 className="eco-panel-title">观测总览</h2>
            <span className="obs-scope-pill">{scoped ? "视图范围" : "全域空间"}</span>
          </div>

          <div className="eco-overview-counts" title={scoped ? "当前设备范围" : "工作空间全部设备"}>
            {[
              { label: "接入设备", value: total, Icon: RadioTower, formatter: format, tone: "sky" },
              { label: "正常上报", value: reporting, Icon: Activity, formatter: format, tone: "mint" },
              { label: "今日采集", value: daily, Icon: Database, formatter: format, tone: "gold" },
              { label: "上报率", value: ratio, Icon: Gauge, formatter: (value: number) => `${value.toFixed(1)}%`, tone: "emerald" },
            ].map(({ tone, label, value, Icon, formatter }) => (
              <div className="eco-overview-count" key={label} data-tone={tone}>
                <span className="obs-kpi-icon">
                  <Icon size={15} aria-hidden="true" />
                </span>
                <div className="eco-overview-copy">
                  <span>{label}</span>
                  <strong>
                    <AnimatedNumber value={value} enabled={motionEnabled} formatter={formatter} />
                  </strong>
                </div>
              </div>
            ))}
          </div>

          {/* Integrated Spectrum Distribution Bar */}
          <div className="obs-distribution-wrap" aria-label="设备分布">
            <div className="obs-spectrum-track" aria-hidden="true">
              {distribution.map((item) =>
                item.count > 0 ? (
                  <span
                    key={item.kind}
                    data-kind={item.kind}
                    style={{ width: `${(item.count / distributionSum) * 100}%` }}
                  />
                ) : null,
              )}
            </div>
            <div className="eco-distribution-bars">
              {distribution.map(({ kind: value, label, count }) => (
                <div key={value} data-kind={value} className="obs-dist-chip">
                  <i className="obs-dist-dot" />
                  <span>{label}</span>
                  <b>
                    <AnimatedNumber value={count} enabled={motionEnabled} formatter={format} />
                  </b>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Station & Gateway Network Directory */}
      <section
        className="eco-panel eco-device-panel t-panel-slide"
        data-open={revealed || !motionEnabled}
        aria-label={gateway ? "组网设备" : "观测设备"}
      >
        <div className="obs-section-head">
          <h2 className="eco-panel-title">{gateway ? "组网设备" : "观测设备"}</h2>
          {gateway ? (
            <button
              type="button"
              className="obs-collapse-gateway-btn"
              onClick={() => onSelect("")}
              aria-label="返回设备列表"
            >
              <ArrowLeft size={12} aria-hidden="true" />
              <span>返回列表</span>
            </button>
          ) : (
            <span className="obs-count-pill">{choices.length}</span>
          )}
        </div>

        <SlidingTabs
          className="eco-type-switch"
          ariaLabel="设备类型"
          motionEnabled={motionEnabled}
          value={kind === "all" ? null : kind}
          onChange={(next) => onKindChange(kind === next ? "all" : next)}
          items={distribution.map(({ kind: value, label }) => ({
            value,
            dataKind: value,
            label: (
              <>
                <TopologyGlyph type={value} size={13} />
                <span>{label}</span>
              </>
            ),
          }))}
        />

        <div className="eco-device-picker">
          <label className="eco-device-search">
            <Search size={13} aria-hidden="true" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="搜索设备名称 / 资产编号"
              aria-label="搜索设备"
            />
            {search && (
              <button
                type="button"
                className="obs-search-clear"
                aria-label="清空搜索"
                onClick={() => setSearch("")}
              >
                <X size={12} />
              </button>
            )}
          </label>
          <select
            className="obs-device-select"
            aria-label="选择观测设备"
            value={selectedDevice?.device_id ?? ""}
            onChange={(event) => onSelect(event.target.value)}
          >
            {!selectedDevice && <option value="">选择设备</option>}
            {options.map((device) => (
              <option key={device.device_id} value={device.device_id}>
                {device.name} · {device.asset_no}
              </option>
            ))}
          </select>
        </div>

        {gateway ? (
          <>
            <button
              type="button"
              className="eco-gateway"
              aria-pressed={selectedNodeKey === "gateway"}
              onClick={() => onSelectNode("gateway")}
            >
              <span className="obs-gateway-icon">
                <TopologyGlyph type="gateway" size={18} />
              </span>
              <span className="obs-gateway-meta">
                <strong>{gateway.name}</strong>
                <small>{gateway.asset_no || "LoRaWAN 网关"}</small>
              </span>
              <span className="obs-gateway-badge">网关</span>
            </button>

            <div className="eco-gateway-counts">
              <span>
                网关 <b>1</b>
              </span>
              <span>
                节点 <b>{nodes.data?.items.length ?? "—"}</b>
              </span>
              <span>
                已上报 <b>{nodes.data ? reportingNodesCount : "—"}</b>
              </span>
            </div>

            <ObservatoryAutoScroll
              className="eco-node-table-wrap"
              label="组网节点列表"
              paused={!motionEnabled}
              resetKey={`${gateway.device_id}:${selectedNodeKey}:${search}:${nodes.data?.items.map((node) => node.key).join(",") ?? ""}`}
            >
              <table className="eco-node-table">
                <thead>
                  <tr>
                    <th>节点名称</th>
                    <th>信号</th>
                    <th>状态</th>
                    <th>编号</th>
                  </tr>
                </thead>
                <tbody>
                  {(nodes.data?.items ?? [])
                    .filter(
                      (node) =>
                        !term ||
                        `${node.name} ${node.asset_no ?? ""} ${node.node_sn ?? ""}`
                          .toLocaleLowerCase()
                          .includes(term),
                    )
                    .map((node) => {
                    const reading = nodeRuntime.data?.items.find((item) => item.key === node.key);
                    const signal = nodeRuntime.isError || reading?.error ? undefined : reading?.rssi;
                    const Icon =
                      signal == null || signal >= 0
                        ? Signal
                        : signal >= -80
                          ? SignalHigh
                          : signal >= -100
                            ? SignalMedium
                            : SignalLow;
                    const signalTone =
                      signal == null ? "muted" : signal >= -80 ? "good" : signal >= -100 ? "fair" : "weak";
                    const sampled = reading?.sampled_at ? Date.parse(reading.sampled_at) : NaN;
                    const current =
                      !reading?.error &&
                      !nodeRuntime.isError &&
                      Number.isFinite(sampled) &&
                      Date.now() - sampled <= 86400000 &&
                      sampled <= Date.now();
                    return (
                      <tr key={node.key} data-selected={selectedNodeKey === node.key}>
                        <td>
                          <button
                            type="button"
                            onClick={() => onSelectNode(node.key)}
                            aria-pressed={selectedNodeKey === node.key}
                            title={node.name}
                          >
                            <i />
                            <span>{node.name}</span>
                          </button>
                        </td>
                        <td
                          className="obs-rssi-cell"
                          data-tone={signalTone}
                          title={signal == null ? "未知" : `${signal}${signal < 0 ? " dBm" : ""}`}
                        >
                          {signal == null ? "—" : <Icon size={15} />}
                        </td>
                        <td>
                          <span className="eco-node-status" data-current={current}>
                            {current && <i />}
                            {current ? "已上报" : "—"}
                          </span>
                        </td>
                        <td className="obs-mono-cell" title={node.asset_no}>
                          {node.asset_no || "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {nodes.isLoading ? (
                <div className="eco-directory-empty">加载组网节点…</div>
              ) : nodes.data && !nodes.data.items.length ? (
                <div className="eco-directory-empty">暂无组网节点</div>
              ) : null}
            </ObservatoryAutoScroll>
          </>
        ) : (
          <ObservatoryAutoScroll
            className="eco-device-rows"
            label="观测设备列表"
            paused={!motionEnabled}
            resetKey={`${selectedDevice?.device_id ?? ""}:${kind}:${search}:${choices.map((device) => device.device_id).join(",")}`}
          >
            {choices.length ? (
              choices.map((device) => {
                const isSelected = selectedDevice?.device_id === device.device_id;
                return (
                  <button
                    type="button"
                    key={device.device_id}
                    className="obs-device-row"
                    data-kind={resolveDeviceBusinessType(device)}
                    onClick={() => onSelect(device.device_id)}
                    aria-pressed={isSelected}
                  >
                    <span className="obs-device-badge">
                      <DeviceKindIcon type={resolveDeviceBusinessType(device)} size={15} />
                    </span>
                    <span className="obs-device-copy">
                      <strong>{device.name}</strong>
                      <small>{device.asset_no || "—"}</small>
                    </span>
                    <ChevronRight size={14} className="obs-row-chevron" aria-hidden="true" />
                  </button>
                );
              })
            ) : (
              <div className="eco-directory-empty">暂无匹配设备</div>
            )}
          </ObservatoryAutoScroll>
        )}

        {error && (
          <button
            type="button"
            className="eco-directory-error"
            onClick={retry}
            title={formatApiError(error).message}
          >
            数据读取失败 · 点击重试
          </button>
        )}
      </section>
    </aside>
  );
}
