import "./processing-mobile.css";
import { usePolicyLimit } from "../../shared/config/system-policy";
import { useIsMobile } from "../../shared/hooks/use-mobile";
import "../../shared/data/mobile-data.css";
import { useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { PhotoSlider } from "react-photo-view";
import "react-photo-view/dist/react-photo-view.css";
import { Activity, ChartNoAxesCombined, ChevronDown, Download, Eye, FileImage, ListTree, RefreshCw, Workflow } from "lucide-react";
import { api, deviceCapabilityLabel, formatApiError, formatApiErrorText, type Device, type JsonRecord, type MediaItem, type ProcessingExecution, type ProcessingPreview, type ProcessingPlan, type ProcessingProcessor, type ProcessingResult } from "@thcpn/api";
import { useWorkspace, workspaceQueryKey } from "@thcpn/workspace";
import { useEditorNavigation } from "../../app/platform-navigation";
import { Badge, Button, Input, PageHeader, Panel, SelectInput, StateView, Table, Tabs, TabsContent, TabsList, TabsTrigger } from "../../shared/ui";
import { renderPhotoToolbar } from "../devices/device-media";
import { DataRangeFields, validDataRange } from "../../shared/data/data-builder";
import { defaultRange, initialExportRange } from "../exports/export-model";
import { DeviceCombobox } from "../../shared/data/device-combobox";
import { gatewayNodeDisplayLabel, isGatewayDevice, useDeviceNodeSelection } from "../../shared/data/gateway-node-picker";

import { useProcessingSamples, type Sample } from "./processing-samples";
import { displayTime, executionStatusLabel, executionTone, statusLabel, statusTone } from "./processing-display";
export { ProcessingPage } from "./processing-list";

export function ProcessingTaskDetailPage() {
  const { taskId = "" } = useParams();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { currentId } = useWorkspace();
  const task = useQuery({ queryKey: workspaceQueryKey(currentId, "processing-task", taskId), queryFn: () => api.processing.get(currentId!, taskId), enabled: Boolean(currentId && taskId) });
  const outputNames = useMemo(() => new Map((task.data?.outputs ?? []).map(output => [output.code, output.name])), [task.data?.outputs]);
  const showResults = searchParams.get("view") !== "executions";
  const executions = useQuery({ queryKey: workspaceQueryKey(currentId, "processing-executions", taskId), queryFn: () => api.processing.executions(currentId!, taskId), enabled: Boolean(currentId && taskId && !showResults), refetchInterval: (query) => query.state.data?.items.some((item) => ["pending", "queued", "submitted", "running"].includes(item.status)) ? 3000 : false });
  const [range, setRange] = useState(() => {
    const initial = initialExportRange(searchParams);
    return validDataRange(initial.start, initial.end) ? initial : defaultRange();
  });
  const [draft, setDraft] = useState(range);
  const [downloading, setDownloading] = useState(false);
  const queryRange = { start_time: new Date(range.start).toISOString(), end_time: new Date(range.end).toISOString() };
  const results = useQuery({
    queryKey: workspaceQueryKey(currentId, "processing-results", taskId, range.start, range.end),
    queryFn: () => api.processing.results(currentId!, taskId, queryRange),
    enabled: Boolean(currentId && taskId && showResults),
    retry: false,
  });
  const refresh = async () => {
    const updates: Promise<unknown>[] = [task.refetch()];
    if (!showResults) updates.push(executions.refetch());
    else if (!dirty && !searchParams.has("start") && defaultRange().end !== range.end) {
      const recent = defaultRange();
      setRange(recent);
      setDraft(recent);
    } else updates.push(results.refetch());
    await Promise.all(updates);
  };
  const valid = validDataRange(draft.start, draft.end);
  const dirty = draft.start !== range.start || draft.end !== range.end;
  const downloadResults = async () => {
    if (!currentId || !valid || downloading) return;
    setDownloading(true);
    try {
      const blob = await api.processing.downloadResults(currentId, taskId, {
        start_time: new Date(draft.start).toISOString(), end_time: new Date(draft.end).toISOString(),
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${task.data?.name || "成果数据"}_${draft.start.slice(0, 10)}_${draft.end.slice(0, 10)}.xlsx`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (error) {
      toast.error(formatApiErrorText(error));
    } finally {
      setDownloading(false);
    }
  };
  if (!currentId) return <Panel><StateView type="empty" title="请选择组织" description="请先选择组织，再查看处理任务。" /></Panel>;
  if (task.isLoading) return <Panel><StateView type="loading" title="正在加载处理任务" description="" /></Panel>;
  if (task.error) return <Panel><StateView type="error" title="处理任务加载失败" description={formatApiError(task.error).message} action={<Button variant="secondary" onClick={() => void refresh()}>重试</Button>} /></Panel>;
  const item = task.data!;
  const executionItems = executions.data?.items ?? [];
  const successCount = executionItems.filter((execution) => execution.status === "success").length;
  const failedCount = executionItems.filter((execution) => execution.status === "failed").length;
  const activeView = searchParams.get("view") === "executions" ? "executions" : "results";
  const selectView = (view: "results" | "executions") => {
    const next = new URLSearchParams(searchParams);
    if (view === "results") next.delete("view"); else next.set("view", view);
    setSearchParams(next, { replace: true, state: location.state });
  };
  return <>
    <PageHeader eyebrow="数据 / 数据处理" title={item.name} description={item.description || item.target_name} actions={<Button variant="secondary" onClick={() => void refresh()}><RefreshCw size={14}/>刷新</Button>} />
    {item.status==="active" && item.input_issue && <div className="form-error" role="alert">等待输入修正 · {item.input_issue}</div>}
    <div className="processing-detail-summary"><div><span>处理方案</span><strong>{item.plan_name || "历史直接配置任务"}</strong></div><div><span>任务状态</span><Badge tone={statusTone(item.status) as any}>{statusLabel[item.status]}</Badge></div><div><span>处理起点</span><strong>{displayTime(item.start_at)}</strong></div><div><span>{showResults ? "区间内成果批次" : "最近执行次数"}</span><strong>{(showResults ? results.data : executions.data)?.items.length ?? "—"}</strong></div></div>
    <details className="panel section-gap processing-task-config"><summary className="processing-config-toggle"><div><strong>任务配置</strong><span>{item.target_name || "未命名"} · {(item.inputs ?? []).length} 个输入 · 每个输入触发</span></div><ChevronDown size={17}/></summary>
      <div className="processing-config-overview"><div><span>{item.target_type === "device" ? "设备" : "样地"}</span><strong>{item.target_name || "未命名"}</strong></div><div><span>处理器版本</span><strong>{item.processor_code}</strong><small className="mono">{item.processor_version}</small></div><div><span>触发方式</span><strong>{String(item.trigger?.mode ?? "each_input") === "each_input" ? "每个输入触发" : String(item.trigger?.mode)}</strong><small>任务版本 v{item.current_version}</small></div></div>
      <div className="processing-config-section"><h3>输入绑定</h3><div className="processing-config-inputs">{(item.inputs ?? []).map((input, index) => { const binding = input as JsonRecord; return <div key={String(binding.slot_code ?? index)}><div><strong>{String(binding.device_name || binding.source_name || "输入源")}</strong><span>{String(binding.source_name || binding.source_type || "")}</span></div><code>{String(binding.slot_code)}</code></div>; })}</div></div>
    </details>
    <Tabs value={activeView} onValueChange={(value) => selectView(value as typeof activeView)} activationMode="manual">
      <TabsList variant="underline" className="processing-view-tabs" aria-label="数据处理视图">
        <TabsTrigger value="results"><ChartNoAxesCombined size={15}/>成果数据</TabsTrigger>
        <TabsTrigger value="executions"><ListTree size={15}/>执行记录{!showResults && executionItems.length > 0 && <span className="ui-count-badge">{executionItems.length}</span>}</TabsTrigger>
      </TabsList>
      <TabsContent key={activeView} value={activeView}>
        {activeView === "results" ? <Panel className="processing-outcomes-panel">
          <form className="processing-range" onSubmit={event => {
            event.preventDefault();
            if (!valid) return;
            if (!dirty) { void results.refetch(); return; }
            const next = new URLSearchParams(searchParams);
            next.set("start", draft.start);
            next.set("end", draft.end);
            setSearchParams(next, { replace: true, state: location.state });
            setRange(draft);
          }}>
            <DataRangeFields {...draft} setStart={start => setDraft(prev => ({ ...prev, start }))} setEnd={end => setDraft(prev => ({ ...prev, end }))} />
            <div className="processing-range-actions">
              <Button type="submit" disabled={!valid || results.isFetching}>{results.isFetching ? "查询中…" : "查询"}</Button>
              <Button type="button" variant="secondary" onClick={downloadResults} disabled={!valid || downloading}><Download size={15}/>{downloading ? "下载中…" : "下载 Excel"}</Button>
            </div>
          </form>
          {!valid ? <div className="processing-query-note" role="alert">请选择完整时间范围，结束时间须晚于开始时间。</div> :
            dirty && <div className="processing-query-note" role="status">下方仍显示上次查询的成果，下载将使用新选的时间范围。</div>}
          {results.isLoading ? <StateView type="loading" title="正在加载成果数据" description="" /> : results.error ? <StateView type="error" title="成果数据加载失败" description={formatApiError(results.error).message} /> : !results.data?.items.length && item.last_execution_status === "failed" ?
            <StateView type="empty" title="所选时间范围内暂无成果" description="最近一次处理失败" action={<Button variant="secondary" onClick={() => selectView("executions")}>查看失败原因</Button>} /> :
            <ProcessingResultsView legend={item.processor_manifest.ui?.legend} executions={results.data?.items ?? []} outputNames={outputNames}/>}
        </Panel> : <Panel className="processing-executions-panel"><div className="panel-header"><div><h2 className="panel-title">最近 100 次执行</h2><div className="panel-kicker">{executionItems.length ? `${successCount} 次成功${failedCount ? ` · ${failedCount} 次失败` : ""}` : "最新记录显示在最前"}</div></div><Workflow size={17}/></div>
          {executions.isLoading ? <StateView type="loading" title="正在加载执行记录" description="" /> : executions.error ? <StateView type="error" title="执行记录加载失败" description={formatApiError(executions.error).message} /> : !executions.data?.items.length ? <StateView type="empty" title="暂无执行记录" description="任务获得符合条件的输入后，执行记录会显示在这里。" /> : <div className="processing-execution-list">{executions.data.items.map((execution, index) => <ExecutionRow key={execution.id} execution={execution} outputNames={outputNames} initiallyOpen={index === 0} />)}</div>}
        </Panel>}
      </TabsContent>
    </Tabs>
  </>;
}

type ProcessingMetricPoint = { executionId: string; code: string; name: string; value: number; unit: string; observedAt: string; timestamp: number };

type ImageLegend = Array<{name: string; color: string}>;
function LegendKeys({legend}: {legend?: ImageLegend}) {
  if (!legend?.length) return null;
  return <>{legend.map(entry => <span key={entry.name}>
    <i aria-hidden="true" style={{backgroundColor:entry.color}} />{entry.name}
  </span>)}<span><i aria-hidden="true" style={{backgroundColor:"#000"}} />无效像素</span></>;
}

function ProcessingResultsView({ executions, outputNames, legend }: {
  executions: ProcessingExecution[]; outputNames: Map<string, string>; legend?: ImageLegend;
}) {
  const points = useMemo<ProcessingMetricPoint[]>(() => executions.flatMap((execution) => execution.status !== "success" ? [] : execution.results.flatMap((result) => {
    if (result.kind !== "metric" || result.numeric_value == null) return [];
    const observedAt = result.observed_at ?? execution.observed_at ?? execution.created_at;
    return [{ executionId: execution.id, code: result.output_code, name: outputNames.get(result.output_code) ?? result.output_code, value: result.numeric_value, unit: result.unit === "1" ? "" : result.unit ?? "", observedAt, timestamp: new Date(observedAt).getTime() }];
  })).sort((a, b) => a.timestamp - b.timestamp), [executions, outputNames]);
  const metrics = useMemo(() => Array.from(new Map(points.map((point) => [point.code, { code: point.code, name: point.name, unit: point.unit }])).values()), [points]);
  const [view, setView] = useState("chart");
  const [selectedCode, setSelectedCode] = useState("");
  const [selectedExecutionId, setSelectedExecutionId] = useState("");
  const mediaSectionRef = useRef<HTMLElement>(null);
  useEffect(() => { if (!metrics.some((metric) => metric.code === selectedCode)) setSelectedCode(metrics[0]?.code ?? ""); }, [metrics, selectedCode]);
  const selected = metrics.find((metric) => metric.code === selectedCode) ?? metrics[0];
  const selectedPoints = useMemo(() => points.filter(point => point.code === selected?.code), [points, selected?.code]);
  const latest = selectedPoints.at(-1);
  useEffect(() => {
    if (!selectedPoints.some((point) => point.executionId === selectedExecutionId)) setSelectedExecutionId(latest?.executionId ?? "");
  }, [latest?.executionId, selectedExecutionId, selectedPoints]);
  const selectedPoint = selectedPoints.find((point) => point.executionId === selectedExecutionId) ?? latest;
  const selectedExecution = executions.find((execution) => execution.id === selectedPoint?.executionId);
  const selectedInputs = selectedExecution?.inputs?.filter((input) => input.url) ?? [];
  const selectedArtifacts = selectedExecution?.results.filter((result) => result.kind === "artifact" && result.url) ?? [];
  const selectExecution = (executionId: string) => {
    if (!selectedPoints.some(point => point.executionId === executionId)) {
      const metric = points.find(point => point.executionId === executionId);
      if (metric) setSelectedCode(metric.code);
    }
    setSelectedExecutionId(executionId);
    requestAnimationFrame(() => mediaSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  if (!executions.length) return <StateView type="empty" title="所选时间范围内暂无成果" description="" />;
  if (!points.length) return <div className="processing-execution-list">
    {executions.slice().reverse().map((execution, index) => <ExecutionRow key={execution.id} execution={execution} outputNames={outputNames} initiallyOpen={index === 0} />)}
  </div>;
  return <div className="processing-outcomes">
    <Tabs className="processing-outcome-switch" value={view} onValueChange={setView}>
      <TabsList aria-label="成果展示方式">
        <TabsTrigger value="chart">趋势图</TabsTrigger>
        <TabsTrigger value="table">数据表</TabsTrigger>
      </TabsList>
    </Tabs>
    {view === "table" ? <ResultTable executions={executions} metrics={metrics} onSelect={selectExecution}/> : <>
    <div className="processing-outcome-toolbar"><label><span>成果指标</span><SelectInput value={selected?.code ?? ""} onChange={(event) => setSelectedCode(event.target.value)}>{metrics.map((metric) => <option key={metric.code} value={metric.code}>{metric.name}{metric.unit ? ` · ${metric.unit}` : ""}</option>)}</SelectInput></label><div className="processing-outcome-summary"><div><span>最新值</span><strong>{latest?.value.toLocaleString(document.documentElement.lang || "zh-CN", {maximumFractionDigits:6})}<small>{selected?.unit}</small></strong></div><div><span>成果数量</span><strong>{selectedPoints.length}<small>条</small></strong></div><div><span>时间范围</span><strong>{selectedPoints.length > 1 ? `${displayOutcomeDate(selectedPoints[0].observedAt)} - ${displayOutcomeDate(latest?.observedAt)}` : displayOutcomeDate(latest?.observedAt)}</strong></div></div></div>

    <div className="processing-outcome-chart" aria-label={`${selected?.name ?? "成果"}趋势图`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={selectedPoints} onClick={state => {
          if (state.activeIndex == null) return;
          const point = selectedPoints[Number(state.activeIndex)];
          if (point) selectExecution(point.executionId);
        }} margin={{ top: 18, right: 24, bottom: 8, left: 12 }}><CartesianGrid stroke="var(--soft-line)" vertical={false}/><XAxis dataKey="timestamp" type="number" domain={["dataMin", "dataMax"]} tickFormatter={(value) => displayOutcomeDate(new Date(Number(value)).toISOString())} tick={{ fill: "var(--muted)", fontSize: 13 }} axisLine={false} tickLine={false}/><YAxis tick={{ fill: "var(--muted)", fontSize: 13 }} axisLine={false} tickLine={false} width="auto" tickMargin={10}/><Tooltip formatter={(value) => [Number(value).toLocaleString(document.documentElement.lang || "zh-CN", {maximumFractionDigits:6}), selected?.name ?? "成果值"]} labelFormatter={(value) => displayTime(new Date(Number(value)).toISOString())}/><Line dataKey="value" name={selected?.name} stroke="var(--blue)" strokeWidth={2} dot={(props: any) => { const point = props.payload as ProcessingMetricPoint; const active = point.executionId === selectedPoint?.executionId; if (!active && selectedPoints.length > 300) return <g/>; return <g className="processing-outcome-dot-hit"><circle cx={props.cx} cy={props.cy} r={18} fill="transparent" stroke="transparent"/><circle cx={props.cx} cy={props.cy} r={active ? 5 : 4} fill={active ? "var(--blue)" : "var(--panel)"} stroke="var(--blue)" strokeWidth={2} className="processing-outcome-dot"/></g>; }} activeDot={{r:4}} isAnimationActive={false}/></LineChart></ResponsiveContainer></div>
    </>}
    <section ref={mediaSectionRef} className="processing-outcome-media">
      <div className="processing-outcome-media-head"><div><span>关联图像</span><strong>{displayTime(selectedPoint?.observedAt)}</strong></div><div><strong>{selectedPoint?.value.toLocaleString(document.documentElement.lang || "zh-CN", {maximumFractionDigits:6})}<small>{selectedPoint?.unit}</small></strong><span>{selectedInputs.length} 张输入 · {selectedArtifacts.length} 张处理结果</span></div></div>
      {legend?.length && selectedArtifacts.length ? <div className="processing-trial-key"><LegendKeys legend={legend} /></div> : null}
      {selectedInputs.length || selectedArtifacts.length ? <div className="processing-outcome-media-grid">{selectedInputs.map((input) => <ResultArtwork key={`${selectedExecution?.id}-${input.slot_code}`} url={input.url} eyebrow="输入图像" name={input.slot_code || "输入"}/>)}{selectedArtifacts.map((result) => <ResultArtwork key={result.id} url={result.url} eyebrow="处理结果" name={outputNames.get(result.output_code) ?? result.output_code} prepare/>)}</div> : <StateView type="empty" title="该成果没有关联图像" description="当前执行只产生了数值成果。" />}
    </section>
  </div>;
}

function ResultTable({executions, metrics, onSelect}: {
  executions: ProcessingExecution[];
  metrics: {code: string; name: string; unit: string}[];
  onSelect: (id: string) => void;
}) {
  const [page, setPage] = useState(1);
  const rows = useMemo(() => executions.flatMap(execution => {
    const numeric = execution.results.filter(result => result.kind === "metric" && result.numeric_value != null);
    if (!numeric.length) return [];
    const time = numeric[0].observed_at ?? execution.observed_at ?? execution.created_at;
    return [{id: execution.id, time, values: new Map(numeric.map(result => [result.output_code, result.numeric_value]))}];
  }).sort((a,b) => Date.parse(b.time) - Date.parse(a.time)), [executions]);
  const pages = Math.ceil(rows.length / 20);
  const current = Math.min(page, pages);
  return <>
    <div className="table-wrap"><Table className="data-table">
      <thead><tr><th>采集时间</th>{metrics.map(m => <th key={m.code}>{m.name}{m.unit && m.unit !== "1" ? ` (${m.unit})` : ""}</th>)}<th>关联图像</th></tr></thead>
      <tbody>{rows.slice((current - 1) * 20, current * 20).map(row =>
        <tr key={row.id}>
          <td>{displayTime(row.time)}</td>
          {metrics.map(m => <td key={m.code}>{row.values.get(m.code) ?? "—"}</td>)}
          <td><Button variant="ghost" onClick={() => onSelect(row.id)}>查看图像</Button></td>
        </tr>)}</tbody>
    </Table></div>
    {pages > 1 && <div className="processing-table-pager">
      <Button variant="secondary" disabled={current === 1} onClick={() => setPage(current-1)}>上一页</Button>
      <span>{current} / {pages}</span>
      <Button variant="secondary" disabled={current === pages} onClick={() => setPage(current+1)}>下一页</Button>
    </div>}
  </>;
}

const displayOutcomeDate = (input?: string) => input ? new Intl.DateTimeFormat(document.documentElement.lang || "zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(input)) : "—";

function ExecutionRow({ execution, outputNames, initiallyOpen }: { execution: ProcessingExecution; outputNames: Map<string, string>; initiallyOpen: boolean }) {
  const [expanded, setExpanded] = useState(initiallyOpen);
  const executionInputs = Array.isArray(execution.inputs) ? execution.inputs : [];
  const metrics = execution.results.filter((result) => result.kind === "metric");
  const artifacts = execution.results.filter((result) => result.kind === "artifact");
  const records = execution.results.filter((result) => result.kind === "record");
  const hasResults = execution.results.length > 0;
  return <details className={`processing-execution is-${execution.status}`} open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}><summary><div className="processing-execution-main"><Badge tone={executionTone(execution.status) as any}>{executionStatusLabel[execution.status] ?? execution.status}</Badge><div><strong>{displayTime(execution.observed_at ?? execution.created_at)}</strong><span>{execution.status === "success" ? `${execution.results.length} 项结果` : execution.error_message || "等待处理结果"}</span></div></div><div className="processing-execution-meta"><span className="mono">v{execution.task_version}</span><span>{execution.finished_at ? displayTime(execution.finished_at) : "尚未完成"}</span><ChevronDown size={16}/></div></summary>{execution.error_message && <div className="processing-execution-error"><strong>执行失败</strong><span>{execution.error_message}</span></div>}{expanded && hasResults && <div className={`processing-result-layout ${artifacts.length || executionInputs.some((input) => input.url) ? "has-visuals" : "no-visuals"}`}><div className="processing-result-visuals">{executionInputs.filter((input) => input.url).map((input) => <ResultArtwork key={`${execution.id}-${input.slot_code}`} url={input.url!} eyebrow="输入图像" name={input.slot_code || "输入"}/>) }{artifacts.map((result) => <ResultArtwork key={result.id} url={result.url} eyebrow="处理结果" name={outputNames.get(result.output_code) ?? result.output_code} prepare/>)}</div><aside className="processing-result-sidebar"><div className="processing-metric-list">{metrics.map((result) => <ResultValue key={result.id} result={result} name={outputNames.get(result.output_code) ?? result.output_code} />)}</div>{records.map((result) => <ResultValue key={result.id} result={result} name={outputNames.get(result.output_code) ?? result.output_code} />)}<div className="processing-result-source mono">{execution.input_key}</div></aside></div>}</details>;
}

function ResultValue({ result, name }: { result: ProcessingResult; name: string }) {
  if (result.kind === "metric") return <div className="processing-result processing-result-metric"><span>{name}</span><strong>{result.numeric_value?.toLocaleString(document.documentElement.lang || "zh-CN", {maximumFractionDigits:6}) ?? "—"}<small>{result.unit === "1" ? "" : result.unit ?? ""}</small></strong><code>{result.output_code}</code></div>;
  return <details className="processing-result processing-result-record"><summary><span>{name}</span><span>查看详情</span></summary><dl>{Object.entries(result.record ?? {}).map(([key, value]) => <div key={key}><dt>{recordFieldLabel(key)}</dt><dd>{String(value)}</dd></div>)}</dl><code>{result.output_code}</code></details>;
}

function ResultArtwork({ url, eyebrow, name, prepare = false, regions }: { url?: string; eyebrow: string; name: string; prepare?: boolean; regions?: {roi?: CalibrationBoard; board?: CalibrationBoard} }) {
  const [failed, setFailed] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const prepared = useQuery({ queryKey: ["processing-artifact", url], queryFn: () => api.processing.artifact(url!), enabled: Boolean(prepare && url) });
  const imageUrl = prepare ? prepared.data?.url : url;
  useEffect(() => { setFailed(false); }, [imageUrl]);
  const download = () => {
    if (!imageUrl) return;
    const anchor = document.createElement("a");
    anchor.href = imageUrl;
    anchor.download = name;
    anchor.rel = "noopener";
    anchor.click();
  };
  return <>
    <div className="processing-result-artwork">
      <div className="processing-result-artwork-head">
        <div><span>{eyebrow}</span><strong>{name}</strong></div>
        {imageUrl && !failed && <button type="button" className="processing-result-preview" onClick={() => setPreviewOpen(true)} title="全屏预览"><Eye size={15}/><span>放大查看</span></button>}
      </div>
      <div className="processing-result-image">{imageUrl && !failed ? (regions ?
        <div className="processing-trial-frame">
          <img src={imageUrl} alt={name} onError={() => setFailed(true)} />
          {regions.roi && <FrameOutline rect={regions.roi} label="分析区域" />}
          {regions.board && <FrameOutline rect={regions.board} label="标定板" board />}
        </div> : <img src={imageUrl} alt={name} onError={() => setFailed(true)}/>) : <div><FileImage size={24}/><span>{prepared.isLoading ? "图像加载中" : "图像暂不可用"}</span></div>}</div>
    </div>
    <PhotoSlider
      visible={previewOpen}
      onClose={() => setPreviewOpen(false)}
      photoWrapClassName="thcpn-photo-wrap"
      index={0}
      images={imageUrl ? [{ key: `${eyebrow}-${name}`, src: imageUrl, overlay: <div className="photo-preview-caption"><strong>{name}</strong><span>{eyebrow}</span></div> }] : []}
      toolbarRender={(props) => renderPhotoToolbar({ ...props, onDownload: download })}
    />
  </>;
}

const recordLabels: Record<string, string> = {
  red_mean: "红通道均值", green_mean: "绿通道均值", blue_mean: "蓝通道均值",
  snow_pixels: "疑似积雪像素", min_blue: "蓝通道最低亮度", max_saturation: "最高饱和度",
  valid_pixels: "有效像素", valid_percent: "有效占比 (%)", low_ratio: "低值占比 (%)", medium_ratio: "中值占比 (%)", high_ratio: "高值占比 (%)", method: "识别方法", threshold: "判定阈值", total_pixels: "总像素", vegetation_pixels: "植物像素" };
const recordFieldLabel = (key: string) => recordLabels[key] ?? key.replaceAll("_", " ");

export function ProcessingTaskCreatePage() {
  const { currentId } = useWorkspace();
  const plans = useQuery({
    queryKey: ["processing", "plans"],
    queryFn: api.processing.plans,
    enabled: Boolean(currentId),
  });

  return <>
    <PageHeader title="创建处理任务" />
    {!currentId ? (
      <Panel><StateView type="empty" title="请选择组织" description="请先选择组织，再创建处理任务。" /></Panel>
    ) : plans.isLoading ? (
      <Panel><StateView type="loading" title="正在加载处理方案" description="" /></Panel>
    ) : !plans.data && plans.error ? (
      <Panel>
        <StateView
          type="error"
          title="处理方案加载失败"
          description={formatApiError(plans.error).message}
          action={<Button variant="secondary" onClick={() => void plans.refetch()}>重试</Button>}
        />
      </Panel>
    ) : !plans.data?.items.length ? (
      <Panel><StateView type="empty" title="暂无可用方案" description="" /></Panel>
    ) : (
      <CreateProcessingTask key={currentId} workspaceId={currentId} plans={plans.data.items} />
    )}
  </>;
}

function defaultTarget(plan?: ProcessingPlan) {
  return plan?.target_types?.includes("device") ? "device" : "site";
}

function CreateProcessingTask({ workspaceId, plans }: { workspaceId: string; plans: ProcessingPlan[] }) {
  const client = useQueryClient();
  const isMobile = useIsMobile();
  const [step, setStep] = useState(1);
  const [customName, setName] = useState<string>();
  const [description, setDescription] = useState("");
  const [planId, setPlanId] = useState(plans[0]?.id ?? "");
  const [targetType, setTargetType] = useState<"device" | "site">(defaultTarget(plans[0]));
  const [targetId, setTargetId] = useState("");
  const [targetNodeKey, setTargetNodeKey] = useState("");
  const [startMode, setStartMode] = useState("now");
  const [startAt, setStartAt] = useState("");
  const [sourceDevices, setSourceDevices] = useState<Record<string, string>>({});
  const [sourceNodes, setSourceNodes] = useState<Record<string, string>>({});
  const [sourceStreams, setSourceStreams] = useState<Record<string, string>>({});
  const [sourceConfigs, setSourceConfigs] = useState<Record<string, JsonRecord>>({});
  const [roi, setRoi] = useState<CalibrationBoard>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dirty = Boolean(
    customName || description || planId !== plans[0]?.id || targetType !== defaultTarget(plans[0]) || targetId || targetNodeKey ||
    startMode !== "now" || startAt || roi || Object.values(sourceDevices).some(Boolean) ||
    Object.values(sourceNodes).some(Boolean) || Object.values(sourceStreams).some(Boolean)
  );
  const { cancel, complete } = useEditorNavigation(dirty, busy);
  const stepContent = useRef<HTMLElement>(null);
  const devices = useQuery({ queryKey: workspaceQueryKey(workspaceId, "devices"), queryFn: () => api.devices.list(workspaceId) });
  const sites = useQuery({ queryKey: workspaceQueryKey(workspaceId, "sites"), queryFn: () => api.sites.list(workspaceId) });
  const selected = plans.find((item) => item.id === planId);
  const slots = selected?.processor_manifest.inputs ?? [];
  const required = selected?.processor_manifest.required_capability;
  const imagePlan = slots.some(slot => slot.kind === "media" || slot.image_type) ? selected?.id : undefined;
  const eligibleDevices = (devices.data?.items ?? []).filter(device =>
    imagePlan ? device.processing_options?.some(match => match.plan_id === imagePlan && (targetType === "site" || match.complete))
      : !required || isGatewayDevice(device) || device.capabilities?.includes(required));
  const devicesForSlot = (code: string) => targetType === "site" && imagePlan
    ? eligibleDevices.filter(device => device.processing_options?.some(match =>
        match.plan_id === imagePlan && match.streams[code]?.length))
    : eligibleDevices;
  const missingSlot = slots.find(slot => !devicesForSlot(slot.code).length);
  const repeatedBand = selected?.processor_code === "ndvi" && Boolean(sourceStreams.red)
    && sourceStreams.red === sourceStreams.nir;
  const requiresRoi = selected?.processor_manifest.ui?.analysis_roi?.required;
  const calibrationSlots = slots.filter((slot) => slot.ui?.calibration_board);
  const needsImageStep = requiresRoi || calibrationSlots.length > 0;
  const ndvi = selected?.processor_code === "ndvi";
  const needsTrial = Boolean(requiresRoi);
  const photos = useProcessingSamples(workspaceId, sourceStreams, ndvi, needsTrial && step === 3);
  const [trial, setTrial] = useState<{ result: ProcessingPreview; photos: Sample; payload: JsonRecord }>();
  const processingSteps = ["选择方案", "选择数据", ...(needsImageStep ? ["图像配置"] : []), needsTrial ? "试算与确认" : "确认创建"];
  const finalStep = processingSteps.length;
  const [streamNames, setStreamNames] = useState<Record<string, string>>({});

  const targetSelection = useDeviceNodeSelection({
    workspaceId,
    devices: devices.data?.items ?? [],
    deviceId: targetType === "device" ? targetId : "",
    nodeKey: targetNodeKey,
    enabled: targetType === "device",
    loadStreams: false,
    allowGatewaySource: true,
  });
  const targetMatches = targetSelection.selectedDevice?.processing_options?.filter(m => m.plan_id === imagePlan && m.complete) ?? [];
  const targetSelf = targetMatches.some(m => m.device_id === targetId);
  const targetNodes = targetSelection.nodes.filter(n => !imagePlan || targetMatches.some(m => n.target.kind === "device" && m.device_id === n.target.device_id));
  const resolvedTargetId = targetType === "device" ? targetSelection.effectiveDeviceId : targetId;

  const targetName = targetType === "device" ? targetSelection.targetDisplayName
    : String(sites.data?.items.find(site => site.id === targetId)?.name ?? "");
  const maxNameLength = usePolicyLimit("processing_name", 128);
  const suggestedName = [targetName, selected?.name].filter(Boolean).join(" · ");
  const name = customName ?? Array.from(suggestedName).slice(0, maxNameLength).join("");

  const selectPlan = (id: string) => {
    if (planId === id) return;
    setPlanId(id);
    setTargetType(defaultTarget(plans.find(plan => plan.id === id)));
    setTargetId("");
    setTargetNodeKey("");
    setSourceDevices({});
    setSourceNodes({});
    setSourceStreams({});
    setSourceConfigs({});
    setRoi(undefined);
  };

  const changeStep = (next: number) => {
    setError("");
    setStep(next);
    if (next < finalStep) setTrial(undefined);
    requestAnimationFrame(() => {
      stepContent.current?.focus({preventScroll: true});
      stepContent.current?.scrollIntoView({block:"start"});
    });
  };

  const oversized = calibrationSlots.find(slot => {
    const board = sourceConfigs[slot.code]?.calibration_board as CalibrationBoard | undefined;
    return board && board.width * board.height > 0.10;
  });
  const canContinue = !busy && Boolean(selected)
    && (step !== 3 || !needsTrial || Boolean(photos.sample) && !oversized)
    && (step !== 2 || !repeatedBand && Boolean(resolvedTargetId) && slots.every((slot) => sourceStreams[slot.code]))
    && (step !== 3 || !needsImageStep || (!requiresRoi || Boolean(roi)) && calibrationSlots.every((slot) =>
      !slot.ui?.calibration_board?.required || Boolean(sourceConfigs[slot.code]?.calibration_board)));

  const settings = () => ({
    plan_id: selected?.id,
    target_type: targetType,
    target_id: resolvedTargetId,
    interaction: roi ? { roi } : {},
    inputs: slots.map(slot => ({
      slot_code: slot.code, source_type: "data_stream",
      source_id: sourceStreams[slot.code], config: sourceConfigs[slot.code] ?? {},
    })),
  });

  const nextStep = async () => {
    if (!canContinue) return;
    if (step !== 3 || !needsTrial) return changeStep(step + 1);
    const photosUsed = photos.sample;
    const payload = {
      ...settings(),
      samples: Object.fromEntries(Object.entries(photosUsed).map(([code, image]) =>
        [code, {id: image.id, captured_at: image.captured_at}])),
    };
    setBusy(true);
    setError("");
    try {
      const result = await api.processing.preview(workspaceId, payload);
      setTrial({result, photos: photosUsed, payload});
      changeStep(finalStep);
    } catch (value) {
      setError(formatApiErrorText(value));
    } finally {
      setBusy(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || (needsTrial && !trial) || step !== finalStep || !selected || !resolvedTargetId || !name.trim()) return;
    setBusy(true);
    setError("");
    try {
      const task = await api.processing.create(workspaceId, {
        name,
        description,
        ...(trial?.payload ?? settings()),
        preview_token: trial?.result.preview_token,
        start_at: startMode === "now" ? new Date().toISOString() : new Date(startAt).toISOString(),
      });
      client.setQueryData(workspaceQueryKey(workspaceId, "processing-task", task.id), task);
      void client.invalidateQueries({ queryKey: workspaceQueryKey(workspaceId, "processing-tasks") });
      complete(`/processing/${task.id}`);
      toast.success("处理任务已创建");
    } catch (value) {
      setError(formatApiErrorText(value));
    } finally {
      setBusy(false);
    }
  };

  return <form className="processing-editor" aria-label="创建处理任务" onSubmit={submit}>
    <ol className="processing-stepper" aria-label="创建步骤">
      {processingSteps.map((label, index) => (
        <li key={label} aria-current={step === index + 1 ? "step" : undefined} className={step > index + 1 ? "is-done" : undefined}>
          {index + 1}. {label}
        </li>
      ))}
    </ol>
    <div className="processing-form">
      <section className="processing-form-main" aria-label={processingSteps[step - 1]} ref={stepContent} tabIndex={-1}>
        {step === 1 && (
          <div className="processing-plan-options">
            {plans.map((plan) => (
              <button type="button" key={plan.id} aria-pressed={planId === plan.id} onClick={() => selectPlan(plan.id)}>
                <strong>{plan.name}</strong>
                <span>{plan.description}</span>
                <small>输出 {(plan.processor_manifest.outputs ?? []).map((output) => output.name).join("、")}</small>
              </button>
            ))}
          </div>
        )}
        {step === 2 && <>
          <div className="form-grid two">
            <label className="field">
              <span className="field-label">成果归属</span>
              <SelectInput
                value={targetType}
                onChange={(event) => {
                  setTargetType(event.target.value as typeof targetType);
                  setTargetId("");
                  setTargetNodeKey("");
                  setSourceDevices({});
                  setSourceNodes({});
                  setSourceStreams({});
                  setSourceConfigs({});
                  setRoi(undefined);
                }}
              >
                {selected?.target_types?.includes("device") && <option value="device">设备</option>}
                {selected?.target_types?.includes("site") && <option value="site">样地</option>}
              </SelectInput>
            </label>
            <label className="field">
              <span className="field-label">{targetType === "device" ? "设备" : "样地"}</span>
              {targetType === "device" ? (
                <DeviceCombobox
                  devices={eligibleDevices}
                  value={targetId}
                  onChange={(value) => {
                    setTargetId(value);
                    setTargetNodeKey("");
                    setSourceStreams({});
                    setSourceConfigs({});
                    setRoi(undefined);
                  }}
                  loading={devices.isLoading}
                  ariaLabel="搜索目标设备"
                />
              ) : (
                <SelectInput required value={targetId} onChange={(event) => setTargetId(event.target.value)}>
                  <option value="">请选择</option>
                  {sites.data?.items.map((site) => <option key={String(site.id)} value={String(site.id)}>{String(site.name)}</option>)}
                </SelectInput>
              )}
            </label>
          </div>
          {targetType === "device" && targetSelection.isGateway && (
            <label className="field">
              <span className="field-label">目标节点</span>
              <SelectInput
                required
                aria-label="选择目标节点"
                value={targetNodeKey}
                disabled={targetSelection.nodesQuery.isLoading || !(targetNodes.length || targetSelf)}
                onChange={(event) => {
                  setTargetNodeKey(event.target.value);
                  setSourceStreams({});
                  setSourceConfigs({});
                  setRoi(undefined);
                }}
              >
                <option value="">
                  {targetSelection.nodesQuery.isLoading
                    ? "正在加载网关节点…"
                    : (targetNodes.length || targetSelf)
                      ? "请选择网关下的节点"
                      : "该网关下暂无可选节点"}
                </option>
                {targetSelf && <option value="gateway-self">网关本机</option>}
                {targetNodes.map((node) => (
                  <option key={node.key} value={node.key}>{gatewayNodeDisplayLabel(node)}</option>
                ))}
              </SelectInput>
            </label>
          )}
          <div className="processing-inputs">
            <div className="section-label">数据来源</div>
            {repeatedBand && <div role="alert" className="form-error">红光和近红外需要选择不同的图片来源。</div>}
            {devices.isSuccess && missingSlot && <div role="status" className="form-error">{imagePlan ? "当前组织没有匹配的" + missingSlot.name + "来源，请联系管理员核对图片通道和影像类型。" : "当前组织没有支持此方案的设备。"}</div>}
            {devices.error && <div role="alert" className="form-error">{formatApiErrorText(devices.error)}</div>}
            {targetType === "site" && sites.error && <div role="alert" className="form-error">{formatApiErrorText(sites.error)}</div>}
            {slots.map((slot) => (
              <InputBinding
                key={slot.code}
                workspaceId={workspaceId}
                slot={slot}
                planId={imagePlan}
                devices={devicesForSlot(slot.code)}
                deviceId={targetType === "device" ? targetId : sourceDevices[slot.code] ?? ""}
                nodeKey={targetType === "device" ? targetNodeKey : sourceNodes[slot.code] ?? ""}
                streamId={sourceStreams[slot.code] ?? ""}
                redId={ndvi ? sourceStreams.red : undefined}
                showDevice={targetType === "site"}
                onDevice={(value) => {
                  setSourceDevices((current) => ({ ...current, [slot.code]: value }));
                  setSourceNodes((current) => ({ ...current, [slot.code]: "" }));
                }}
                onNode={(value) => setSourceNodes((current) => ({ ...current, [slot.code]: value }))}
                onStream={(value, label) => {
                  if (slot.code === slots[0]?.code) setRoi(undefined);
                  if(ndvi && slot.code==="red" && sourceStreams.red && sourceStreams.red!==value){
                    setSourceStreams(current=>({...current,nir:""}));
                    setSourceConfigs(current=>({...current,nir:{}}));
                  }
                  setStreamNames(current => ({ ...current, [slot.code]: label ?? "" }));
                  setSourceStreams((current) => ({ ...current, [slot.code]: value }));
                  setSourceConfigs((current) => ({ ...current, [slot.code]: {} }));
                }}
              />
            ))}
          </div>
        </>}
        {step === 3 && needsImageStep && (
          <fieldset className="processing-image-workbench" disabled={busy} inert={busy}>
            <div className="form-grid two">
              <label className="field"><span className="field-label">查找此时间之前的照片</span>
                <Input type="datetime-local" value={photos.cutoff} onChange={event => {
                  photos.setCutoff(event.target.value);
                  photos.choose("");
                  setError("");
                }} />
              </label>
              <label className="field"><span className="field-label">{ndvi ? "试算照片组 · 近红外时间" : "试算照片"}</span>
                <SelectInput disabled={!photos.sample} value={photos.sample ? photos.key(photos.sample) : ""} onChange={event => {
                  photos.choose(event.target.value);
                  setError("");
                }}>
                  {!photos.sample && <option value="">{photos.query.isLoading ? "加载中…" : "无可用照片"}</option>}
                  {photos.samples.map(sample => <option key={photos.key(sample)} value={photos.key(sample)}>
                    {displayTime((sample.nir ?? sample.image).captured_at)}
                  </option>)}
                </SelectInput>
              </label>
            </div>
            {photos.query.error && <div className="form-error" role="alert">{formatApiErrorText(photos.query.error)}</div>}
            {photos.query.isSuccess && !photos.sample && <div className="form-error" role="alert">
              {ndvi ? "未找到采集时间相差 120 秒以内的双波段照片，请调整截止时间或更换来源。" : "未找到可用照片，请调整截止时间或更换来源。"}
            </div>}
            {photos.sample && <>
              {requiresRoi && <CalibrationCanvas key={"roi"+photos.key(photos.sample)} image={photos.sample[slots[0].code]} label="分析区域" value={roi}
                onChange={value => {setRoi(value); setError("");}} />}
              {calibrationSlots.map(slot => <CalibrationCanvas
                key={slot.code+photos.key(photos.sample)}
                image={photos.sample[slot.code]}
                label={slot.ui?.calibration_board?.label ?? "标定板"}
                value={sourceConfigs[slot.code]?.calibration_board as CalibrationBoard | undefined}
                board
                onChange={value => {
                  setError("");
                  setSourceConfigs(current => ({...current, [slot.code]: {...current[slot.code], calibration_board: value}}));
                }}
              />)}
            </>}
          </fieldset>
        )}
        {step === finalStep && <>
          {trial && <TrialResult trial={trial.result} photos={trial.photos} plan={selected!} roi={roi} configs={sourceConfigs} />}
          <div className="form-grid two">
            <label className="field"><span className="field-label">任务名称</span><Input required value={name} onChange={(event) => setName(event.target.value)} /></label>
            <label className="field">
              <span className="field-label">处理起点</span>
              <SelectInput value={startMode} onChange={(event) => setStartMode(event.target.value)}>
                <option value="now">从现在开始</option><option value="history">从指定时间开始</option>
              </SelectInput>
            </label>
          </div>
          {startMode === "history" && (
            <label className="field"><span className="field-label">开始时间</span><Input required type="datetime-local" value={startAt} onChange={(event) => setStartAt(event.target.value)} /></label>
          )}
          <label className="field"><span className="field-label">说明</span><Input value={description} onChange={(event) => setDescription(event.target.value)} /></label>
          <div className="processing-review">
            <div><strong>{selected?.name}</strong><Button type="button" variant="ghost" disabled={busy} onClick={() => changeStep(1)}>更改方案</Button></div>
            <div><strong>{targetName}</strong><Button type="button" variant="ghost" disabled={busy} onClick={() => changeStep(2)}>更改数据</Button></div>
            {slots.map(slot => <div key={slot.code}>
              <span>{slot.name}</span>
              <strong>{[targetType === "site" && devices.data?.items.find(d => d.id === sourceDevices[slot.code])?.name, streamNames[slot.code]].filter(Boolean).join(" · ")}</strong>
            </div>)}
            {needsImageStep && <div><span>图像配置</span><Button type="button" variant="ghost" disabled={busy} onClick={() => changeStep(3)}>检查区域</Button></div>}
          </div>
        </>}
      </section>
      {selected && (
        <aside className="processing-form-side">
          <details className="processing-plan-review" open={!isMobile}>
            <summary>{selected.name}<ChevronDown size={14} /></summary>
            <div className="processor-contract">
              <Activity size={15} />
              <div>
                <strong>处理成果</strong>
                <span>{selected.processor_manifest.outputs?.map(output => output.name).join("、")}</span>
                {targetName && step !== finalStep && <strong>{targetName}</strong>}
                {step !== finalStep && slots.filter(slot => sourceStreams[slot.code]).map(slot =>
                  <span key={slot.code}>{slot.name} · {streamNames[slot.code]}</span>)}
              </div>
            </div>
          </details>
        </aside>
      )}
    </div>
    {error && <div className="form-error processing-submit-error" role="alert">{error}</div>}
    <footer className="processing-actions mobile-form-actions">
      <Button type="button" variant="ghost" disabled={busy} onClick={cancel}>取消</Button>
      <div className="processing-step-actions">
        {step > 1 && <Button type="button" variant="secondary" disabled={busy} onClick={() => changeStep(step - 1)}>上一步</Button>}
        {step < finalStep ? (
          <Button key="next" type="button" disabled={!canContinue} onClick={() => void nextStep()}>
            {step === 3 && needsTrial ? busy ? "正在用原图试算…" : "试算并预览" : "下一步"}
          </Button>
        ) : (
          <Button key="submit" type="submit" disabled={busy || !name.trim() || (needsTrial && !trial)}>{busy ? "创建中…" : "创建任务"}</Button>
        )}
      </div>
    </footer>
  </form>;
}

type InputSlot = NonNullable<ProcessingProcessor["manifest"]["inputs"]>[number];
type CalibrationBoard = { shape: "rectangle"; x: number; y: number; width: number; height: number; reference_media_id: string; reference_width: number; reference_height: number };

function InputBinding({
  planId,
  workspaceId,
  slot,
  devices,
  deviceId,
  nodeKey,
  streamId, redId,
  showDevice = true,
  onDevice,
  onNode,
  onStream,
}: {
  workspaceId: string;
  planId?: string;
  slot: InputSlot;
  devices: Device[];
  deviceId: string;
  nodeKey: string;
  streamId: string;
  redId?:string;
  showDevice?: boolean;
  onDevice: (value: string) => void;
  onNode: (value: string) => void;
  onStream: (value: string, label?: string) => void;
}) {
  const streamType = slot.kind === "telemetry" || slot.kind === "timeseries" ? "telemetry" : "image";
  const selection = useDeviceNodeSelection({
    workspaceId,
    devices,
    deviceId,
    nodeKey,
    enabled: Boolean(deviceId),
    allowGatewaySource: true,
    loadStreams: true,
    streamType,
  });
  const matches = selection.selectedDevice?.processing_options?.filter(m =>
    m.plan_id === planId && m.streams[slot.code]?.length) ?? [];
  const gatewaySelf = matches.some(m => m.device_id === deviceId);
  const nodes = selection.nodes.filter(n => !planId || matches.some(m =>
    n.target.kind === "device" && m.device_id === n.target.device_id));
  const allowed = matches.find(m => m.device_id === selection.effectiveDeviceId)?.streams[slot.code];
  const streams = selection.streams.filter(stream => !planId || allowed?.includes(stream.id));
  const showNodeSelect = showDevice && selection.isGateway;
  const pair = slot.code==="nir" && redId ? selection.streams.find(s=>s.id===redId)?.paired_nir_id : undefined;
  const singleStream = pair ? streams.find(s=>s.id===pair) : streams.length === 1 && !streams[0].legacy_ndvi ? streams[0] : undefined;
  useEffect(() => {
    if (!streamId && singleStream && !selection.streamsLoading && !selection.streamsError) {
      onStream(singleStream.id, singleStream.name);
    }
  }, [singleStream, streamId, selection.streamsLoading, selection.streamsError, onStream]);
  const waitingForNode = selection.isGateway && !selection.effectiveDeviceId;
  const streamPlaceholder = !deviceId
    ? "请先选择来源设备"
    : waitingForNode
      ? "请先选择节点"
      : selection.streamsLoading
        ? "正在加载数据流…"
        : streams.length
          ? "选择数据流"
          : `暂无可用的${streamType === "telemetry" ? "数值" : "图像"}数据流`;

  return (
    <div className="processing-input-binding">
      <div className={`processing-input-row ${showDevice ? (showNodeSelect ? "has-node" : "") : "without-device"}`}>
        <div>
          <strong>{slot.name}</strong>
          <span>{streamType === "image" ? "采集图片" : "采集指标"}</span>
        </div>
        {showDevice && (
          <DeviceCombobox
            devices={devices}
            value={deviceId}
            onChange={(value) => {
              onDevice(value);
              onStream("");
            }}
            ariaLabel={`搜索${slot.name}来源设备`}
          />
        )}
        {showNodeSelect && (
          <SelectInput
            required
            aria-label={`选择${slot.name}来源节点`}
            value={nodeKey}
            disabled={selection.nodesQuery.isLoading || !(nodes.length || gatewaySelf)}
            onChange={(event) => {
              onNode(event.target.value);
              onStream("");
            }}
          >
            <option value="">
              {selection.nodesQuery.isLoading
                ? "正在加载节点…"
                : (nodes.length || gatewaySelf)
                  ? "选择网关节点"
                  : "暂无可选节点"}
            </option>
            {gatewaySelf && <option value="gateway-self">网关本机</option>}
            {nodes.map((node) => (
              <option key={node.key} value={node.key}>{gatewayNodeDisplayLabel(node)}</option>
            ))}
          </SelectInput>
        )}
        <SelectInput
          required
          aria-label={`选择${slot.name}数据流`}
          value={streamId}
          disabled={!deviceId || waitingForNode || selection.streamsLoading}
          onChange={(e) => onStream(e.target.value, streams.find(stream => stream.id === e.target.value)?.name)}
        >
          <option value="">{streamPlaceholder}</option>
          {streams.map((item) => (
            <option key={item.id} value={item.id}>{item.name}{item.legacy_ndvi?" · 旧 NDVI（待确认波段）":item.image_type?" · "+deviceCapabilityLabel(item.image_type):""}</option>
          ))}
        </SelectInput>
      </div>
      {selection.streamsError && <div className="form-error" role="alert">{formatApiErrorText(selection.streamsError)}</div>}
    </div>
  );
}

function FrameOutline({rect, label, board}: {rect: CalibrationBoard; label: string; board?: boolean}) {
  return <span title={label} className={board ? "is-board" : "is-area"} style={{
    left: rect.x * 100 + "%", top: rect.y * 100 + "%",
    width: rect.width * 100 + "%", height: rect.height * 100 + "%",
  }} />;
}

function TrialResult({trial, photos, plan, roi, configs}: {
  trial: ProcessingPreview; photos: Sample; plan: ProcessingPlan;
  roi?: CalibrationBoard; configs: Record<string, JsonRecord>;
}) {
  const summary = trial.outputs.find(item => item.code === "summary")?.value;
  const image = trial.outputs.find(item => item.code === "false_color")?.url;
  const metrics = trial.outputs.filter(item => item.kind === "metric");
  const ndvi = plan.processor_code === "ndvi";
  return <section className="processing-trial" aria-label="试算结果">
    <div className="processing-calibration-head"><strong>试算结果</strong><Badge tone="success">原图检查通过</Badge></div>
    <div className="processing-trial-metrics">
      {metrics.map(item => <div key={item.code}><span>{plan.processor_manifest.outputs?.find(output => output.code === item.code)?.name ?? item.code}</span>
        <strong>{String(item.value)}{item.unit === "%" ? "%" : ""}</strong></div>)}
      {summary && typeof summary === "object" && <div><span>有效像素占比</span><strong>{summary.valid_percent}%</strong></div>}
    </div>
    <div className="processing-trial-key">
      <span className="is-area">分析区域</span>
      {ndvi && <span className="is-board">标定板</span>}
      <LegendKeys legend={plan.processor_manifest.ui?.legend} />
      {plan.processor_code === "vegetation_cover" && <><span className="is-veg">植被</span><span className="is-soil">非植被</span></>}
      {ndvi && <span>低 NDVI <i className="processing-ndvi-scale" /> 高 NDVI</span>}
    </div>
    <div className="processing-trial-images">
      {plan.processor_manifest.inputs?.map(slot => <ResultArtwork key={slot.code} url={photos[slot.code].preview_url} regions={{roi, board: configs[slot.code]?.calibration_board as CalibrationBoard | undefined}} name={slot.name} eyebrow={displayTime(photos[slot.code].captured_at)} />)}
      {image && <ResultArtwork url={image} name={plan.processor_manifest.outputs?.find(output => output.code === "false_color")?.name ?? "结果图"} eyebrow="分析区域" />}
    </div>
  </section>;
}

function CalibrationCanvas({ image, label, value, onChange, board }: { board?: boolean; image: MediaItem; label: string; value?: CalibrationBoard; onChange: (value: CalibrationBoard) => void }) {
  const [drawing, setDrawing] = useState(false);
  const [start, setStart] = useState<{x:number;y:number}|null>(null);
  const [loadError, setLoadError] = useState(false);
  const [rect, setRect] = useState(value ? {x:value.x,y:value.y,width:value.width,height:value.height} : null);
  const [size, setSize] = useState({width:value?.reference_width ?? 0,height:value?.reference_height ?? 0});
  const point = (event: ReactPointerEvent<HTMLDivElement>) => { const bounds = event.currentTarget.getBoundingClientRect(); return {x:Math.max(0,Math.min(1,(event.clientX-bounds.left)/bounds.width)),y:Math.max(0,Math.min(1,(event.clientY-bounds.top)/bounds.height))}; };
  const move = (event: ReactPointerEvent<HTMLDivElement>) => { if (!start) return; const current=point(event); setRect({x:Math.min(start.x,current.x),y:Math.min(start.y,current.y),width:Math.abs(current.x-start.x),height:Math.abs(current.y-start.y)}); };
  const cancel = () => { setDrawing(false); setStart(null); setRect(value ? { x: value.x, y: value.y, width: value.width, height: value.height } : null); };
  const finish = () => { if (rect && rect.width >= .005 && rect.height >= .005) { onChange({shape:"rectangle",...rect,reference_media_id:image.id,reference_width:size.width,reference_height:size.height}); setDrawing(false); } else { setRect(value ? { x: value.x, y: value.y, width: value.width, height: value.height } : null); } setStart(null); };
  const tooLarge = board && value && value.width * value.height > .10;
  return <div className="processing-calibration">
    <div className="processing-calibration-head">
      <div><strong>{label}</strong><span>{displayTime(image.captured_at)}</span></div>
      {tooLarge ? <Badge tone="warning">选区过大</Badge> : value
        ? <Badge tone="success">占画面 {(value.width * value.height * 100).toFixed(2)}%</Badge>
        : <Badge tone="warning">需要框选</Badge>}
    </div>
    {tooLarge && <div role="alert" className="form-error">标定板不能超过画面的 10%，请重新框选。</div>}
    {loadError && <div role="alert" className="form-error">图片加载失败，请更换试算照片。</div>}
    <div className="processing-calibration-actions">
      <Button type="button" variant="secondary" disabled={drawing || loadError} onClick={() => { setDrawing(true); setStart(null); }}>
        {value ? "重新框选" : "开始框选"}
      </Button>
      {drawing && <Button type="button" variant="secondary" onClick={cancel}>取消框选</Button>}
      <span role="status">{board ? "只框选标定板内部，避开边框和阴影" : drawing ? "在图片上拖动选择矩形区域" : ""}</span>
    </div>
    <div className={`processing-calibration-stage${drawing ? " is-drawing" : ""}`}
      style={size.width && size.height ? {aspectRatio:`${size.width} / ${size.height}`} : undefined}
      onPointerDown={event => {
        if (!drawing || !size.width || !size.height) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        const next = point(event);
        setStart(next);
        setRect({x:next.x,y:next.y,width:0,height:0});
      }}
      onPointerMove={move} onPointerUp={() => { if (start) finish(); }} onPointerCancel={cancel}>
      <img src={image.preview_url} alt={label+"参考图片"} draggable={false}
        onError={() => setLoadError(true)}
        onLoad={event => {
          setLoadError(false);
          setSize({width:event.currentTarget.naturalWidth,height:event.currentTarget.naturalHeight});
        }} />
      {rect && <div className="processing-calibration-rect" style={{
        left:rect.x*100+"%",top:rect.y*100+"%",width:rect.width*100+"%",height:rect.height*100+"%",
      }}><span>{label}</span></div>}
    </div>
  </div>;
}
