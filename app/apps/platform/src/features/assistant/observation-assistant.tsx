import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { ArrowUp, ArrowUpRight, ChartNoAxesCombined, History, Maximize2, Minimize2, Minus, Sparkles, SquarePen } from "lucide-react";
import { Button, IconButton, Textarea } from "../../shared/ui";
import { Button as Launcher } from "../../shared/ui/primitives/button";
import { openAssistant, type QueryScope } from "./context";
import { ConversationList } from "./conversation-list";
import { QueryContext } from "./query-context";
import { Results, stamp } from "./results";
import { useConversation } from "./use-conversation";
import "../../shared/observatory/panel-reveal.css";
import "./assistant.css";

const analysis = "分析当前曲线的变化趋势，检查连续零值和异常时间间隔。";
const minWidth = 356;
const maxWidth = () => Math.max(minWidth, Math.min(680, window.innerWidth - 730));
const clamp = (width:number) => Math.max(minWidth, Math.min(width, maxWidth()));

type Props = {
  workspaceId:string; organization?:string; mobile:boolean; scope:QueryScope|null;
  enabled:boolean; immersive:boolean; page:boolean; host:HTMLDivElement|null;
};

export function ObservationAssistant({workspaceId,organization,mobile,scope,enabled,immersive,page,host}:Props) {
  const [open,setOpen] = useState(false);
  const [history,setHistory] = useState(false);
  const [pinned,setPinned] = useState<QueryScope>();
  const [width,setWidth] = useState(() => clamp(420));
  const [wide,setWide] = useState(() => window.innerWidth >= 1100);
  const [fullscreen,setFullscreen] = useState(Boolean(document.fullscreenElement));
  const list = useRef<HTMLDivElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const previous = useRef("/dashboard");
  const routeScope = useRef<QueryScope>({});
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const device = /^\/devices\/([\da-f-]{36})/i.exec(location.pathname)?.[1];
  const live = scope ?? (device ? {device_id:device, node:params.get("node") ?? params.get("node_id") ?? undefined} : {});
  const source = pinned ?? (page ? routeScope.current : live);
  const visible = !immersive && !fullscreen && (page || open);
  const split = page && wide;
  const showHistory = visible && (split || history);
  const showChat = visible && (split || !history);
  const chat = useConversation(workspaceId, () => setHistory(false), setPinned);
  const {current, entries, busy, text, setText} = chat;
  const last = entries.at(-1);
  const close = () => {
    setOpen(false);
    if (!page) requestAnimationFrame(() => launcher.current?.focus({preventScroll:true}));
  };
  const expand = () => {
    if (!page) setPinned(source);
    setOpen(page); setHistory(false);
    navigate(page ? previous.current : "/assistant");
  };
  useLayoutEffect(() => {
    if (!page && !immersive) {
      previous.current = location.pathname + location.search + location.hash;
      routeScope.current = live;
    }
  });
  useEffect(() => {
    const resize = () => { setWide(window.innerWidth >= 1100); setWidth(w => clamp(w)); };
    const onFullscreen = () => setFullscreen(Boolean(document.fullscreenElement));
    window.addEventListener("resize",resize);
    document.addEventListener("fullscreenchange",onFullscreen);
    return () => { window.removeEventListener("resize",resize); document.removeEventListener("fullscreenchange",onFullscreen); };
  },[]);
  useEffect(() => {
    const show = () => {setOpen(true); setHistory(false); setPinned(undefined); setText(t => t || analysis);};
    window.addEventListener(openAssistant,show);
    return () => window.removeEventListener(openAssistant,show);
  },[setText]);
  useLayoutEffect(() => {
    if (!showChat || !list.current) return;
    const el = list.current;
    const turn = el.querySelector<HTMLElement>(".assistant-turn:last-child");
    el.scrollTop = turn ? turn.offsetTop - 12 : 0;
  },[last,showChat,host,page]);
  const suggestions = [source.comparison?.length || source.metrics?.length || source.field ? analysis : source.device_id ? "这个设备有哪些采集指标？" : "哪些设备最近上报延迟？", source.device_id ? "对比这个设备近两天的观测数据" : "帮我对比两个设备的气温", "准备导出最近 7 天的观测数据，不要图片", "数据集有什么用，怎么创建？"];
  const send = () => chat.ask(source,location.pathname.split("/")[1]);
  const content = <div className="assistant-sheet" data-split={split}>
    <header className="assistant-head">
      <Sparkles size={18}/>
      <h2 title={current?.title}>{current?.title || (page ? "智能分析" : "智能观测助手")}</h2>
      {enabled && <IconButton label="新建会话" disabled={busy} onClick={chat.reset}><SquarePen size={17}/></IconButton>}
      {!split && <IconButton label={history ? "返回会话" : "历史会话"} aria-pressed={history} onClick={() => setHistory(!history)}><History size={17}/></IconButton>}
      {enabled && <IconButton label={page ? "在侧栏继续" : "打开智能分析页面"} onClick={expand}>{page ? <Minimize2 size={17}/> : <Maximize2 size={17}/>}</IconButton>}
      {!page && <IconButton label="收起助手" onClick={close}><Minus size={18}/></IconButton>}
    </header>
    {chat.error && <div className="assistant-error" role="alert">{chat.error}</div>}
    <div className="assistant-body">
      {showHistory && <ConversationList workspaceId={workspaceId} active={current?.id} busy={busy}
        onSelect={item => {
          if (current?.id === item.id && current.revision === item.revision && !last?.error) setHistory(false);
          else void chat.select(item.id);
        }} onEdit={chat.edit} />}
      {showChat && <section className="assistant-chat" aria-label="智能观测助手">
        {enabled && <QueryContext workspaceId={workspaceId} organization={organization} page={page} scope={source} pinned={pinned !== undefined} setPinned={setPinned}/>}
        <div className="assistant-thread" ref={list} aria-live="polite">
          {chat.more && <Button variant="ghost" disabled={busy} onClick={() => void chat.earlier()}>加载更早的问答</Button>}
          {!entries.length && enabled && <div className="assistant-empty">
            <ChartNoAxesCombined size={30}/><h3>想了解哪些观测数据？</h3>
            {suggestions.map(s => <Button key={s} variant="secondary" onClick={() => setText(s)}>{s}<ArrowUpRight size={15}/></Button>)}
          </div>}
          {entries.map((item,i) => <div key={item.revision ?? "pending-"+i} className="assistant-turn">
            {item.createdAt && <time>{stamp(item.createdAt)}</time>}
            <p className="assistant-question">{item.question}</p>
            {item.response ? <Results answer={item.response} close={close}/> : item.error ? <div role="alert">{item.error} <Button variant="secondary" disabled={busy} onClick={() => {setText(item.question); setPinned(item.scope);}}>重新编辑</Button></div> : <span className="t-shimmer" data-text="正在分析问题…">正在分析问题…</span>}
          </div>)}
        </div>
        {enabled ? <form className="assistant-compose" onSubmit={e => {e.preventDefault(); send();}}>
          <div className="assistant-input">
            <Textarea aria-label="提问" rows={3} placeholder="输入问题，例如：昨天的气温最高是多少？" value={text} maxLength={1500} onChange={e => setText(e.target.value)} onKeyDown={e => {if (!mobile && e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {e.preventDefault(); send();}}}/>
            <Button type="submit" disabled={!text.trim() || busy} aria-label="发送"><ArrowUp size={17}/></Button>
          </div>
          <p>问答和查询条件保存在个人历史中。问题、近期对话及必要的设备和统计摘要会发送给模型，请勿输入敏感信息。时间为北京时间。</p>
        </form> : <p role="status">助手已停用，仍可查看和删除历史会话。</p>}
      </section>}
    </div>
  </div>;
  if (page) return host ? createPortal(content,host) : null;
  if (immersive || fullscreen) return null;
  return <>
    {!open && <Launcher type="button" ref={launcher} className="assistant-launch" aria-label="智能观测助手" title="智能观测助手" aria-controls="assistant-panel" onClick={() => setOpen(true)}>
      <Sparkles size={21} aria-hidden="true"/>{!mobile && "智能助手"}{busy && <span/>}
    </Launcher>}
    <aside id="assistant-panel" aria-label="智能观测助手" className="assistant-panel t-panel-slide" data-open={open} inert={!open}
      style={{width:mobile ? "100%" : width}} onKeyDown={e => {if(e.key === "Escape" && !e.defaultPrevented) close();}}>
      {!mobile && <div className="assistant-resize" role="separator" aria-label="调整助手宽度" aria-orientation="vertical" aria-valuemin={minWidth} aria-valuemax={maxWidth()} aria-valuenow={width} tabIndex={0}
        onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={e => {if (e.currentTarget.hasPointerCapture(e.pointerId)) setWidth(clamp(window.innerWidth-e.clientX));}}
        onKeyDown={e => {if (e.key === "ArrowLeft" || e.key === "ArrowRight") {e.preventDefault();setWidth(clamp(width + (e.key === "ArrowLeft" ? 24 : -24)));}}} />}
      {content}
    </aside>
  </>;
}
