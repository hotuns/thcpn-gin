import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@thcpn/api";
import { Pin, PinOff, RotateCcw, SlidersHorizontal, X } from "lucide-react";
import { Button, IconButton } from "../../shared/ui";
import { DeviceCombobox } from "../../shared/data/device-combobox";
import { DEVICE_LIST_STALE_TIME, deviceListQueryKey } from "../../shared/data/device-list-cache";
import type { QueryScope } from "./context";
import { stamp } from "./results";

export function QueryContext({workspaceId, organization, page, scope, pinned, setPinned}: {
  workspaceId:string; organization?:string; page:boolean; scope:QueryScope; pinned:boolean;
  setPinned:(scope?: QueryScope) => void;
}) {
  const [editing,setEditing] = useState(false);
  const devices = useQuery({queryKey: deviceListQueryKey(workspaceId), queryFn: () => api.devices.list(workspaceId),
    enabled: !!scope.device_id || editing, staleTime: DEVICE_LIST_STALE_TIME, retry:false});
  const selected = devices.data?.items.find(d => d.id === scope.device_id);
  const node = scope.node?.split(":").pop();
  const source = scope.comparison?.length ? "数据对比 · " + scope.comparison.length + " 项" : scope.device_id ?
    [selected?.name || selected?.asset_no || "当前设备", scope.node && (/^\d+$/.test(node ?? "") ? "节点 " + node : "所选节点"),
      scope.field && scope.field + " 地块", scope.metrics?.length && scope.metrics.length + " 个指标"].filter(Boolean).join(" · ") : organization || "当前组织";
  const range = scope.start && scope.end ? stamp(scope.start) + " — " + stamp(scope.end) : "";
  const specific = !!(scope.device_id || scope.comparison?.length || range);
  return <div className="assistant-context">
    <div className="assistant-context-line">
      <div title={source}><strong>{source}</strong>{range && <span>{range}</span>}</div>
      {!page && (specific || pinned) && <IconButton type="button" label={pinned ? "恢复跟随页面" : "固定当前查询条件"} aria-pressed={pinned} onClick={() => setPinned(pinned ? undefined : scope)}>
        {pinned ? specific ? <PinOff size={15}/> : <RotateCcw size={15}/> : <Pin size={15}/>}
      </IconButton>}
      {specific && <IconButton type="button" label="移除查询条件" onClick={() => setPinned({})}><X size={15}/></IconButton>}
      <IconButton type="button" label="选择分析设备和时间" aria-expanded={editing} onClick={() => setEditing(!editing)}><SlidersHorizontal size={15}/></IconButton>
    </div>
    {editing && <div className="assistant-conditions">
      <DeviceCombobox devices={devices.data?.items ?? []} loading={devices.isLoading} value={scope.device_id ?? ""} placeholder="选择分析设备" ariaLabel="分析设备"
        onChange={device_id => setPinned({device_id,start:scope.start,end:scope.end})} />
      {devices.isError && <Button type="button" variant="ghost" onClick={() => void devices.refetch()}>重新加载设备</Button>}
      {!scope.comparison?.length && <div>{[6,24,72,168].map(hours => <Button variant="secondary" type="button" key={hours} onClick={() => {
        const now = Date.now();
        setPinned({...scope, start:new Date(now-hours*3600000).toISOString(),end:new Date(now).toISOString()});
      }}>{hours <= 24 ? hours+" 小时" : hours/24+" 天"}</Button>)}</div>}
    </div>}
  </div>;
}
