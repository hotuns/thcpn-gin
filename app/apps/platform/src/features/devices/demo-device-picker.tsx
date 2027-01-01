import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronLeft, ChevronRight, ListPlus, Pencil, Plus, X } from "lucide-react";
import { api, deviceTopologyRoleLabel, formatApiError, type DemoPoolDevice } from "@thcpn/api";
import { workspaceQueryKey } from "@thcpn/workspace";
import {
  Badge, Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
  IconButton, Input, SearchInput, Tabs, TabsContent, TabsList, TabsTrigger, useConfirm,
} from "../../shared/ui";
import "./demo-device-picker.css";

const scopes = { all: "全部", selected: "已选", available: "可添加" };
type Scope = keyof typeof scopes;
type Change = { row: DemoPoolDevice } & ({ action: "add" } | { action: "remove" } | { action: "rename"; name: string });
const pageSize = 12;

export function DemoDevicePicker({workspaceId}: {workspaceId: string}) {
  return <Dialog>
    <DialogTrigger asChild>
      <Button><ListPlus size={16}/>选择演示设备</Button>
    </DialogTrigger>
    <DialogContent className="demo-device-picker">
      <DialogHeader>
        <DialogTitle>选择演示设备</DialogTitle>
        <DialogDescription>从公共池添加设备。演示名称只在你的账号中显示，真实设备资料和配置只读。</DialogDescription>
      </DialogHeader>
      <DemoCatalog workspaceId={workspaceId}/>
    </DialogContent>
  </Dialog>;
}

function DemoCatalog({workspaceId}: {workspaceId: string}) {
  const client = useQueryClient();
  const confirm = useConfirm();
  const [scope, setScope] = useState<Scope>("all");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<string>();
  const [name, setName] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (search.trim() === query) return;
    const timer = window.setTimeout(() => {
      setPage(1);
      setQuery(search.trim());
      setEditing(undefined);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search, query]);

  const catalog = useQuery({
    queryKey: workspaceQueryKey(workspaceId, "demo-devices", scope, query, String(page)),
    queryFn: () => api.demoDevices.list(workspaceId, scope, query, pageSize, (page - 1) * pageSize),
    staleTime: 0,
  });
  const total = catalog.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  useEffect(() => {
    if (catalog.isSuccess && page > pages) setPage(pages);
  }, [page, pages, catalog.isSuccess]);

  const change = useMutation({
    mutationFn: async (input: Change) => {
      if (input.action === "add") return api.demoDevices.select(workspaceId, input.row.id);
      if (input.action === "remove") return api.demoDevices.remove(workspaceId, input.row.id);
      await api.devices.update(input.row.id, { name: input.name.trim() });
    },
    onMutate: () => setNotice(""),
    onSuccess: (_, input) => {
      setEditing(undefined);
      if (input.action === "remove") {
        setNotice("已从我的演示中移出");
        client.removeQueries({queryKey: workspaceQueryKey(workspaceId, "device", input.row.id), type: "inactive"});
      } else if (input.action === "add") {
        setNotice(`已添加“${input.row.name}”，可在「已选」设置演示名称`);
      } else {
        setNotice(input.name.trim() ? "演示名称已保存" : "已恢复设备原名");
      }
      return Promise.all([
        client.invalidateQueries({queryKey: workspaceQueryKey(workspaceId)}),
        client.invalidateQueries({queryKey: ["device", input.row.id, "detail"]}),
        client.invalidateQueries({queryKey: ["device", input.row.id, "data-page"]}),
      ]);
    },
    onError: () => { void catalog.refetch(); },
  });

  async function remove(row: DemoPoolDevice) {
    const warning = !row.in_pool ? "这台设备由管理员单独分配，移出后需联系管理员重新分配。" : "之后可从公共池重新添加。";
    if (await confirm({ title: `移出“${row.demo_name || row.name}”？`, description: `只移出你的演示引用和演示名称，真实设备不受影响。${warning}`,
      tone: "danger", confirmLabel: "移出" })) change.mutate({row, action: "remove"});
  }

  const busy = change.isPending;
  const empty = query ? "没有匹配的设备" : scope === "selected" ? "还没有选择设备，可在「可添加」中选择。" :
    scope === "available" ? "暂无可添加设备" : "暂无演示设备，请联系管理员将设备加入公共池。";
  return <Tabs value={scope} onValueChange={next => {
    setScope(next as Scope); setPage(1); setEditing(undefined); setNotice(""); change.reset();
  }}>
    <div className="demo-picker-toolbar">
      <TabsList aria-label="筛选演示设备">
        {Object.entries(scopes).map(([value, label]) => <TabsTrigger key={value} value={value} disabled={busy}>{label}</TabsTrigger>)}
      </TabsList>
      <SearchInput aria-label="搜索演示设备" placeholder="设备名称、演示名称或资产编号" value={search}
        onChange={e => {setSearch(e.target.value); setNotice("");}}/>
    </div>
    <div className="demo-picker-feedback" role="status">
      {change.isError ? <span role="alert">{formatApiError(change.error).message}</span> : notice}
    </div>
    <TabsContent value={scope} key={scope} className="demo-picker-results" aria-busy={catalog.isFetching}>
      {catalog.isError ? <div className="demo-picker-empty">{formatApiError(catalog.error).message}
        <Button variant="secondary" onClick={() => catalog.refetch()}>重新加载</Button></div>
        : catalog.isPending ? <div className="demo-picker-empty">正在加载设备…</div>
        : !total ? <div className="demo-picker-empty">{empty}</div>
        : catalog.data.items.map(row => <div className="demo-picker-row" key={row.id}>
          <div className="demo-picker-identity">
            <strong>{row.demo_name || row.name}</strong>
            {row.selected && <Badge tone={row.from_pool ? "success" : "info"}>{row.from_pool ? "已选" : "单独分配"}</Badge>}
            <div>{[row.asset_no, deviceTopologyRoleLabel(row.device_type), row.demo_name && `原名 ${row.name}`].filter(Boolean).join(" · ")}</div>
          </div>
          {editing === row.id && row.selected ?
            <form className="demo-picker-edit" onSubmit={e => {e.preventDefault(); if (!busy) change.mutate({row, action: "rename", name});}}>
              <Input autoFocus aria-label="演示名称" value={name} maxLength={100} placeholder="留空恢复设备原名" disabled={busy} onChange={e => setName(e.target.value)}/>
              <IconButton type="submit" label="保存演示名称" disabled={busy}><Check size={16}/></IconButton>
              <IconButton type="button" label="取消编辑" disabled={busy} onClick={() => {setEditing(undefined); change.reset();}}><X size={16}/></IconButton>
            </form>
            : <div className="demo-picker-actions">
              {row.selected ? <>
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => {
                  setName(row.demo_name ?? ""); setEditing(row.id); setNotice(""); change.reset();
                }}><Pencil size={14}/>演示名称</Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => remove(row)}>移出</Button>
              </> : <Button size="sm" disabled={busy} onClick={() => change.mutate({row, action: "add"})}><Plus size={15}/>添加</Button>}
            </div>}
        </div>)}
    </TabsContent>
    <div className="demo-picker-pagination">
      <span>{catalog.isSuccess && `共 ${total} 台`}</span>
      <IconButton label="上一页" disabled={busy || page <= 1} onClick={() => { setEditing(undefined); setPage(page - 1); }}><ChevronLeft size={16}/></IconButton>
      <span>{page} / {pages}</span>
      <IconButton label="下一页" disabled={busy || page >= pages} onClick={() => { setEditing(undefined); setPage(page + 1); }}><ChevronRight size={16}/></IconButton>
    </div>
  </Tabs>;
}
