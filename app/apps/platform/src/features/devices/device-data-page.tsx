import { isMeasurement } from "@thcpn/api";
import { policyLimit } from "../../shared/config/system-policy";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Database, Download, GitCompareArrows } from "lucide-react";
import { api, formatApiError, type TelemetrySeries } from "@thcpn/api";
import { useWorkspace, workspaceQueryKey } from "@thcpn/workspace";
import { useNavigationSource } from "../../app/platform-navigation";
import { Badge, Button, PageHeader, Panel, StateView } from "../../shared/ui";
import {
  CameraLive,
  DeviceMedia,
  isCameraDevice,
} from "./device-media";
import { DataQuickNavigator, scrollToDataSection } from "../../shared/data/data-quick-navigator";
import {
  DeviceQueryActions,
  querySelectedTelemetry,
  querySelectedTelemetryRaw,
} from "./device-query-actions";
import { TelemetryCharts } from "../../shared/telemetry/telemetry-charts";
import { TelemetryLoading } from "../../shared/telemetry/telemetry-loading";
import { TelemetryTable } from "../../shared/telemetry/telemetry-table";
import { dataComparisonPath, datasetCreatePath } from "../../shared/data/data-workflow";
import { DeviceCombobox } from "../../shared/data/device-combobox";
import { restoredDeviceRange, withDeviceQuerySource } from "./device-query-return";

const dateTimeLocal = (date: Date) => {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
};

import { AnalyzeQuery } from "../assistant/context";
const formatTime = (value?: string) =>
  value
    ? new Intl.DateTimeFormat(document.documentElement.lang || "zh-CN", {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }).format(new Date(value))
    : "—";
const streamOrderStorageKey = (deviceId: string) =>
  `ecocloud:device-data-stream-order:${deviceId}`;
const savedStreamOrder = (deviceId: string) => {
  try {
    const value = JSON.parse(localStorage.getItem(streamOrderStorageKey(deviceId)) ?? "[]");
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
};
function WorkspaceMissing() {
  return (
    <Panel>
      <StateView
        type="empty"
        title="请选择组织"
        description="请先选择组织，才能读取业务数据。"
      />
    </Panel>
  );
}

export function DeviceDataPage({
  deviceId: fixedDeviceId,
  embedded = false,
}: { deviceId?: string; embedded?: boolean } = {}) {
  const { currentId } = useWorkspace();
  const navigate = useNavigate();
  const source = useNavigationSource();
  const [searchParams, setSearchParams] = useSearchParams();
  const restoredRange = restoredDeviceRange(searchParams);
  const defaultDays = Math.min(7, policyLimit("query_days", 7), policyLimit("media_days", 7));
  const [deviceId, setDeviceId] = useState(fixedDeviceId ?? "");
  const [startTime, setStartTime] = useState(() =>
    restoredRange?.start ?? dateTimeLocal(new Date(Date.now() - defaultDays * 24 * 60 * 60 * 1000)),
  );
  const [endTime, setEndTime] = useState(() => restoredRange?.end ?? dateTimeLocal(new Date()));
  const [selectedStreamIds, setSelectedStreamIds] = useState<string[]>([]);
  const [selectedImageStreamIds, setSelectedImageStreamIds] = useState<string[]>([]);
  const [appliedStartTime, setAppliedStartTime] = useState(startTime);
  const [appliedEndTime, setAppliedEndTime] = useState(endTime);
  const [appliedStreamIds, setAppliedStreamIds] = useState<string[]>([]);
  const [appliedImageStreamIds, setAppliedImageStreamIds] = useState<string[]>([]);
  const [selectionReadyForDevice, setSelectionReadyForDevice] = useState("");
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailPages, setDetailPages] = useState<TelemetrySeries[][]>([]);
  const [detailLoadingMore, setDetailLoadingMore] = useState(false);
  const [detailLoadMoreError, setDetailLoadMoreError] = useState("");
  const devicesQuery = useQuery({
    queryKey: workspaceQueryKey(currentId, "devices"),
    queryFn: () => api.devices.list(currentId!),
    enabled: Boolean(currentId),
  });
  const fixedDeviceQuery = useQuery({
    queryKey: ["device", fixedDeviceId, "data-page", currentId],
    queryFn: () => api.devices.get(fixedDeviceId!),
    enabled: Boolean(fixedDeviceId),
  });
  const workspaceDevices = devicesQuery.data?.items ?? [];
  const devices = fixedDeviceQuery.data && !workspaceDevices.some((item) => item.id === fixedDeviceQuery.data?.id)
    ? [fixedDeviceQuery.data, ...workspaceDevices]
    : workspaceDevices;
  const selectedDevice = devices.find((item) => item.id === deviceId);
  useEffect(() => {
    if (fixedDeviceId) {
      if (deviceId !== fixedDeviceId) setDeviceId(fixedDeviceId);
      return;
    }
    const requested = searchParams.get("device");
    if (
      requested &&
      devices.some((item) => item.id === requested) &&
      requested !== deviceId
    )
      setDeviceId(requested);
    else if (devices.length && !devices.some((item) => item.id === deviceId))
      setDeviceId(devices[0].id);
  }, [deviceId, devices, fixedDeviceId, searchParams]);
  const streamsQuery = useQuery({
    queryKey: workspaceQueryKey(currentId, "device", deviceId, "streams"),
    queryFn: () => api.dataStreams.list(deviceId),
    enabled: Boolean(
      deviceId && selectedDevice && !isCameraDevice(selectedDevice),
    ),
  });
  useEffect(() => {
    setSelectedStreamIds([]);
    setSelectedImageStreamIds([]);
    setAppliedStreamIds([]);
    setAppliedImageStreamIds([]);
    setSelectionReadyForDevice("");
    setDetailOpen(false);
    setDetailPages([]);
    setDetailLoadMoreError("");
  }, [deviceId]);
  useEffect(() => {
    if (!deviceId || !streamsQuery.isSuccess || selectionReadyForDevice === deviceId)
      return;
    const defaults = streamsQuery.data.items
        .filter((item) => item.type === "telemetry" && item.status === "active" && isMeasurement(item))
        .map((item) => item.id);
    const storedOrder = savedStreamOrder(deviceId);
    const orderedDefaults = [
      ...storedOrder.filter((id) => defaults.includes(id)),
      ...defaults.filter((id) => !storedOrder.includes(id)),
    ];
    const imageDefaults = streamsQuery.data.items
      .filter((item) => item.type === "image" && item.status === "active")
      .map((item) => item.id);
    const restoredIds = (key: string, defaults: string[]) => {
      return searchParams.has(key) ? searchParams.getAll(key).filter((id) => defaults.includes(id)) : defaults;
    };
    const telemetryIds = restoredIds("query_metrics", orderedDefaults);
    const imageIds = restoredIds("query_images", imageDefaults);
    setSelectedStreamIds(telemetryIds);
    setSelectedImageStreamIds(imageIds);
    setAppliedStreamIds(telemetryIds);
    setAppliedImageStreamIds(imageIds);
    setSelectionReadyForDevice(deviceId);
  }, [deviceId, searchParams, selectionReadyForDevice, streamsQuery.data, streamsQuery.isSuccess]);
  const telemetryQuery = useQuery({
    queryKey: workspaceQueryKey(
      currentId,
      "device",
      deviceId,
      "telemetry",
      appliedStreamIds.slice().sort().join(",") || "all",
      appliedStartTime,
      appliedEndTime,
    ),
    queryFn: () =>
      querySelectedTelemetry(deviceId, appliedStreamIds, {
        startTime: new Date(appliedStartTime).toISOString(),
        endTime: new Date(appliedEndTime).toISOString(),
      }),
    enabled: Boolean(
      deviceId &&
      selectedDevice &&
      !isCameraDevice(selectedDevice) &&
      selectionReadyForDevice === deviceId &&
      appliedStartTime &&
      appliedEndTime,
    ),
  });
  const detailTelemetryQuery = useQuery({
    queryKey: workspaceQueryKey(
      currentId,
      "device",
      deviceId,
      "telemetry-raw",
      appliedStreamIds.slice().sort().join(",") || "all",
      appliedStartTime,
      appliedEndTime,
      "500",
    ),
    queryFn: () =>
      querySelectedTelemetryRaw(deviceId, appliedStreamIds, {
        startTime: new Date(appliedStartTime).toISOString(),
        endTime: new Date(appliedEndTime).toISOString(),
      }),
    enabled: Boolean(
      detailOpen &&
      deviceId &&
      selectedDevice &&
      !isCameraDevice(selectedDevice) &&
      selectionReadyForDevice === deviceId &&
      appliedStartTime &&
      appliedEndTime,
    ),
  });
  useEffect(() => {
    setDetailPages([]);
    setDetailLoadMoreError("");
  }, [appliedEndTime, appliedStartTime, appliedStreamIds]);
  const labels = useMemo(() => new Map((streamsQuery.data?.items ?? []).map(stream => [stream.id, readingLabel(stream)])), [streamsQuery.data]);
  const detailSeries = useMemo(() => {
    const merged = new Map<string, TelemetrySeries>();
    const pages = [detailTelemetryQuery.data?.series ?? [], ...detailPages];
    pages.forEach((page) => {
      page.forEach((series) => {
        const current = merged.get(series.data_stream_id);
        if (!current) {
          merged.set(series.data_stream_id, { ...series, points: [...series.points] });
          return;
        }
        const points = [...current.points, ...series.points]
          .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))
          .filter(
            (point, index, items) =>
              index === 0 ||
              point.ts !== items[index - 1].ts ||
              point.value !== items[index - 1].value,
          );
        merged.set(series.data_stream_id, {
          ...current,
          ...series,
          points,
          source_count: points.length,
          returned_count: points.length,
        });
      });
    });
    return [...merged.values()].map(x => ({ ...x, name: labels.get(x.data_stream_id) || x.name }));
  }, [detailPages, detailTelemetryQuery.data, labels]);
  const points = useMemo(
    () =>
      detailSeries
        .flatMap((series) =>
          series.points.map((point) => ({ ...point, series })),
        )
        .sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts)),
    [detailSeries],
  );
  const detailMayHaveMore = detailSeries.some(
    (series) => !series.complete,
  );
  const loadMoreDetails = async () => {
    const pending = detailSeries.filter(
      (series) => !series.complete && series.points.length,
    );
    if (!pending.length || detailLoadingMore) return;
    setDetailLoadingMore(true);
    setDetailLoadMoreError("");
    try {
      const nextSeries: TelemetrySeries[] = [];
      for (let index = 0; index < pending.length; index += 4) {
        const batch = pending.slice(index, index + 4);
        const responses = await Promise.all(
          batch.map((series) => {
            const cursor = series.points.at(-1)!.ts;
            return api.telemetry.dataStream(series.data_stream_id, {
              startTime: cursor,
              endTime: new Date(appliedEndTime).toISOString(),
              limit: Math.min(500,policyLimit("query_points",5000)),
            });
          }),
        );
        responses.forEach((response, responseIndex) => {
          const current = batch[responseIndex];
          const cursor = current.points.at(-1)!.ts;
          if (!response.series.length) {
            nextSeries.push({ ...current, points: [], returned_count: 0, complete: true });
            return;
          }
          response.series.forEach((series) => {
            const freshPoints = series.points.filter(
              (point) => Date.parse(point.ts) > Date.parse(cursor),
            );
            nextSeries.push({
              ...series,
              points: freshPoints,
              returned_count: freshPoints.length,
              complete: series.complete || freshPoints.length === 0,
            });
          });
        });
      }
      setDetailPages((current) => [...current, nextSeries]);
    } catch (error) {
      setDetailLoadMoreError(formatApiError(error).message);
    } finally {
      setDetailLoadingMore(false);
    }
  };
  const setRange = (hours: number) => {
    const end = new Date();
    setEndTime(dateTimeLocal(end));
    setStartTime(
      dateTimeLocal(new Date(end.getTime() - hours * 60 * 60 * 1000)),
    );
  };
  const search = () => {
    setAppliedStartTime(startTime);
    setAppliedEndTime(endTime);
    setAppliedStreamIds(selectedStreamIds);
    setAppliedImageStreamIds(selectedImageStreamIds);
    window.requestAnimationFrame(() => scrollToDataSection("data-section-trend"));
  };
  const reorderSelectedStreams = (nextIds: string[]) => {
    localStorage.setItem(streamOrderStorageKey(deviceId), JSON.stringify(nextIds));
    setSelectedStreamIds(nextIds);
    setAppliedStreamIds((current) => {
      const applied = new Set(current);
      return nextIds.filter((id) => applied.has(id));
    });
  };
  const queryDirty =
    startTime !== appliedStartTime ||
    endTime !== appliedEndTime ||
    selectedStreamIds.slice().sort().join(",") !==
      appliedStreamIds.slice().sort().join(",") ||
    selectedImageStreamIds.slice().sort().join(",") !==
      appliedImageStreamIds.slice().sort().join(",");
  const trendErrors = [...new Set(telemetryQuery.data?.series.flatMap(series => series.error ? [series.error] : []))];
  const hasTrendPoints = telemetryQuery.data?.series.some(series => series.points.length);
  const querying = telemetryQuery.isFetching || streamsQuery.isFetching;
  const dataSource = () => withDeviceQuerySource(source, {
    query_start: appliedStartTime,
    query_end: appliedEndTime,
    query_metrics: appliedStreamIds,
    query_images: appliedImageStreamIds,
  });
  if (!currentId)
    return (
      <>
        {!embedded && (
          <PageHeader
            eyebrow="组织 / 设备数据"
            title="设备数据"
            description="按设备和时间范围查询设备数据。"
          />
        )}
        <WorkspaceMissing />
      </>
    );
  if (selectedDevice && isCameraDevice(selectedDevice))
    return (
      <>
        {!embedded && (
          <PageHeader
            eyebrow="组织 / 监控站"
            title={selectedDevice.name}
            description="监控站实时视频。播放凭证为短期会话，仅在当前页面使用。"
          />
        )}
        {!embedded && (
          <Panel>
            <div className="camera-only-selector">
              <label className="field">
                <span className="field-label">监控站</span>
                <DeviceCombobox
                  devices={devices.filter(isCameraDevice)}
                  value={deviceId}
                  ariaLabel="搜索并切换监控站"
                  onChange={(nextId) => {
                    setDeviceId(nextId);
                    setSearchParams(nextId ? { device: nextId } : {});
                  }}
                />
              </label>
              <div className="camera-identity">
                <Badge tone="info">海康视频</Badge>
                <span className="mono">资产编号 {selectedDevice.asset_no || "—"}</span>
              </div>
            </div>
          </Panel>
        )}
        <CameraLive device={selectedDevice} />
      </>
    );
  return (
    <>
      {!embedded && (
        <PageHeader
          eyebrow="组织 / 设备数据"
          title="设备数据"
          description="查看设备数据趋势、明细和采集图片。"
        />
      )}
      {devicesQuery.isLoading ? (
        <Panel className="section-gap">
          <StateView
            type="loading"
            title="正在加载设备"
            description="正在准备可查询的设备列表。"
          />
        </Panel>
      ) : devicesQuery.error ? (
        <Panel className="section-gap">
          <StateView
            type="error"
            title="设备加载失败"
            description={formatApiError(devicesQuery.error).message}
          />
        </Panel>
      ) : !devices.length ? (
        <Panel className="section-gap">
          <StateView
            type="empty"
            title="没有可查询设备"
            description="当前组织尚未分配设备。"
          />
        </Panel>
      ) : (
        <>
        <div className="device-data-layout">
          <div className="device-data-content">
          {selectedDevice && (
            <div id="data-section-metrics" className="data-page-anchor">
              <DeviceQueryActions
                streams={streamsQuery.data?.items ?? []}
                selected={selectedStreamIds}
                onSelectedChange={setSelectedStreamIds}
                onSelectedOrderChange={reorderSelectedStreams}
                selectedImages={selectedImageStreamIds}
                onSelectedImagesChange={setSelectedImageStreamIds}
                startTime={startTime}
                endTime={endTime}
                onStartTimeChange={setStartTime}
                onEndTimeChange={setEndTime}
                onRangeChange={setRange}
                onSearch={search}
                dirty={queryDirty}
                searching={querying}
                loading={streamsQuery.isLoading}
                error={streamsQuery.error}
              />
            </div>
          )}
          <div id="data-section-trend" className="data-page-anchor section-gap">
          <Panel>
            <div className="panel-header">
              <div>
                <h2 className="panel-title">数据趋势</h2>

              </div>
              <div className="header-actions data-workflow-actions">
                {selectedDevice && hasTrendPoints && <AnalyzeQuery scope={{ device_id:selectedDevice.id, metrics:appliedStreamIds.slice(0,12), start:new Date(appliedStartTime).toISOString(), end:new Date(appliedEndTime).toISOString() }} />}
                {selectedDevice && !isCameraDevice(selectedDevice) && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      const type = selectedDevice.device_type;
                      const exportParams = new URLSearchParams({
                        system: type === "standalone" ? "standard" : "group",
                        start: appliedStartTime,
                        end: appliedEndTime,
                      });
                      if (type === "standalone") exportParams.set("devices", selectedDevice.id);
                      else {
                        exportParams.set("gateway", String((selectedDevice as unknown as Record<string, unknown>).parent_device_id ?? selectedDevice.id));
                        if (type === "gateway_node") exportParams.set("nodes", `device:${selectedDevice.id}`);
                      }
                      const allImages = streamsQuery.data?.items.filter(stream => stream.type === "image" && stream.status === "active") ?? [];
                      if (appliedImageStreamIds.length && appliedImageStreamIds.length < allImages.length) {
                        for (const id of appliedImageStreamIds) exportParams.append("image_stream_id", id);
                      }
                      navigate(`/exports/new?${exportParams}`, { state: dataSource() });
                    }}
                  >
                    <Download size={14} />
                    数据导出
                  </Button>
                )}
                <Button
                  variant="secondary"
                  disabled={!deviceId || !appliedStreamIds.length}
                  onClick={() =>
                    navigate(
                      dataComparisonPath(
                        appliedStreamIds.map((streamId) => ({
                          deviceId,
                          streamId,
                        })),
                        appliedStartTime,
                        appliedEndTime,
                      ),
                    )
                  }
                >
                  <GitCompareArrows size={14} />
                  {appliedStreamIds.length > 8
                    ? "加入对比（前 8 项）"
                    : "加入对比"}
                </Button>
                <Button
                  variant="secondary"
                  disabled={!appliedStreamIds.length}
                  onClick={() =>
                    navigate(
                      datasetCreatePath({
                        sourceIds: appliedStreamIds,
                        startTime: appliedStartTime,
                        endTime: appliedEndTime,
                        name: `${selectedDevice?.name ?? "设备"}设备数据`,
                      }),
                      { state: dataSource() },
                    )
                  }
                >
                  <Database size={14} />
                  保存为数据集
                </Button>
              </div>
            </div>
            {telemetryQuery.isFetching ? (
              <TelemetryLoading />
            ) : telemetryQuery.error ? (
              <StateView
                type="error"
                title="趋势加载失败"
                description={formatApiError(telemetryQuery.error).message}
                requestId={formatApiError(telemetryQuery.error).requestId}
              />
            ) : hasTrendPoints || trendErrors.length ? (
              <>
                {trendErrors.length > 0 && <StateView type="error" title={hasTrendPoints ? "部分指标加载失败" : "趋势加载失败"} description={trendErrors.join("；")} />}
                {hasTrendPoints && telemetryQuery.data && <TelemetryCharts
                  series={telemetryQuery.data.series.filter(series => series.points.length).map(x => ({ ...x, name: labels.get(x.data_stream_id) || x.name })).sort(
                    (left, right) =>
                      appliedStreamIds.indexOf(left.data_stream_id) -
                      appliedStreamIds.indexOf(right.data_stream_id),
                  )}
                  startTime={appliedStartTime}
                  endTime={appliedEndTime}
                />}
              </>
            ) : (
              <StateView
                type="empty"
                title="没有可视化数据"
                description="当前时间范围内没有数值数据点。"
              />
            )}
          </Panel>
          </div>
          <div id="data-section-detail" className="data-page-anchor section-gap">
          <Panel className="telemetry-detail-panel">
            <details
              open={detailOpen}
              onToggle={(event) => setDetailOpen(event.currentTarget.open)}
            >
              <summary>
                <div>
                  <h2 className="panel-title">数据明细</h2>

                </div>
                <Badge tone="neutral">
                  {detailOpen ? `${points.length} 条` : "按需加载"}
                </Badge>
              </summary>
              {detailTelemetryQuery.isFetching ? (
                <StateView type="loading" title="正在加载数据明细" description="正在读取原始数据点。" />
              ) : detailTelemetryQuery.error ? (
                <StateView
                  type="error"
                  title="明细加载失败"
                  description={formatApiError(detailTelemetryQuery.error).message}
                  requestId={formatApiError(detailTelemetryQuery.error).requestId}
                />
              ) : points.length ? (
                <>
                  {detailMayHaveMore && (
                    <div className="telemetry-detail-notice">
                      原始明细按每个指标 500 条分批加载；完整趋势已在上方图表展示。
                    </div>
                  )}
                  <TelemetryTable points={points} formatTime={formatTime} />
                  {(detailMayHaveMore || detailLoadMoreError) && (
                    <div className="telemetry-detail-more">
                      {detailLoadMoreError && (
                        <span className="form-error">{detailLoadMoreError}</span>
                      )}
                      {detailMayHaveMore && (
                        <Button
                          variant="secondary"
                          disabled={detailLoadingMore}
                          onClick={loadMoreDetails}
                        >
                          {detailLoadingMore ? "加载中…" : "加载更多明细"}
                        </Button>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <StateView
                  type="empty"
                  title="暂无明细"
                  description="当前时间范围内没有数据明细。"
                />
              )}
            </details>
          </Panel>
          </div>
          {selectedDevice && (
            <DeviceMedia
              workspaceId={currentId}
              device={selectedDevice}
              streams={streamsQuery.data?.items ?? []}
              imageStreamIds={appliedImageStreamIds}
              startTime={appliedStartTime}
              endTime={appliedEndTime}
            />
          )}
          </div>
          <DataQuickNavigator
            imageStreams={(streamsQuery.data?.items ?? []).filter(
              (stream) =>
                stream.type === "image" &&
                stream.status === "active" &&
                appliedImageStreamIds.includes(stream.id),
            )}
          />
        </div>
        </>
      )}
    </>
  );
}
import { readingLabel } from "./stream-observation";
