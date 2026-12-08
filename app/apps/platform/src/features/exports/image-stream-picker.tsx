import { useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { api } from "@thcpn/api";
import { useWorkspace, workspaceQueryKey } from "@thcpn/workspace";
import { Button, CheckboxInput } from "../../shared/ui";

export function useImageStreams(enabled: boolean, devices: { id: string; name: string }[], params: URLSearchParams) {
  const { currentId } = useWorkspace();
  const [selection, setSelection] = useState<string[] | null>(() => params.has("image_stream_id") ? params.getAll("image_stream_id") : null);
  const custom = enabled && selection !== null;
  const queries = useQueries({ queries: custom ? devices.map(({ id }) => ({
    queryKey: workspaceQueryKey(currentId, "device", id, "streams"),
    queryFn: () => api.dataStreams.list(id),
  })) : [] });
  const options = queries.flatMap((query, index) => (query.data?.items ?? [])
    .filter(stream => stream.status === "active" && stream.type === "image")
    .map(stream => ({ ...stream, device: devices[index].name })));
  const ids = custom ? options.filter(stream => selection.includes(stream.id)).map(stream => stream.id) : undefined;
  const loading = queries.some(query => query.isPending);
  const failed = queries.filter(query => query.isError);
  const invalid = custom && (loading || failed.length > 0 || !ids?.length);
  const picker = enabled && devices.length > 0 && <section className="export-target-picker">
    <div className="export-target-head">
      <strong>图片类型</strong>
      <div className="export-target-actions">
        <Button type="button" variant={custom ? "secondary" : "primary"} aria-pressed={!custom} onClick={() => setSelection(null)}>全部图片</Button>
        <Button type="button" variant={custom ? "primary" : "secondary"} aria-pressed={custom} onClick={() => setSelection(selection ?? [])}>指定通道</Button>
      </div>
    </div>
    {custom && (failed.length ? <Button type="button" variant="secondary" onClick={() => failed.forEach(query => void query.refetch())}>图片通道加载失败，重试</Button>
      : loading ? <span>正在加载图片通道…</span>
      : !options.length ? <span>所选设备没有可用图片通道</span>
      : <div className="export-device-checks">{options.map(stream => {
        const checked = selection.includes(stream.id);
        return <label key={stream.id} className={checked ? "is-checked" : ""}>
          <CheckboxInput checked={checked} onChange={() => setSelection(checked ? selection.filter(id => id !== stream.id) : [...selection, stream.id])}/>
          <span><strong>{stream.name || stream.code}</strong><small>{devices.length > 1 ? stream.device + " · " : ""}{stream.code}</small></span>
        </label>;
      })}</div>)}
  </section>;
  return { picker, ids, invalid, selection };
}
