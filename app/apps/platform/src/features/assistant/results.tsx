import { lazy, Suspense } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, Download } from "lucide-react";
import type { AssistantAnswer } from "@thcpn/api";
import { Button } from "../../shared/ui";

const Chart = lazy(() => import("../../shared/telemetry/telemetry-charts").then(m => ({default:m.TelemetryCharts})));
type Draft = NonNullable<AssistantAnswer["export"]>;
export const stamp = (s:string) => new Date(s).toLocaleString("zh-CN",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false});
const fmt = new Intl.NumberFormat("zh-CN",{maximumFractionDigits:4});
function exportLink(d:Draft) {
  const q = new URLSearchParams({system:d.system, start:d.start, end:d.end, images:d.images?"1":"0", data:"1"});
  if (d.system === "standard") q.set("devices",d.devices.join(","));
  else q.set(d.system === "group" ? "gateway" : "device", d.devices[0]);
  if (d.nodes?.length) q.set("nodes",d.nodes.join(","));
  return "/exports/new?" + q;
}
export function Results({answer,close}:{answer:Omit<AssistantAnswer,"conversation">; close:()=>void}) {
  const list = answer.series ?? [];
  const overview = answer.overview;
  const draft = answer.export;
  const groups = new Map<string,typeof list>();
  for (const item of list) {
    const key = [item.start,item.end,item.curve.unit].join("/");
    groups.set(key,[...(groups.get(key)??[]),item]);
  }
  return <div className="assistant-response">
    <p>{answer.text}</p>
    {overview && <section className="assistant-result">
      <strong>设备概况 · {overview.devices.total} 台</strong>
      <span>正常上报 {overview.devices.reporting} · 延迟 {overview.devices.delayed} · 无数据 {overview.devices.no_data} · 未知 {overview.devices.unknown} · 未在役 {overview.devices.inactive}</span>
      {overview.attention?.map(item=><Link key={item.id} onClick={close} to={"/devices/"+item.device_id}>{item.name} · {{delayed:"上报延迟",no_data:"暂无数据",unavailable:"状态未知"}[item.kind]} <ArrowUpRight size={14}/></Link>)}
      {overview.active_alerts != null && <Link to="/alerts" onClick={close}>查看预警 · {overview.active_alerts}</Link>}
    </section>}
    {[...groups.entries()].map(([key,items]) => <section className="assistant-result" key={key}>
      <strong>{stamp(items[0].start)} — {stamp(items[0].end)}</strong>
      <Suspense fallback="加载曲线…"><Chart compact startTime={items[0].start} endTime={items[0].end} series={items.map(x=>x.curve)} /></Suspense>
      {items.map(({curve,stats,node,device_id,field},i)=>{
        const q = new URLSearchParams({tab:"data"});
        if (node) q.set(field ? "node_id" : "node", node);
        if (field) q.set("field",field);
        return <div key={i} className="assistant-reading">
          <Link to={"/devices/"+device_id+"?"+q} onClick={close}>{curve.name} <ArrowUpRight size={14}/></Link>
          <span>{stats.partial ? "部分数据 · " : ""}{stats.count} 个样本 · 均值 {fmt.format(stats.mean)} · 范围 {fmt.format(stats.min)} 至 {fmt.format(stats.max)} {curve.unit}</span>
        </div>;
      })}
    </section>)}
    {draft && <section className="assistant-result">
      <strong>导出草稿 · 尚未提交</strong>
      <span>{draft.names.join("、")}{draft.nodes && " · "+draft.nodes.length+" 个节点"}</span>
      <span>{stamp(draft.start)} — {stamp(draft.end)}</span>
      <span>{draft.system==="carbon"?"全部地块 · 通量与原始采样":"全部采集指标"+(draft.images?"及图片":" · 不含图片")}</span>
      <Button asChild><Link to={exportLink(draft)} onClick={close}><Download size={15}/>核对导出条件</Link></Button>
    </section>}
    {answer.links?.map((item,i)=><Button variant="secondary" key={i} asChild><Link to={item.path} onClick={close}>{item.label}<ArrowUpRight size={14}/></Link></Button>)}
  </div>;
}
