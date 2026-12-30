import "../../shared/data/mobile-data.css";
import "./open-api-page.css";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Copy, ExternalLink, KeyRound, RefreshCw } from "lucide-react";
import { api, ApiError, formatApiError, openApiDocsUrl, type WorkspaceApiKey, type WorkspaceApiKeyList } from "@thcpn/api";
import { useAuth } from "@thcpn/auth";
import { useWorkspace, workspaceQueryKey } from "@thcpn/workspace";
import { policyLimit } from "../../shared/config/system-policy";
import {
  Badge, Button, Dialog, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle, Input, PageHeader, Panel, StateView, Table,
} from "../../shared/ui";

const labels = { active: "已开通", expired: "授权已到期", disabled: "已停用", not_enabled: "未开通" };
const dateTime = (value: string) => new Date(value).toLocaleString("zh-CN", {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
});
const expired = (at?: string) => !!at && Date.parse(at) <= Date.now();
const count = (value: number) => value.toLocaleString("zh-CN");
type KeyAction = { kind: "create" } | { kind: "revoke"; key: WorkspaceApiKey };

export function OpenApiPage() {
  const { user } = useAuth();
  const { current, loading, error, refresh } = useWorkspace();
  return <>
    <PageHeader
      eyebrow="组织管理"
      title="开放 API"
      description={current?.name}
      actions={<Button asChild variant="secondary">
        <a href={openApiDocsUrl} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} />接口文档</a>
      </Button>}
    />
    {loading ? <Panel><StateView type="loading" title="正在加载组织" description="" /></Panel>
      : error ? <Panel><StateView type="error" title="组织加载失败" description={formatApiError(error).message}
          action={<Button variant="secondary" onClick={refresh}>重新加载</Button>} /></Panel>
      : current && user?.id ? (
        <WorkspaceKeys key={user.id + ":" + current.id} userId={user.id} workspaceId={current.id} name={current.name} />
      ) : <Panel><StateView type="empty" title="请选择组织" description="开放 API 密钥按组织管理。" /></Panel>}
  </>;
}

function WorkspaceKeys({ workspaceId, userId, name }: { workspaceId: string; userId: string; name: string }) {
  const [action, setAction] = useState<KeyAction | null>(null);
  const [page, setPage] = useState(1);
  const { data, error, isFetching, refetch, dataUpdatedAt } = useQuery({
    queryKey: workspaceQueryKey(workspaceId, "api-keys", userId, String(page)),
    queryFn: async ({ signal }) => {
      const result = await api.workspaces.apiKeys(workspaceId, page, signal);
      if (result.workspace_id !== workspaceId || !result.access || result.items.some(item => item.workspace_id !== workspaceId)) {
        throw new Error("无法核对当前组织的密钥，请刷新重试。");
      }
      return result;
    },
    retry: false, gcTime: 0, staleTime: 0, refetchOnWindowFocus: true,
  });

  // A grant can fall back to another grant or plan. Recheck at expiry instead of inferring it locally.
  useEffect(() => {
    if (error) {
      setAction(null);
      return;
    }
    if (!data) return;
    const now = Date.now();
    const times = [data.access.expires_at, data.next_key_expiry];
    const next = times.reduce((end, value) => {
      const time = value ? Date.parse(value) : 0;
      return time > now ? Math.min(time, end) : end;
    }, Infinity);
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(() => void refetch(), Math.min(next - now + 100, 2_147_000_000));
    return () => window.clearTimeout(timer);
  }, [data, dataUpdatedAt, error, refetch]);

  if (error) {
    const denied = error instanceof ApiError && error.status === 403;
    const failure = formatApiError(error);
    return <Panel><StateView type={denied ? "empty" : "error"}
      title={denied ? "没有组织管理权限" : "开放 API 加载失败"}
      description={denied ? "只有具备组织管理权限的成员才能查看和管理密钥，请联系组织管理员。" : failure.message}
      requestId={denied ? undefined : failure.requestId}
      action={<Button variant="secondary" onClick={() => void refetch()} disabled={isFetching}>重新加载</Button>} /></Panel>;
  }
  if (!data) return <Panel><StateView type="loading" title="正在加载开放 API" description="正在核对组织授权。" /></Panel>;
  const { access, items } = data;
  const full = access.api_keys > 0 && data.active_count >= access.api_keys;
  const pages = Math.ceil(data.total / data.page_size);
  const enabled = access.api_read;
  const reload = () => { void refetch(); };
  if (!data.total && !enabled) {
    return <Panel><StateView type="empty" title={"开放 API " + labels[access.status]}
      description={access.status === "expired" && access.expires_at
        ? "授权已于 " + dateTime(access.expires_at) + " 到期，请联系平台管理员续期。"
        : "请联系平台管理员为当前组织开通开放 API，开通后即可创建密钥。"}
      action={<Button variant="secondary" onClick={reload} disabled={isFetching}><RefreshCw size={14} />刷新</Button>} /></Panel>;
  }

  return <div className="open-api-page">
    <AccessSummary data={data} />
    <Panel className="open-api-keys">
      <div className="panel-header">
        <h2 className="panel-title">API 密钥</h2>
        <div className="header-actions">
          <Button variant="secondary" onClick={reload} disabled={isFetching}><RefreshCw size={14} />刷新</Button>
          {enabled && <Button onClick={() => setAction({ kind: "create" })} disabled={full}>
            <KeyRound size={15} />创建密钥
          </Button>}
        </div>
      </div>
      {!enabled && <p className="open-api-note">
        {access.status === "not_enabled" ? "当前组织尚未开通开放 API，请联系平台管理员开通。" :
          "当前组织的开放 API 授权已失效，密钥暂停使用。请联系平台管理员恢复授权。"}
      </p>}
      {enabled && full && <p className="open-api-note">已达到 {access.api_keys} 个有效密钥的上限。可撤销不再使用的密钥，或联系平台管理员调整上限。</p>}
      {items.length ? (
        <div className="table-wrap mobile-data-list">
          <Table className="data-table mobile-summary-table">
            <thead><tr><th>名称与前缀</th><th>状态</th><th>本月调用</th><th>最近使用</th><th>密钥有效期至</th><th>操作</th></tr></thead>
            <tbody>{items.map(item => {
              const ended = expired(item.expires_at);
              return <tr key={item.id}>
                <td data-label="名称与前缀" className="mobile-cell-title">
                  <div className="cell-title">{item.name}</div>
                  <code className="cell-sub">{item.key_prefix}…</code>
                </td>
                <td data-label="状态" className="mobile-cell-status">
                  {item.revoked_at ? <Badge>已撤销</Badge> : ended ? <Badge tone="warning">已过期</Badge> :
                    enabled ? <Badge tone="success">可用</Badge> : <Badge tone="warning">已暂停</Badge>}
                </td>
                <td data-label="本月调用">{count(item.requests_this_month ?? 0)} 次</td>
                <td data-label="最近使用">{item.last_used_at ? dateTime(item.last_used_at) : "尚未使用"}</td>
                <td data-label="密钥有效期至">{item.expires_at ? dateTime(item.expires_at) : "长期有效"}</td>
                <td data-label="操作" className="mobile-cell-actions">
                  {item.revoked_at || ended ? "—" : <Button variant="secondary" size="sm" onClick={() => setAction({ kind: "revoke", key: item })}>撤销</Button>}
                </td>
              </tr>;
            })}</tbody>
          </Table>
        </div>
      ) : enabled && <StateView type="empty" title="暂无密钥" description="为每个需要读取组织数据的应用单独创建密钥。" />}
      {pages > 1 && <nav className="open-api-pages" aria-label="密钥列表分页">
        <span>共 {data.total} 个 · 第 {page} / {pages} 页</span>
        <Button size="sm" variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>上一页</Button>
        <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>下一页</Button>
      </nav>}
    </Panel>
    {action && <KeyDialog action={action} workspaceId={workspaceId} organization={name}
      canCreate={enabled && !full} reload={reload}
      onClose={created => {
        setAction(null);
        if (created && page !== 1) setPage(1);
        else if (created) reload();
      }} />}
  </div>;
}

function AccessSummary({ data }: { data: WorkspaceApiKeyList }) {
  const { access } = data;
  const until = access.expires_at ? dateTime(access.expires_at) : "";
  return <div className="open-api-summary">
    <Panel><span>组织授权</span>
      <div><Badge tone={access.api_read ? "success" : access.status === "expired" ? "warning" : "neutral"}>{labels[access.status]}</Badge></div>
      <small>{access.status === "disabled" ? "授权已关闭" : until ? until + " 到期" : access.api_read ? "长期有效" : "请联系平台管理员"}</small>
    </Panel>
    <Panel><span>本月调用</span><strong>{count(data.requests_this_month)} 次</strong><small>包含已撤销密钥的调用</small></Panel>
    <Panel><span>单密钥频率限制</span><strong>{count(access.api_per_minute)} 次 / 分钟</strong><small>按每个密钥独立计算</small></Panel>
    <Panel><span>已用密钥名额</span><strong>{count(data.active_count)} 个</strong><small>{access.api_keys ? "组织上限 " + count(access.api_keys) + " 个" : "数量不限"}</small></Panel>
  </div>;
}

function KeyDialog({ action, workspaceId, organization, canCreate, onClose, reload }: {
  action: KeyAction; workspaceId: string; organization: string; canCreate: boolean;
  onClose: (created: boolean) => void; reload: () => void;
}) {
  const [name, setName] = useState("");
  const [until, setUntil] = useState("");
  // Keep the one-time secret out of the query and mutation caches. Closing unmounts this dialog.
  const [secret, setSecret] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const revoke = action.kind === "revoke";
  const submit = async () => {
    if (busy || secret || (!revoke && (!canCreate || !name.trim()))) return;
    const expires = until ? new Date(until) : null;
    if (expires && !(expires.getTime() > Date.now())) {
      setMessage("请选择晚于当前时间的密钥到期时间。");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      if (action.kind === "revoke") {
        await api.workspaces.revokeApiKey(workspaceId, action.key.id);
        onClose(false);
        reload();
      } else {
        const result = await api.workspaces.createApiKey(workspaceId, { name: name.trim(), expires_at: expires?.toISOString() });
        if (result.workspace_id !== workspaceId || !result.secret) {
          setMessage("无法核对创建结果，请刷新密钥列表。");
          reload();
          return;
        }
        setSecret(result.secret);
      }
    } catch (error) {
      setMessage(formatApiError(error).message);
      reload();
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(secret);
      setMessage("");
      setCopied(true);
    } catch {
      setMessage("浏览器无法自动复制，请选中上方的完整密钥手动复制。");
    }
  };
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(Boolean(secret)); }}>
    <DialogContent className="open-api-dialog" onPointerDownOutside={event => { if (secret) event.preventDefault(); }}>
      <DialogHeader>
        <DialogTitle>{secret ? "请保存完整密钥" : revoke ? "撤销密钥" : "创建密钥"}</DialogTitle>
        <DialogDescription>
          {secret ? organization + " · " + name.trim() + " 的完整密钥仅显示这一次，关闭后无法找回。" :
            action.kind === "revoke" ? "确认撤销「" + organization + "」的密钥「" + action.key.name + "」（" + action.key.key_prefix + "…）？使用该密钥的应用将立即停止访问，此操作无法撤回。" :
              "该密钥可读取「" + organization + "」的已授权设备数据。"}
        </DialogDescription>
      </DialogHeader>
      {secret ? <>
        <code className="open-api-secret" tabIndex={0}>{secret}</code>
        {message && <p role="alert">{message}</p>}
        <DialogFooter>
          <Button variant="secondary" onClick={() => onClose(true)}>关闭</Button>
          <Button onClick={() => void copy()}>{copied ? <Check size={15} /> : <Copy size={15} />}{copied ? "已复制" : "复制密钥"}</Button>
        </DialogFooter>
      </> : <form onSubmit={event => { event.preventDefault(); void submit(); }}>
        {!revoke && <>
          <label>密钥名称
            <Input autoFocus required maxLength={policyLimit("api_key_name", 100)} placeholder="例如，实验室数据服务"
              value={name} disabled={busy} onChange={event => setName(event.target.value)} />
          </label>
          <label>密钥到期时间（本地时间，留空长期有效）
            <Input type="datetime-local" value={until} disabled={busy} onChange={event => setUntil(event.target.value)} />
          </label>
        </>}
        {message && <p role="alert">{message}</p>}
        {!revoke && !canCreate && <p role="alert">组织授权或密钥数量已变化，暂时无法创建密钥。</p>}
        <DialogFooter>
          <Button type="button" variant="secondary" disabled={busy} onClick={() => onClose(false)}>取消</Button>
          <Button type="submit" variant={revoke ? "danger" : "primary"} disabled={busy || (!revoke && (!name.trim() || !canCreate))}>
            {busy ? "处理中…" : revoke ? "确认撤销" : "创建密钥"}
          </Button>
        </DialogFooter>
      </form>}
    </DialogContent>
  </Dialog>;
}
