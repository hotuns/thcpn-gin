import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@thcpn/auth";
import { Check, ChevronLeft, ChevronRight, MessageSquare, Pencil, Trash2, X } from "lucide-react";
import { api, formatApiErrorText, type AssistantConversation } from "@thcpn/api";
import { Button, IconButton, Input, SearchInput, useConfirm } from "../../shared/ui";
import { stamp } from "./results";

type Props = {
  workspaceId: string;
  active?: string;
  busy: boolean;
  onSelect: (item: AssistantConversation) => void;
  onEdit: (item: AssistantConversation, title?: string) => void;
};

export function ConversationList({workspaceId, active, busy, onSelect, onEdit}: Props) {
  const confirm = useConfirm();
  const { user } = useAuth();
  const [value, setValue] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [edit, setEdit] = useState<AssistantConversation>();
  const [title, setTitle] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => { setSearch(value.trim()); setPage(1); }, 250);
    return () => window.clearTimeout(timer);
  }, [value]);
  const history = useQuery({
    queryKey: ["assistant-history", workspaceId, user?.id, search, page],
    queryFn: () => api.assistant.conversations(workspaceId, search, page),
    retry: false, gcTime: 0, refetchOnWindowFocus: false,
  });
  const remove = async (item: AssistantConversation) => {
    if (await confirm({title: "删除会话？", description: "将永久删除「" + item.title + "」的全部问答，此操作无法撤销。", confirmLabel: "删除", tone: "danger"})) {
      onEdit(item);
      if (page > 1 && history.data?.items.length === 1) setPage(page - 1);
    }
  };
  return <section aria-label="历史会话" className="assistant-history">
    <strong>历史会话</strong>
    <SearchInput aria-label="搜索会话标题" placeholder="搜索会话标题" maxLength={60} value={value} onChange={e => setValue(e.target.value)} />
    <div className="assistant-history-items">
      {history.isLoading && <p role="status">加载中…</p>}
      {history.error && <p role="alert">{formatApiErrorText(history.error)} <Button variant="secondary" onClick={() => void history.refetch()}>重试</Button></p>}
      {history.data?.items.length === 0 && <p>{search ? "未找到匹配的会话" : "暂无历史会话"}</p>}
      {history.data?.items.map(item => <div key={item.id} className="assistant-history-row" data-selected={active === item.id}>
        {edit?.id === item.id ? <form className="assistant-rename" onSubmit={e => {
          e.preventDefault();
          if (!title.trim() || busy) return;
          onEdit(edit, title.trim()); setEdit(undefined);
        }}>
          <Input autoFocus aria-label="会话名称" value={title} maxLength={60} onChange={e => setTitle(e.target.value)} onKeyDown={e => {if (e.key === "Escape") setEdit(undefined);}} />
          <IconButton type="submit" label="保存名称" disabled={!title.trim() || busy}><Check size={15}/></IconButton>
          <IconButton type="button" label="取消重命名" onClick={() => setEdit(undefined)}><X size={15}/></IconButton>
        </form> : <>
          <Button variant="ghost" title={item.title} className="assistant-history-link" aria-current={active === item.id ? "true" : undefined} disabled={busy} onClick={() => onSelect(item)}>
            <MessageSquare size={15}/><span>{item.title}<small>{stamp(item.updated_at)}</small></span>
          </Button>
          <IconButton label="重命名会话" disabled={busy} onClick={() => {setEdit(item);setTitle(item.title);}}><Pencil size={14}/></IconButton>
          <IconButton label="删除会话" disabled={busy} onClick={() => void remove(item)}><Trash2 size={14}/></IconButton>
        </>}
      </div>)}
    </div>
    {(page > 1 || history.data?.has_more) && <div className="assistant-pager">
      <IconButton label="上一页" disabled={page === 1 || busy} onClick={() => setPage(page - 1)}><ChevronLeft size={16}/></IconButton>
      第 {page} 页
      <IconButton label="下一页" disabled={!history.data?.has_more || busy} onClick={() => setPage(page + 1)}><ChevronRight size={16}/></IconButton>
    </div>}
  </section>;
}
