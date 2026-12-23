import { isMeasurement } from "@thcpn/api";
import { useRef, useState } from "react";
import { fullTelemetry } from "../../shared/telemetry/full-telemetry";
import { Check, GripVertical, Search } from "lucide-react";
import {
  api,
  formatApiError,
  type DataStream,
  type TelemetryQueryResponse,
} from "@thcpn/api";
import { Badge, Button, Panel, StateView } from "../../shared/ui";

import { DeviceQueryEditor, MetricOption, MetricOrderControls } from "./device-mobile-controls";
import { DeviceQueryToolbar } from "./device-query-toolbar";

type QueryInput = { startTime: string; endTime: string };
const totalRawPointBudget = 20_000;
const telemetryQueryConcurrency = 4;

async function queryTelemetryStreams(
  streamIds: string[],
  query: (id: string) => Promise<TelemetryQueryResponse>,
) {
  const responses: TelemetryQueryResponse[] = [];
  for (
    let index = 0;
    index < streamIds.length;
    index += telemetryQueryConcurrency
  ) {
    responses.push(
      ...(await Promise.all(
        streamIds
          .slice(index, index + telemetryQueryConcurrency)
          .map((id) => query(id)),
      )),
    );
  }
  return responses;
}

export async function querySelectedTelemetry(
  deviceId: string,
  streamIds: string[],
  input: QueryInput,
  client = api.telemetry,
): Promise<TelemetryQueryResponse> {
  const rawLimit = Math.min(
    5000,
    Math.max(
      500,
      Math.floor(totalRawPointBudget / Math.max(1, streamIds.length)),
    ),
  );
  if (!streamIds.length)
    return {
      device_id: deviceId,
      start_time: input.startTime,
      end_time: input.endTime,
      limit: rawLimit,
      series: [],
    };
  return fullTelemetry(deviceId, {
    ...input,
    limit: rawLimit,
    dataStreamIds: streamIds,
  }, client);
}

export async function querySelectedTelemetryRaw(
  deviceId: string,
  streamIds: string[],
  input: QueryInput,
  limit = 500,
  client = api.telemetry,
): Promise<TelemetryQueryResponse> {
  if (!streamIds.length)
    return {
      device_id: deviceId,
      start_time: input.startTime,
      end_time: input.endTime,
      limit,
      series: [],
    };
  const responses = await queryTelemetryStreams(
    streamIds,
    (id) => client.dataStream(id, { ...input, limit }),
  );
  return {
    device_id: deviceId,
    start_time: input.startTime,
    end_time: input.endTime,
    limit,
    series: responses.flatMap((item) => item.series),
  };
}

export function DeviceQueryActions({
  streams,
  selected,
  onSelectedChange,
  onSelectedOrderChange,
  selectedImages,
  onSelectedImagesChange,
  startTime,
  endTime,
  onStartTimeChange,
  onEndTimeChange,
  onRangeChange,
  onSearch,
  dirty,
  searching,
  loading,
  error,
}: {
  streams: DataStream[];
  selected: string[];
  onSelectedChange: (ids: string[]) => void;
  onSelectedOrderChange: (ids: string[]) => void;
  selectedImages: string[];
  onSelectedImagesChange: (ids: string[]) => void;
  startTime: string;
  endTime: string;
  onStartTimeChange: (value: string) => void;
  onEndTimeChange: (value: string) => void;
  onRangeChange: (hours: number) => void;
  onSearch: () => void;
  dirty: boolean;
  searching: boolean;
  loading?: boolean;
  error?: unknown;
}) {
  const [draggedId, setDraggedId] = useState("");
  const [dragOverId, setDragOverId] = useState("");
  const draggedRef = useRef(false);
  const telemetryStreams = streams.filter(
    (item) => item.type === "telemetry" && item.status === "active" && isMeasurement(item),
  );
  const imageStreams = streams.filter(
    (item) => item.type === "image" && item.status === "active",
  );
  const streamsById = new Map(telemetryStreams.map((item) => [item.id, item]));
  const orderedTelemetryStreams = [
    ...selected.map((id) => streamsById.get(id)).filter((item) => item !== undefined),
    ...telemetryStreams.filter((item) => !selected.includes(item.id)),
  ];
  const invalidRange = !startTime || !endTime || Date.parse(startTime) >= Date.parse(endTime);
  const toggle = (id: string) =>
    onSelectedChange(
      selected.includes(id)
        ? selected.filter((item) => item !== id)
        : [...selected, id],
    );
  const moveSelected = (targetId: string) => {
    if (!draggedId || draggedId === targetId) return;
    const from = selected.indexOf(draggedId);
    const to = selected.indexOf(targetId);
    if (from < 0 || to < 0) return;
    const next = [...selected];
    next.splice(to, 0, next.splice(from, 1)[0]);
    onSelectedOrderChange(next);
  };
  const finishDrag = () => {
    setDraggedId("");
    setDragOverId("");
    window.setTimeout(() => {
      draggedRef.current = false;
    }, 0);
  };
  return (
    <Panel className="section-gap stream-selector query-condition-panel" data-onboarding="device-query">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">查询条件</h2>

        </div>
        <div className="header-actions">
          {dirty && <Badge tone="warning">条件未应用</Badge>}
          <Button disabled={invalidRange || searching} onClick={onSearch}>
            <Search size={14} />
            {searching ? "搜索中…" : "搜索"}
          </Button>
        </div>
      </div>
      <DeviceQueryEditor summary={`${startTime.replace("T", " ")} 至 ${endTime.replace("T", " ")} · 已选 ${selected.length} 个指标 · ${selectedImages.length} 个图片来源`}>
      <DeviceQueryToolbar range={{start:startTime,end:endTime}} onChange={(range) => { onStartTimeChange(range.start); onEndTimeChange(range.end); }} onPreset={onRangeChange}/>
      <div className="query-metric-heading">
        <div>
          <strong>数据指标</strong>

        </div>
        <div className="header-actions">
          <Badge tone="info">已选 {selected.length}</Badge>
          <Button
            variant="secondary"
            disabled={!telemetryStreams.length}
            onClick={() =>
              onSelectedChange(
                selected.length === telemetryStreams.length
                  ? []
                  : telemetryStreams.map((item) => item.id),
              )
            }
          >
            {selected.length === telemetryStreams.length && selected.length ? "清空" : "全选"}
          </Button>
        </div>
      </div>
      {loading ? (
        <StateView
          type="loading"
          title="正在加载数据指标"
          description="正在读取设备可查询的数据指标。"
        />
      ) : error ? (
        <StateView
          type="error"
          title="数据指标加载失败"
          description={formatApiError(error).message}
          requestId={formatApiError(error).requestId}
        />
      ) : telemetryStreams.length ? (
        <div className="stream-check-grid">
          {orderedTelemetryStreams.map((stream) => (
            <MetricOption key={stream.id}><button
              type="button"
              key={stream.id}
              className={[
                selected.includes(stream.id) ? "selected" : "",
                draggedId === stream.id ? "dragging" : "",
                dragOverId === stream.id ? "drag-over" : "",
              ].filter(Boolean).join(" ")}
              aria-pressed={selected.includes(stream.id)}
              draggable={selected.includes(stream.id)}
              onDragStart={(event) => {
                if (!selected.includes(stream.id)) return;
                draggedRef.current = true;
                setDraggedId(stream.id);
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", stream.id);
              }}
              onDragOver={(event) => {
                if (!draggedId || !selected.includes(stream.id)) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                setDragOverId(stream.id);
              }}
              onDrop={(event) => {
                event.preventDefault();
                moveSelected(stream.id);
                finishDrag();
              }}
              onDragEnd={finishDrag}
              onClick={() => {
                if (!draggedRef.current) toggle(stream.id);
              }}
            >
              <GripVertical className="stream-drag-handle" size={13} aria-hidden="true" />
              <span className="stream-check">{selected.includes(stream.id) && <Check size={12} />}</span>
              <span>
                <strong>{stream.computed && <i className="stream-fx">fx</i>}{readingLabel(stream)}</strong>
                <small>{stream.unit || "无单位"}</small>
              </span>
            </button><MetricOrderControls name={readingLabel(stream)} id={stream.id} selected={selected} onChange={onSelectedOrderChange}/></MetricOption>
          ))}
        </div>
      ) : (
        <StateView type="empty" title="没有数据指标" description="当前设备尚未同步可查询的数据指标。" />
      )}
      <div className="query-metric-heading query-image-heading">
        <div>
          <strong>图片</strong>

        </div>
        <div className="header-actions">
          <Badge tone="info">已选 {selectedImages.length}</Badge>
          <Button
            variant="secondary"
            disabled={!imageStreams.length}
            onClick={() =>
              onSelectedImagesChange(
                selectedImages.length === imageStreams.length
                  ? []
                  : imageStreams.map((item) => item.id),
              )
            }
          >
            {selectedImages.length === imageStreams.length && selectedImages.length
              ? "清空"
              : "全选"}
          </Button>
        </div>
      </div>
      {imageStreams.length ? (
        <div className="stream-check-grid image-stream-check-grid">
          {imageStreams.map((stream) => {
            const selectedImage = selectedImages.includes(stream.id);
            return (
              <button
                type="button"
                key={stream.id}
                className={selectedImage ? "selected" : ""}
                aria-pressed={selectedImage}
                onClick={() =>
                  onSelectedImagesChange(
                    selectedImage
                      ? selectedImages.filter((id) => id !== stream.id)
                      : [...selectedImages, stream.id],
                  )
                }
              >
                <span className="stream-check">{selectedImage && <Check size={12} />}</span>
                <span>
                  <strong>{stream.name}</strong>
                  <small>{stream.unit || "图片"}</small>
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <StateView type="empty" title="没有图片来源" description="当前设备尚未同步可查询的图片类型。" />
      )}

      </DeviceQueryEditor>
    </Panel>
  );
}
import { readingLabel } from "./stream-observation";
