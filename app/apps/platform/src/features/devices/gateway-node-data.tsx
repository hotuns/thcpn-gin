import { NodeRuntimeDetails } from "./runtime-status";
import { AnalyzeQuery } from "../assistant/context";
import { nodeHistoryNotice } from "@thcpn/api";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../../shared/ui";
import { isCurrentGatewayNode, nodeOptionLabel } from "@thcpn/api";
import { isMeasurement, streamPurpose } from "@thcpn/api";
import { ObservationStartInfo } from "./observation-start-info";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useSearchParams, Link } from "react-router-dom";
import { useNavigationSource } from "../../app/platform-navigation";
import { Check, GripVertical, Search } from "lucide-react";
import { api, formatApiError, type Device, type GatewayNode, type TelemetrySeries } from "@thcpn/api";
import { fullTelemetry } from "../../shared/telemetry/full-telemetry";
import { workspaceQueryKey } from "@thcpn/workspace";
import { Alert, AlertDescription, AlertTitle, Badge, Button, Panel, SelectInput, StateView, Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "../../shared/ui";
import { TelemetryTable } from "../../shared/telemetry/telemetry-table";
import { TelemetryCharts } from "../../shared/telemetry/telemetry-charts";
import { TelemetryLoading } from "../../shared/telemetry/telemetry-loading";
import { DeviceQueryEditor, MetricOption, MetricOrderControls } from "./device-mobile-controls";
import { DeviceQueryToolbar, initialQueryRange } from "./device-query-toolbar";
import { LoRaWANNodeTimeConfig } from "./lorawan-node-time-config";
import { restoredDeviceRange, withDeviceQuerySource } from "./device-query-return";

export const nodeDeviceId = (node: GatewayNode) => node.target.kind === "device" ? node.target.device_id : node.target.gateway_device_id;
export const nodeMetricKey = (stream: GatewayNode["streams"][number]) => `${stream.code}\u0000${stream.unit ?? ""}`;

export function GatewayNodeData({ gateway, workspaceId, purpose = "measurement" }: { gateway: Device; workspaceId: string; purpose?: "measurement" | "status" }) {
  const [params, setParams] = useSearchParams();
  const source = useNavigationSource();
  const restoredRange = restoredDeviceRange(params);
  const restoredSelection = useRef({
    gatewayId: gateway.id,
    node: params.get("node"),
    mode: params.get("query_mode") === "compare" ? "compare" as const : "node" as const,
    metrics: params.has("query_metrics") ? params.getAll("query_metrics").filter(Boolean) : null,
  });
  const [nodeScope,setNodeScope]=useState<"bound"|"history">(params.get("node_scope")==="history"?"history":"bound");
  const nodesQuery = useQuery({
    queryKey: workspaceQueryKey(workspaceId, "device", gateway.id, "nodes", "all"),
    queryFn: () => api.devices.nodes(gateway.id,"all"),
  });
  const streamsQuery = useQuery({queryKey:workspaceQueryKey(workspaceId,"device",gateway.id,"streams","runtime"),queryFn:()=>api.dataStreams.list(gateway.id),enabled:purpose === "status"});
  const contextQuery = useQuery({queryKey:workspaceQueryKey(workspaceId,"device",gateway.id,"context"),queryFn:()=>api.devices.context(gateway.id),enabled:purpose === "measurement" && gateway.source_family === "lorawan_v2"});
  const nodes = useMemo(() => {
    const raw = nodesQuery.data?.items ?? [];
    const result = raw.filter(node=>gateway.source_family!=="lorawan_v2" || (nodeScope==="bound"?isCurrentGatewayNode(node):!isCurrentGatewayNode(node))).map(node=>({...node,streams:node.streams.filter(stream=>purpose === "measurement" ? isMeasurement(stream) : streamPurpose(stream) === "status")}));
    if (purpose === "status") {
      const childIds = new Set(raw.flatMap(node=>node.streams.map(stream=>stream.id)));
      result.unshift({key:`device:${gateway.id}`,name:"网关自身",custom_name:"",can_rename:false,bound:true,target:{kind:"device",device_id:gateway.id},streams:(streamsQuery.data?.items??[]).filter(stream=>stream.status === "active" && streamPurpose(stream) === "status" && !childIds.has(stream.id))});
    }
    return result;
  },[nodesQuery.data,streamsQuery.data,gateway.id,gateway.source_family,purpose,nodeScope]);
  const requestedNode = params.get("node") ?? "";
  useEffect(()=>{if(nodesQuery.data?.items.some(node=>node.key===requestedNode && node.target.kind==="gateway_node" && !isCurrentGatewayNode(node)))setNodeScope("history");},[nodesQuery.data,requestedNode]);
  const selectedNode = nodes.some((node) => node.key === requestedNode) ? requestedNode : nodes[0]?.key ?? "";
  const currentNode = nodes.find(node=>node.key===selectedNode);
  const indexed = gateway.source_family === "lorawan_v2";
  const [scheduleOpen,setScheduleOpen]=useState(false);
  const [statusOpen,setStatusOpen]=useState(false);
  const [mode, setMode] = useState(restoredSelection.current.mode);
  const [range, setRange] = useState(() => restoredRange ?? initialQueryRange(gateway.source_family === "lorawan_v2" ? 6 : 168));
  const draggedMetric = useRef<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [draggedMetricKey, setDraggedMetricKey] = useState("");
  const [dragOverMetricKey, setDragOverMetricKey] = useState("");
  const draggedMetricRef = useRef(false);
  const [applied, setApplied] = useState<{ mode: "node" | "compare"; node: string; metrics: string[]; start: string; end: string } | null>(() =>
    restoredRange && params.get("query_run") === "1" && restoredSelection.current.metrics
      ? { ...restoredRange, mode, node: requestedNode, metrics: restoredSelection.current.metrics } : null,
  );
  const previousGateway = useRef(gateway.id);

  const [view, setView] = useState<"chart" | "table">("chart");
  const availableNodes = mode === "node" ? nodes.filter((node) => node.key === selectedNode) : nodes;
  // Previously shared links use code + NUL + unit. Resolve their original
  // selection exactly, without using the legacy identity for new comparisons.
  const legacyMetric = restoredSelection.current.mode === "compare"
    ? restoredSelection.current.metrics?.find(k => k.includes("\u0000")) : undefined;
  const metrics = useMemo(() => {
    const groups = new Map<string, { key: string; name: string; unit: string; nodes: Set<string> }>();
    for (const node of availableNodes) for (const stream of node.streams) {
      const add = (key: string, name: string) => {
        const group = groups.get(key) ?? { key, name, unit: stream.unit ?? "", nodes: new Set<string>() };
        group.nodes.add(node.key);
        groups.set(key, group);
      };
      const raw = nodeMetricKey(stream);
      if (mode === "compare" && raw === legacyMetric) add(raw, stream.name + "（原 Key）");
      add(mode === "compare" ? comparisonKey(stream) : raw, readingLabel(stream, mode === "compare"));
    }
    return [...groups.values()].map(({nodes, ...group}) => ({ ...group, count: nodes.size }));
  }, [availableNodes, mode, legacyMetric]);
  const signature = metrics.map((metric) => metric.key).join("\u0001");
  useEffect(() => {
    const restored = restoredSelection.current;
    if (restored.metrics && !nodesQuery.isSuccess) return;
    if (restored.metrics && restored.gatewayId === gateway.id && restored.node === selectedNode && restored.mode === mode) {
      setSelected(restored.metrics.filter((key) => metrics.some((metric) => metric.key === key)));
    } else {
      restored.metrics = null;
      setSelected((mode === "compare" ? metrics.slice(0, 1) : metrics).map((metric) => metric.key));
    }
  }, [gateway.id, selectedNode, mode, signature, nodesQuery.isSuccess]);
  useEffect(() => {
    if (previousGateway.current === gateway.id) return;
    previousGateway.current = gateway.id;
    setApplied(null);
  }, [gateway.id]);

  const queryGroups = useMemo(() => {
    const groups = new Map<string, { deviceId: string; streams: Array<{ node: GatewayNode; id: string }> }>();
    if (!applied) return [];
    for (const node of nodes) {
      if (applied.mode === "node" && node.key !== applied.node) continue;
      for (const stream of node.streams) {
        const raw = nodeMetricKey(stream);
        if (!applied.metrics.includes(raw) && !(applied.mode === "compare" && applied.metrics.includes(comparisonKey(stream)))) continue;
        const deviceId = nodeDeviceId(node);
        const group = groups.get(deviceId) ?? { deviceId, streams: [] };
        group.streams.push({ node, id: stream.id });
        groups.set(deviceId, group);
      }
    }
    return [...groups.values()];
  }, [nodes, applied]);
  const queries = useQueries({ queries: queryGroups.map((group) => ({
    queryKey: workspaceQueryKey(workspaceId, "gateway", gateway.id, "telemetry-full", group.deviceId, group.streams.map((stream) => stream.id).join(","), applied?.start ?? "", applied?.end ?? ""),
    queryFn: () => fullTelemetry(group.deviceId, {
      startTime: new Date(applied!.start).toISOString(), endTime: new Date(applied!.end).toISOString(),
      dataStreamIds: group.streams.map((stream) => stream.id),
    }),
    enabled: Boolean(applied),
  })) });
  const nodeNameCounts = new Map<string, number>();
  for (const node of nodes) nodeNameCounts.set(node.name, (nodeNameCounts.get(node.name) ?? 0) + 1);
  const comparisonNodeName = (node?: GatewayNode) => {
    if (!node) return "节点";
    if ((nodeNameCounts.get(node.name) ?? 0) < 2) return node.name;
    const identity = node.target.kind === "gateway_node" ? `序号 ${node.target.node_index}` : node.asset_no || node.node_sn || String(nodes.indexOf(node) + 1);
    return `${node.name}（${identity}）`;
  };
  const series: TelemetrySeries[] = queries.flatMap((query, index) => (query.data?.series ?? []).map((item) => {
    const node = queryGroups[index].streams.find((stream) => stream.id === item.data_stream_id)?.node;
    const stream = node?.streams.find(x => x.id === item.data_stream_id);
    const label = stream ? readingLabel(stream) : item.name;
    return { ...item, name: applied?.mode === "compare" ? `${comparisonNodeName(node)} · ${label}` : label };
  }));
  const streamOrder = new Map(nodes.flatMap((node) => node.streams.map((stream) => [stream.id, applied?.metrics.findIndex(k => k === nodeMetricKey(stream) || (applied.mode === "compare" && k === comparisonKey(stream))) ?? 0] as const)));
  series.sort((a,b) => (streamOrder.get(a.data_stream_id) ?? 0) - (streamOrder.get(b.data_stream_id) ?? 0));
  const failures = queries.flatMap((query, index) => query.error ? [{ label: queryGroups[index].streams[0]?.node.name ?? "节点", error: query.error }] : []);
  const loading = queries.some((query) => query.isFetching);
  const invalid = !range.start || !range.end || Date.parse(range.start) >= Date.parse(range.end);
  const dirty = !applied || applied.node !== selectedNode || applied.mode !== mode || applied.metrics.join() !== selected.join() || applied.start !== range.start || applied.end !== range.end;
  const search = () => {

    const next = { ...range, node: selectedNode, metrics: [...selected], mode };
    if (!dirty) void Promise.all(queries.map((query) => query.refetch()));
    else setApplied(next);
  };
  const moveSelectedMetric = (targetKey: string) => {
    const from = selected.indexOf(draggedMetricKey);
    const to = selected.indexOf(targetKey);
    if (from < 0 || to < 0 || from === to) return;
    const next = [...selected];
    next.splice(to, 0, next.splice(from, 1)[0]);
    setSelected(next);
  };
  const finishMetricDrag = () => {
    setDraggedMetricKey("");
    setDragOverMetricKey("");
    window.setTimeout(() => { draggedMetricRef.current = false; }, 0);
  };
  const selectNode = (key: string) => setParams((current) => { const next = new URLSearchParams(current); next.set("node", key); return next; }, { replace: true });
  const points = series.flatMap((item) => item.points.map((point) => ({ ...point, series: item })));
  const exportNodes = mode === "node" ? nodes.filter((node) => node.key === selectedNode) : nodes;
  const exportParams = new URLSearchParams({
    system: "group",
    gateway: gateway.id,
    nodes: exportNodes.filter((node) => node.target.kind !== "device" || node.target.device_id !== gateway.id).map((node) => node.key).join(","),
    start: range.start,
    end: range.end,
    node_scope: nodeScope,
    ...(purpose === "status" ? { status: "1", data: "0" } : {}),
  });
  const querySource = withDeviceQuerySource(source, {
    node: selectedNode,
    node_scope: nodeScope,
    query_start: range.start,
    query_end: range.end,
    query_metrics: selected,
    query_mode: mode,
    query_run: dirty ? "0" : "1",
  });

  return <div className="device-data-layout"><div className="device-data-content gateway-node-data">
    {purpose === "measurement"&&indexed&&currentNode?.target.kind==="gateway_node"&&<Dialog open={scheduleOpen} onOpenChange={setScheduleOpen}><DialogContent><DialogHeader><DialogTitle>节点采集频率</DialogTitle><DialogDescription>{currentNode.name}</DialogDescription></DialogHeader>{scheduleOpen&&<LoRaWANNodeTimeConfig deviceId={gateway.id} workspaceId={workspaceId} nodeIndex={currentNode.target.node_index} canEdit={Boolean(contextQuery.data?.actions.source_configure && currentNode.bound)} embedded/>}</DialogContent></Dialog>}
    {indexed&&currentNode&&<Dialog open={statusOpen} onOpenChange={setStatusOpen}><DialogContent aria-describedby={undefined}><DialogHeader><DialogTitle>{currentNode.name} · 运行状态</DialogTitle></DialogHeader>{statusOpen&&<NodeRuntimeDetails deviceId={gateway.id} workspaceId={workspaceId} node={currentNode}/>}</DialogContent></Dialog>}
    <Panel className="gateway-node-query">
      <div className="panel-header"><div><h2 className="panel-title">{purpose === "status" ? "运行状态" : "节点采集数据"}</h2></div><div className="header-actions">{indexed&&isCurrentGatewayNode(currentNode)&&<Button variant="secondary" onClick={()=>setStatusOpen(true)}>查看运行状态</Button>}{purpose === "measurement"&&indexed&&mode==="node"&&currentNode&&<Button variant="secondary" onClick={()=>setScheduleOpen(true)}>{contextQuery.data?.actions.source_configure && currentNode.bound ? "设置采集频率" : "查看采集频率"}</Button>}{dirty && <Badge tone="warning">条件未应用</Badge>}<Button disabled={invalid || !selected.length || loading || !selectedNode} onClick={search}><Search size={14}/>{loading ? "查询中…" : dirty ? "查询" : "刷新"}</Button></div></div>
      {purpose === "measurement"&&currentNode&&<ObservationStartInfo deviceId={currentNode.target.kind==="device"?currentNode.target.device_id:gateway.id} nodeIndex={currentNode.target.kind==="gateway_node"?currentNode.target.node_index:0}/>}
      {(nodesQuery.error || streamsQuery.error) && <StateView type="error" title="节点加载失败" description={formatApiError(nodesQuery.error || streamsQuery.error).message} />}
      <DeviceQueryEditor summary={`${currentNode?.name ?? "节点"} · ${mode === "compare" ? "节点对比" : "节点数据"} · 已选 ${selected.length} 个指标 · ${range.start.replace("T", " ")} 至 ${range.end.replace("T", " ")}`}>
      {(nodesQuery.isLoading || purpose === "status" && streamsQuery.isLoading) ? <StateView type="loading" title="正在加载节点" description="正在读取节点与指标。" /> : <>
        <div className="gateway-node-query-fields">
          {indexed&&<label className="field"><span className="field-label">节点范围</span><SelectInput value={nodeScope} onChange={event=>{const scope=event.target.value as "bound"|"history";setNodeScope(scope);const first=nodesQuery.data?.items.find(node=>scope==="bound"?isCurrentGatewayNode(node):!isCurrentGatewayNode(node));setParams(previous=>{const next=new URLSearchParams(previous);next.set("node_scope",scope);if(first)next.set("node",first.key);else next.delete("node");return next;},{replace:true});}}><option value="bound">当前节点</option><option value="history">历史数据</option></SelectInput></label>}

          <label className="field"><span className="field-label">查询方式</span><SelectInput value={mode} onChange={(event) => setMode(event.target.value as "node" | "compare")}><option value="node">节点数据</option><option value="compare">节点对比</option></SelectInput></label>
          {mode === "node" && <label className="field"><span className="field-label">{purpose === "status" ? "设备" : "节点"}</span><SelectInput value={selectedNode} onChange={(event) => selectNode(event.target.value)} disabled={!nodes.length}>{nodes.map((node) => <option key={node.key} value={node.key}>{nodeOptionLabel(node)}</option>)}</SelectInput></label>}
        </div>
        <DeviceQueryToolbar range={range} onChange={setRange}/>
        {mode === "compare" ? <label className="field gateway-node-compare-field"><span className="field-label">对比指标</span><SelectInput value={selected[0] ?? ""} onChange={(event) => setSelected([event.target.value])}>{metrics.map((metric) => <option key={metric.key} value={metric.key}>{metric.name}{metric.unit ? ` · ${metric.unit}` : ""} · {metric.count} 个节点</option>)}</SelectInput></label> : <fieldset className="gateway-node-metric-field"><legend className="field-label">{purpose === "status" ? "状态项目" : "指标"}</legend><div className="gateway-node-metric-checks">{[...metrics].sort((a,b) => (selected.includes(a.key) ? selected.indexOf(a.key) : metrics.length) - (selected.includes(b.key) ? selected.indexOf(b.key) : metrics.length)).map((metric) => {
          const checked = selected.includes(metric.key);
          return <MetricOption key={metric.key}><button aria-pressed={checked} type="button" draggable={checked} onDragStart={(event) => { if (!checked) return; draggedMetricRef.current = true; setDraggedMetricKey(metric.key); event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", metric.key); }} onDragOver={(event) => { if (!draggedMetricKey || !checked) return; event.preventDefault(); event.dataTransfer.dropEffect = "move"; setDragOverMetricKey(metric.key); }} onDrop={(event) => { event.preventDefault(); moveSelectedMetric(metric.key); finishMetricDrag(); }} onDragEnd={finishMetricDrag} onClick={() => { if (draggedMetricRef.current) return; setSelected((current) => checked ? current.filter((key) => key !== metric.key) : [...current, metric.key]); }} className={[checked ? "selected" : "", draggedMetricKey === metric.key ? "dragging" : "", dragOverMetricKey === metric.key ? "drag-over" : ""].filter(Boolean).join(" ")}><GripVertical className="gateway-node-metric-drag-handle" size={13} aria-hidden="true"/><span className="gateway-node-metric-check">{checked && <Check size={12}/>}</span><span className="gateway-node-metric-copy"><strong>{metric.name}</strong><small>{metric.unit || "无单位"}</small></span></button><MetricOrderControls name={metric.name} id={metric.key} selected={selected} onChange={setSelected}/></MetricOption>;
        })}</div></fieldset>}
        {!nodes.length && !nodesQuery.error && <StateView type="empty" title="暂无节点" description="当前组网站还没有配置节点。"/>}
        {nodes.length > 0 && !metrics.length && <StateView type="empty" title={purpose === "status" ? "暂无运行状态" : "暂无采集指标"} description=""/>}
      </>}
      </DeviceQueryEditor>
    </Panel>
    <Panel className="section-gap gateway-node-chart-panel">

      <div className="panel-header">
        <h2 className="panel-title">{applied?.mode === "compare" ? "节点对比" : "数据结果"}</h2>
        {indexed && <TooltipProvider><Tooltip><TooltipTrigger asChild><Button variant="ghost">历史归属</Button></TooltipTrigger><TooltipContent>{nodeHistoryNotice}</TooltipContent></Tooltip></TooltipProvider>}
        <div className="header-actions">
          {purpose === "measurement" && applied && points.length > 0 && nodeScope === "bound" && <AnalyzeQuery scope={{ device_id:gateway.id, node:applied.mode === "node" ? applied.node : undefined, metrics:queryGroups.flatMap(g=>g.streams.map(s=>s.id)).slice(0,12), start:new Date(applied.start).toISOString(), end:new Date(applied.end).toISOString() }} />}
          <Button variant="secondary" asChild><Link to={`/exports/new?${exportParams}`} state={querySource}>导出</Link></Button>
          <Button variant="secondary" onClick={() => setView(view === "chart" ? "table" : "chart")}>{view === "chart" ? "查看表格" : "查看曲线"}</Button>
        </div>
      </div>
      {failures.map((failure) => <Alert key={failure.label} variant="destructive" className="request-error-inline"><AlertTitle>{failure.label}读取失败</AlertTitle><AlertDescription><p>{formatApiError(failure.error).message}</p></AlertDescription></Alert>)}
      {series.filter((item) => item.error).map((item) => <Alert key={item.data_stream_id} variant="destructive" className="request-error-inline"><AlertTitle>{item.name}读取失败</AlertTitle><AlertDescription><p>{item.error}</p></AlertDescription></Alert>)}
      {series.some((item) => !item.complete && !item.error) && <div className="command-note">部分指标数据不完整，请缩小时间范围后重试。</div>}
      {series.flatMap((item) => item.warnings ?? []).map((warning, index) => <div key={index} className="command-note">{warning.message}</div>)}
      {loading ? <TelemetryLoading/> : points.length > 0 && applied ? view === "chart" ? <TelemetryCharts series={series} startTime={applied.start} endTime={applied.end} displayMode={applied.mode === "compare" ? "compare" : undefined}/> : <TelemetryTable key={`${applied.node}:${applied.mode}:${applied.start}:${applied.end}:${applied.metrics.join(",")}`} points={points} formatTime={(value) => value ? new Date(value).toLocaleString() : "—"} /> : !failures.length && !series.some(item => item.error) ? <StateView type="empty" title={applied ? "当前范围没有数据" : "请选择查询条件"} description="选择节点、指标与时间范围后点击查询。"/> : null}
    </Panel>
  </div></div>;
}
import { comparisonKey, readingLabel } from "./stream-observation";
