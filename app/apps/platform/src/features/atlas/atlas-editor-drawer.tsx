import { adminAtlas, atlasApi as api } from "./atlas-api";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Pin,
  Plus,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  deviceBusinessCategories,
  mapDeviceProduct,
  matchesDeviceProduct,
  resolveDeviceBusinessType,
  isMeasurement,
  type AtlasConfig,
  type DeviceMapItem,
  type JsonRecord,
} from "@thcpn/api";
import { workspaceQueryKey } from "@thcpn/workspace";
import { useLocale } from "@thcpn/i18n";
import { usePolicyLimit } from "../../shared/config/system-policy";
import { SlidingTabs } from "./atlas-sliding-tabs";
import { ATLAS_METRIC_LIMIT, defaultMetricIds } from "./atlas-metric-preferences";
import { SelectInput } from "../../shared/ui";
import { MapProductSelect } from "../../shared/data/map-product-select";
import { matchesAtlasCategory, detectScopeMode, streamCatalog, type AtlasScopeMode } from "./atlas-model";
import {
  applyTemplatePreset,
  atlasTemplate,
  atlasTemplates,
  AtlasTemplateChoices,
  resolveSceneId,
  type AtlasSceneId,
} from "./atlas-templates";
import "./atlas-editor-drawer.css";

export type AtlasEditorDrawerProps = {
  workspaceId: string;
  isNew: boolean;
  name: string;
  onNameChange: (name: string) => void;
  config: AtlasConfig;
  onConfigChange: (next: AtlasConfig) => void;
  devices: DeviceMapItem[];
  inspectorDevice?: DeviceMapItem;
  motionEnabled?: boolean;
  busy?: boolean;
  error?: string;
  onSave: () => void;
  onSaveAs?: () => void;
  onDelete?: () => void;
  onClose: () => void;
};

const PRESET_TITLES = new Set([
  ...atlasTemplates.map((item) => item.defaultTitle),
  "生态观测一张图",
  "Ecological observation atlas",
]);

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function AtlasEditorDrawer({
  workspaceId,
  isNew,
  name,
  onNameChange,
  config,
  onConfigChange,
  devices,
  inspectorDevice,
  motionEnabled = true,
  busy = false,
  error = "",
  onSave,
  onSaveAs,
  onDelete,
  onClose,
}: AtlasEditorDrawerProps) {
  const { t } = useLocale();
  const a = (key: string) => t(`atlas.${key}`);
  const maxName = usePolicyLimit("atlas_name", 120);
  const maxDescription = usePolicyLimit("atlas_description", 300);
  const maxDevices = usePolicyLimit("atlas_devices", 50);
  const maxTrendHours = usePolicyLimit("atlas_trend_hours", 720);

  const [scopeMode, setScopeMode] = useState<AtlasScopeMode>(() => detectScopeMode(config));
  const [deviceSearch, setDeviceSearch] = useState("");
  const [productFilter, setProductFilter] = useState("");
  const filterTheme = `atlas-filter atlas-filter-${resolveSceneId(config.presentation)}`;
  const [deviceKindFilter, setDeviceKindFilter] = useState("all");

  const physicalDevices = useMemo(
    () => devices.filter((item) => !item.gateway_device_id),
    [devices],
  );

  const adminOptions = useQuery({
    queryKey: ["admin", "atlas", "scope-options"],
    queryFn: api.scopeOptions,
    enabled: adminAtlas && scopeMode === "sites",
    staleTime: 60000,
  });

  const projectsQuery = useQuery({
    queryKey: workspaceQueryKey(workspaceId, "projects"),
    queryFn: () => api.projects.list(workspaceId),
    enabled: !adminAtlas && scopeMode === "sites",
    staleTime: 60000,
    retry: false,
  });

  const sitesQuery = useQuery({
    queryKey: workspaceQueryKey(workspaceId, "sites"),
    queryFn: () => api.sites.list(workspaceId),
    enabled: !adminAtlas && scopeMode === "sites",
    staleTime: 60000,
    retry: false,
  });

  const inspectorStreams = useQuery({
    queryKey: workspaceQueryKey(workspaceId, "atlas", inspectorDevice?.device_id ?? "", "streams"),
    queryFn: () => api.dataStreams.list(inspectorDevice!.device_id),
    enabled: Boolean(inspectorDevice),
    staleTime: 60000,
    retry: false,
  });

  const inspectorNodes = useQuery({
    queryKey: workspaceQueryKey(workspaceId, "atlas", inspectorDevice?.device_id ?? "", "nodes"),
    queryFn: () => api.devices.nodes(inspectorDevice!.device_id),
    enabled: Boolean(inspectorDevice && inspectorDevice.device_type === "gateway"),
    staleTime: 60000,
    retry: false,
  });

  const metricCatalog = useMemo(() => {
    if (!inspectorDevice) return [];
    const all = streamCatalog(
      inspectorStreams.data?.items ?? [],
      inspectorNodes.data?.items ?? [],
    ).filter((s) => s.type === "telemetry");
    const byCode = new Map(all.map((item) => [item.code, item]));
    return [...byCode.values()];
  }, [inspectorDevice, inspectorStreams.data, inspectorNodes.data]);

  const metricKey = inspectorDevice ? `device:${inspectorDevice.device_type}` : "";
  const configuredCodes = metricKey ? config.metric_defaults?.[metricKey] : undefined;
  const activePinnedCodes = useMemo(() => {
    if (!inspectorDevice) return [];
    if (configuredCodes !== undefined) return configuredCodes;
    const defaultIds = defaultMetricIds(metricCatalog, undefined, config.telemetry_stream_ids);
    return defaultIds
      .map((id) => metricCatalog.find((s) => s.id === id)?.code)
      .filter((code): code is string => Boolean(code));
  }, [inspectorDevice, configuredCodes, metricCatalog, config.telemetry_stream_ids]);

  const updatePinnedCodes = (nextCodes: string[]) => {
    if (!metricKey) return;
    onConfigChange({
      ...config,
      metric_defaults: {
        ...config.metric_defaults,
        [metricKey]: nextCodes.slice(0, ATLAS_METRIC_LIMIT),
      },
    });
  };

  const toggleMetricCode = (code: string) => {
    if (activePinnedCodes.includes(code)) {
      updatePinnedCodes(activePinnedCodes.filter((item) => item !== code));
    } else if (activePinnedCodes.length < ATLAS_METRIC_LIMIT) {
      updatePinnedCodes([...activePinnedCodes, code]);
    }
  };

  const moveMetricCode = (code: string, delta: number) => {
    const idx = activePinnedCodes.indexOf(code);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= activePinnedCodes.length) return;
    const next = [...activePinnedCodes];
    [next[idx], next[target]] = [next[target], next[idx]];
    updatePinnedCodes(next);
  };

  const resetMetricCodes = () => {
    if (!metricKey || !config.metric_defaults) return;
    const next = { ...config.metric_defaults };
    delete next[metricKey];
    onConfigChange({ ...config, metric_defaults: next });
  };

  const handleTemplateSelect = (sceneId: AtlasSceneId) => {
    const tpl = atlasTemplate(sceneId);
    const nextConfig = applyTemplatePreset(sceneId, config);
    onConfigChange(nextConfig);
    if (isNew && (!name.trim() || PRESET_TITLES.has(name.trim()))) {
      onNameChange(tpl.defaultTitle);
    }
  };

  const handleResetToPreset = () => {
    const sceneId = resolveSceneId(config.presentation);
    const tpl = atlasTemplate(sceneId);
    onConfigChange({
      ...applyTemplatePreset(sceneId, {
        description: config.description,
        site_ids: config.site_ids,
        device_ids: config.device_ids,
      }),
      metric_defaults: tpl.preset.metric_defaults,
    });
  };

  const handleScopeModeChange = (nextMode: AtlasScopeMode) => {
    setScopeMode(nextMode);
    if (nextMode === "all") {
      onConfigChange({ ...config, site_ids: [], device_ids: [] });
    } else if (nextMode === "sites") {
      onConfigChange({ ...config, device_ids: [] });
    } else {
      onConfigChange({ ...config, site_ids: [] });
    }
  };

  const sites = useMemo(() => {
    const rawSites = (adminOptions.data?.sites ?? sitesQuery.data?.items ?? []) as JsonRecord[];
    return rawSites
      .filter((item) => str(item.id))
      .map((item) => {
        const id = str(item.id);
        const siteDeviceCount = physicalDevices.filter((d) => d.site_id === id).length;
        return {
          id,
          name: str(item.name) || id,
          projectId: str(item.project_id),
          deviceCount: siteDeviceCount,
        };
      });
  }, [adminOptions.data, sitesQuery.data, physicalDevices]);

  const projectMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of (adminOptions.data?.projects ?? projectsQuery.data?.items ?? []) as JsonRecord[]) {
      const id = str(item.id);
      if (id) map.set(id, str(item.name) || id);
    }
    return map;
  }, [adminOptions.data, projectsQuery.data]);

  const selectedSiteIds = config.site_ids ?? [];
  const selectedDeviceIds = config.device_ids ?? [];

  const toggleSite = (siteId: string) => {
    const exists = selectedSiteIds.includes(siteId);
    const next = exists
      ? selectedSiteIds.filter((id) => id !== siteId)
      : [...selectedSiteIds, siteId].slice(0, 50);
    onConfigChange({ ...config, site_ids: next, device_ids: [] });
  };

  const toggleDevice = (deviceId: string) => {
    const exists = selectedDeviceIds.includes(deviceId);
    if (!exists && selectedDeviceIds.length >= maxDevices) return;
    const next = exists
      ? selectedDeviceIds.filter((id) => id !== deviceId)
      : [...selectedDeviceIds, deviceId];
    onConfigChange({ ...config, device_ids: next, site_ids: [] });
  };

  const filteredDevices = useMemo(() => {
    const q = deviceSearch.trim().toLocaleLowerCase();
    return physicalDevices.filter(
      (d) =>
        matchesAtlasCategory(d, deviceKindFilter) && matchesDeviceProduct(mapDeviceProduct(d), productFilter) &&
        (!q || `${d.name} ${d.asset_no ?? ""}`.toLocaleLowerCase().includes(q)),
    );
  }, [physicalDevices, deviceSearch, deviceKindFilter, productFilter]);

  const timeOptions = [
    ...(maxTrendHours >= 24 ? [{ value: "24", label: a("day") }] : []),
    ...(maxTrendHours >= 168 ? [{ value: "168", label: a("week") }] : []),
    ...(maxTrendHours >= 720 ? [{ value: "720", label: a("month") }] : []),
    ...(![24, 168, 720].includes(config.trend_hours)
      ? [{ value: String(config.trend_hours), label: `${config.trend_hours}h` }]
      : []),
  ];

  return (
    <aside
      className="obs-editor-drawer"
      role="dialog"
      aria-label={a(isNew ? "createView" : "editScreen")}
    >
      <header className="obs-drawer-header">
        <div className="obs-drawer-title-group">
          <div className="obs-drawer-title-row">
            <h2>{a(isNew ? "createView" : "customizeView")}</h2>
            <span className="obs-live-pill">
              <Sparkles size={11} aria-hidden="true" />
              {a("editingBadge")}
            </span>
          </div>
          <p>{a("settingsHint")}</p>
        </div>
        <button
          type="button"
          className="obs-icon-btn"
          aria-label={a("cancel")}
          title={a("cancel")}
          disabled={busy}
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </header>

      <div className="obs-drawer-scroll">
        {/* 1. Scene Preset Templates */}
        <section className="obs-drawer-section">
          <div className="obs-drawer-section-head">
            <h3>{a("sectionTemplate")}</h3>
            <button
              type="button"
              className="obs-text-link"
              onClick={handleResetToPreset}
            >
              <RotateCcw size={11} />
              {a("resetPreset")}
            </button>
          </div>
          <AtlasTemplateChoices
            value={config.presentation}
            onChange={handleTemplateSelect}
          />
        </section>

        {/* 2. Title & Default Presentation */}
        <section className="obs-drawer-section">
          <div className="obs-drawer-section-head">
            <h3>{a("sectionBasic")}</h3>
          </div>

          <div className="obs-field-stack">
            <label className="obs-field">
              <span>{a("name")}</span>
              <input
                className="obs-glass-input"
                maxLength={maxName}
                value={name}
                onChange={(event) => onNameChange(event.target.value)}
                placeholder={a("defaultName")}
              />
            </label>

            <label className="obs-field">
              <span>{a("subtitleLabel")}</span>
              <input
                className="obs-glass-input"
                maxLength={maxDescription}
                value={config.description ?? ""}
                onChange={(event) =>
                  onConfigChange({ ...config, description: event.target.value })
                }
                placeholder={a("subtitlePlaceholder")}
              />
            </label>

            {timeOptions.length > 0 && (
              <div className="obs-field">
                <span>{a("defaultTimeRange")}</span>
                <SlidingTabs
                  className="obs-drawer-tabs"
                  ariaLabel={a("defaultTimeRange")}
                  motionEnabled={motionEnabled}
                  value={String(config.trend_hours ?? 24)}
                  onChange={(val) =>
                    onConfigChange({ ...config, trend_hours: Number(val) })
                  }
                  items={timeOptions}
                />
              </div>
            )}

            <div className="obs-field">
              <span>{a("layout")}</span>
              <SlidingTabs
                className="obs-drawer-tabs"
                ariaLabel={a("layout")}
                motionEnabled={motionEnabled}
                value={config.layout ?? "balanced"}
                onChange={(val) =>
                  onConfigChange({
                    ...config,
                    layout: val as AtlasConfig["layout"],
                  })
                }
                items={[
                  { value: "balanced", label: a("balanced") },
                  { value: "map", label: a("mapFocus") },
                ]}
              />
            </div>
          </div>
        </section>

        {/* 3. Data Scope: All / Sites / Manual Devices */}
        <section className="obs-drawer-section">
          <div className="obs-drawer-section-head">
            <h3>{a("sectionScope")}</h3>
            <small className="obs-scope-counter">
              {scopeMode === "all"
                ? `${physicalDevices.length} 台`
                : scopeMode === "sites"
                  ? `已选 ${selectedSiteIds.length} 样地`
                  : `${selectedDeviceIds.length} / ${maxDevices} 台`}
            </small>
          </div>

          <SlidingTabs
            className="obs-drawer-tabs"
            ariaLabel={a("sectionScope")}
            motionEnabled={motionEnabled}
            value={scopeMode}
            onChange={(val) => handleScopeModeChange(val as AtlasScopeMode)}
            items={[
              { value: "all", label: a("scopeAll") },
              { value: "sites", label: a("scopeSites") },
              { value: "devices", label: a("scopeManual") },
            ]}
          />

          {scopeMode === "all" && (
            <p className="obs-drawer-note">{a(adminAtlas ? "scopeSummaryAdmin" : "scopeSummaryAll")}</p>
          )}

          {scopeMode === "sites" && (
            <div className="obs-scope-box">
              {(adminAtlas ? adminOptions.isLoading : sitesQuery.isLoading) ? (
                <p className="obs-drawer-note">{a("loading")}</p>
              ) : sites.length === 0 ? (
                <p className="obs-drawer-note">{a("noSitesHint")}</p>
              ) : (
                <div className="obs-check-list" role="group" aria-label={a("scopeSites")}>
                  {sites.map((site) => {
                    const checked = selectedSiteIds.includes(site.id);
                    const projectTitle = site.projectId ? projectMap.get(site.projectId) : undefined;
                    return (
                      <button
                        type="button"
                        key={site.id}
                        role="checkbox"
                        aria-checked={checked}
                        className={`obs-check-row${checked ? " is-checked" : ""}`}
                        onClick={() => toggleSite(site.id)}
                      >
                        <span className="obs-check-box">
                          {checked && <Check size={11} strokeWidth={2.6} />}
                        </span>
                        <span className="obs-check-label">
                          <strong>{site.name}</strong>
                          {projectTitle && <small>{projectTitle}</small>}
                        </span>
                        <em className="obs-check-meta">{site.deviceCount} 台</em>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {scopeMode === "devices" && (
            <div className="obs-scope-box">
              <div className="obs-scope-filter-bar">
                <label className="obs-mini-search">
                  <Search size={12} aria-hidden="true" />
                  <input
                    value={deviceSearch}
                    onChange={(event) => setDeviceSearch(event.target.value)}
                    placeholder={a("search")}
                    aria-label="搜索范围设备"
                  />
                  {deviceSearch && (
                    <button
                      type="button"
                      aria-label={a("clear")}
                      onClick={() => setDeviceSearch("")}
                    >
                      <X size={11} />
                    </button>
                  )}
                </label>
                <SelectInput
                  themeClassName={filterTheme}
                  aria-label="筛选设备类型"
                  value={deviceKindFilter}
                  onValueChange={setDeviceKindFilter}
                >
                  {deviceBusinessCategories.map(kind => <option key={kind} value={kind}>{t(`platform:deviceList.category.${kind}`)}</option>)}
                </SelectInput>
                <MapProductSelect themeClassName={filterTheme} admin={adminAtlas} devices={physicalDevices} value={productFilter} onChange={setProductFilter} />
              </div>

              <div className="obs-check-list" role="group" aria-label="选择一张图设备范围">
                {filteredDevices.map((device) => {
                  const checked = selectedDeviceIds.includes(device.device_id);
                  const disabled = !checked && selectedDeviceIds.length >= maxDevices;
                  return (
                    <button
                      type="button"
                      key={device.device_id}
                      role="checkbox"
                      aria-checked={checked}
                      disabled={disabled}
                      className={`obs-check-row${checked ? " is-checked" : ""}`}
                      onClick={() => toggleDevice(device.device_id)}
                    >
                      <span className="obs-check-box">
                        {checked && <Check size={11} strokeWidth={2.6} />}
                      </span>
                      <span className="obs-check-label">
                        <strong>{device.name}</strong>
                        <small>{device.asset_no}</small>
                      </span>
                      <em className="obs-check-meta">
                        {t(`platform:deviceList.category.${resolveDeviceBusinessType(device)}`)}
                      </em>
                    </button>
                  );
                })}
                {filteredDevices.length === 0 && (
                  <p className="obs-drawer-note">{a("noDevices")}</p>
                )}
              </div>

              {selectedDeviceIds.length > 0 && (
                <button
                  type="button"
                  className="obs-text-link"
                  onClick={() => onConfigChange({ ...config, device_ids: [] })}
                >
                  {a("clear")} ({selectedDeviceIds.length})
                </button>
              )}
            </div>
          )}
        </section>

        {/* 4. Screen Module Toggles */}
        <section className="obs-drawer-section">
          <div className="obs-drawer-section-head">
            <h3>{a("sectionModules")}</h3>
          </div>

          <div className="obs-switch-list">
            <DrawerSwitch
              label={a("moduleOverview")}
              checked={config.show_overview !== false}
              onChange={(val) => onConfigChange({ ...config, show_overview: val })}
            />

            <DrawerSwitch
              label={a("moduleTrends")}
              checked={config.show_trends !== false}
              onChange={(val) => onConfigChange({ ...config, show_trends: val })}
            />

            {config.show_trends !== false && (
              <div className="obs-sub-field">
                <span>{a("defaultPanelTab")}</span>
                <SlidingTabs
                  className="obs-drawer-tabs"
                  ariaLabel={a("defaultPanelTab")}
                  motionEnabled={motionEnabled}
                  value={config.default_inspector_tab ?? "readings"}
                  onChange={(val) =>
                    onConfigChange({
                      ...config,
                      default_inspector_tab: val as AtlasConfig["default_inspector_tab"],
                    })
                  }
                  items={[
                    { value: "readings", label: a("tabReadings") },
                    { value: "trends", label: a("tabTrends") },
                  ]}
                />
              </div>
            )}

            <DrawerSwitch
              label={a("moduleImages")}
              checked={config.show_images !== false}
              onChange={(val) => onConfigChange({ ...config, show_images: val })}
            />

            {config.show_images !== false && (
              <div className="obs-sub-switch">
                <DrawerSwitch
                  label={a("moduleFilmstripExpanded")}
                  checked={config.filmstrip_expanded === true}
                  onChange={(val) =>
                    onConfigChange({ ...config, filmstrip_expanded: val })
                  }
                />
              </div>
            )}

            <DrawerSwitch
              label={a("moduleLegend")}
              checked={config.show_legend !== false}
              onChange={(val) => onConfigChange({ ...config, show_legend: val })}
            />
          </div>
        </section>

        {/* 5. Spotlight Metrics (Live Synced with Inspector Pin!) */}
        <section className="obs-drawer-section">
          <div className="obs-drawer-section-head">
            <h3>{a("sectionMetrics")}</h3>
            {inspectorDevice && configuredCodes !== undefined && (
              <button
                type="button"
                className="obs-text-link"
                onClick={resetMetricCodes}
              >
                <RotateCcw size={11} />
                {a("restoreAutoMetrics")}
              </button>
            )}
          </div>

          {!inspectorDevice ? (
            <p className="obs-drawer-note">{a("pinnedMetricsEmpty")}</p>
          ) : (
            <div className="obs-metrics-sync-box">
              <div className="obs-metrics-device-badge">
                <Pin size={12} aria-hidden="true" />
                <span>
                  {inspectorDevice.name} · {t(`platform:deviceList.category.${resolveDeviceBusinessType(inspectorDevice)}`)}
                </span>
                <em>
                  {activePinnedCodes.length}/{ATLAS_METRIC_LIMIT}
                </em>
              </div>
              <p className="obs-drawer-note">{a("pinnedMetricsHint")}</p>

              {activePinnedCodes.length > 0 && (
                <div className="obs-pinned-order-list" aria-label="已置顶指标">
                  {activePinnedCodes.map((code, index) => {
                    const stream = metricCatalog.find((s) => s.code === code);
                    return (
                      <div key={code} className="obs-pinned-chip-row">
                        <span className="obs-pinned-index">{index + 1}</span>
                        <span className="obs-pinned-name">
                          {stream?.name ?? code}
                          {stream?.unit && <small>{stream.unit}</small>}
                        </span>
                        <div className="obs-pinned-actions">
                          <button
                            type="button"
                            disabled={index === 0}
                            aria-label={`上移${stream?.name ?? code}`}
                            onClick={() => moveMetricCode(code, -1)}
                          >
                            <ArrowUp size={12} />
                          </button>
                          <button
                            type="button"
                            disabled={index === activePinnedCodes.length - 1}
                            aria-label={`下移${stream?.name ?? code}`}
                            onClick={() => moveMetricCode(code, 1)}
                          >
                            <ArrowDown size={12} />
                          </button>
                          <button
                            type="button"
                            aria-label={`移除关注${stream?.name ?? code}`}
                            onClick={() => toggleMetricCode(code)}
                          >
                            <X size={12} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {metricCatalog.length > 0 && (
                <div className="obs-unpinned-pool">
                  {metricCatalog
                    .filter((s) => !activePinnedCodes.includes(s.code))
                    .sort((x, y) => Number(isMeasurement(y)) - Number(isMeasurement(x)))
                    .map((stream) => (
                      <button
                        type="button"
                        key={stream.code}
                        disabled={activePinnedCodes.length >= ATLAS_METRIC_LIMIT}
                        className="obs-metric-add-pill"
                        onClick={() => toggleMetricCode(stream.code)}
                      >
                        <Plus size={11} />
                        <span>{stream.name}</span>
                      </button>
                    ))}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {error && (
        <p className="obs-drawer-error" role="alert">
          {error}
        </p>
      )}

      <footer className="obs-drawer-footer">
        {!isNew && onDelete && (
          <button
            type="button"
            className="obs-btn obs-btn-danger"
            disabled={busy}
            aria-label={a("delete")}
            title={a("delete")}
            onClick={onDelete}
          >
            <Trash2 size={14} />
          </button>
        )}
        <button
          type="button"
          className="obs-btn obs-btn-secondary"
          disabled={busy}
          onClick={onClose}
        >
          {a("cancel")}
        </button>
        {!isNew && onSaveAs && (
          <button
            type="button"
            className="obs-btn obs-btn-secondary"
            disabled={busy}
            onClick={onSaveAs}
          >
            <Copy size={13} />
            <span>{a("saveAs")}</span>
          </button>
        )}
        <button
          type="button"
          className="obs-btn obs-btn-primary"
          disabled={busy}
          onClick={onSave}
        >
          <Save size={14} />
          <span>{a(busy ? "saving" : isNew ? "saveNew" : "save")}</span>
        </button>
      </footer>
    </aside>
  );
}

function DrawerSwitch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={`obs-drawer-switch${checked ? " is-on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span>{label}</span>
      <i className="obs-switch-track" aria-hidden="true">
        <b className="obs-switch-thumb" />
      </i>
    </button>
  );
}
