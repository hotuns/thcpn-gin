import { LoRaConnectionBadge, useLoRaGatewayStatus, gatewayStatusTime } from "./lorawan-gateway-status";
import { useEffect, useMemo, useRef, useState } from "react";
import { useIsMobile } from "../../shared/hooks/use-mobile";
import { Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle, SheetTrigger, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../shared/ui";
import "./device-mobile.css";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useNavigationSource } from "../../app/platform-navigation";
import { platformEdition } from "../../app/edition";
import { ChevronDown, ChevronRight, Clock3, Eye, FileText, ListFilter, RefreshCw, ScanLine, Settings2, X } from "lucide-react";
import { api, deviceBusinessCategories, deviceProductFilters, matchesDeviceProduct, formatApiError, type Device, type DeviceTaxonomyTerm, type ProductBusinessType, type THCPNLatestAttributesResponse } from "@thcpn/api";
import { iconifyIconUrl } from "@thcpn/device-map";
import { useAuth } from "@thcpn/auth";
import { useLocale } from "@thcpn/i18n";
import { useWorkspace, workspaceQueryKey } from "@thcpn/workspace";
import { Badge, Button, PageHeader, Panel, SearchInput, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, StateView, Table, Tabs, TabsContent, TabsList, TabsTrigger } from "../../shared/ui";
import {
  DEVICE_LIST_GC_TIME,
  DEVICE_LIST_STALE_TIME,
  DEVICE_MAP_STALE_TIME,
  DEVICE_RUNTIME_STALE_TIME,
  deviceListQueryKey,
} from "../../shared/data/device-list-cache";
import { isTopLevelDevice, deviceCategory, deviceBusinessCategory, matchesDeviceType, text, deviceModelLabel, relativeTime, overviewTime } from "./device-model";
import { DeviceVitalIndicators } from "./device-vital-indicators";
import { DeviceChildren } from "./device-children";
import { DemoDevicePicker } from "./demo-device-picker";

type Category = "all" | ProductBusinessType;



type FilterOption = { value: string; label: string };

const ALL_DEVICE_FILTER_VALUE = "__all_device_filter__";

function DeviceFilterSelect({ label, value, options, onChange, wide = false }: { label: string; value: string; options: FilterOption[]; onChange: (value: string) => void; wide?: boolean }) {
  return (
    <div className={wide ? "device-filter-select device-filter-select-wide" : "device-filter-select"}>
      <Select
        value={value || ALL_DEVICE_FILTER_VALUE}
        onValueChange={(next) => onChange(next === ALL_DEVICE_FILTER_VALUE ? "" : next)}
      >
        <SelectTrigger aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((item) => (
            <SelectItem key={item.value || ALL_DEVICE_FILTER_VALUE} value={item.value || ALL_DEVICE_FILTER_VALUE}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

type ListMemory = { keyword: string; projectId: string; siteId: string; deviceTypeId: string; productFilter: string; category: Category; expandedId: string; scrollY: number };
const emptyMemory: ListMemory = { keyword: "", projectId: "", siteId: "", deviceTypeId: "", productFilter: "", category: "all", expandedId: "", scrollY: 0 };
const memoryKey = (workspaceId?: string | null) => `device-list:${workspaceId ?? "none"}`;
function readListMemory(workspaceId?: string | null): ListMemory {
  try {
    const saved = JSON.parse(sessionStorage.getItem(memoryKey(workspaceId)) ?? "null");
    if (!saved) return emptyMemory;
    const legacyMap: Record<string, Category> = { gateway: "network", carbon_sink: "carbon" };
    const normalizedCategory = legacyMap[saved.category] ?? saved.category;
    if (!["all", "standalone", "network", "carbon", "camera"].includes(normalizedCategory)) return emptyMemory;
    return {
      ...(Object.fromEntries(Object.entries(emptyMemory).map(([key, fallback]) => [key, typeof saved[key] === typeof fallback ? saved[key] : fallback])) as ListMemory),
      category: normalizedCategory as Category,
    };
  } catch { return emptyMemory; }
}

export function DevicesPage() {
  const { currentId } = useWorkspace();
  // A workspace change must never reuse another workspace's filters or selection.
  return <DeviceList key={currentId ?? "none"} />;
}

function DeviceList() {
  const { t, formatNumber, locale } = useLocale();
  const queryClient = useQueryClient();
  const { currentId } = useWorkspace();
  const { user } = useAuth();
  const navigate = useNavigate();
  const source = useNavigationSource();
  const [listParams] = useSearchParams();
  const mobile = useIsMobile();
  const [saved] = useState(() => readListMemory(currentId));
  const [keyword, setKeyword] = useState(saved.keyword);
  const [projectId, setProjectId] = useState(saved.projectId);
  const [siteId, setSiteId] = useState(saved.siteId);
  const [deviceTypeId, setDeviceTypeId] = useState(saved.deviceTypeId);
  const [productFilter, setProductFilter] = useState(saved.productFilter);
  const [category, setCategory] = useState<Category>(saved.category);
  const [expandedId, setExpandedId] = useState(saved.expandedId);
  const scrollY = useRef(saved.scrollY);
  const restoredScroll = useRef(false);
  const persistList = () => {
    try { sessionStorage.setItem(memoryKey(currentId), JSON.stringify({ keyword, projectId, siteId, deviceTypeId, productFilter, category, expandedId, scrollY: scrollY.current })); } catch { /* Browsing remains available when storage is blocked. */ }
  };
  useEffect(persistList, [currentId, keyword, projectId, siteId, deviceTypeId, productFilter, category, expandedId]);
  const rememberScroll = () => { scrollY.current = window.scrollY; persistList(); };
  const openDevice = (id: string, tab?: string) => {
    rememberScroll();
    navigate(`/devices/${encodeURIComponent(id)}${tab ? `?tab=${tab}` : ""}`, { state: source });
  };
  const projects = useQuery({
    queryKey: workspaceQueryKey(currentId, "projects"),
    queryFn: () => api.projects.list(currentId!),
    enabled: Boolean(currentId),
  });
  const sites = useQuery({
    queryKey: workspaceQueryKey(currentId, "sites", projectId || "all"),
    queryFn: () => api.sites.list(currentId!, projectId || undefined),
    enabled: Boolean(currentId),
  });
  const query = useQuery({
    queryKey: deviceListQueryKey(currentId, projectId, siteId),
    queryFn: () =>
      api.devices.list(currentId!, {
        projectId: projectId || undefined,
        siteId: siteId || undefined,
      }),
    enabled: Boolean(currentId),
    staleTime: user?.is_demo ? 0 : DEVICE_LIST_STALE_TIME,
    gcTime: DEVICE_LIST_GC_TIME,
  });
  const mapQuery = useQuery({
    queryKey: workspaceQueryKey(currentId, "device-map", "false"),
    queryFn: () => api.devices.map(currentId!, false),
    enabled: Boolean(currentId),
    staleTime: user?.is_demo ? 0 : DEVICE_MAP_STALE_TIME,
  });
  const taxonomy = useQuery({
    queryKey: ["device-taxonomy"],
    queryFn: api.devices.taxonomy,
    staleTime: DEVICE_LIST_STALE_TIME,
    gcTime: DEVICE_LIST_GC_TIME,
  });
  const deviceTypeByDevice = useMemo(
    () =>
      new Map(
        (mapQuery.data?.items ?? []).map((item) => [
          item.device_id,
          item.environment.ecosystem,
        ]),
      ),
    [mapQuery.data?.items],
  );
  const all = query.data?.items ?? [];
  // A demo list contains direct selections only, including separately selected nodes.
  const topLevelDevices = useMemo(() => user?.is_demo ? all : all.filter(isTopLevelDevice), [all, user?.is_demo]);
  const productCatalog = useQuery({
    queryKey: ["product-catalog"],
    queryFn: api.devices.productCatalog,
    enabled: Boolean(currentId),
    staleTime: DEVICE_LIST_STALE_TIME,
  });
  const productGroups = useMemo(() => deviceProductFilters(topLevelDevices, productCatalog.data, locale), [topLevelDevices, productCatalog.data, locale]);
  const selectedSeries = productGroups.find(group => group.children && (group.value === productFilter || group.children.some(model => model.value === productFilter)));
  const modelOptions = selectedSeries?.children ?? productGroups.flatMap(group => group.children ?? [group]);
  const selectedModel = modelOptions.find(model => model.value === productFilter);
  const unsetProduct = productFilter === "unset";
  const runtimeDeviceIDs = useMemo(
    () =>
      topLevelDevices
        .filter((device) => device.source_family === "thcpn" && !["camera", "carbon_sink"].includes(deviceCategory(device)))
        .map((device) => device.id),
    [topLevelDevices],
  );
  const runtime = useQuery({
    queryKey: workspaceQueryKey(
      currentId,
      "device-runtime",
      runtimeDeviceIDs.join(","),
    ),
    queryFn: () => api.devices.runtime(runtimeDeviceIDs),
    enabled: Boolean(currentId && runtimeDeviceIDs.length),
    retry: false,
    staleTime: DEVICE_RUNTIME_STALE_TIME,
  });
  const runtimeByDevice = useMemo(
    () =>
      new Map(
        (runtime.data?.items ?? []).map((item) => [item.device_id, item]),
      ),
    [runtime.data?.items],
  );
  const counts = useMemo(
    () =>
      topLevelDevices.reduce<Record<Category, number>>(
        (result, item) => {
          result.all++;
          result[deviceBusinessCategory(item)]++;
          return result;
        },
        { all: 0, standalone: 0, network: 0, carbon: 0, camera: 0 },
      ),
    [topLevelDevices],
  );
  const rows = useMemo(
    () =>
      topLevelDevices.filter(
        (item) =>
          (category === "all" || deviceBusinessCategory(item) === category) &&
          matchesDeviceProduct(item, productFilter) &&
          matchesDeviceType(deviceTypeId, deviceTypeByDevice.get(item.id)) &&
          `${item.name} ${item.asset_no ?? ""} ${item.id} ${(item.tags??[]).join(" ")}`
            .toLowerCase()
            .includes(keyword.toLowerCase()),
      ),
    [topLevelDevices, category, deviceTypeByDevice, deviceTypeId, productFilter, keyword],
  );
  useEffect(() => {
    if (!query.data || restoredScroll.current) return;
    restoredScroll.current = true;
    if (scrollY.current > 0) {
      const frame = requestAnimationFrame(() => window.scrollTo({ top: scrollY.current }));
      return () => cancelAnimationFrame(frame);
    }
  }, [query.data]);
  if (!currentId)
    return (
      <Panel data-onboarding="device-list">
        <StateView
          type="empty"
          title="请选择组织"
          description="请先选择组织，再查看设备列表。"
        />
      </Panel>
    );
  const siteName = (id?: string) =>
    text(
      sites.data?.items.find((item) => item.id === id)?.name,
      id ? id.slice(0, 8) : "未设置",
    );
  const projectName = (id?: string) =>
    text(
      projects.data?.items.find((item) => item.id === id)?.name,
      id ? id.slice(0, 8) : "未分配项目",
    );
  const activeFilters = [projectId, siteId, deviceTypeId, productFilter].filter(Boolean).length;
  const resetFilters = () => {
    setProjectId("");
    setSiteId("");
    setDeviceTypeId("");
    setProductFilter("");
  };
  const refreshDevices = () => {
    void query.refetch();
    void queryClient.invalidateQueries({
      predicate: ({ queryKey }) => ["lorawan-info", "lorawan-connection", "lorawan-activity"].some((key) => queryKey.includes(key)),
    });
    void mapQuery.refetch();
    if (runtimeDeviceIDs.length) void runtime.refetch();
  };
  const filterControls = (
    <div className="device-filter-scope-row">
      <DeviceFilterSelect
        label={t("platform:deviceList.filterProject")}
        value={projectId}
        options={[
          { value: "", label: t("platform:deviceList.allProjects") },
          ...(projects.data?.items ?? []).map((item) => ({ value: text(item.id), label: text(item.name) })),
        ]}
        onChange={(value) => {
          setProjectId(value);
          setSiteId("");
        }}
      />
      <DeviceFilterSelect
        label={t("platform:deviceList.filterSite")}
        value={siteId}
        options={[
          { value: "", label: t("platform:deviceList.allSites") },
          ...(sites.data?.items ?? []).map((item) => ({ value: text(item.id), label: text(item.name) })),
        ]}
        onChange={setSiteId}
      />
      <DeviceFilterSelect
        label={t("platform:deviceList.filterEcosystem")}
        value={deviceTypeId}
        options={[
          { value: "", label: t("platform:deviceList.allEcosystems") },
          ...(taxonomy.data?.items ?? [])
            .filter((item) => item.kind === "ecosystem")
            .map((item) => ({ value: item.id, label: item.name_zh })),
        ]}
        onChange={setDeviceTypeId}
      />
      <DeviceFilterSelect wide label={t("platform:deviceList.allProductSeries")} value={selectedSeries?.value ?? ""}
        options={[{ value: "", label: t("platform:deviceList.allProductSeries") }, ...productGroups.filter(group => group.children)]}
        onChange={setProductFilter} />
      <DeviceFilterSelect wide label={t("platform:deviceList.allProductModels")} value={unsetProduct ? "unset" : selectedModel?.value ?? ""}
        options={[{ value: "", label: t("platform:deviceList.allProductModels") },
          ...(!selectedSeries ? [{ value: "unset", label: t("platform:deviceList.unassignedModel") }] : []), ...modelOptions]}
        onChange={value => setProductFilter(value || selectedSeries?.value || "")} />
      {activeFilters > 0 && (
        <Button variant="ghost" className="device-filter-reset" onClick={resetFilters}>
          <X size={14} aria-hidden="true" />{t("platform:deviceList.reset")}
        </Button>
      )}
    </div>
  );
  const deviceRows = rows.map((device, index) => (
    <DeviceRows
      key={device.id}
      device={device}
      sequence={index + 1}
      mobile={mobile}
      deviceType={deviceTypeByDevice.get(device.id)}
      workspaceId={currentId}
      runtime={runtimeByDevice.get(device.id)}
      runtimeLoading={runtime.isLoading}
      tags={device.tags ?? []}
      expanded={expandedId === device.id}
      projectName={device.source_project_name || projectName(device.project_id)}
      siteName={device.source_site_name || device.source_workspace_name || siteName(device.site_id)}
      onExpand={() => setExpandedId(expandedId === device.id ? "" : device.id)}
      onOpen={(id = device.id, tab) => openDevice(id, tab)}
    />
  ));

  return (
    <>
      <PageHeader
        title={t("platform:navigation.devices")}
        actions={<>
          <Button variant="secondary" onClick={refreshDevices} disabled={query.isFetching}>
            <RefreshCw size={15} aria-hidden="true" />{t("platform:deviceList.refresh")}
          </Button>
          {user?.is_demo && currentId && <DemoDevicePicker workspaceId={currentId}/>}
          {platformEdition.showDeviceClaim && !user?.is_demo && <Button data-onboarding="claim-entry" onClick={() => navigate("/claim", { state: source })}>
            <ScanLine size={16} aria-hidden="true" />{t("platform:deviceList.add")}
          </Button>}
        </>}
      />
      <Panel className="device-inventory" data-onboarding="device-list" onClickCapture={(event) => {
        if ((event.target as HTMLElement).closest('a[href^="/devices/"]')) rememberScroll();
      }}>
        {listParams.get("notice") && <div className="command-note device-feedback">{listParams.get("notice")}</div>}
        <Tabs value={category} onValueChange={(value) => setCategory(value as Category)}>
          <TabsList variant="underline" className="device-categories" aria-label={t("platform:deviceList.categories")}>
            {deviceBusinessCategories.map((id) => (
              <TabsTrigger key={id} value={id}>
                <span>{t(`platform:deviceList.category.${id}`)}</span>
                <span className="ui-count-badge">{formatNumber(counts[id])}</span>
              </TabsTrigger>
            ))}
          </TabsList>
          <div className="device-filter-bar" data-onboarding="device-filters">
            <div className="device-filter-controls">
              <SearchInput
                className="device-filter-search"
                aria-label={t("platform:deviceList.search")}
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                placeholder={t("platform:deviceList.searchPlaceholder")}
              />
              {mobile ? <Sheet>
                <SheetTrigger asChild>
                  <Button variant="secondary" className="device-show-filters">
                    <ListFilter size={17} aria-hidden="true" />{t("platform:deviceList.filters")}
                    {activeFilters > 0 && <span className="ui-count-badge">{activeFilters}</span>}
                  </Button>
                </SheetTrigger>
                <SheetContent side="bottom" className="device-filter-sheet">
                  <SheetHeader><SheetTitle>{t("platform:deviceList.filterTitle")}</SheetTitle></SheetHeader>
                  {filterControls}
                  <SheetClose asChild><Button>{t("platform:deviceList.apply")}</Button></SheetClose>
                </SheetContent>
              </Sheet> : filterControls}
            </div>
            {mobile && activeFilters > 0 && <div className="device-active-filters">
              <span>{[projectId && projectName(projectId), siteId && siteName(siteId), taxonomy.data?.items.find((item) => item.id === deviceTypeId)?.name_zh, unsetProduct ? t("platform:deviceList.unassignedModel") : selectedModel?.label ?? selectedSeries?.label].filter(Boolean).join(" · ")}</span>
              <Button variant="ghost" onClick={resetFilters}>{t("platform:deviceList.reset")}</Button>
            </div>}
          </div>
          <TabsContent value={category} className="device-category-content">
            {query.isLoading ? (
              <StateView
                type="loading"
                title="正在加载设备"
                description="正在读取当前组织设备资产。"
              />
            ) : query.error && !query.data ? (
              <StateView
                type="error"
                title="设备加载失败"
                description={formatApiError(query.error).message}
                requestId={formatApiError(query.error).requestId}
              />
            ) : rows.length ? (mobile ? <div className="device-mobile-list">{deviceRows}</div> :
              <div className="table-wrap device-table-wrap">
                <Table className="data-table device-table">
                  <colgroup>
                    <col className="device-table-sequence" />
                    <col className="device-table-name" />
                    <col className="device-table-model" />
                    <col className="device-table-vitals" />
                    <col className="device-table-report" />
                    <col className="device-table-assignment" />
                    <col className="device-table-actions" />
                  </colgroup>
                  <thead>
                    <tr>
                      <th scope="col">序号</th>
                      <th scope="col">设备</th>
                      <th scope="col">产品型号</th>
                      <th scope="col">电量 / 信号</th>
                      <th scope="col">连接 / 最近活动</th>
                      <th scope="col">项目 / 站点</th>
                      <th scope="col">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {deviceRows}
                  </tbody>
                </Table>
              </div>
            ) : (
              <StateView
                type="empty"
                title="没有匹配的设备"
                description={
                  keyword || category !== "all" || projectId || siteId || deviceTypeId || productFilter
                    ? "请调整搜索或筛选条件。"
                    : "当前组织尚未分配系统设备。"
                }
              />
            )}
          </TabsContent>
        </Tabs>
      </Panel>
    </>
  );
}

function DeviceRows({
  device,
  sequence,
  mobile,
  deviceType,
  workspaceId,
  runtime,
  runtimeLoading,
  tags,
  expanded,
  projectName,
  siteName,
  onExpand,
  onOpen,
}: {
  device: Device;
  sequence: number;
  mobile: boolean;
  deviceType?: DeviceTaxonomyTerm;
  workspaceId: string;
  runtime?: THCPNLatestAttributesResponse;
  runtimeLoading: boolean;
  tags: string[];
  expanded: boolean;
  projectName: string;
  siteName: string;
  onExpand: () => void;
  onOpen: (id?: string, tab?: string) => void;
}) {
  const { t, formatDateTime } = useLocale();
  const { user } = useAuth();
  const gateway = deviceCategory(device) === "gateway";
  const camera = deviceCategory(device) === "camera";
  const lora = device.source_family === "lorawan_v2";
  const gatewayStatus = useLoRaGatewayStatus(device.id,workspaceId,lora&&gateway);
  const gatewayInfo = useQuery({
    queryKey: workspaceQueryKey(workspaceId, "device", device.id, "lorawan-info"),
    queryFn: () => api.devices.lorawanInfo(device.id),
    enabled: lora && gateway,
    staleTime:Infinity,refetchOnWindowFocus:false,
    retry:false,
  });
  if (mobile) return <article className="device-mobile-card">
    <div className="device-mobile-card-heading"><span className="device-mobile-sequence" aria-label={`序号 ${sequence}`}>{sequence}</span><button className="device-name-link" onClick={() => onOpen()}>{device.name}</button><Badge>{deviceModelLabel(device)}</Badge></div>
    <div className="device-mobile-meta">{device.asset_no || "—"}{deviceType ? ` · ${deviceType.name_zh}` : ""}</div>
    <div className="device-mobile-meta"><span>产品型号</span> · {device.product_name || "—"}</div>
    <div className="device-mobile-meta">{siteName} · {projectName}</div>
    <div className="device-mobile-status">{lora && gateway ? <><LoRaConnectionBadge connection={gatewayStatus.connection}/><span>{gatewayStatus.activity.error ? t("mobile.activityFailed") : gatewayStatus.activity.data?.last_received_at ? t("mobile.lastReceived", { time: formatDateTime(gatewayStatus.activity.data.last_received_at) }) : t("mobile.noReception")}</span></> : <span>{camera ? "视频设备" : runtime?.source_device.updated_at ? t("mobile.lastReported", { time: formatDateTime(runtime.source_device.updated_at) }) : t("mobile.noReport")}</span>}</div>
    {!camera && <DeviceVitalIndicators attributes={runtime?.attributes} batteryValue={lora ? gatewayInfo.data?.battery ?? null : undefined} signalValue={lora ? gatewayInfo.data?.cell ?? null : undefined} loading={lora ? gatewayInfo.isLoading : runtimeLoading} csq={deviceCategory(device) === "standalone"} signalCsq={lora || deviceCategory(device) === "standalone"} lithiumVoltage={lora || (device.source_family === "thcpn" && gateway)}/>}
    {tags.length > 0 && <div className="device-row-tags">{tags.map(tag => <span key={tag}>{tag}</span>)}</div>}
    <div className="device-mobile-card-actions"><Button data-onboarding={camera ? undefined : "device-data-entry"} data-onboarding-route={camera ? undefined : `/devices/${encodeURIComponent(device.id)}?tab=data`} onClick={() => onOpen(undefined, camera ? "video" : "data")}><Eye size={16}/>{camera ? "查看视频" : "查看数据"}</Button>
      {gateway && <Button variant="secondary" aria-expanded={expanded} onClick={onExpand}>{expanded ? <ChevronDown size={16}/> : <ChevronRight size={16}/>}{expanded ? "收起子节点" : "展开子节点"} · {device.child_count}</Button>}
      <DropdownMenu><DropdownMenuTrigger asChild><Button variant="secondary" aria-label={`${device.name} 更多操作`}>更多</Button></DropdownMenuTrigger><DropdownMenuContent><DropdownMenuItem onSelect={() => onOpen(undefined, "profile")}>查看设备资料</DropdownMenuItem>{!camera && !user?.is_demo && <DropdownMenuItem onSelect={() => onOpen(undefined, "config")}>查看设备配置</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu>
    </div>
    {expanded && <DeviceChildren workspaceId={workspaceId} deviceId={device.id} lora={lora} onData={(id) => onOpen(id, "data")}/>}
  </article>;
  return (
    <>
      <tr className={expanded ? "selected-row" : ""}>
        <td className="device-sequence-cell">{sequence}</td>
        <td>
          <div className="device-name-cell">
            {gateway ? (
              <button
                aria-label={expanded ? "收起子节点" : "展开子节点"}
                aria-expanded={expanded}
                onClick={onExpand}
              >
                {expanded ? (
                  <ChevronDown size={15} />
                ) : (
                  <ChevronRight size={15} />
                )}
              </button>
            ) : (
              <span className="device-indent" />
            )}
            <div>
              <button className="device-name-link" onClick={() => onOpen()}>
                {device.name}
              </button>
              <div className="device-identity-meta">
                <Badge>
                  {deviceModelLabel(device)}
                </Badge>
                {deviceType ? (
                  <span className="device-type-classification">
                    {iconifyIconUrl(deviceType.icon) ? (
                      <img src={iconifyIconUrl(deviceType.icon)} alt="" />
                    ) : null}
                    {deviceType.name_zh}
                  </span>
                ) : null}
                <span>{device.asset_no || "—"}</span>
                {gateway && <span>{`${device.child_count} 个节点`}</span>}
              </div>
              {tags.length ? <div className="device-row-tags">{tags.slice(0,2).map((tag)=><span key={tag}>{tag}</span>)}{tags.length>2?<span>+{tags.length-2}</span>:null}</div> : null}
            </div>
          </div>
        </td>
        <td className="device-model-cell">{device.product_name || "—"}</td>
        <td>
          {!camera?<DeviceVitalIndicators attributes={runtime?.attributes} batteryValue={lora ? gatewayInfo.data?.battery ?? null : undefined} signalValue={lora ? gatewayInfo.data?.cell ?? null : undefined} loading={lora ? gatewayInfo.isLoading : runtimeLoading} csq={deviceCategory(device) === "standalone"} signalCsq={lora || deviceCategory(device) === "standalone"} lithiumVoltage={device.source_family === "lorawan_v2" || (device.source_family === "thcpn" && ["gateway", "gateway_node"].includes(deviceCategory(device)))}/>:<span className="cell-sub">不适用</span>}
        </td>
        <td>
          {lora&&gateway?<div style={{display:"grid",gap:6}}><LoRaConnectionBadge connection={gatewayStatus.connection}/><span title={gatewayStatusTime(gatewayStatus.activity.data?.last_received_at)}>{gatewayStatus.activity.error?"活动读取失败":gatewayStatus.activity.data?.last_received_at?`接收于 ${relativeTime(gatewayStatus.activity.data.last_received_at)}`:"暂无接收"}</span></div>:!camera?<div className="device-last-report" title={overviewTime(runtime?.source_device.updated_at)}><Clock3 size={13}/><span>{runtime?.source_device.updated_at?relativeTime(runtime.source_device.updated_at):"暂无上报"}</span></div>:<span className="cell-sub">视频设备</span>}
        </td>
        <td>
          <div className="device-placement-summary">
            <strong>{siteName}</strong>
            <span>{projectName}</span>
          </div>
        </td>
        <td>
          <div className="device-actions">
            <Button size="sm" aria-label={camera ? "查看视频" : "查看数据"} title={camera ? "查看视频" : "查看数据"} data-onboarding={camera ? undefined : "device-data-entry"} data-onboarding-route={camera ? undefined : `/devices/${encodeURIComponent(device.id)}?tab=data`} onClick={() => onOpen(undefined,camera?"video":"data")}>
              <Eye size={15} aria-hidden="true" />
              {camera ? "视频" : "数据"}
            </Button>
            <Button size="icon" aria-label="查看设备资料" title="查看设备资料" variant="secondary" onClick={() => onOpen(undefined,"profile")}><FileText size={13}/></Button>
            {!camera && !user?.is_demo?<Button size="icon" aria-label="查看设备配置" title="查看设备配置" variant="secondary" onClick={() => onOpen(undefined,"config")}><Settings2 size={13}/></Button>:null}
          </div>
        </td>
      </tr>
      {expanded && (
        <tr className="children-row">
          <td colSpan={7}>
            <DeviceChildren
              workspaceId={workspaceId}
              deviceId={device.id}
              lora={lora}
              onData={onOpen}
            />
          </td>
        </tr>
      )}
    </>
  );
}
