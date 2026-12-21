import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, formatApiErrorText, type AssistantAnswer, type AssistantConversation, type AssistantTranscript } from "@thcpn/api";
import type { QueryScope } from "./context";

type Entry = {
  question: string;
  response?: Omit<AssistantAnswer, "conversation">;
  error?: string;
  scope: QueryScope;
  revision?: number;
  createdAt?: string;
};

function entriesFrom(thread: AssistantTranscript): Entry[] {
  return thread.turns.map(t => ({question:t.question, response:{text:t.answer}, scope:t.scope, revision:t.revision, createdAt:t.created_at}));
}

export function useConversation(workspaceId:string, showChat:()=>void, setPinned:(scope?:QueryScope)=>void) {
  const cache = useQueryClient();
  const [current, setCurrent] = useState<AssistantConversation>();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const lock = useRef(false);
  const drafts = useRef(new Map<string,string>());
  const refresh = () => cache.invalidateQueries({queryKey:["assistant-history",workspaceId]});
  const run = async (work:()=>Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError("");
    try { await work(); }
    catch (e) { setError(formatApiErrorText(e)); void refresh(); }
    finally { lock.current = false; setBusy(false); }
  };
  const reset = () => {
    if (busy) return;
    if (current) drafts.current.set(current.id, text);
    setText(current ? drafts.current.get("") ?? "" : "");
    setCurrent(undefined); setEntries([]); setMore(false); setError(""); setPinned(undefined); showChat();
  };
  const select = (id:string) => run(async () => {
    const thread = await api.assistant.transcript(workspaceId,id);
    drafts.current.set(current?.id ?? "", text);
    setCurrent({id, title:thread.title, revision:thread.revision, updated_at:thread.updated_at});
    setText(drafts.current.get(id) ?? ""); setMore(thread.has_more);
    setEntries(entriesFrom(thread)); setPinned(thread.turns.at(-1)?.scope); showChat();
  });
  const earlier = () => run(async () => {
    if (!more || !current) return;
    const thread = await api.assistant.transcript(workspaceId,current.id,entries[0]?.revision);
    setEntries([...entriesFrom(thread), ...entries]); setMore(thread.has_more);
  });
  const edit = (item:AssistantConversation,title?:string) => run(async () => {
    if (title) {
      const renamed = await api.assistant.rename(workspaceId,item,title);
      if (item.id === current?.id) setCurrent(prev => prev?.revision === item.revision ? renamed : prev);
    } else {
      await api.assistant.remove(workspaceId,item);
      if (item.id === current?.id) reset();
      drafts.current.delete(item.id);
    }
    void refresh();
  });
  const ask = (scope:QueryScope,page:string) => {
    const question = text.trim();
    if (!question) return;
    void run(async () => {
      const entry = {question,scope};
      setText(""); setEntries([...entries,entry]);
      drafts.current.delete(current?.id ?? "");
      try {
        const response = await api.assistant.ask(workspaceId, {
          ...scope, text:question, page, conversation_id:current?.id, revision:current?.revision,
        });
        setCurrent(response.conversation);
        setEntries([...entries,{...entry, response, revision:response.conversation.revision, createdAt:response.conversation.updated_at}]);
        void refresh();
      } catch (e) {
        setEntries([...entries,{...entry,error:formatApiErrorText(e)}]); void refresh();
      }
    });
  };
  return {text,setText,current,entries,error,busy,more,reset,select,earlier,edit,ask};
}
