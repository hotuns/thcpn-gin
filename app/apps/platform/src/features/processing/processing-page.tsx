import "./processing-mobile.css";
import { useIsMobile } from "../../shared/hooks/use-mobile";
import "../../shared/data/mobile-data.css";
import { useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { PhotoSlider } from "react-photo-view";
import "react-photo-view/dist/react-photo-view.css";
import { Activity, Archive, ChartNoAxesCombined, ChevronDown, CirclePause, CirclePlay, Download, Eye, FileImage, ListTree, Plus, RefreshCw, Workflow } from "lucide-react";
import { api, formatApiError, formatApiErrorText, type Device, type JsonRecord, type MediaItem, type ProcessingExecution, type ProcessingPlan, type ProcessingProcessor, type ProcessingResult, type ProcessingTask } from "@thcpn/api";
import { useWorkspace, workspaceQueryKey } from "@thcpn/workspace";
import { useEditorNavigation, useNavigationSource } from "../../app/platform-navigation";
import { Badge, Button, Input, PageHeader, Panel, SelectInput, StateView, Table, Tabs, TabsContent, TabsList, TabsTrigger, useConfirm } from "../../shared/ui";
import { SummaryCards } from "../../shared/ui/summary-cards";
import { renderPhotoToolbar } from "../devices/device-media";
import { DataRangeFields, validDataRange } from "../../shared/data/data-builder";
import { defaultRange } from "../exports/export-model";
import { DeviceCombobox } from "../../shared/data/device-combobox";
import { gatewayNodeDisplayLabel, useDeviceNodeSelection } from "../../shared/data/gateway-node-picker";

const statusLabel: Record<string, string> = { active: "运行中", paused: "已暂停", archived: "已归档" };
const statusTone = (status: string) => status === "active" ? "success" : status === "paused" ? "warning" : "neutral";

export function ProcessingPage() {
  const { currentId } = useWorkspace();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const source = useNavigationSource();
  const client = useQueryClient();
  const [feedback, setFeedback] = useState("");
  const plans = useQuery({ queryKey: ["processing", "plans"], queryFn: api.processing.plans });
  const tasks = useQuery({ queryKey: workspaceQueryKey(currentId, "processing-tasks"), queryFn: () => api.processing.list(currentId!), enabled: Boolean(currentId) });
  const refresh = () => client.invalidateQueries({ queryKey: workspaceQueryKey(currentId, "processing-tasks") });
  const updateStatus = async (task: ProcessingTask, status: string) => {
    if (!currentId) return;
    setFeedback("");
    try { await api.processing.status(currentId, task.id, status); await refresh(); }
    catch (error) { setFeedback(formatApiErrorText(error)); }
  };
  return <>
    <PageHeader eyebrow="数据" title="数据处理" description="配置系统内置处理器，将设备数据转为可追溯的派生指标和文件。" actions={<Button data-onboarding="processing-create" onClick={() => navigate("/processing/new", { state: source })}><Plus size={15}/>创建处理任务</Button>} />
    {feedback && <div className="command-note">{feedback}</div>}
    <SummaryCards onboarding="processing-summary" items={[
      { label: "运行中", value: tasks.data?.items.filter((item) => item.status === "active").length ?? "—", icon: RefreshCw, tone: "running" },
      { label: "可用方案", value: plans.data?.items.length ?? "—", icon: Workflow },
      { label: "全部任务", value: tasks.data?.items.length ?? "—", icon: ListTree },
    ]} />
    <Panel className="section-gap" data-onboarding="processing-list">
      <div className="panel-header"><div><h2 className="panel-title">处理任务</h2></div><Workflow size={17}/></div>
      {tasks.isLoading ? <StateView type="loading" title="正在加载处理任务" description="" /> : tasks.isError ? <StateView type="error" title="处理任务加载失败" description={formatApiError(tasks.error).message} /> : !tasks.data?.items.length ? <StateView type="empty" title="暂无处理任务" description="创建任务后，系统会从指定起点自动处理新增数据。" /> :
      <div className="table-wrap mobile-data-list"><Table className="data-table mobile-summary-table"><thead><tr><th>任务</th><th>处理器</th><th>目标</th><th>版本</th><th>状态</th><th>操作</th></tr></thead><tbody>{tasks.data.items.map((task) => <tr key={task.id}>
        <td data-label="任务" className="mobile-cell-title"><div className="cell-title">{task.name}</div><div className="cell-sub">{task.description || "自动增量处理"}</div></td>
        <td data-label="处理器" className="mobile-cell-wide"><div className="cell-title">{task.plan_name || "历史直接配置任务"}</div><div className="cell-sub mono">{task.processor_code}@{task.processor_version}</div></td>
        <td data-label="目标" className="mobile-cell-wide"><div className="cell-title">{task.target_name || (task.target_type === "device" ? "未命名设备" : "未命名站点")}</div><div className="cell-sub">{task.target_type === "device" ? "设备" : "站点"} · <span className="mono">{task.target_id}</span></div></td>
        <td data-label="版本">v{task.current_version}<div className="cell-sub">{task.last_execution_status ? `最近执行：${task.last_execution_status}` : "等待输入"}</div></td><td data-label="状态" className="mobile-cell-status"><Badge tone={statusTone(task.status) as any}>{statusLabel[task.status]}</Badge></td>
        <td data-label="操作" className="mobile-cell-actions"><div className="table-actions"><Button variant="secondary" onClick={() => navigate(`/processing/${task.id}`, { state: source })}><Eye size={14}/>查看</Button>{task.status === "active" ? <Button variant="secondary" onClick={() => void updateStatus(task, "paused")}><CirclePause size={14}/>暂停</Button> : task.status === "paused" ? <Button variant="secondary" onClick={() => void updateStatus(task, "active")}><CirclePlay size={14}/>启用</Button> : null}{task.status !== "archived" && <Button variant="secondary" onClick={async () => { if (await confirm({ title: "归档处理任务", description: `确认归档 ${task.name}？`, confirmLabel: "归档", tone: "danger" })) void updateStatus(task, "archived"); }}><Archive size={14}/>归档</Button>}</div></td>
      </tr>)}</tbody></Table></div>}
    </Panel>
  </>;
}

const executionStatusLabel: Record<string, string> = { pending: "等待中", queued: "已排队", submitted: "已提交", running: "处理中", success: "成功", failed: "失败", superseded: "已替代" };
const executionTone = (status: string) => status === "success" ? "success" : status === "failed" ? "danger" : ["pending", "queued", "submitted", "running"].includes(status) ? "warning" : "neutral";
const displayTime = (input?: string) => input ? new Intl.DateTimeFormat(document.documentElement.lang || "zh-CN", { dateStyle: "medium", timeStyle: "medium" }).format(new Date(input)) : "—";

export function ProcessingTaskDetailPage() {
  const { taskId = "" } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const { currentId } = useWorkspace();
  const task = useQuery({ queryKey: workspaceQueryKey(currentId, "processing-task", taskId), queryFn: () => api.processing.get(currentId!, taskId), enabled: Boolean(currentId && taskId) });
  const showResults = searchParams.get("view") !== "executions";
  const executions = useQuery({ queryKey: workspaceQueryKey(currentId, "processing-executions", taskId), queryFn: () => api.processing.executions(currentId!, taskId), enabled: Boolean(currentId && taskId && !showResults), refetchInterval: (query) => query.state.data?.items.some((item) => ["pending", "queued", "submitted", "running"].includes(item.status)) ? 3000 : false });
  const [range, setRange] = useState(defaultRange);
  const [draft, setDraft] = useState(range);
  const [downloading, setDownloading] = useState(false);
  const queryRange = { start_time: new Date(range.start).toISOString(), end_time: new Date(range.end).toISOString() };
  const results = useQuery({
    queryKey: workspaceQueryKey(currentId, "processing-results", taskId, range.start, range.end),
    queryFn: () => api.processing.results(currentId!, taskId, queryRange),
    enabled: Boolean(currentId && taskId && showResults),
    retry: false,
  });
  const refresh = () => Promise.all([task.refetch(), showResults ? results.refetch() : executions.refetch()]);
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
  const outputNames = new Map((item.outputs ?? []).map((output) => [output.code, output.name]));
  const executionItems = executions.data?.items ?? [];
  const successCount = executionItems.filter((execution) => execution.status === "success").length;
  const failedCount = executionItems.filter((execution) => execution.status === "failed").length;
  const activeView = searchParams.get("view") === "executions" ? "executions" : "results";
  const selectView = (view: "results" | "executions") => {
    const next = new URLSearchParams(searchParams);
    if (view === "results") next.delete("view"); else next.set("view", view);
    setSearchParams(next, { replace: true });
  };
  return <>
    <PageHeader eyebrow="数据 / 数据处理" title={item.name} description={item.description || "自动增量处理任务"} actions={<Button variant="secondary" onClick={() => void refresh()}><RefreshCw size={14}/>刷新</Button>} />
    <div className="processing-detail-summary"><div><span>处理方案</span><strong>{item.plan_name || "历史直接配置任务"}</strong></div><div><span>任务状态</span><Badge tone={statusTone(item.status) as any}>{statusLabel[item.status]}</Badge></div><div><span>处理起点</span><strong>{displayTime(item.start_at)}</strong></div><div><span>{showResults ? "区间内成果批次" : "最近执行次数"}</span><strong>{(showResults ? results.data : executions.data)?.items.length ?? "—"}</strong></div></div>
    <details className="panel section-gap processing-task-config"><summary className="processing-config-toggle"><div><strong>任务配置</strong><span>{item.target_name || item.target_id} · {(item.inputs ?? []).length} 个输入 · 每个输入触发</span></div><ChevronDown size={17}/></summary>
      <div className="processing-config-overview"><div><span>目标资源</span><strong>{item.target_name || item.target_id}</strong><small>{item.target_type === "device" ? "设备" : "站点"} · <span className="mono">{item.target_id}</span></small></div><div><span>处理器版本</span><strong>{item.processor_code}</strong><small className="mono">{item.processor_version}</small></div><div><span>触发方式</span><strong>{String(item.trigger?.mode ?? "each_input") === "each_input" ? "每个输入触发" : String(item.trigger?.mode)}</strong><small>任务版本 v{item.current_version}</small></div></div>
      <div className="processing-config-section"><h3>输入绑定</h3><div className="processing-config-inputs">{(item.inputs ?? []).map((input, index) => { const binding = input as JsonRecord; return <div key={String(binding.slot_code ?? index)}><div><strong>{String(binding.device_name || binding.source_name || "输入源")}</strong><span>{String(binding.source_name || binding.source_type || "")}</span></div><code>{String(binding.slot_code)} · {String(binding.source_id || binding.source_task_id || "—")}</code></div>; })}</div></div>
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
            if (dirty) setRange(draft);
            else void results.refetch();
          }}>
            <DataRangeFields {...draft} setStart={start => setDraft(prev => ({ ...prev, start }))} setEnd={end => setDraft(prev => ({ ...prev, end }))} />
            <div className="processing-range-actions">
              <Button type="submit" disabled={!valid || results.isFetching}>{results.isFetching ? "查询中…" : "查询"}</Button>
              <Button type="button" variant="secondary" onClick={downloadResults} disabled={!valid || downloading}><Download size={15}/>{downloading ? "下载中…" : "下载 Excel"}</Button>
            </div>
          </form>
          {results.isLoading ? <StateView type="loading" title="正在加载成果数据" description="" /> : results.error ? <StateView type="error" title="成果数据加载失败" description={formatApiError(results.error).message} /> : <ProcessingResultsView executions={results.data?.items ?? []} outputNames={outputNames}/>}
        </Panel> : <Panel className="processing-executions-panel"><div className="panel-header"><div><h2 className="panel-title">执行记录</h2><div className="panel-kicker">{executionItems.length ? `${successCount} 次成功${failedCount ? ` · ${failedCount} 次失败` : ""}` : "最新记录显示在最前"}</div></div><Workflow size={17}/></div>
          {executions.isLoading ? <StateView type="loading" title="正在加载执行记录" description="" /> : executions.error ? <StateView type="error" title="执行记录加载失败" description={formatApiError(executions.error).message} /> : !executions.data?.items.length ? <StateView type="empty" title="暂无执行记录" description="任务获得符合条件的输入后，执行记录会显示在这里。" /> : <div className="processing-execution-list">{executions.data.items.map((execution, index) => <ExecutionRow key={execution.id} execution={execution} outputNames={outputNames} initiallyOpen={index === 0} />)}</div>}
        </Panel>}
      </TabsContent>
    </Tabs>
  </>;
}

type ProcessingMetricPoint = { executionId: string; code: string; name: string; value: number; unit: string; observedAt: string; timestamp: number };

function ProcessingResultsView({ executions, outputNames }: { executions: ProcessingExecution[]; outputNames: Map<string, string> }) {
  const points = useMemo<ProcessingMetricPoint[]>(() => executions.flatMap((execution) => execution.status !== "success" ? [] : execution.results.flatMap((result) => {
    if (result.kind !== "metric" || result.numeric_value == null) return [];
    const observedAt = result.observed_at ?? execution.observed_at ?? execution.created_at;
    return [{ executionId: execution.id, code: result.output_code, name: outputNames.get(result.output_code) ?? result.output_code, value: result.numeric_value, unit: result.unit ?? "", observedAt, timestamp: new Date(observedAt).getTime() }];
  })).sort((a, b) => a.timestamp - b.timestamp), [executions, outputNames]);
  const metrics = useMemo(() => Array.from(new Map(points.map((point) => [point.code, { code: point.code, name: point.name, unit: point.unit }])).values()), [points]);
  const [selectedCode, setSelectedCode] = useState("");
  const [selectedExecutionId, setSelectedExecutionId] = useState("");
  const mediaSectionRef = useRef<HTMLElement>(null);
  useEffect(() => { if (!metrics.some((metric) => metric.code === selectedCode)) setSelectedCode(metrics[0]?.code ?? ""); }, [metrics, selectedCode]);
  const selected = metrics.find((metric) => metric.code === selectedCode) ?? metrics[0];
  const selectedPoints = points.filter((point) => point.code === selected?.code);
  const latest = selectedPoints.at(-1);
  useEffect(() => {
    if (!selectedPoints.some((point) => point.executionId === selectedExecutionId)) setSelectedExecutionId(latest?.executionId ?? "");
  }, [latest?.executionId, selectedExecutionId, selectedPoints]);
  const selectedPoint = selectedPoints.find((point) => point.executionId === selectedExecutionId) ?? latest;
  const selectedExecution = executions.find((execution) => execution.id === selectedPoint?.executionId);
  const selectedInputs = selectedExecution?.inputs?.filter((input) => input.url) ?? [];
  const selectedArtifacts = selectedExecution?.results.filter((result) => result.kind === "artifact" && result.url) ?? [];
  const selectExecution = (executionId: string) => {
    setSelectedExecutionId(executionId);
    requestAnimationFrame(() => mediaSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const selectNearestChartPoint = (clientX: number, chart: HTMLDivElement) => {
    const dots = Array.from(chart.querySelectorAll<SVGGElement>(".processing-outcome-dot-hit"));
    const nearestIndex = dots.reduce((nearest, dot, index) => {
      const bounds = dot.getBoundingClientRect();
      const distance = Math.abs(clientX - (bounds.left + bounds.width / 2));
      return distance < nearest.distance ? { index, distance } : nearest;
    }, { index: -1, distance: Number.POSITIVE_INFINITY }).index;
    const point = selectedPoints[nearestIndex];
    if (point) selectExecution(point.executionId);
  };
  if (!executions.length) return <StateView type="empty" title="所选时间范围内暂无成果" description="" />;
  if (!points.length) return <div className="processing-execution-list">
    {executions.slice().reverse().map((execution, index) => <ExecutionRow key={execution.id} execution={execution} outputNames={outputNames} initiallyOpen={index === 0} />)}
  </div>;
  return <div className="processing-outcomes">
    <div className="processing-outcome-toolbar"><label><span>成果指标</span><SelectInput value={selected?.code ?? ""} onChange={(event) => setSelectedCode(event.target.value)}>{metrics.map((metric) => <option key={metric.code} value={metric.code}>{metric.name}{metric.unit ? ` · ${metric.unit}` : ""}</option>)}</SelectInput></label><div className="processing-outcome-summary"><div><span>最新值</span><strong>{latest?.value.toLocaleString(document.documentElement.lang || "zh-CN")}<small>{selected?.unit}</small></strong></div><div><span>成果数量</span><strong>{selectedPoints.length}<small>条</small></strong></div><div><span>时间范围</span><strong>{selectedPoints.length > 1 ? `${displayOutcomeDate(selectedPoints[0].observedAt)} - ${displayOutcomeDate(latest?.observedAt)}` : displayOutcomeDate(latest?.observedAt)}</strong></div></div></div>
    <div className="processing-outcome-chart-head"><span>成果趋势</span><small>悬停查看吸附点，点击选中并查看关联图像</small></div>
    <div className="processing-outcome-chart" aria-label={`${selected?.name ?? "成果"}趋势图`} onMouseDownCapture={(event) => { if (event.button === 0) event.preventDefault(); }} onClickCapture={(event) => { if (event.button === 0) selectNearestChartPoint(event.clientX, event.currentTarget); }}><ResponsiveContainer width="100%" height="100%"><LineChart data={selectedPoints} margin={{ top: 18, right: 24, bottom: 8, left: 12 }}><CartesianGrid stroke="var(--soft-line)" vertical={false}/><XAxis dataKey="timestamp" type="number" domain={["dataMin", "dataMax"]} tickFormatter={(value) => displayOutcomeDate(new Date(Number(value)).toISOString())} tick={{ fill: "var(--muted)", fontSize: 13 }} axisLine={false} tickLine={false}/><YAxis tick={{ fill: "var(--muted)", fontSize: 13 }} axisLine={false} tickLine={false} width="auto" tickMargin={10}/><Tooltip formatter={(value) => [Number(value).toLocaleString(document.documentElement.lang || "zh-CN"), selected?.name ?? "成果值"]} labelFormatter={(value) => displayTime(new Date(Number(value)).toISOString())}/><Line dataKey="value" name={selected?.name} stroke="var(--blue)" strokeWidth={2} dot={(props: any) => { const point = props.payload as ProcessingMetricPoint; const active = point.executionId === selectedPoint?.executionId; return <g className="processing-outcome-dot-hit"><circle cx={props.cx} cy={props.cy} r={18} fill="transparent" stroke="transparent"/><circle cx={props.cx} cy={props.cy} r={active ? 5 : 4} fill={active ? "var(--blue)" : "var(--panel)"} stroke="var(--blue)" strokeWidth={2} className="processing-outcome-dot"/></g>; }} activeDot={false} isAnimationActive={false}/></LineChart></ResponsiveContainer></div>
    <section ref={mediaSectionRef} className="processing-outcome-media">
      <div className="processing-outcome-media-head"><div><span>关联图像</span><strong>{displayTime(selectedPoint?.observedAt)}</strong></div><div><strong>{selectedPoint?.value.toLocaleString(document.documentElement.lang || "zh-CN")}<small>{selectedPoint?.unit}</small></strong><span>{selectedInputs.length} 张输入 · {selectedArtifacts.length} 张处理结果</span></div></div>
      {selectedInputs.length || selectedArtifacts.length ? <div className="processing-outcome-media-grid">{selectedInputs.map((input) => <ResultArtwork key={`${selectedExecution?.id}-${input.slot_code}`} url={input.url} eyebrow="输入图像" name={input.slot_code || "输入"}/>)}{selectedArtifacts.map((result) => <ResultArtwork key={result.id} url={result.url} eyebrow="处理结果" name={outputNames.get(result.output_code) ?? result.output_code} prepare/>)}</div> : <StateView type="empty" title="该成果没有关联图像" description="当前执行只产生了数值成果。" />}
    </section>
  </div>;
}

const displayOutcomeDate = (input?: string) => input ? new Intl.DateTimeFormat(document.documentElement.lang || "zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(input)) : "—";

function ExecutionRow({ execution, outputNames, initiallyOpen }: { execution: ProcessingExecution; outputNames: Map<string, string>; initiallyOpen: boolean }) {
  const executionInputs = Array.isArray(execution.inputs) ? execution.inputs : [];
  const metrics = execution.results.filter((result) => result.kind === "metric");
  const artifacts = execution.results.filter((result) => result.kind === "artifact");
  const records = execution.results.filter((result) => result.kind === "record");
  const hasResults = execution.results.length > 0;
  return <details className={`processing-execution is-${execution.status}`} open={initiallyOpen}><summary><div className="processing-execution-main"><Badge tone={executionTone(execution.status) as any}>{executionStatusLabel[execution.status] ?? execution.status}</Badge><div><strong>{displayTime(execution.observed_at ?? execution.created_at)}</strong><span>{execution.status === "success" ? `${execution.results.length} 项结果` : execution.error_message || "等待处理结果"}</span></div></div><div className="processing-execution-meta"><span className="mono">v{execution.task_version}</span><span>{execution.finished_at ? displayTime(execution.finished_at) : "尚未完成"}</span><ChevronDown size={16}/></div></summary>{execution.error_message && <div className="processing-execution-error"><strong>执行失败</strong><span>{execution.error_message}</span></div>}{hasResults && <div className={`processing-result-layout ${artifacts.length || executionInputs.some((input) => input.url) ? "has-visuals" : "no-visuals"}`}><div className="processing-result-visuals">{executionInputs.filter((input) => input.url).map((input) => <ResultArtwork key={`${execution.id}-${input.slot_code}`} url={input.url!} eyebrow="输入图像" name={input.slot_code || "输入"}/>) }{artifacts.map((result) => <ResultArtwork key={result.id} url={result.url} eyebrow="处理结果" name={outputNames.get(result.output_code) ?? result.output_code} prepare/>)}</div><aside className="processing-result-sidebar"><div className="processing-metric-list">{metrics.map((result) => <ResultValue key={result.id} result={result} name={outputNames.get(result.output_code) ?? result.output_code} />)}</div>{records.map((result) => <ResultValue key={result.id} result={result} name={outputNames.get(result.output_code) ?? result.output_code} />)}<div className="processing-result-source mono">{execution.input_key}</div></aside></div>}</details>;
}

function ResultValue({ result, name }: { result: ProcessingResult; name: string }) {
  if (result.kind === "metric") return <div className="processing-result processing-result-metric"><span>{name}</span><strong>{result.numeric_value?.toLocaleString(document.documentElement.lang || "zh-CN") ?? "—"}<small>{result.unit ?? ""}</small></strong><code>{result.output_code}</code></div>;
  return <details className="processing-result processing-result-record"><summary><span>{name}</span><span>查看详情</span></summary><dl>{Object.entries(result.record ?? {}).map(([key, value]) => <div key={key}><dt>{recordFieldLabel(key)}</dt><dd>{String(value)}</dd></div>)}</dl><code>{result.output_code}</code></details>;
}

function ResultArtwork({ url, eyebrow, name, prepare = false }: { url?: string; eyebrow: string; name: string; prepare?: boolean }) {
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
        {imageUrl && !failed && <button type="button" className="processing-result-preview" onClick={() => setPreviewOpen(true)} title="全屏预览"><Eye size={15}/><span>查看原图</span></button>}
      </div>
      <div className="processing-result-image">{imageUrl && !failed ? <img src={imageUrl} alt={name} onError={() => setFailed(true)}/> : <div><FileImage size={24}/><span>{prepared.isLoading ? "图像加载中" : "图像暂不可用"}</span></div>}</div>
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

const recordLabels: Record<string, string> = { method: "识别方法", threshold: "判定阈值", total_pixels: "总像素", vegetation_pixels: "植物像素" };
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

const processingSteps = ["选择方案", "绑定输入", "图像配置", "确认创建"];

function CreateProcessingTask({ workspaceId, plans }: { workspaceId: string; plans: ProcessingPlan[] }) {
  const client = useQueryClient();
  const isMobile = useIsMobile();
  const [step, setStep] = useState(1);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [planId, setPlanId] = useState(plans[0]?.id ?? "");
  const [targetType, setTargetType] = useState<"device" | "site">("device");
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
    name || description || planId !== plans[0]?.id || targetType !== "device" || targetId || targetNodeKey ||
    startMode !== "now" || startAt || roi || Object.values(sourceDevices).some(Boolean) ||
    Object.values(sourceNodes).some(Boolean) || Object.values(sourceStreams).some(Boolean)
  );
  const { cancel, complete } = useEditorNavigation(dirty, busy);
  const stepContent = useRef<HTMLElement>(null);
  const devices = useQuery({ queryKey: workspaceQueryKey(workspaceId, "devices"), queryFn: () => api.devices.list(workspaceId) });
  const sites = useQuery({ queryKey: workspaceQueryKey(workspaceId, "sites"), queryFn: () => api.sites.list(workspaceId) });
  const selected = plans.find((item) => item.id === planId);
  const slots = selected?.processor_manifest.inputs ?? [];
  const requiresRoi = selected?.processor_manifest.ui?.analysis_roi?.required;
  const calibrationSlots = slots.filter((slot) => slot.ui?.calibration_board);
  const finalStep = processingSteps.length;

  const targetSelection = useDeviceNodeSelection({
    workspaceId,
    devices: devices.data?.items ?? [],
    deviceId: targetType === "device" ? targetId : "",
    nodeKey: targetNodeKey,
    enabled: targetType === "device",
    loadStreams: false,
  });
  const resolvedTargetId = targetType === "device" ? targetSelection.effectiveDeviceId : targetId;

  useEffect(() => {
    if (targetType === "device" && targetId) {
      setSourceDevices(Object.fromEntries(slots.map((slot) => [slot.code, targetId])));
      setSourceNodes(Object.fromEntries(slots.map((slot) => [slot.code, targetNodeKey])));
    }
  }, [targetId, targetNodeKey, targetType, planId]);

  const selectPlan = (id: string) => {
    if (planId === id) return;
    setPlanId(id);
    setTargetId("");
    setTargetNodeKey("");
    setSourceDevices({});
    setSourceNodes({});
    setSourceStreams({});
    setSourceConfigs({});
    setRoi(undefined);
  };

  const changeStep = (next: number) => {
    setStep(next);
    stepContent.current?.focus();
  };

  const canContinue = Boolean(selected)
    && (step !== 2 || Boolean(resolvedTargetId) && slots.every((slot) => sourceStreams[slot.code]))
    && (step !== 3 || (!requiresRoi || Boolean(roi)) && calibrationSlots.every((slot) =>
      !slot.ui?.calibration_board?.required || Boolean(sourceConfigs[slot.code]?.calibration_board)));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || step !== finalStep || !selected || !resolvedTargetId || !name.trim()) return;
    setBusy(true);
    setError("");
    try {
      const task = await api.processing.create(workspaceId, {
        name,
        description,
        plan_id: selected.id,
        target_type: targetType,
        target_id: resolvedTargetId,
        interaction: roi ? { roi } : {},
        start_at: startMode === "now" ? new Date().toISOString() : new Date(startAt).toISOString(),
        inputs: slots.map((slot) => ({
          slot_code: slot.code,
          source_type: "data_stream",
          source_id: sourceStreams[slot.code],
          config: sourceConfigs[slot.code] ?? {},
        })),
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
                <small>{plan.processor_code}@{plan.processor_version} · 输出 {(plan.processor_manifest.outputs ?? []).map((output) => output.name).join("、")}</small>
              </button>
            ))}
          </div>
        )}
        {step === 2 && <>
          <div className="form-grid two">
            <label className="field">
              <span className="field-label">结果目标</span>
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
                <option value="device">设备</option><option value="site">站点</option>
              </SelectInput>
            </label>
            <label className="field">
              <span className="field-label">目标资源</span>
              {targetType === "device" ? (
                <DeviceCombobox
                  devices={devices.data?.items ?? []}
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
                disabled={targetSelection.nodesQuery.isLoading || !targetSelection.nodes.length}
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
                    : targetSelection.nodes.length
                      ? "请选择网关下的节点"
                      : "该网关下暂无可选节点"}
                </option>
                {targetSelection.nodes.map((node) => (
                  <option key={node.key} value={node.key}>{gatewayNodeDisplayLabel(node)}</option>
                ))}
              </SelectInput>
            </label>
          )}
          <div className="processing-inputs">
            <div className="section-label">输入绑定</div>
            {slots.map((slot) => (
              <InputBinding
                key={slot.code}
                workspaceId={workspaceId}
                slot={slot}
                devices={devices.data?.items ?? []}
                deviceId={sourceDevices[slot.code] ?? ""}
                nodeKey={sourceNodes[slot.code] ?? ""}
                streamId={sourceStreams[slot.code] ?? ""}
                config={sourceConfigs[slot.code] ?? {}}
                showDevice={targetType === "site"}
                showCalibration={false}
                onDevice={(value) => {
                  setSourceDevices((current) => ({ ...current, [slot.code]: value }));
                  setSourceNodes((current) => ({ ...current, [slot.code]: "" }));
                }}
                onNode={(value) => setSourceNodes((current) => ({ ...current, [slot.code]: value }))}
                onStream={(value) => {
                  setSourceStreams((current) => ({ ...current, [slot.code]: value }));
                  setSourceConfigs((current) => ({ ...current, [slot.code]: {} }));
                }}
                onConfig={(value) => setSourceConfigs((current) => ({ ...current, [slot.code]: value }))}
              />
            ))}
          </div>
        </>}
        {step === 3 && (
          <div className="processing-image-workbench">
            {requiresRoi && sourceStreams[slots[0]?.code] && (
              <CalibrationBoardPicker streamId={sourceStreams[slots[0].code]} label="共享分析 ROI" value={roi} onChange={setRoi} />
            )}
            {calibrationSlots.map((slot) => (
              <CalibrationBoardPicker
                key={slot.code}
                streamId={sourceStreams[slot.code]}
                label={slot.ui?.calibration_board?.label ?? "标定板"}
                value={sourceConfigs[slot.code]?.calibration_board as CalibrationBoard | undefined}
                onChange={(value) => setSourceConfigs((current) => ({
                  ...current, [slot.code]: { ...current[slot.code], calibration_board: value },
                }))}
              />
            ))}
            {!requiresRoi && !calibrationSlots.length && (
              <StateView type="empty" title="无需图像区域配置" description="该方案会直接处理所选输入。" />
            )}
          </div>
        )}
        {step === finalStep && <>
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
          <div className="processor-contract">
            <Activity size={15}/>
            <div>
              <strong>{selected?.name}</strong>
              <small>
                {targetType === "device" ? (targetSelection.targetDisplayName || "设备") : "站点"} · {slots.length} 个输入 · 输出 {(selected?.processor_manifest.outputs ?? []).map((output) => output.name).join("、")}
              </small>
            </div>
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
                <strong>{selected.name}</strong>
                <span>{selected.description}</span>
                <small>方案 v{selected.published_version} · {selected.processor_manifest.category === "timeseries" ? "数值处理" : "图像处理"}</small>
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
          <Button key="next" type="button" disabled={!canContinue} onClick={() => changeStep(step + 1)}>下一步</Button>
        ) : (
          <Button key="submit" type="submit" disabled={busy || !name.trim()}>{busy ? "创建中…" : "创建任务"}</Button>
        )}
      </div>
    </footer>
  </form>;
}

type InputSlot = NonNullable<ProcessingProcessor["manifest"]["inputs"]>[number];
type CalibrationBoard = { shape: "rectangle"; x: number; y: number; width: number; height: number; reference_media_id: string; reference_width: number; reference_height: number };

function InputBinding({
  workspaceId,
  slot,
  devices,
  deviceId,
  nodeKey,
  streamId,
  config,
  showDevice = true,
  showCalibration = true,
  onDevice,
  onNode,
  onStream,
  onConfig,
}: {
  workspaceId: string;
  slot: InputSlot;
  devices: Device[];
  deviceId: string;
  nodeKey: string;
  streamId: string;
  config: JsonRecord;
  showDevice?: boolean;
  showCalibration?: boolean;
  onDevice: (value: string) => void;
  onNode: (value: string) => void;
  onStream: (value: string) => void;
  onConfig: (value: JsonRecord) => void;
}) {
  const streamType = slot.kind === "telemetry" || slot.kind === "timeseries" ? "telemetry" : "image";
  const selection = useDeviceNodeSelection({
    workspaceId,
    devices,
    deviceId,
    nodeKey,
    enabled: Boolean(deviceId),
    loadStreams: true,
    streamType,
  });
  const showNodeSelect = showDevice && selection.isGateway;
  const waitingForNode = selection.isGateway && !selection.selectedNode;
  const streamPlaceholder = !deviceId
    ? "请先选择来源设备"
    : waitingForNode
      ? "请先选择节点"
      : selection.streamsLoading
        ? "正在加载数据流…"
        : selection.streams.length
          ? "选择数据流"
          : `暂无可用的${streamType === "telemetry" ? "数值" : "图像"}数据流`;

  return (
    <div className="processing-input-binding">
      <div className={`processing-input-row ${showDevice ? (showNodeSelect ? "has-node" : "") : "without-device"}`}>
        <div>
          <strong>{slot.name}</strong>
          <span className="mono">{slot.code} · {slot.kind}</span>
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
            disabled={selection.nodesQuery.isLoading || !selection.nodes.length}
            onChange={(event) => {
              onNode(event.target.value);
              onStream("");
            }}
          >
            <option value="">
              {selection.nodesQuery.isLoading
                ? "正在加载节点…"
                : selection.nodes.length
                  ? "选择网关节点"
                  : "暂无可选节点"}
            </option>
            {selection.nodes.map((node) => (
              <option key={node.key} value={node.key}>{gatewayNodeDisplayLabel(node)}</option>
            ))}
          </SelectInput>
        )}
        <SelectInput
          required
          aria-label={`选择${slot.name}数据流`}
          value={streamId}
          disabled={!deviceId || waitingForNode || selection.streamsLoading}
          onChange={(e) => onStream(e.target.value)}
        >
          <option value="">{streamPlaceholder}</option>
          {selection.streams.map((item) => (
            <option key={item.id} value={item.id}>{item.name}</option>
          ))}
        </SelectInput>
      </div>
      {showCalibration && slot.ui?.calibration_board && streamId ? (
        <CalibrationBoardPicker
          streamId={streamId}
          label={slot.ui.calibration_board.label ?? "标定板"}
          value={config.calibration_board as CalibrationBoard | undefined}
          onChange={(value) => onConfig({ ...config, calibration_board: value })}
        />
      ) : null}
    </div>
  );
}

function CalibrationBoardPicker({ streamId, label, value, onChange }: { streamId: string; label: string; value?: CalibrationBoard; onChange: (value: CalibrationBoard) => void }) {
  const endTime = new Date();
  const startTime = new Date(endTime.getTime() - 30 * 24 * 60 * 60 * 1000);
  const media = useQuery({ queryKey: ["processing", "latest-image", streamId], queryFn: () => api.media.dataStream(streamId, { start_time: startTime.toISOString(), end_time: endTime.toISOString(), page: 1, page_size: 1 }), enabled: Boolean(streamId) });
  const image = media.data?.items[0] as MediaItem | undefined;
  if (media.isLoading) return <div className="processing-calibration-state">正在加载最新图片…</div>;
  if (media.error) return <div className="processing-calibration-state is-error">图片加载失败：{formatApiError(media.error).message}</div>;
  if (!image) return <div className="processing-calibration-state is-error">该数据流最近 30 天没有可用于框选的图片</div>;
  return <CalibrationCanvas key={`${streamId}:${image.id}`} image={image} label={label} value={value} onChange={onChange} />;
}

function CalibrationCanvas({ image, label, value, onChange }: { image: MediaItem; label: string; value?: CalibrationBoard; onChange: (value: CalibrationBoard) => void }) {
  const [drawing, setDrawing] = useState(false);
  const [start, setStart] = useState<{x:number;y:number}|null>(null);
  const [rect, setRect] = useState(value ? {x:value.x,y:value.y,width:value.width,height:value.height} : null);
  const [size, setSize] = useState({width:value?.reference_width ?? 0,height:value?.reference_height ?? 0});
  const point = (event: ReactPointerEvent<HTMLDivElement>) => { const bounds = event.currentTarget.getBoundingClientRect(); return {x:Math.max(0,Math.min(1,(event.clientX-bounds.left)/bounds.width)),y:Math.max(0,Math.min(1,(event.clientY-bounds.top)/bounds.height))}; };
  const move = (event: ReactPointerEvent<HTMLDivElement>) => { if (!start) return; const current=point(event); setRect({x:Math.min(start.x,current.x),y:Math.min(start.y,current.y),width:Math.abs(current.x-start.x),height:Math.abs(current.y-start.y)}); };
  const cancel = () => { setDrawing(false); setStart(null); setRect(value ? { x: value.x, y: value.y, width: value.width, height: value.height } : null); };
  const finish = () => { if (rect && rect.width >= .005 && rect.height >= .005) { onChange({shape:"rectangle",...rect,reference_media_id:image.id,reference_width:size.width,reference_height:size.height}); setDrawing(false); } else { setRect(value ? { x: value.x, y: value.y, width: value.width, height: value.height } : null); } setStart(null); };
  return <div className="processing-calibration"><div className="processing-calibration-head"><div><strong>{label}</strong><span>参考图像 · 矩形区域</span></div>{value ? <Badge tone="success">已框选</Badge> : <Badge tone="warning">需要框选</Badge>}</div><div className="processing-calibration-actions"><Button type="button" variant="secondary" onClick={() => { setDrawing(true); setStart(null); }}>{value ? "重新框选" : "开始框选"}</Button>{drawing && <Button type="button" variant="secondary" onClick={cancel}>取消框选</Button>}<span role="status">{drawing ? "在图片上拖动选择矩形区域" : "点击开始框选后选择区域"}</span></div><div className={`processing-calibration-stage${drawing ? " is-drawing" : ""}`} style={size.width && size.height ? {aspectRatio:`${size.width} / ${size.height}`} : undefined} onPointerDown={(event) => { if (!drawing || !size.width || !size.height) return; event.currentTarget.setPointerCapture(event.pointerId); const next=point(event); setStart(next); setRect({x:next.x,y:next.y,width:0,height:0}); }} onPointerMove={move} onPointerUp={() => { if (start) finish(); }} onPointerCancel={cancel}><img src={image.preview_url} alt={`${label}参考图片`} draggable={false} onLoad={(event) => setSize({width:event.currentTarget.naturalWidth,height:event.currentTarget.naturalHeight})}/>{rect && <div className="processing-calibration-rect" style={{left:`${rect.x*100}%`,top:`${rect.y*100}%`,width:`${rect.width*100}%`,height:`${rect.height*100}%`}}><span>{label}</span></div>}</div><div className="processing-calibration-foot"><span>{displayTime(image.captured_at)}</span>{value ? <code>x {value.x.toFixed(3)} · y {value.y.toFixed(3)} · w {value.width.toFixed(3)} · h {value.height.toFixed(3)}</code> : <span>尚未设置区域</span>}</div></div>;
}
