import { MapProductSelect } from "../../shared/data/map-product-select";
import { adminAtlas, atlasApi as api } from "./atlas-api";
import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { mapDeviceProduct, matchesDeviceProduct, formatApiError, formatApiErrorText, type AtlasView } from "@thcpn/api";
import { useWorkspace, workspaceQueryKey } from "@thcpn/workspace";
import { useLocale } from "@thcpn/i18n";
import { useObservatoryMotion } from "../../shared/observatory/observatory-motion";
import { useNavigationSource } from "../../app/platform-navigation";
import { platformEdition } from "../../app/edition";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../shared/ui";
import { AtlasEmpty, AtlasError } from "./atlas-device";
import {
  ATLAS_TEMPLATE,
  atlasCategory,
  matchesAtlasCategory,
  defaultAtlasConfig,
  scopeDevices,
  type AtlasConfig,
} from "./atlas-model";
import {
  applyTemplatePreset,
  atlasTemplate,
  resolveSceneId,
  type AtlasSceneId,
} from "./atlas-templates";
import { AtlasViewSwitcher } from "./atlas-view-switcher";
import { AtlasEditorDrawer } from "./atlas-editor-drawer";
import { EcoScreen } from "./eco-screen";
import { PlotMonitorScreen } from "./plot-monitor-screen";
import { NetworkOpsScreen } from "./network-ops-screen";
import { VisualPatrolScreen } from "./visual-patrol-screen";
import type { AtlasScreenProps } from "./atlas-screen-props";
import "./atlas.css";
import "./atlas-filters.css";
import "./atlas-templates.css";
import "../../shared/observatory/observatory.css";
import "../../shared/observatory/observatory-decoration.css";
import "./atlas-management.css";

const AtlasMap = lazy(() =>
  import("./atlas-map").then((m) => ({ default: m.AtlasMap })),
);

type DraftSession = {
  mode: "edit" | "create";
  name: string;
  config: AtlasConfig;
};

export function AtlasPage() {
  const { currentId } = useWorkspace();
  const { id } = useParams();
  const { t } = useLocale();
  const navigate = useNavigate();
  const location = useLocation();
  const source = useNavigationSource();

  const exitToConsole = useCallback(() => {
    const origin = (location.state as { navigationSource?: { to?: string } } | null)?.navigationSource?.to;
    if (origin && !origin.startsWith("/atlas")) {
      void navigate(origin);
      return;
    }
    void navigate(platformEdition.lite ? "/devices" : "/dashboard");
  }, [location.state, navigate]);

  if (!currentId) {
    return (
      <>
        <AtlasEmpty text={t("atlas.noWorkspace")} />
        {id && (
          <Button variant="secondary" onClick={exitToConsole}>
            {t("atlas.back")}
          </Button>
        )}
      </>
    );
  }

  return (
    <AtlasObservatoryController
      key={`${currentId}:${id ?? "auto"}`}
      workspaceId={currentId}
      requestedId={id}
      onOpenDigitalPlot={() => navigate("/atlas/topics/digital-plot", { state: source })}
      onExit={exitToConsole}
    />
  );
}

export function AdminAtlasPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  return <AtlasObservatoryController key={id ?? "auto"} workspaceId="admin-atlas" requestedId={id} onExit={() => navigate("/admin/devices")} />;
}

const atlasPath = adminAtlas ? "/admin/atlas" : "/atlas";
function AtlasObservatoryController({
  workspaceId,
  requestedId,
  onExit,
  onOpenDigitalPlot,
}: {
  workspaceId: string;
  requestedId?: string;
  onExit: () => void;
  onOpenDigitalPlot?: () => void;
}) {
  const motion = useObservatoryMotion();
  const { t } = useLocale();
  const a = (key: string) => t(`atlas.${key}`);
  const navigate = useNavigate();

  const client = useQueryClient();

  const [selection, setSelection] = useState<string | null>(null);
  const [kindOverride, setKindOverride] = useState<string | null>(null);
  const [nodeKey, setNodeKey] = useState<string | null>(null);
  const [present, setPresent] = useState(false);
  const [reset, setReset] = useState(0);

  const [draft, setDraft] = useState<DraftSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [deleting, setDeleting] = useState<AtlasView>();
  const [deleteError, setDeleteError] = useState("");

  const viewsQuery = useQuery({
    queryKey: workspaceQueryKey(workspaceId, "atlas", "views"),
    queryFn: () => api.atlas.list(workspaceId),
    staleTime: 30000,
    retry: false,
  });

  const savedViews = useMemo(
    () =>
      viewsQuery.data?.items.filter(
        (view) => view.status === "active" && view.template_code === ATLAS_TEMPLATE,
      ) ?? [],
    [viewsQuery.data],
  );

  // Direct-entry view resolution: explicit `:id`, otherwise first saved active view!
  const effectiveId = requestedId ?? savedViews[0]?.id;

  const boardQuery = useQuery({
    queryKey: workspaceQueryKey(workspaceId, "atlas", "view", effectiveId ?? ""),
    queryFn: () => api.atlas.get(workspaceId, effectiveId!),
    enabled: Boolean(effectiveId),
    initialData: () => savedViews.find((item) => item.id === effectiveId),
    retry: false,
  });

  const devicesQuery = useQuery({
    queryKey: workspaceQueryKey(workspaceId, "atlas", "map"),
    queryFn: () => api.devices.map(workspaceId),
    staleTime: 60000,
    refetchInterval: 60000,
    retry: false,
  });

  const canManage = viewsQuery.data?.can_manage === true;
  const activeBoard = draft?.mode === "create" ? undefined : boardQuery.data;

  const baseConfig: AtlasConfig = useMemo(
    () => ({
      ...defaultAtlasConfig,
      ...activeBoard?.config,
    }),
    [activeBoard],
  );

  // Live WYSIWYG config: when drawer is open, canvas renders `draft.config` immediately!
  const liveConfig: AtlasConfig = draft ? draft.config : baseConfig;
  const liveTitle = draft
    ? draft.name || a("defaultName")
    : activeBoard?.name ?? a("defaultName");
  const sceneId = resolveSceneId(liveConfig.presentation);
  const kind = atlasCategory(kindOverride ?? liveConfig.default_kind ?? "all");

  // Reset manual category override whenever preset `default_kind` changes in live editing
  useEffect(() => {
    setKindOverride(null);
  }, [liveConfig.default_kind]);

  const rows = devicesQuery.data?.items ?? [];
  const [productFilter, setProductFilter] = useState("");
  const scopeRows = useMemo(
    () => scopeDevices(rows, liveConfig),
    [rows, liveConfig.site_ids, liveConfig.device_ids],
  );

  const stations = useMemo(() => scopeRows.filter(device => !device.gateway_device_id), [scopeRows]);
  const scoped = useMemo(() => {
    if (!productFilter) return scopeRows;
    const stationIds = new Set(stations
      .filter(device => matchesDeviceProduct(mapDeviceProduct(device), productFilter))
      .map(device => device.device_id));
    return scopeRows.filter(device => stationIds.has(device.gateway_device_id || device.device_id));
  }, [scopeRows, stations, productFilter]);

  const visible = useMemo(
    () => scoped.filter(device => matchesAtlasCategory(device, kind)),
    [scoped, kind],
  );

  const selected =
    scoped.find((d) => d.device_id === selection) ??
    (selection === "" ? undefined : visible[0]);
  const selectedGateway = selected?.gateway_device_id
    ? rows.find((device) => device.device_id === selected.gateway_device_id)
    : undefined;
  const inspectorDevice = selectedGateway ?? selected;
  const activeNodeKey =
    nodeKey ??
    (selected?.gateway_device_id && selected.node_index != null
      ? `gateway:${selected.gateway_device_id}:node:${selected.node_index}`
      : "gateway");

  const onSelect = useCallback((next: string) => {
    setSelection(next);
    setNodeKey(null);
  }, []);

  const onSelectNode = useCallback(
    (key: string) => {
      if (
        inspectorDevice &&
        scoped.some((device) => device.device_id === inspectorDevice.device_id)
      ) {
        setSelection(inspectorDevice.device_id);
      }
      setNodeKey(key);
    },
    [inspectorDevice, scoped],
  );

  useEffect(() => {
    document.body.classList.add("atlas-route");
    return () => {
      document.body.classList.remove("atlas-route");
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      }
    };
  }, []);

  useEffect(() => {
    if (!present) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPresent(false);
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => {});
        }
      }
    };
    const sync = () => {
      if (!document.fullscreenElement) setPresent(false);
    };
    document.addEventListener("keydown", close);
    document.addEventListener("fullscreenchange", sync);
    return () => {
      document.removeEventListener("keydown", close);
      document.removeEventListener("fullscreenchange", sync);
    };
  }, [present]);

  const toggleFullscreen = async () => {
    if (present) {
      if (document.fullscreenElement) await document.exitFullscreen();
      setPresent(false);
    } else {
      setPresent(true);
      try {
        await document.documentElement.requestFullscreen?.();
      } catch {
        /* full-window fallback */
      }
    }
  };

  // Start editing current view (or if workspace has 0 saved views, start creating!)
  const openEditDrawer = () => {
    setSaveError("");
    if (draft) {
      setDraft(null);
      return;
    }
    if (activeBoard) {
      setDraft({
        mode: "edit",
        name: activeBoard.name,
        config: baseConfig,
      });
    } else {
      const tpl = atlasTemplate(baseConfig.presentation);
      setDraft({
        mode: "create",
        name: tpl.defaultTitle,
        config: applyTemplatePreset(tpl.id),
      });
    }
  };

  const startFromTemplate = (nextScene: AtlasSceneId) => {
    const tpl = atlasTemplate(nextScene);
    setSaveError("");
    setDraft({
      mode: "create",
      name: tpl.defaultTitle,
      config: applyTemplatePreset(nextScene),
    });
  };

  const duplicateView = (target: AtlasView) => {
    setSaveError("");
    setDraft({
      mode: "create",
      name: `${target.name} · 副本`,
      config: { ...defaultAtlasConfig, ...target.config },
    });
  };

  const saveDraft = async (forceCreate = false) => {
    if (!draft) return;
    const trimmed = draft.name.trim();
    if (!trimmed) {
      setSaveError(a("nameRequired"));
      return;
    }
    setBusy(true);
    setSaveError("");
    try {
      const payload = {
        name: trimmed,
        template_code: ATLAS_TEMPLATE as typeof ATLAS_TEMPLATE,
        config: draft.config,
      };
      const isUpdatingExisting =
        draft.mode === "edit" && Boolean(activeBoard?.id) && !forceCreate;
      const saved = isUpdatingExisting
        ? await api.atlas.update(workspaceId, activeBoard!.id, payload)
        : await api.atlas.create(workspaceId, payload);

      client.setQueryData(
        workspaceQueryKey(workspaceId, "atlas", "view", saved.id),
        saved,
      );
      await client.invalidateQueries({
        queryKey: workspaceQueryKey(workspaceId, "atlas", "views"),
      });
      setDraft(null);
      if (saved.id !== requestedId) {
        navigate(`${atlasPath}/${saved.id}`, { replace: !requestedId });
      }
    } catch (e) {
      setSaveError(formatApiErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    setDeleteError("");
    try {
      await api.atlas.archive(workspaceId, deleting.id);
      await client.invalidateQueries({
        queryKey: workspaceQueryKey(workspaceId, "atlas", "views"),
      });
      const remaining = savedViews.filter((item) => item.id !== deleting.id);
      setDeleting(undefined);
      setDraft(null);
      if (deleting.id === effectiveId) {
        navigate(remaining[0] ? `${atlasPath}/${remaining[0].id}` : atlasPath, { replace: true });
      }
    } catch (e) {
      setDeleteError(formatApiErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  const handleLiveMetricPinCodes = useCallback((deviceType: string, codes: string[]) => {
    setDraft((current) => {
      if (!current) return current;
      return {
        ...current,
        config: {
          ...current.config,
          metric_defaults: {
            ...current.config.metric_defaults,
            [`device:${deviceType}`]: codes,
          },
        },
      };
    });
  }, []);

  // Explicit `:id` loading / unavailable guard
  if (
    requestedId &&
    (boardQuery.isLoading ||
      !boardQuery.data ||
      boardQuery.data.status !== "active" ||
      boardQuery.data.template_code !== ATLAS_TEMPLATE)
  ) {
    return (
      <section className="atlas-shell">
        {boardQuery.error ? (
          <AtlasError error={boardQuery.error} retry={() => void boardQuery.refetch()} />
        ) : (
          <AtlasEmpty
            text={boardQuery.isLoading ? a("loading") : a("viewUnavailable")}
          />
        )}
        <Button variant="secondary" onClick={onExit}>
          {a("back")}
        </Button>
      </section>
    );
  }

  // Initial `/atlas` load before views query resolves
  if (!requestedId && viewsQuery.isLoading) {
    return (
      <section className="atlas-shell">
        <AtlasEmpty text={a("loading")} />
      </section>
    );
  }

  if (!requestedId && viewsQuery.error) {
    return (
      <section className="atlas-shell">
        <AtlasError error={viewsQuery.error} retry={() => void viewsQuery.refetch()} />
        <Button variant="secondary" onClick={onExit}>
          {a("back")}
        </Button>
      </section>
    );
  }

  const editorDrawer =
    draft && canManage ? (
      <AtlasEditorDrawer
        workspaceId={workspaceId}
        isNew={draft.mode === "create" || !activeBoard}
        name={draft.name}
        onNameChange={(name) => setDraft((prev) => (prev ? { ...prev, name } : prev))}
        config={draft.config}
        onConfigChange={(config) => setDraft((prev) => (prev ? { ...prev, config } : prev))}
        devices={rows}
        inspectorDevice={inspectorDevice}
        motionEnabled={motion.enabled}
        busy={busy}
        error={saveError}
        onSave={() => void saveDraft(false)}
        onSaveAs={activeBoard ? () => void saveDraft(true) : undefined}
        onDelete={
          activeBoard
            ? () => {
                setDeleting(activeBoard);
                setDeleteError("");
              }
            : undefined
        }
        onClose={() => {
          setDraft(null);
          setSaveError("");
        }}
      />
    ) : null;

  const deleteDialog = (
    <Dialog
      open={Boolean(deleting)}
      onOpenChange={(open) => !open && !busy && setDeleting(undefined)}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{a("confirmDelete")}</DialogTitle>
          <DialogDescription>{a("deleteHint")}</DialogDescription>
        </DialogHeader>
        {deleteError && <p role="alert">{deleteError}</p>}
        <DialogFooter>
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => setDeleting(undefined)}
          >
            {a("cancel")}
          </Button>
          <Button disabled={busy} onClick={() => void confirmDelete()}>
            {a("delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  const screenProps: AtlasScreenProps = {
    title: liveTitle,
    sceneId,
    editing: Boolean(draft),
    isDraftNew: draft?.mode === "create" || (!activeBoard && Boolean(draft)),
    workspaceId,
    boardId: activeBoard?.id ?? "preset",
    config: liveConfig,
    devices: scoped,
    productFiltered: Boolean(productFilter),
    productSelector: <MapProductSelect themeClassName={`atlas-filter atlas-filter-${sceneId}`} admin={adminAtlas} devices={stations} value={productFilter} onChange={value => {
      setProductFilter(value);
      setSelection(null);
      setNodeKey(null);
    }} />,
    selectedDevice: inspectorDevice,
    selectedNodeKey: activeNodeKey,
    kind,
    onKindChange: (nextKind) => {
      setKindOverride(nextKind);
      setSelection(null);
      setNodeKey(null);
    },
    onSelect,
    onSelectNode,
    onLivePinCodes: draft && canManage ? handleLiveMetricPinCodes : undefined,
    canManage,
    editDeviceAction: adminAtlas && inspectorDevice ? (
      <Button size="sm" variant="secondary" onClick={() => navigate(`/admin/devices/${inspectorDevice.device_id}`)}>{a("editDevice")}</Button>
    ) : undefined,
    onEdit: openEditDrawer,
    onBack: onExit,
    backLabel: a("back"),
    motion,
    presenting: present,
    onFullscreen: () => void toggleFullscreen(),
    viewSwitcher: (subtitle, revealed) => (
      <AtlasViewSwitcher
        title={liveTitle}
        subtitle={subtitle}
        activeViewId={activeBoard?.id}
        isDraftNew={draft?.mode === "create"}
        editing={Boolean(draft)}
        sceneId={sceneId}
        views={savedViews}
        canManage={canManage}
        showDigitalPlot={platformEdition.showDigitalPlot}
        onSelectView={(targetId) => {
          setDraft(null);
          navigate(`${atlasPath}/${targetId}`);
        }}
        onStartFromTemplate={startFromTemplate}
        onDuplicateView={duplicateView}
        onDeleteView={(target) => {
          setDeleting(target);
          setDeleteError("");
        }}
        onOpenDigitalPlot={onOpenDigitalPlot}
        revealed={revealed}
      />
    ),
    settings: (
      <>
        {editorDrawer}
        {deleteDialog}
      </>
    ),
    warning: devicesQuery.error ? formatApiError(devicesQuery.error).message : undefined,
    map: (
      <MapBoundary fallback={<AtlasEmpty text={a("mapUnavailable")} />}>
        <Suspense fallback={<div role="status">{a("loading")}</div>}>
          <AtlasMap
            appearance="deep-blue"
            sceneTone={sceneId}
            workspaceId={workspaceId}
            panorama={sceneId !== "plot-monitor"}
            points={
              selectedGateway &&
              !visible.some((device) => device.device_id === selectedGateway.device_id)
                ? [...visible, selectedGateway]
                : visible
            }
            networkDevices={rows}
            selectedId={inspectorDevice?.device_id ?? ""}
            selectedNodeKey={activeNodeKey}
            onSelect={onSelect}
            onSelectNode={onSelectNode}
            motionEnabled={motion.enabled}
            reset={reset}
            onReset={() => {
              onSelect("");
              setReset((value) => value + 1);
            }}
          />
        </Suspense>
      </MapBoundary>
    ),
  };

  if (sceneId === "plot-monitor") return <PlotMonitorScreen {...screenProps} />;
  if (sceneId === "network-ops") return <NetworkOpsScreen {...screenProps} />;
  if (sceneId === "visual-patrol") return <VisualPatrolScreen {...screenProps} />;
  return <EcoScreen {...screenProps} />;
}

class MapBoundary extends Component<
  { children: ReactNode; fallback: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
