import { isAtlasStation, isCameraStation, matchesAtlasCategory, located, seriesSummary } from "./atlas-model";
import { AtlasCameraPlayer } from "./atlas-camera-player";
import { deviceBusinessCategories, type DeviceMapItem } from "@thcpn/api";
import { useLocale } from "@thcpn/i18n";
import { adminAtlas, atlasApi as api } from "./atlas-api";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PhotoSlider } from "react-photo-view";
import "react-photo-view/dist/react-photo-view.css";
import {
  ArrowLeft,
  Camera,
  ChevronLeft,
  ChevronRight,
  Compass,
  ExternalLink,
  ImageOff,
  LineChart,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Pin,
  Play,
  RadioTower,
  SlidersHorizontal,
  Video,
  ZoomIn,
} from "lucide-react";
import { workspaceQueryKey } from "@thcpn/workspace";
import { useAtlasImageWindow } from "./atlas-image-window";
import type { AtlasScreenProps } from "./atlas-screen-props";
import { ATLAS_METRIC_LIMIT } from "./atlas-metric-preferences";
import { reportingCounts } from "./atlas-health";
import { useAtlasDevice } from "./use-atlas-device";
import { EcoTrendViewer } from "./eco-trend-viewer";
import { AnimatedNumber } from "./eco-animated-number";
import { SlidingTabs } from "./atlas-sliding-tabs";
import "./visual-patrol-screen.css";

const TIME_RANGES = [
  { value: "24", label: "24h" },
  { value: "168", label: "7天" },
  { value: "720", label: "30天" },
] as const;

/**
 * Template 4: 现场影像巡检 (Visual Patrol)
 * Forest Slate & Botanical Lime Dual-Stage Gallery Split:
 * - Left Stage (42%): Framed 3D Terrain Map + Station/Camera Switcher Cards
 * - Right Stage (58%): Giant Hero Phenocam Photo Viewer + Contact-Sheet Film + Companion Environmental Readings
 */
export function VisualPatrolScreen(props: AtlasScreenProps) {
  const [mapPriority, setMapPriority] = useState(() => props.config.layout === "map");
  const [hours, setHours] = useState(() => props.config.trend_hours ?? 168);

  useEffect(() => {
    setMapPriority(props.config.layout === "map");
  }, [props.config.layout]);

  useEffect(() => {
    if (props.config.trend_hours) setHours(props.config.trend_hours);
  }, [props.config.trend_hours]);

  const selected = props.selectedDevice;
  const hasCoords = selected ? located(selected) : false;
  const coordLabel = hasCoords
    ? `${Math.abs(selected!.latitude!).toFixed(4)}°${selected!.latitude! >= 0 ? "N" : "S"} · ${Math.abs(selected!.longitude!).toFixed(4)}°${selected!.longitude! >= 0 ? "E" : "W"}`
    : selected?.asset_no || "VISUAL PHENOLOGY NETWORK";
  const subtitle =
    props.config.description?.trim() ||
    (selected ? `${selected.name} · ${coordLabel}` : "PHENOCAM & FIELD IMAGERY STUDIO");
  const isScoped = adminAtlas || Boolean(props.config.site_ids?.length || props.config.device_ids?.length);

  const { t } = useLocale();
  const physical = useMemo(
    () => props.devices.filter(isAtlasStation),
    [props.devices],
  );
  const filteredDevices = useMemo(
    () =>
      physical.filter(device => matchesAtlasCategory(device, props.kind)),
    [physical, props.kind],
  );

  return (
    <div
      className={`eco-screen vpat-screen${mapPriority ? " vpat-map-priority" : ""}`}
      data-scene="visual-patrol"
      data-editing={props.editing ? "true" : "false"}
      data-observatory-motion={props.motion.enabled ? "running" : "paused"}
    >
      {/* Top Studio Header */}
      <header className="vpat-header">
        <div className="vpat-header-left">
          <button
            type="button"
            className="vpat-icon-btn"
            onClick={props.onBack}
            aria-label={props.backLabel}
            title={props.backLabel}
          >
            <ArrowLeft size={16} />
          </button>
          <div className="vpat-badge" aria-hidden="true">
            <Camera size={12} />
            <span>VISUAL PATROL</span>
          </div>
          {props.viewSwitcher ? (
            props.viewSwitcher(subtitle, true)
          ) : (
            <div className="vpat-fallback-title">
              <h1>{props.title}</h1>
              <p>
                <Compass size={11} />
                <span>{subtitle}</span>
              </p>
            </div>
          )}
        </div>

        <div className="vpat-header-right">
          {props.config.show_overview !== false && (
            <PatrolHeaderStats
              workspaceId={props.workspaceId}
              devices={physical}
              scoped={isScoped}
              motionEnabled={props.motion.enabled}
            />
          )}
          <PatrolClock />
          <nav className="vpat-actions" aria-label="大屏操作">
            {props.editDeviceAction}
            {props.canManage && (
              <button
                type="button"
                className={`vpat-customize-btn${props.editing ? " is-active" : ""}`}
                aria-pressed={Boolean(props.editing)}
                onClick={props.onEdit}
                aria-label="编辑大屏"
              >
                <SlidersHorizontal size={14} />
                <span>{props.editing ? "收起编辑" : "自定义"}</span>
              </button>
            )}
            <button
              type="button"
              className={`vpat-icon-btn${mapPriority ? " is-active" : ""}`}
              aria-pressed={mapPriority}
              onClick={() => setMapPriority((v) => !v)}
              aria-label={mapPriority ? "展开观测面板" : "地图专注模式"}
              title={mapPriority ? "展开右侧画廊" : "全屏地图视角"}
            >
              {mapPriority ? <PanelRightOpen size={15} /> : <PanelRightClose size={15} />}
            </button>
            <button
              type="button"
              className="vpat-icon-btn"
              onClick={() => window.open(window.location.href, "_blank", "noopener,noreferrer")}
              aria-label="新窗口打开"
            >
              <ExternalLink size={14} />
            </button>
            <button
              type="button"
              className="vpat-icon-btn"
              onClick={props.motion.toggle}
              disabled={props.motion.reduced}
              aria-label={props.motion.paused ? "播放动画" : "暂停动画"}
            >
              {props.motion.paused ? <Play size={14} /> : <Pause size={14} />}
            </button>
            <button
              type="button"
              className="vpat-icon-btn"
              onClick={props.onFullscreen}
              aria-label={props.presenting ? "退出全屏" : "全屏"}
            >
              {props.presenting ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
          </nav>
        </div>
      </header>

      {/* Main Dual-Stage Split Body */}
      <div className="vpat-body">
        {/* Left Stage (42%): Spatial Field Map + Camera Station Deck */}
        <section className="vpat-left-stage" aria-label="空间点位与巡检站点">
          <div className="vpat-map-box">
            {props.map}
            {props.config.show_legend !== false && (
              <div className="vpat-legend" aria-label="地图图例">
                <span><i className="vpat-lg-cam" />相机/站点</span>
                <span><i className="vpat-lg-node" />组网节点</span>
              </div>
            )}
          </div>

          {!mapPriority && (
            <div className="vpat-station-deck">
              <div className="vpat-deck-head">
                <span>巡检站点 ({filteredDevices.length})</span>
                <div className="vpat-kind-bar">
                  {deviceBusinessCategories.map(k => (
                    <button
                      type="button"
                      key={k}
                      aria-pressed={props.kind === k}
                      onClick={() => props.onKindChange(k)}
                    >
                      {t(`platform:deviceList.category.${k}`)}
                    </button>
                  ))}
                </div>
              </div>

              <select
                className="vpat-sr-select"
                aria-label="选择观测设备"
                value={selected?.device_id ?? ""}
                onChange={(e) => props.onSelect(e.target.value)}
              >
                {filteredDevices.map((d) => (
                  <option key={d.device_id} value={d.device_id}>
                    {d.name} · {d.asset_no}
                  </option>
                ))}
              </select>

              <div className="vpat-station-cards">
                {filteredDevices.map((item) => {
                  const active = selected?.device_id === item.device_id;
                  return (
                    <button
                      type="button"
                      key={item.device_id}
                      className={`vpat-station-card${active ? " is-active" : ""}`}
                      aria-pressed={active}
                      onClick={() => props.onSelect(active ? "" : item.device_id)}
                    >
                      <span className="vpat-card-icon">
                        {item.device_type === "camera" ? (
                          <Video size={14} />
                        ) : (
                          <RadioTower size={14} />
                        )}
                      </span>
                      <span className="vpat-card-meta">
                        <strong>{item.name}</strong>
                        <small>{item.asset_no || "—"}</small>
                      </span>
                    </button>
                  );
                })}
                {filteredDevices.length === 0 && (
                  <p className="vpat-muted">当前筛选下无巡检设备</p>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Right Stage (58%): Giant Hero Phenocam Gallery + Contact Sheet + Companion Metrics */}
        {!mapPriority && (
          <main className="vpat-right-studio" aria-label="实景影像巡检画廊">
            {selected ? (
              <PatrolGalleryStudio
                key={selected.device_id}
                {...props}
                device={selected}
                hours={hours}
                onHoursChange={setHours}
              />
            ) : (
              <div className="vpat-studio-empty">
                <Camera size={32} />
                <span>从左侧选择站点查看高清物候与现场实景影像</span>
              </div>
            )}
          </main>
        )}
      </div>

      {props.warning && (
        <div className="vpat-warning" role="alert">
          {props.warning}
        </div>
      )}
      {props.settings}
    </div>
  );
}

function PatrolHeaderStats({
  workspaceId,
  devices,
  scoped,
  motionEnabled,
}: {
  workspaceId: string;
  devices: DeviceMapItem[];
  scoped: boolean;
  motionEnabled: boolean;
}) {
  const ids = useMemo(() => devices.map((d) => d.device_id).sort(), [devices]);
  const overview = useQuery({
    queryKey: workspaceQueryKey(workspaceId, "dashboard", "7"),
    queryFn: () => api.dashboard(workspaceId, 7),
    enabled: !scoped,
    staleTime: 30000,
    retry: false,
  });
  const runtime = useQuery({
    queryKey: workspaceQueryKey(workspaceId, "atlas", "runtime", ids.join(",")),
    queryFn: () => api.devices.runtime(ids),
    enabled: scoped && ids.length > 0,
    staleTime: 60000,
    retry: false,
  });

  const counts = reportingCounts(ids, runtime.data, Date.now());
  const total = scoped ? devices.length : overview.data?.devices.total;
  const reporting = scoped
    ? runtime.data && !runtime.isError && counts.unknown < counts.total
      ? counts.normal
      : undefined
    : overview.data?.devices.reporting;
  const totalImages = scoped ? undefined : overview.data?.images.total.value;
  const fmt = (v: number) => new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 }).format(v);

  return (
    <div className="vpat-stats" aria-label="观测总览">
      <div>
        <small>站点</small>
        <strong>
          <AnimatedNumber value={total} enabled={motionEnabled} formatter={fmt} />
        </strong>
      </div>
      <div>
        <small>在线</small>
        <strong>
          <AnimatedNumber value={reporting} enabled={motionEnabled} formatter={fmt} />
        </strong>
      </div>
      {!scoped && (
        <div className="is-lime">
          <small>累计影像</small>
          <strong>
            <AnimatedNumber value={totalImages} enabled={motionEnabled} formatter={fmt} />
          </strong>
        </div>
      )}
    </div>
  );
}

function PatrolGalleryStudio(
  props: AtlasScreenProps & {
    device: DeviceMapItem;
    hours: number;
    onHoursChange: (h: number) => void;
  },
) {
  const model = useAtlasDevice({
    device: props.device,
    workspaceId: props.workspaceId,
    config: props.config,
    boardId: props.boardId,
    selectedNodeKey: props.selectedNodeKey,
    onNodeChange: props.onSelectNode,
    hours: props.hours,
    onHoursChange: props.onHoursChange,
    onLivePinCodes: props.onLivePinCodes,
  });

  const isCamera = isCameraStation(props.device);
  const [sourceMode, setSourceMode] = useState<"live" | "captured" | "asset">(() =>
    isCamera ? "live" : "captured",
  );
  const [cameraStream, setCameraStream] = useState("all");
  const [activeIndex, setActiveIndex] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [showTrendDrawer, setShowTrendDrawer] = useState(false);

  useEffect(() => {
    setSourceMode(isCamera ? "live" : "captured");
  }, [props.device.device_id, isCamera]);

  const { isGateway, nodes, nodeKey, metrics, selected, visible, results, range } = model;

  const imageStreams = useMemo(
    () =>
      (model.node?.streams ?? (isGateway && nodeKey !== "gateway" ? [] : model.catalog)).filter(
        (s) =>
          s.type === "image" &&
          s.status === "active" &&
          (model.node || s.device_id === model.imageDevice),
      ),
    [model.node, isGateway, nodeKey, model.catalog, model.imageDevice],
  );
  const restrictToStreams =
    model.node?.target.kind === "gateway_node" ||
    (isGateway && nodeKey !== "gateway" && !model.node);
  const effectiveStream = restrictToStreams
    ? imageStreams.find((s) => s.id === cameraStream)?.id ?? imageStreams[0]?.id ?? ""
    : cameraStream;

  useEffect(() => {
    setActiveIndex(0);
  }, [props.device.device_id, nodeKey, sourceMode, effectiveStream, model.hours]);

  const imageRange = useAtlasImageWindow(range, 16);
  const pageSize = imageRange.pageSize;
  const capturedQuery = useQuery({
    queryKey: workspaceQueryKey(
      props.workspaceId,
      "atlas",
      "patrol-images",
      model.imageDevice,
      effectiveStream,
      imageRange.start,
      imageRange.end,
      String(pageSize),
    ),
    queryFn: () => {
      if (restrictToStreams && !imageStreams.length) {
        return Promise.resolve({ items: [], total: 0, page: 1, page_size: pageSize });
      }
      return effectiveStream === "all"
        ? api.media.images(model.imageDevice, {
            start_time: imageRange.start,
            end_time: imageRange.end,
            page: 1,
            page_size: pageSize,
          })
        : api.media.dataStream(model.imageDevice, effectiveStream, {
            start_time: imageRange.start,
            end_time: imageRange.end,
            page: 1,
            page_size: pageSize,
          });
    },
    enabled: imageRange.ready && props.config.show_images !== false && sourceMode === "captured",
    staleTime: 60000,
    retry: false,
  });

  const profileQuery = useQuery({
    queryKey: workspaceQueryKey(props.workspaceId, "atlas", "photos", props.device.device_id),
    queryFn: () => api.devices.profile(props.device.device_id),
    enabled: props.config.show_images !== false,
    staleTime: 60000,
    retry: false,
  });

  const galleryItems = useMemo(() => {
    if (sourceMode === "asset") {
      return (profileQuery.data?.images ?? []).map((img) => ({
        id: img.id,
        url: img.preview_url,
        thumb: img.preview_url,
        title: img.original_filename || "站点资产照片",
        timeLabel: img.is_cover ? "封面档案照" : "现场安装档案",
      }));
    }
    return (capturedQuery.data?.items ?? []).map((item) => ({
      id: item.id,
      url: item.preview_url,
      thumb: item.thumbnail_url || item.preview_url,
      title:
        imageStreams.find((s) => s.id === item.data_stream_id)?.name ?? "现场采集影像",
      timeLabel: new Date(item.captured_at).toLocaleString("zh-CN"),
    }));
  }, [sourceMode, profileQuery.data, capturedQuery.data, imageStreams]);

  const safeIndex = Math.min(activeIndex, Math.max(0, galleryItems.length - 1));
  const currentPhoto = galleryItems[safeIndex];
  const focusedMetricId = metrics.some((s) => s.id === model.focusedChart)
    ? model.focusedChart
    : visible[0]?.id ?? metrics[0]?.id ?? null;

  return (
    <div className="vpat-studio-inner">
      {/* Studio Toolbar */}
      <div className="vpat-studio-toolbar">
        <div className="vpat-studio-station">
          <h2>{props.device.name}</h2>
          {isGateway && (
            <select
              aria-label="选择节点"
              value={nodeKey}
              onChange={(e) => {
                model.setNodeKey(e.target.value);
                model.setChosen(null);
                props.onSelectNode(e.target.value);
              }}
            >
              <option value="gateway">网关本体</option>
              {nodes.data?.items.map((n) => (
                <option key={n.key} value={n.key}>
                  {n.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="vpat-studio-controls">
          {sourceMode === "captured" && imageStreams.length > 1 && (
            <select
              className="vpat-stream-select"
              aria-label="相机通道"
              value={effectiveStream}
              onChange={(e) => setCameraStream(e.target.value)}
            >
              {!restrictToStreams && <option value="all">全部相机通道</option>}
              {imageStreams.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}

          <SlidingTabs
            className="vpat-source-tabs"
            ariaLabel="图片来源"
            motionEnabled={props.motion.enabled}
            value={sourceMode}
            onChange={(v) => setSourceMode(v as "live" | "captured" | "asset")}
            items={[
              ...(isCamera ? [{ value: "live", label: "实时视频" }] : []),
              { value: "captured", label: `实景采集 (${capturedQuery.data?.total ?? 0})` },
              { value: "asset", label: `资产照片 (${profileQuery.data?.images.length ?? 0})` },
            ]}
          />

          {sourceMode !== "live" && (
            <SlidingTabs
              className="vpat-time-tabs"
              ariaLabel="时间范围"
              motionEnabled={props.motion.enabled}
              value={String(model.hours)}
              onChange={(v) => model.setHours(Number(v))}
              items={TIME_RANGES.map((r) => ({ value: r.value, label: r.label }))}
            />
          )}
        </div>
      </div>

      {/* Giant Hero Live Video / Photo Stage + Contact Sheet */}
      {isCamera && sourceMode === "live" ? (
        <div className="vpat-photo-stage-wrap" data-testid="filmstrip">
          <AtlasCameraPlayer device={props.device} />
        </div>
      ) : props.config.show_images !== false && (
        <div className="vpat-photo-stage-wrap" data-testid="filmstrip">
          <div className="vpat-hero-frame">
            {currentPhoto ? (
              <>
                <img
                  key={currentPhoto.id}
                  src={currentPhoto.url}
                  alt={currentPhoto.title}
                  className="vpat-hero-img"
                  onClick={() => setLightboxOpen(true)}
                />
                <div className="vpat-hero-overlay">
                  <div className="vpat-hero-caption">
                    <strong>{currentPhoto.title}</strong>
                    <time>{currentPhoto.timeLabel}</time>
                  </div>
                  <div className="vpat-hero-nav">
                    <button
                      type="button"
                      disabled={safeIndex <= 0}
                      onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
                      aria-label="上一张"
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <span>
                      {safeIndex + 1} / {galleryItems.length}
                    </span>
                    <button
                      type="button"
                      disabled={safeIndex >= galleryItems.length - 1}
                      onClick={() =>
                        setActiveIndex((i) => Math.min(galleryItems.length - 1, i + 1))
                      }
                      aria-label="下一张"
                    >
                      <ChevronRight size={16} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setLightboxOpen(true)}
                      aria-label="放大查看原图"
                    >
                      <ZoomIn size={15} />
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div className="vpat-no-photo">
                <ImageOff size={30} />
                <p>
                  {capturedQuery.isLoading
                    ? "正在调取现场实景影像…"
                    : sourceMode === "captured"
                      ? `当前 ${imageRange.limited ? imageRange.days + " 天" : model.hours >= 720 ? "30 天" : model.hours >= 168 ? "7 天" : "24 小时"}窗口内暂无实景抓拍`
                      : "该站点尚未上传资产档案照片"}
                </p>
                <div className="vpat-no-photo-actions">
                  {sourceMode === "captured" && model.hours < 720 && (
                    <button type="button" onClick={() => model.setHours(720)}>
                      扩大至近 30 天查找
                    </button>
                  )}
                  {sourceMode === "captured" &&
                    (profileQuery.data?.images.length ?? 0) > 0 && (
                      <button type="button" onClick={() => setSourceMode("asset")}>
                        查看站点资产照片 ({profileQuery.data!.images.length})
                      </button>
                    )}
                </div>
              </div>
            )}
          </div>

          {galleryItems.length > 1 && (
            <div className="vpat-contact-sheet" aria-label="影像底片缩略图">
              {galleryItems.map((item, idx) => (
                <button
                  type="button"
                  key={item.id}
                  className={`vpat-thumb${idx === safeIndex ? " is-current" : ""}`}
                  onClick={() => setActiveIndex(idx)}
                >
                  <img src={item.thumb} alt={item.title} loading="lazy" />
                </button>
              ))}
            </div>
          )}

          <PhotoSlider
            images={galleryItems.map((item) => ({ src: item.url, key: item.id }))}
            visible={lightboxOpen}
            onClose={() => setLightboxOpen(false)}
            index={safeIndex}
            onIndexChange={setActiveIndex}
          />
        </div>
      )}

      {/* Companion Environmental Context Bar + Optional Expandable Trend */}
      <div className="vpat-env-bar">
        <div className="vpat-env-head">
          <span>伴随环境实测指标</span>
          <div className="vpat-env-pins">
            {metrics.slice(0, 8).map((stream) => {
              const pinned = selected.includes(stream.id);
              const limitReached = selected.length >= ATLAS_METRIC_LIMIT;
              return (
                <button
                  type="button"
                  key={stream.id}
                  className={`vpat-pin-chip${pinned ? " is-pinned" : ""}`}
                  disabled={!pinned && limitReached}
                  aria-pressed={pinned}
                  aria-label={pinned ? `取消关注 ${stream.name}` : `关注 ${stream.name}`}
                  onClick={() => model.togglePin(stream.id)}
                >
                  <Pin size={10} />
                  <span>{stream.name}</span>
                </button>
              );
            })}
          </div>
          {props.config.show_trends !== false && metrics.length > 0 && (
            <button
              type="button"
              className={`vpat-trend-toggle${showTrendDrawer ? " is-open" : ""}`}
              onClick={() => setShowTrendDrawer((v) => !v)}
            >
              <LineChart size={13} />
              <span>{showTrendDrawer ? "收起曲线" : "环境曲线"}</span>
            </button>
          )}
        </div>

        <div className="vpat-env-cards" aria-label="关注指标">
          {(visible.length ? visible : metrics.slice(0, 4)).map((stream) => {
            const summary = seriesSummary(
              results.get(stream.id)?.data?.series.find((s) => s.data_stream_id === stream.id),
            );
            return (
              <button
                type="button"
                key={stream.id}
                className="vpat-env-card"
                onClick={() => {
                  model.setFocusedChart(stream.id);
                  if (props.config.show_trends !== false) setShowTrendDrawer(true);
                }}
              >
                <span>{stream.name}</span>
                <strong>
                  <AnimatedNumber value={summary.latest?.value} enabled={props.motion.enabled} />
                  <small>{stream.unit}</small>
                </strong>
              </button>
            );
          })}
          {!metrics.length && <p className="vpat-muted">纯视频/图像站点（无数值传感器通道）</p>}
        </div>

        {showTrendDrawer && props.config.show_trends !== false && metrics.length > 0 && (
          <div className="vpat-inline-trend">
            <EcoTrendViewer
              motionEnabled={props.motion.enabled}
              streams={metrics}
              results={results}
              range={range}
              focusedId={focusedMetricId}
              onFocus={model.setFocusedChart}
              compareIds={model.compareIds}
              onToggleCompare={model.toggleCompare}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function PatrolClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <time className="vpat-clock" dateTime={now.toISOString()}>
      <span>{now.toLocaleTimeString("zh-CN", { hour12: false })}</span>
    </time>
  );
}
