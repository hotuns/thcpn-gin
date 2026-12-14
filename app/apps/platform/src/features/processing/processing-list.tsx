import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Archive, Plus, RefreshCw } from "lucide-react";
import { api, formatApiErrorText, type ProcessingTask } from "@thcpn/api";
import { useWorkspace, workspaceQueryKey } from "@thcpn/workspace";
import { useNavigationSource } from "../../app/platform-navigation";
import { Badge, Button, PageHeader, Panel, SearchInput, SelectInput, StateView, Table, Tabs, TabsList, TabsTrigger, useConfirm } from "../../shared/ui";
import { displayTime, executionStatusLabel, executionTone, statusLabel, statusTone } from "./processing-display";

const filters = [
  { key: "all", label: "全部", matches: () => true },
  { key: "active", label: "已启用", matches: (t: ProcessingTask) => t.status === "active" },
  { key: "failed", label: "最近失败", matches: (t: ProcessingTask) => t.last_execution_status === "failed" },
  { key: "paused", label: "已暂停", matches: (t: ProcessingTask) => t.status === "paused" },
  { key: "archived", label: "已归档", matches: (t: ProcessingTask) => t.status === "archived" },
];

export function ProcessingPage() {
  const { currentId } = useWorkspace();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const source = useNavigationSource();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [busy, setBusy] = useState("");
  const [feedback, setFeedback] = useState("");
  const tasks = useQuery({
    queryKey: workspaceQueryKey(currentId, "processing-tasks"),
    queryFn: () => api.processing.list(currentId!), enabled: Boolean(currentId),
  });
  const updateStatus = async (task: ProcessingTask, status: string) => {
    if (!currentId || busy) return;
    if (status === "archived" && !await confirm({
      title: "归档处理任务", description: `归档「${task.name}」后将停止处理新数据，已有成果仍可查看。`,
      confirmLabel: "归档", tone: "danger",
    })) return;
    setBusy(task.id);
    setFeedback("");
    try {
      await api.processing.status(currentId, task.id, status);
      await Promise.all(["processing-tasks", "processing-task"].map(key =>
        client.invalidateQueries({ queryKey: workspaceQueryKey(currentId, key) })));
    } catch (error) {
      setFeedback(formatApiErrorText(error));
    } finally {
      setBusy("");
    }
  };
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, {replace: true});
  };
  const all = tasks.data?.items ?? [];
  const search = params.get("q") ?? "";
  const plan = params.get("plan") ?? "";
  const filter = filters.find(item => item.key === params.get("status")) ?? filters[0];
  const plans = [...new Set(all.map(task => task.plan_name || task.processor_code))];
  const matching = all.filter(task =>
    (!plan || (task.plan_name || task.processor_code) === plan) &&
    [task.name, task.target_name, task.plan_name, task.processor_code].some(field => field?.toLowerCase().includes(search.trim().toLowerCase())));
  const shown = matching.filter(filter.matches);

  return <>
    <PageHeader title="数据处理" actions={<>
      <Button variant="secondary" disabled={tasks.isFetching || !currentId} onClick={() => void tasks.refetch()}><RefreshCw size={15}/>刷新</Button>
      <Button data-onboarding="processing-create" disabled={!currentId} onClick={() => navigate("/processing/new", { state: source })}><Plus size={15}/>创建处理任务</Button>
    </>} />
    <Panel data-onboarding="processing-list">
      <div className="processing-filters" data-onboarding="processing-summary">
        <SearchInput aria-label="搜索处理任务" placeholder="搜索任务、设备、样地或方案" value={search} onChange={event => update("q", event.target.value)} />
        <SelectInput aria-label="筛选处理方案" value={plan} onChange={event => update("plan", event.target.value)}>
          <option value="">全部方案</option>
          {plan && !plans.includes(plan) && <option value={plan}>{plan}</option>}
          {plans.map(name => <option key={name} value={name}>{name}</option>)}
        </SelectInput>
      </div>
      <Tabs value={filter.key} onValueChange={key => update("status", key === "all" ? "" : key)}>
        <TabsList variant="underline" aria-label="处理任务筛选" className="processing-filter-tabs">
          {filters.map(item => <TabsTrigger key={item.key} value={item.key}>{item.label}
            <span className="ui-count-badge">{matching.filter(item.matches).length}</span>
          </TabsTrigger>)}
        </TabsList>
      </Tabs>
      {feedback && <div role="alert" className="command-note">{feedback}</div>}
      {!currentId ? <StateView type="empty" title="请选择组织" description="" /> :
        tasks.isLoading ? <StateView type="loading" title="正在加载处理任务" description="" /> :
        tasks.isError ? <StateView type="error" title="处理任务加载失败" description={formatApiErrorText(tasks.error)} /> :
        !all.length ? <StateView type="empty" title="暂无处理任务" description="创建任务后，系统会从指定起点自动处理新增数据。" /> :
        !shown.length ? <StateView type="empty" title="没有符合条件的任务" description="" action={<Button variant="secondary" onClick={() => setParams({}, {replace:true})}>清除筛选</Button>}/> :
        <div className="table-wrap mobile-data-list"><Table className="data-table mobile-summary-table">
          <thead><tr><th>任务 / 方案</th><th>设备或样地</th><th>任务状态</th><th>最近执行</th><th>操作</th></tr></thead>
          <tbody>{shown.map(task => {
            const url = `/processing/${task.id}`;
            const last = task.last_execution_status;
            return <tr key={task.id}>
              <td data-label="任务" className="mobile-cell-title">
                <Link className="cell-title" to={url} state={source}>{task.name}</Link>
                <div className="cell-sub">{task.plan_name || task.processor_code}</div>
              </td>
              <td data-label="设备或样地" className="mobile-cell-wide">{task.target_name || "—"}</td>
              <td data-label="任务状态" className="mobile-cell-status"><Badge tone={statusTone(task.status)}>{statusLabel[task.status]}</Badge>{task.status==="active" && task.input_issue && <div className="form-error">等待输入修正 · {task.input_issue}</div>}</td>
              <td data-label="最近执行" className="mobile-cell-wide">
                <Link to={url + "?view=executions"} state={source} title="查看执行记录">
                  {last ? <Badge tone={executionTone(last)}>{executionStatusLabel[last] ?? last}</Badge> : "暂无执行记录"}
                  {task.last_execution_at && <div className="cell-sub">{displayTime(task.last_execution_at)}</div>}
                </Link>
              </td>
              <td data-label="操作" className="mobile-cell-actions"><div className="table-actions">
                <Button variant="secondary" onClick={() => navigate(url,{state:source})}>查看成果</Button>
                {task.status !== "archived" && <>
                  <Button variant="ghost" disabled={!!busy} onClick={() => void updateStatus(task,task.status === "active" ? "paused" : "active")}>{task.status === "active" ? "暂停" : "启用"}</Button>
                  <Button variant="ghost" title="归档" aria-label={`归档${task.name}`} disabled={!!busy} onClick={() => void updateStatus(task,"archived")}><Archive size={15}/></Button>
                </>}
              </div></td>
            </tr>;
          })}</tbody>
        </Table></div>}
    </Panel>
  </>;
}
