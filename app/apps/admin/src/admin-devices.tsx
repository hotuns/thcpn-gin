import { isDerivedCapability as automatic } from "@thcpn/api";
import { channelIdentity, saveChannelDrafts, type ChannelDraft } from "./channel-config";
import { sensorMetrics } from "./thcpn-config-model";
import { checkPositionKeys, observationSummary, savePositions, type PositionDraft } from "./sensor-positions";
import { ImageChannels } from "./admin-image-channels";
import { DeviceAbilities } from "./admin-image-types";
import { AdminSIMUsage } from "./admin-sim-usage";
import { deviceProductFilters, matchesDeviceProduct } from "@thcpn/api";
import { Checkbox, TreeSelect, Flex } from "antd";
import { DownOutlined } from "@ant-design/icons";
import { useInventoryColumns } from "./device-column-settings";
import { deviceModelLabel, inspectionStates, inventoryFields, inventoryColumns } from "./device-inventory-columns";
import { collectionId, effectiveICCID, inventorySearchOptions, matchesInventoryKeyword, useReportedCards, type InventorySearchField } from "./device-inventory-search";
import { ProductModelPicker } from "./product-model-picker";
import { OperationSettings, isOperation } from "./operation-settings";
import { AdminDeviceDeletion } from "./admin-device-deletion";
import { usePlatformBaseUrl } from "./deployment-address";
import { DeviceClaimLabelPrint } from "./device-claim-label-print";
import { AdminReportedLocation } from "./admin-reported-location";
import { LoRaGatewayStatus } from "./lorawan-gateway-status";
import { confirmManualSync } from "./manual-sync-confirm";
import { LoRaWANGatewayDetailsEditor } from "./lorawan-gateway-details";
import { AdminDeviceBulkEdit } from "./admin-device-bulk-edit";
import { AdminDeviceInventoryExport } from "./admin-device-inventory-export";
import { deviceSortOptions, useAdminDeviceListState, type DeviceSort } from "./admin-device-list-state";
import { invalidateNodeNames } from "@thcpn/workspace";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { FormInstance } from "antd";
import { Typography } from "antd";
import dayjs from "dayjs";
import { AdminRuntimeCards } from "./runtime-status";
import { stationSnapshot, stationStatusKeys } from "@thcpn/api";
import { GitBranch, Settings2, Trash2 } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import {
  Alert,
  Card,
  Button,
  Descriptions,
  Drawer,
  DatePicker,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Tabs,
  Tooltip,
  getAdminModal,
} from "@thcpn/admin-ui";
import {
  api,
  deviceLifecycleLabel,
  deviceLifecycleOptions,
  deviceStatusLabel,
  deviceStatusOptions,
  deviceTopologyRoleLabel,
  describeSamplingControl,
  formatApiError,
  type JsonRecord,
} from "@thcpn/api";
import { StateView } from "@thcpn/ui";
import { AdminNodeNameEditor as NodeNameEditor } from "./node-name-editor";
import {
  configFieldsFromDetail,
  copiedDeviceConfigFields,
  parseDeviceConfig,
  type DeviceConfigFields,
} from "./device-config";
import { DeviceConfigEditor } from "./device-config-editor";
import { prepareDeviceConfigSave, type ConfigSaveReview } from "./config-save-model";
import { DeviceLogsPanel } from "./device-logs-panel";
import { LoRaWANV2LogsPanel } from "./lorawan-v2-logs-panel";
import { LoRaWANV2ConfigPanel } from "./lorawan-v2-config-panel";
import { DeviceFirmwareDialog } from "./device-firmware-dialog";
import { ConfigCopyPicker } from "./config-copy-picker";
import { AdminDeviceData } from "./admin-device-data";
import { AdminDeviceInstallation, AdminDeviceNodes } from "./admin-device-installation";
import { DeviceOperations, ReturnToStock } from "./admin-device-operations";
import { AdminDeviceCarbon } from "./admin-device-carbon";
import { AdminDeviceCamera } from "./admin-device-camera";
import { AdvancedSamplingFields, SamplingDrawerBody } from "./admin-sampling-editor";
import { StationSections } from "./device-config-sections";
import { AdminExportsPage } from "./admin-exports";
import { adminEdition } from "./edition";

type Mode =
  | "edit"
  | "assign"
  | "child"
  | "lifecycle"
  | "capabilities"
  | "attributes"
  | "config"
  | "calibration"
  | "firmware"
  | "camera"
  | "camera-edit"
  | "create-device"
  | null;
const value = (input: unknown, fallback: unknown = "—"): string =>
  input === undefined || input === null || input === ""
    ? String(fallback)
    : String(input);
const categoryOf = (item: JsonRecord) =>
  value(item.topology_role || item.device_type, "standalone");
const deviceChildrenQuery = (id: string) => ({
  queryKey: ["admin", "device", id, "children"] as const,
  queryFn: () => api.admin.deviceChildren(id),
});
const deviceCollator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });

function compareDevices(a: JsonRecord, b: JsonRecord, sort: DeviceSort) {
  const compare = (field: string) => deviceCollator.compare(value(a[field], ""), value(b[field], ""));
  const created = (item: JsonRecord) => Date.parse(value(item.created_at, "")) || 0;
  const newestFirst = created(b) - created(a);
  const direction = sort.endsWith("desc") ? -1 : 1;
  const order = sort.startsWith("created") ? -newestFirst * direction
    : sort.startsWith("updated") ? compare("updated_at") * direction
    : sort.startsWith("source") ? deviceCollator.compare(collectionId(a), collectionId(b)) * direction
    : compare(sort.startsWith("name") ? "name" : "asset_no") * direction;
  return order || newestFirst || compare("id");
}

import { matchesAdminDeviceCategory } from "./admin-device-category-model";
import { LoRaWANNodeInventory } from "./lorawan-node-inventory";

function PageHeader({title,description,actions}:{eyebrow?:string;title:string;description?:string;actions?:React.ReactNode}) {
 return <Space wrap style={{width:"100%",justifyContent:"space-between",marginBottom:20}}><div><Typography.Title level={2} style={{marginBottom:4}}>{title}</Typography.Title>{description&&<Typography.Text type="secondary">{description}</Typography.Text>}</div>{actions}</Space>;
}

export function AdminDevicesPage() {
  const [firmwareDevice, setFirmwareDevice] = useState<JsonRecord | null>(null);
  const { deviceId } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { view, setView, nodeInventoryView, setNodeInventoryView, listPath } = useAdminDeviceListState();
  const { keyword, searchField, productTermId, status, lifecycle, assignment, inspection, showMore, sort, pageSize, selectedRowKeys, expandedRowKeys } = view;
  const updateListView = (patch: Partial<typeof view>) => setView(current => ({ ...current, ...patch }));
  const [listParams, setListParams] = useSearchParams();
  const category = listParams.get("kind") || "standalone";
  const setCategory = (key: string) => setListParams({ kind: key }, { replace: true });
  const query = useQuery({
    queryKey: ["admin", "devices"],
    queryFn: api.admin.devices,
    enabled:!!deviceId||category!=="node_v2",
  });
  const summary = useQuery({
    queryKey: ["admin", "device-inspection", "summary"],
    queryFn: api.admin.inspectionSummary,
    enabled: !deviceId && category !== "node_v2",
  });
  const states = useMemo(() => new Map(summary.data?.items.map(item => [item.id, item])), [summary.data]);
  const allRows = query.data?.items ?? [];
  const detailDevice = allRows.find((item) => value(item.id, "") === deviceId);
  const detailKind = categoryOf(detailDevice ?? {});
  const isCarbonDetail = detailKind === "carbon_sink";
  const isCameraDetail = detailKind === "camera";
  const isLoRaV2Detail = value(detailDevice?.source_family, "") === "lorawan_v2";
  const returnKind = isLoRaV2Detail ? "lorawan_v2" : detailKind === "gateway_node" ? "gateway" : detailKind;
  const returnListPath = listPath ?? (detailDevice ? `/admin/devices?kind=${returnKind}` : "/admin/devices");
  const detailAttributesQuery = useQuery({
    queryKey: ["admin", "device", deviceId, "attributes"],
    queryFn: () => api.admin.deviceAttributes(deviceId!),
    enabled: Boolean(detailDevice) && !isCarbonDetail && !isLoRaV2Detail && !isCameraDetail,
  });
  const detailLifecycleQuery = useQuery({
    queryKey: ["admin", "device", deviceId, "lifecycle"],
    queryFn: () => api.admin.lifecycle(deviceId!),
    enabled: Boolean(detailDevice),
  });
  const detailConfigQuery = useQuery({
    queryKey: ["admin", "device", deviceId, "config"],
    queryFn: () => api.admin.deviceConfig(deviceId!),
    enabled: Boolean(detailDevice) && !isLoRaV2Detail && !isCameraDetail,
  });
  const detailCarbonQuery = useQuery({
    queryKey: ["admin", "device", deviceId, "carbon-overview"],
    queryFn: () => api.admin.carbonOverview(deviceId!),
    enabled: Boolean(detailDevice) && isCarbonDetail,
  });
  const [selected, setSelected] = useState<JsonRecord | null>(null);
  const [mode, setMode] = useState<Mode>(null);
  const [configPart,setConfigPart]=useState("sensors");
  const [advancedPlan,setAdvancedPlan]=useState(false);
  const editingPlan = mode==="config" && configPart==="control";
  const sourceQuery = useQuery({
    queryKey: ["admin", "sources", "device-create"],
    queryFn: api.admin.sources,
    enabled: mode === "create-device",
  });
  const [busy, setBusy] = useState(false);
  const [earliestLoading, setEarliestLoading] = useState(false);
  const [earliestFeedback, setEarliestFeedback] = useState("");
  const [feedback, setFeedback] = useState("");
  const [createdSourceDevice, setCreatedSourceDevice] = useState<JsonRecord | null>(null);
  const [detail, setDetail] = useState<unknown>(null);
  const [configConflict, setConfigConflict] = useState(false);
  const [configResult, setConfigResult] = useState<{
    deviceName: string;
    response: JsonRecord;
  } | null>(null);
  const [form] = Form.useForm<Record<string, any>>();
  const topLevelRows = useMemo(
    () => allRows.filter((item) => categoryOf(item) !== "gateway_node"),
    [allRows],
  );
  const productCatalog = useQuery({
    queryKey: ["admin", "product-catalog"],
    queryFn: api.admin.productCatalog,
    enabled: !deviceId && category !== "node_v2",
  });
  const productOptions = useMemo(() => deviceProductFilters(topLevelRows, productCatalog.data), [topLevelRows, productCatalog.data]);
  const columns = useInventoryColumns(category, inventoryFields(category, states, summary.isError ? "读取失败" : summary.isPending ? "加载中" : "未纳入"));
  const candidates = useMemo(() => topLevelRows.filter(item =>
    matchesAdminDeviceCategory(item, category, categoryOf(item)) &&
    matchesDeviceProduct(item, productTermId) &&
    (!status || item.status === status) && (!lifecycle || item.lifecycle_status === lifecycle) &&
    (!assignment || (assignment === "assigned") === Boolean(item.workspace_id)) &&
    (!inspection || (summary.isSuccess && (states.get(String(item.id))?.state ?? "excluded") === inspection))
  ).sort((a, b) => compareDevices(a, b, sort)),
  [topLevelRows, category, productTermId, status, lifecycle, assignment, inspection, states, summary.isSuccess, sort]);
  const needle = keyword.trim().toLowerCase();
  const searchCards = category === "lorawan_v2" && (searchField === "iccid" || searchField === "all") &&
    /^[0-9a-f]{1,20}$/.test(needle.replace(/[\s-]/g, ""));
  const matches = useMemo(() => searchCards ? candidates : candidates.filter(row => matchesInventoryKeyword(row, needle, searchField)),
    [searchCards, candidates, needle, searchField]);
  const currentPage = Math.min(view.category === category ? view.page : 1, Math.max(1, Math.ceil(matches.length / pageSize)));
  const cardRows = deviceId || category !== "lorawan_v2" ? [] : searchCards ? candidates
    : columns.keys.includes("iccid") ? matches.slice((currentPage - 1) * pageSize, currentPage * pageSize) : [];
  const reported = useReportedCards(cardRows.map(row => String(row.id)));
  const rows = useMemo(() => {
    const items = reported.cards?.size ? matches.map(row => {
      const card = reported.cards?.get(String(row.id));
      return card ? { ...row, iccid: effectiveICCID(row, card) } : row;
    }) : matches;
    return searchCards ? items.filter(row => matchesInventoryKeyword(row, needle, searchField)) : items;
  }, [matches, reported.cards, searchCards, needle, searchField]);
  const locating = (searchCards && reported.loading) || (!!inspection && summary.isPending);
  const id = value(selected?.id, "");

  const page = Math.min(view.category === category ? view.page : 1, Math.max(1, Math.ceil(rows.length / pageSize)));
  useEffect(() => {
    if (!deviceId && !locating && category !== "node_v2" && view.category === category && query.isSuccess && page !== view.page) {
      setView(current => ({ ...current, page }));
    }
  }, [category, deviceId, locating, page, query.isSuccess, setView, view.category, view.page]);

  const selectedRows = useMemo(() => {
    const keys = new Set(selectedRowKeys.map(String));
    return topLevelRows.filter((item) => keys.has(value(item.id, "")));
  }, [selectedRowKeys, topLevelRows]);
  const selectedInventoryRows = selectedRows.filter(item => matchesAdminDeviceCategory(item, category, categoryOf(item)));
  const inventoryRows = selectedInventoryRows.length ? selectedInventoryRows : rows;

  const open = (next: Exclude<Mode, null>, record: JsonRecord) => {
    if (next === "firmware") { setFirmwareDevice(record); return; }
    setSelected(record);
    setAdvancedPlan(false);
    setMode(next);
    setDetail(null);
    setFeedback("");
    if (next === "edit")
      form.setFieldsValue({
        iccid: record.iccid ?? "",
        hardware_sn: record.hardware_sn ?? "",
        product_model_id: record.product_model_id,
        name: record.name,
        status: record.status,
        device_type: record.device_type,
      });
    if (next === "assign")
      form.setFieldsValue({
        target_workspace_id: record.workspace_id,
        project_id: record.project_id,
        site_id: record.site_id,
      });
    if (next === "calibration")
      form.setFieldsValue({ calibration_type: "zero_point", parameters: "{}" });
    if (next === "child") {
      form.setFieldsValue({ child_device_id: "" });
      void loadDetail("children", record);
    }
    if (next === "lifecycle") {
      form.setFieldsValue({
        lifecycle_status: undefined,
        occurred_at: dayjs(),
        note: "",
      });
      setEarliestFeedback("");
      void loadDetail("lifecycle", record);
    }
    if (next === "capabilities")
      form.setFieldsValue({
        operation_overrides: record.operation_overrides ?? {},
        capabilities: Array.isArray(record.capabilities)
          ? record.capabilities.filter(v => !automatic(v) && !isOperation(v)) : [],
      });
    if (next === "attributes") void loadDetail("attributes", record);
    if (next === "config") {
      form.setFieldsValue({
        data_json: "[]",
        image_json: "[]",
        control_json: "{}",
        expected_config_id: 0,
      });
      setConfigConflict(false);
      void loadDetail("config", record);
    }
    if (next === "camera")
      form.setFieldsValue({
        name: record.name,
        device_serial: "",
        channel_no: 1,
        default_quality: "standard",
        is_encrypted: false,
        validate_code_secret_ref: "",
        target_workspace_id: record.workspace_id,
        project_id: record.project_id,
        site_id: record.site_id,
      });
    if (next === "camera-edit") {
      form.setFieldsValue({});
      void api.admin
        .camera(value(record.id, ""))
        .then((camera) => {
          const binding = camera.binding as JsonRecord;
          form.setFieldsValue({
            device_serial: binding?.device_serial,
            channel_no: binding?.channel_no,
            default_quality: binding?.default_quality,
            is_encrypted: binding?.is_encrypted,
            validate_code_secret_ref: binding?.validate_code_secret_ref,
            status: binding?.status,
          });
        })
        .catch(showError);
    }
  };
  const getEarliestDeviceData = async () => {
    if (!selected) return;
    setEarliestLoading(true);
    setEarliestFeedback("");
    try {
      const result = await api.admin.deviceEarliestTelemetry(value(selected.id, ""));
      if (!result.found || !result.timestamp) {
        setEarliestFeedback("没有找到该设备的历史数据。");
        return;
      }
      const timestamp = dayjs(result.timestamp);
      form.setFieldValue("occurred_at", timestamp);
      const timeText = new Intl.DateTimeFormat("zh-CN", {
        dateStyle: "medium",
        timeStyle: "medium",
        timeZone: "Asia/Shanghai",
      }).format(timestamp.toDate());
      const stream = result.data_stream_name || result.data_stream_code || "设备数据";
      const valueText = result.value === undefined ? "" : ` · ${result.value}${result.unit ? ` ${result.unit}` : ""}`;
      setEarliestFeedback(`已找到最早数据：${stream}${valueText} · ${timeText}（北京时间）`);
    } catch (error) {
      setEarliestFeedback(formatApiError(error).message);
    } finally {
      setEarliestLoading(false);
    }
  };
  const openDeviceCreate = () => {
    setSelected(null);
    setDetail(null);
    setFeedback("");
    setCreatedSourceDevice(null);
    setMode("create-device");
    form.resetFields();
  };
  const close = () => {
    setMode(null);
    setDetail(null);
    setCreatedSourceDevice(null);
    form.resetFields();
  };
  const loadDetail = async (
    kind: "children" | "lifecycle" | "capabilities" | "config" | "attributes",
    record = selected,
  ) => {
    if (!record) return;
    setSelected(record);
    setBusy(true);
    setFeedback("");
    try {
      const deviceId = value(record.id, "");
      const response =
        kind === "children"
          ? await queryClient.fetchQuery({ ...deviceChildrenQuery(deviceId), staleTime: 0 })
          : kind === "lifecycle"
            ? await api.admin.lifecycle(deviceId)
            : kind === "capabilities"
              ? await api.admin.capabilities(deviceId)
              : kind === "config"
                ? await api.admin.deviceConfig(deviceId)
                : await api.admin.deviceAttributes(deviceId);
      setDetail(response);
      if (kind === "config") {
        const configuration = configFieldsFromDetail(response);
        form.setFieldsValue({ ...configuration, platform_images: [], platform_observations: [], platform_positions: [], original_data: configuration.data_json, original_image: configuration.image_json });
      }
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  };
  const showError = (error: unknown) => {
    const item = formatApiError(error);
    setFeedback(
      `${item.message}${item.requestId ? ` · request id ${item.requestId}` : ""}`,
    );
  };
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setFeedback("");
    try {
      const retry = mode === "create-device" && createdSourceDevice?.source_kind === "lorawan_v2"
        ? createdSourceDevice.submittedFields as JsonRecord
        : undefined;
      const fields = retry ?? await form.validateFields();
      if (!selected && mode !== "camera" && mode !== "create-device") throw new Error("请先选择设备");
      if (mode === "edit") {
        await api.admin.updateDevice(id, { ...fields, status: fields.status === selected?.status ? undefined : fields.status, product_model_id: fields.product_model_id ?? null });
        await queryClient.invalidateQueries({queryKey:["admin","device",id]});
      }
      if (mode === "assign") await api.admin.assignDevice(id, fields);
      if (mode === "calibration")
        await api.admin.calibrateDevice(id, {
          calibration_type: fields.calibration_type,
          ...(fields.parameters?.trim() && fields.parameters.trim() !== "{}"
            ? { parameters: JSON.parse(fields.parameters) }
            : {}),
        });
      if (mode === "child") {
        await api.admin.addDeviceChild(id, fields);
        void queryClient.invalidateQueries({ queryKey: deviceChildrenQuery(id).queryKey });
      }
      if (mode === "lifecycle") {
        const occurredAt = fields.occurred_at?.toISOString?.();
        await api.admin.updateLifecycle(id, {
          lifecycle_status: fields.lifecycle_status,
          note: fields.note,
          ...(occurredAt ? { occurred_at: occurredAt } : {}),
        });
      }
      if (mode === "capabilities")
        await api.admin.updateCapabilities(id, {
          operation_overrides: fields.operation_overrides ?? {},
          capabilities: [...(Array.isArray(selected?.capabilities)?selected.capabilities.filter(automatic):[]),...(fields.capabilities ?? [])],
        });
      if (mode === "config") {
        const thcpn = selected?.source_family === "thcpn";
        // Advanced JSON fields may never have mounted while editing visually.
        const draft: DeviceConfigFields = form.getFieldsValue(true);
        // Visual editors can reserialize other sections. Keep the loaded values for those.
        const config = configPart === "full" ? draft : configFieldsFromDetail(detail as JsonRecord);
        if (configPart !== "full") {
          const key = configPart === "images" ? "image_json" : configPart === "control" ? "control_json" : "data_json";
          config[key] = draft[key];
          config.expected_config_id = draft.expected_config_id;
        }
        const drafts: ChannelDraft[] = thcpn ? form.getFieldValue("platform_images") ?? [] : [];
        const positions: PositionDraft[] = thcpn ? form.getFieldValue("platform_positions") ?? [] : [];
        const observations: JsonRecord[] = thcpn ? form.getFieldValue("platform_observations") ?? [] : [];
        const native = thcpn ? parseDeviceConfig(config) : undefined;
        const unchanged = native && JSON.stringify(native) === JSON.stringify(parseDeviceConfig(configFieldsFromDetail(detail as JsonRecord)));
        const platformOnly = !!unchanged && (drafts.length > 0 || positions.length > 0);
        const review: ConfigSaveReview = platformOnly && native
          ? {payload: native, changes: [], warnings: [], destructive: false}
          : prepareDeviceConfigSave(String(selected?.source_family ?? ""), config, (detail ?? {}) as JsonRecord);
        if (positions.length) {
          checkPositionKeys(positions, (review.payload.data_json as JsonRecord[]).flatMap(sensorMetrics).map(m => String(m.key)));
          review.changes.push(observationSummary(positions) + "，仅平台生效");
        }
        if (observations.length && !platformOnly) {
          review.payload.observations = observations;
          if (observations.some(x => x.standard_code)) review.changes.push("登记新指标的标准关联，仅平台生效");
        }
        const images=review.payload.image_json as JsonRecord[];
        if(drafts.some(d=>!images.some(i=>{const x=channelIdentity(i);return x.code===d.code&&x.name===d.name}))){
          form.setFieldValue("platform_images",drafts.filter(d=>images.some(i=>{const x=channelIdentity(i);return x.code===d.code&&x.name===d.name})));
          throw new Error("通道已删除或改名，已移除不再匹配的分类草稿，请核对后保存");
        }
        if(drafts.length) review.changes.push(`登记 ${drafts.length} 个通道的影像类型，仅平台生效`);
        const confirmed = await confirmConfigSave(review, platformOnly || review.payload.platform_only === true);
        if (!confirmed) { setBusy(false); return; }
        const response:JsonRecord = platformOnly ? {device_id:id,write_state:{source:"unchanged"}} : await api.admin.updateDeviceConfig(id, review.payload);
        const synced=(response.write_state as JsonRecord|undefined)?.platform!=="failed";
        let positionResult = "";
        // Defaults for new keys go through the source write's recovery path. Existing rows require revision checks.
        const updates = platformOnly ? positions : positions.filter(d => d.base);
        if (updates.length) {
          if (!synced) positionResult = "平台同步失败，原指标的观测资料未修改。恢复同步后请重新设置。";
          else try {
            await savePositions(id, updates);
          } catch (error) {
            const reason = formatApiError(error).message;
            if (platformOnly) throw new Error("观测资料未保存。" + reason);
            positionResult = (review.payload.platform_only ? "平台资料已保存，原指标的观测资料未修改。" : "设备配置已保存，原指标的观测资料未修改。") + reason;
          }
        }
        let imageResult="";
        if(drafts.length){
          if(!synced) imageResult="同步失败，未登记影像类型，请恢复同步后在图片通道中设置";
          else try{
            await saveChannelDrafts(id,drafts);
          }catch(error){
            if(platformOnly && !updates.length) throw error;
            imageResult=(platformOnly ? "观测资料已保存，影像类型未保存。" : review.payload.platform_only ? "平台资料已保存，影像类型未保存。" : "设备配置已保存，影像类型未保存。")+(error instanceof Error?error.message:"请在图片通道中重新设置");
          }
        }
        setConfigResult({deviceName:value(selected?.name,id), response:{...response,imageResult,positionResult}});
        await Promise.all([queryClient.invalidateQueries({queryKey:["admin","stream-observations"]}),queryClient.invalidateQueries({queryKey:["admin","image-channels"]}),queryClient.invalidateQueries({queryKey:["admin","device",id]})]);
      }
      if (mode === "camera") await api.admin.createCamera(fields);
      if (mode === "create-device") {
        const sourceKind = String(fields.source_kind ?? "");
        const registration = {
          product_model_id: fields.product_model_id,
          hardware_sn: fields.hardware_sn,
          iccid: fields.iccid,
        };
        if (sourceKind === "camera") {
          const cameraFields: JsonRecord = {
            ...registration,
            name: fields.name,
            device_serial: fields.device_serial,
            channel_no: fields.channel_no,
            default_quality: fields.default_quality,
            is_encrypted: fields.is_encrypted,
            validate_code_secret_ref: fields.validate_code_secret_ref,
            target_workspace_id: fields.target_workspace_id,
            project_id: fields.project_id,
            site_id: fields.site_id,
          };
          const created = await api.admin.createCamera(cameraFields);
          const cameraDevice = (created.device ?? {}) as JsonRecord;
          const createdDeviceID = String(cameraDevice.id ?? "").trim();
          if (!createdDeviceID) throw new Error("视频站已创建，但未返回平台设备 ID");
          close();
          await query.refetch();
          navigate(`/admin/devices/${encodeURIComponent(createdDeviceID)}`);
          return;
        }
        const dataSourceID = String(fields.data_source_id ?? "").trim();
        if (!dataSourceID) throw new Error("请选择数据源");
        if (sourceKind === "lorawan_v2") {
          const requestKey = retry?.idempotency_key ?? form.getFieldValue("idempotency_key") ?? crypto.randomUUID();
          form.setFieldValue("idempotency_key", requestKey);
          const created = await api.admin.createLoRaWANV2Gateway(dataSourceID, {
            idempotency_key: requestKey,
            name: fields.name,
            ...registration,
          });
          const projection = (created.sync ?? {}) as JsonRecord;
          const createdDevice = (projection.device ?? {}) as JsonRecord;
          const createdDeviceID = String(createdDevice.id ?? "").trim();
          if (!createdDeviceID) throw new Error("网关已创建，但未返回平台设备 ID");
          if (created.default_config_error) {
            setCreatedSourceDevice({
              ...created,
              sn: (created.gateway as JsonRecord)?.sn,
              data_source_id: dataSourceID,
              source_kind: sourceKind,
              platform_device_id: createdDeviceID,
              sync_error: String(created.default_config_error),
              submittedFields: { ...fields, idempotency_key: requestKey },
            });
            setFeedback("网关已创建，默认配置写入失败。可重试同一网关。");
            await query.refetch();
            return;
          }
          close();
          await query.refetch();
          navigate(`/admin/devices/${encodeURIComponent(createdDeviceID)}`);
          return;
        }
        const sourceFields = { ...fields };
        delete sourceFields.data_source_id;
        const created = await api.admin.createSourceDevice(dataSourceID, sourceFields);
        if (created.sync_error) {
          setCreatedSourceDevice({ ...created, registration });
          setFeedback("源库设备已创建，平台同步失败，可重试同步");
          await query.refetch();
          return;
        }
        const createdDeviceID = String(created.platform_device_id ?? "").trim();
        if (!createdDeviceID) throw new Error("源库设备已创建，但未返回平台设备 ID");
        close();
        await query.refetch();
        navigate(`/admin/devices/${encodeURIComponent(createdDeviceID)}`);
        return;
      }
      if (mode === "camera-edit") await api.admin.updateCamera(id, fields);
      if (mode === "lifecycle" || mode === "edit" || mode === "assign") {
        void queryClient.invalidateQueries({ queryKey: ["admin", "device", id] });
        void queryClient.invalidateQueries({ queryKey: ["admin", "device-inspection"] });
      }
      const completedMode = mode;
      setFeedback("操作已完成");
      close();
      await query.refetch();
      if (completedMode === "config") await detailConfigQuery.refetch();
    } catch (error) {
      if (!(error as any)?.errorFields) {
        const formatted = formatApiError(error);
        if (mode === "config" && formatted.status === 409) {
          setConfigConflict(true);
          setFeedback(formatted.message || "设备配置或平台资料已变化，请重新加载。");
        } else showError(error);
      }
    } finally {
      setBusy(false);
    }
  };
  const retryCreatedSourceDevice = async () => {
    if (busy || !createdSourceDevice) return;
    if (createdSourceDevice.source_kind === "lorawan_v2") { await submit(); return; }
    if (!await confirmManualSync({reason:"recovery",title:"重试设备同步？",scope:"设备已在源端创建，本次只重新同步至平台，不重复创建设备。"})) return;
    const dataSourceID = String(createdSourceDevice.data_source_id ?? "").trim();
    const sourceDeviceID = Number(createdSourceDevice.source_device_id);
    const sourceKind = String(createdSourceDevice.source_kind ?? "").trim();
    if (!dataSourceID || !Number.isSafeInteger(sourceDeviceID) || sourceDeviceID <= 0 || !sourceKind) {
      setFeedback("创建结果缺少重试所需的源设备信息");
      return;
    }
    setBusy(true);
    setFeedback("");
    try {
      const response = await api.admin.retrySourceDeviceSync(dataSourceID, {
        source_kind: sourceKind,
        source_device_id: sourceDeviceID,
        ...(createdSourceDevice.registration as JsonRecord),
      });
      const result: JsonRecord = {
        ...createdSourceDevice,
        ...response,
        data_source_id: dataSourceID,
        sn: response.sn ?? createdSourceDevice.sn,
      };
      setCreatedSourceDevice(result);
      if (result.sync_error) {
        setFeedback("平台同步仍未完成，请检查失败原因后重试");
        return;
      }
      const createdDeviceID = String(result.platform_device_id ?? "").trim();
      if (!createdDeviceID) throw new Error("同步已完成，但未返回平台设备 ID");
      close();
      await query.refetch();
      navigate(`/admin/devices/${encodeURIComponent(createdDeviceID)}`);
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  };
  const unassign = async (record: JsonRecord) => {
    setBusy(true);
    setFeedback("");
    try {
      await api.admin.unassignDevice(value(record.id, ""));
      setFeedback("设备分配已解除");
      await query.refetch();
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  };
  const removeChild = async (parentId: string, childId: string) => {
    try {
      await api.admin.removeDeviceChild(parentId, childId);
      const withoutChild = (items: JsonRecord[]) =>
        items.filter(
          (item) => value(((item.device ?? item) as JsonRecord).id) !== childId,
        );
      void queryClient.invalidateQueries({ queryKey: deviceChildrenQuery(parentId).queryKey });
      setDetail((current: unknown) =>
        current &&
        typeof current === "object" &&
        Array.isArray((current as JsonRecord).items)
          ? {
              ...(current as JsonRecord),
              items: withoutChild(
                (current as JsonRecord).items as JsonRecord[],
              ),
            }
          : current,
      );
      setFeedback("拓扑关系已移除");
      await query.refetch();
    } catch (error) {
      showError(error);
    }
  };

  const managementOverlays = (
    <>
      {firmwareDevice ? <DeviceFirmwareDialog key={String(firmwareDevice.id)} deviceId={String(firmwareDevice.id)} deviceName={value(firmwareDevice.name)} assetNo={value(firmwareDevice.asset_no)} onClose={() => setFirmwareDevice(null)} /> : null}
      {configResult ? <ConfigApplyResult result={configResult} onClose={() => setConfigResult(null)} /> : null}
      <Drawer title={mode==="config"&&configPart!=="full" ? `编辑${configPart==="images"?"图片配置":configPart==="control"?"采集与上传计划":"传感器配置"} · ${selected?.name??""}` : drawerTitle(mode, selected)} open={Boolean(mode)} onClose={close} size={mode === "config" ? 1180 : 620} footer={editingPlan&&!advancedPlan?null:<Space orientation="vertical" style={{ width: "100%" }}>{feedback && <Alert role="alert" type="error" showIcon title={feedback} />}{mode === "attributes" ? <Button onClick={close}>关闭</Button> : <Space><Button onClick={close}>取消</Button><Button type="primary" danger={mode === "config"} disabled={mode==="config"&&(!detail||configConflict)} loading={busy} onClick={() => void (mode === "create-device" && createdSourceDevice?.sync_error ? retryCreatedSourceDevice() : submit())}>{mode === "create-device" && createdSourceDevice?.sync_error ? (createdSourceDevice.source_kind === "lorawan_v2" ? "重试默认配置" : "重试同步") : mode === "create-device" ? "创建设备" : "保存"}</Button></Space>}</Space>}>
        {mode === "config" && configConflict ? <Alert className="config-conflict-alert" type="warning" showIcon title="配置未保存，已保留当前草稿" description="可先复制草稿，再重新加载设备配置和平台资料。" action={<Space orientation="vertical"><Button size="small" onClick={() => void navigator.clipboard.writeText(JSON.stringify(parseDeviceConfig(form.getFieldsValue(true) as DeviceConfigFields), null, 2))}>复制草稿</Button><Button size="small" type="primary" onClick={() => { setConfigConflict(false); void loadDetail("config", selected); }}>重新加载</Button></Space>} /> : null}
        {editingPlan && !advancedPlan && Boolean(detail) && form.getFieldValue("control_json") !== configFieldsFromDetail(detail as JsonRecord).control_json && <Alert type="warning" title="高级设置有未保存的修改。保存常规计划会放弃这些修改，展开可返回高级设置。" />}
        {editingPlan ? <SamplingDrawerBody key={id} deviceId={id} carbon={selected?.source_family==="carbon"}
          advanced={advancedPlan} onToggle={setAdvancedPlan} busy={busy} onSaved={close}>
          <Form form={form} layout="vertical" disabled={busy || !detail}>
            <AdvancedSamplingFields carbon={selected?.source_family==="carbon"}/>
          </Form>
        </SamplingDrawerBody> :
        <Form form={form} layout="vertical" disabled={busy || Boolean(createdSourceDevice?.sync_error)}>{mode === "create-device" ? <DeviceCreateForm form={form} sources={sourceQuery.data?.items ?? []} sourcesLoading={sourceQuery.isLoading} /> : <DeviceForm configPart={configPart} mode={mode} form={form} devices={allRows} deviceId={id} busy={busy} onGetEarliestData={() => void getEarliestDeviceData()} earliestLoading={earliestLoading} earliestFeedback={earliestFeedback} />}</Form>}
        {mode === "create-device" && createdSourceDevice?.sync_error ? <Alert type="warning" showIcon title={createdSourceDevice.source_kind === "lorawan_v2" ? "网关已创建，默认配置写入失败" : "源库设备已创建，但平台同步失败"} description={<div>SN {value(createdSourceDevice.sn)}<br />{value(createdSourceDevice.sync_error)}</div>} /> : null}
        <StructuredDetail mode={mode} detail={detail} busy={busy} onRemove={(childId) => selected && void removeChild(value(selected.id, ""), childId)} />
        {mode === "config" && !editingPlan && detail ? <ConfigContext detail={detail as JsonRecord} /> : null}
        <div className="drawer-note"><Settings2 size={15} />{mode === "config" ? "仅设备采集协议或采集计划发生变化时才会写入数据源。" : mode === "create-device" ? "设备会先在对应数据源创建，再登记为平台设备；LoRa V2 网关会自动生成采集标识。" : "所有操作都作用于标题中显示的当前设备；完成后设备列表会自动刷新。"}</div>
      </Drawer>
    </>
  );

  const network = ["gateway","lorawan_v2","node_v2"].includes(category);
  const categoryTabs=<><Tabs activeKey={network?"network":category} onChange={key=>setCategory(key==="network"?"gateway":key)} items={[
    {key:"standalone",label:"标准站"},{key:"network",label:"组网站"},{key:"carbon_sink",label:"碳汇站"},{key:"camera",label:"视频站"},
  ]}/>{network&&<Tabs className="admin-device-categories" size="small" activeKey={category} onChange={setCategory} items={[
    {key:"gateway",label:"THCPN 组网"},{key:"lorawan_v2",label:"LoRaWAN V2 网关"},{key:"node_v2",label:"LoRaWAN V2 节点"},
  ]}/>}</>;

  if (!deviceId && category === "node_v2") return <>
    <PageHeader eyebrow="System / devices" title="设备列表" description="按设备体系分类维护资产与节点。" />
    <Card>{categoryTabs}<LoRaWANNodeInventory initialView={nodeInventoryView} onViewChange={setNodeInventoryView} /></Card>
  </>;
  if (deviceId) {
    const device = detailDevice;
    if (query.isLoading) return <StateView type="loading" title="正在加载设备详情" description="正在读取设备资料。" />;
    const returnButton = <Button onClick={() => void navigate(returnListPath, { replace: true })}>返回列表</Button>;
    if (query.error) return <StateView type="error" title="设备详情加载失败" description={formatApiError(query.error).message} requestId={formatApiError(query.error).requestId} action={returnButton} />;
    if (!device) return <StateView type="empty" title="设备不存在" description="该设备可能已被删除或尚未同步。" action={returnButton} />;
    const isCamera = categoryOf(device) === "camera";
    const refreshDetail = () => void Promise.all([query.refetch(),queryClient.invalidateQueries({predicate:query=>query.queryKey.includes("admin")&&query.queryKey.includes(deviceId)})]);
    return <><PageHeader eyebrow="System / devices / detail" title={value(device.name, "未命名设备")} description={`${value(device.asset_no)} · ${deviceModelLabel(device)}`} actions={<Space>{returnButton}<Button loading={query.isFetching} onClick={refreshDetail}>刷新</Button></Space>} />{feedback && <div className="admin-feedback section-gap">{feedback}</div>}<DeviceDetailPanel key={String(device.id)} device={device} isCamera={isCamera} isCarbon={isCarbonDetail} carbonData={detailCarbonQuery.data as unknown as JsonRecord | undefined} carbonLoading={detailCarbonQuery.isLoading} carbonError={detailCarbonQuery.error} attributes={detailAttributesQuery.data as unknown as JsonRecord | undefined} attributesLoading={detailAttributesQuery.isLoading} attributesError={detailAttributesQuery.error} lifecycleData={detailLifecycleQuery.data as JsonRecord | undefined} lifecycleLoading={detailLifecycleQuery.isLoading} lifecycleError={detailLifecycleQuery.error} configData={detailConfigQuery.data as JsonRecord | undefined} configLoading={detailConfigQuery.isLoading} configError={detailConfigQuery.error} returnListPath={returnListPath} onOpen={(next,part) => {setConfigPart(part??"sensors");open(next, device);}} onUnassign={() => void unassign(device)} />{managementOverlays}</>;
  }

  const filters = [
    { key: "lifecycle", label: "生命周期", value: lifecycle, options: deviceLifecycleOptions.map(item => ({value: item.value, label: deviceLifecycleLabel(item.value)})) },
    { key: "status", label: "平台状态", value: status, options: deviceStatusOptions.map(item => ({value: item.value, label: deviceStatusLabel(item.value)})) },
    ...(adminEdition.showWorkspaceAssignment ? [{ key: "assignment", label: "分配状态", value: assignment, options: [{value:"assigned",label:"已分配"},{value:"unassigned",label:"未分配"}] }] : []),
    { key: "inspection", label: "巡检状态", value: inspection, options: Object.entries(inspectionStates).map(([value, [label]]) => ({value,label})) },
  ];
  const activeFilters = filters.filter(filter => filter.value);
  const hasDeviceFilters = Boolean(keyword || searchField !== "all" || productTermId || activeFilters.length);
  const filterList = (patch: Partial<typeof view>) => updateListView({ ...patch, page: 1, selectedRowKeys: [], expandedRowKeys: [] });
  const resetDeviceFilters = () => filterList({ keyword: "", searchField: "all", productTermId: "", status: "", lifecycle: "", assignment: "", inspection: "" });
  const refreshList = () => void Promise.all([query.refetch(), summary.refetch(), reported.refresh()]);
  return (
    <>
      <PageHeader
        eyebrow="System / devices"
        title="设备列表"
        description="按设备体系分类维护资产与节点。"
        actions={<Space wrap>
          <Button type="primary" onClick={openDeviceCreate}>创建设备</Button>
          <AdminDeviceInventoryExport ids={inventoryRows.map(item => String(item.id))} selected={selectedInventoryRows.length > 0}
            includesGateways={category === "gateway" || category === "lorawan_v2"} includesV2Gateways={category === "lorawan_v2"}
            disabled={query.isLoading || locating || !inventoryRows.length || Boolean(query.error)} />
        </Space>}
      />
      <Card>
        {categoryTabs}
        <div className="device-inventory-search t-acc" data-open={showMore}>
          <div className="device-inventory-main-filters">
            <Space.Compact block className="device-search-field">
              <Select<InventorySearchField> aria-label="搜索字段" options={[...inventorySearchOptions]} value={searchField}
                onChange={field => filterList({searchField: field})} />
              <Input.Search aria-label="搜索设备" value={keyword} allowClear onChange={event => filterList({ keyword: event.target.value })}
                placeholder={searchField === "all" ? "名称、资产编号、ICCID、SN、采集服务 ID 等" : searchField === "iccid" ? "输入完整卡号或尾号" : "输入搜索内容"} />
            </Space.Compact>
            <TreeSelect allowClear showSearch treeNodeFilterProp="label" fieldNames={{ label: "label", value: "value", children: "children" }}
              aria-label="产品系列或型号" placeholder="全部产品系列 / 型号" loading={productCatalog.isLoading}
              value={productTermId || undefined} onChange={item => filterList({ productTermId: item ?? "" })}
              treeData={[{ value: "unset", label: "未设置产品型号" }, ...productOptions]} />
            <Space size={4}>
              <Button className="t-acc-head" aria-controls="device-extra-filters" aria-expanded={showMore} onClick={() => updateListView({showMore: !showMore})}>
                {showMore ? "收起筛选" : "更多筛选"}<span className="t-acc-chevron"><DownOutlined /></span>
              </Button>
              <Button type="text" disabled={!hasDeviceFilters} onClick={resetDeviceFilters}>重置</Button>
            </Space>
          </div>
          <div className="t-acc-panel" id="device-extra-filters" inert={!showMore}>
            <div className="t-acc-panel-inner">
              <div className="device-inventory-extra-filters">
                {filters.map(filter => <Select<string> key={filter.key} allowClear aria-label={filter.label} placeholder={filter.label}
                  value={filter.value || undefined} options={filter.options} onChange={item => filterList({[filter.key]: item ?? ""})} />)}
              </div>
            </div>
          </div>
        </div>
        <Flex wrap align="center" justify="space-between" gap={8} className="device-inventory-toolbar">
          <Space wrap size={4}>
            <Typography.Text strong>{locating ? "正在查询…" : rows.length + " 台设备"}</Typography.Text>
            {!showMore && activeFilters.map(filter => <Tag key={filter.key} closable onClose={() => filterList({[filter.key]: ""})}>
              {filter.label}：{filter.options.find(option => option.value === filter.value)?.label}
            </Tag>)}
          </Space>
          <Space wrap>
            <Select<DeviceSort> className="admin-device-sort" aria-label="排序方式" value={sort}
              onChange={item => updateListView({ sort: item, page: 1 })} options={[...deviceSortOptions]} />
            {columns.settings}
            <Button loading={query.isFetching || summary.isFetching || reported.loading} onClick={refreshList}>刷新</Button>
          </Space>
        </Flex>
        {reported.failed > 0 && <Alert type="warning" title={reported.failed + " 台网关的上报 ICCID 读取失败，已使用登记值。"}
          action={<Button size="small" loading={reported.loading} onClick={() => void reported.refresh()}>重试</Button>} />}
        {selectedRowKeys.length ? (
          <div className="admin-device-batch-toolbar">
            <strong>已选择 {selectedRowKeys.length} 台</strong>
            <Space wrap>
              <AdminDeviceBulkEdit devices={selectedRows} disabled={busy} onSaved={failedIds => { updateListView({ selectedRowKeys: failedIds }); void query.refetch(); }} />
              <Button type="text" disabled={busy} onClick={() => updateListView({ selectedRowKeys: [] })}>清空选择</Button>
            </Space>
          </div>
        ) : null}
        {feedback && <div className="admin-feedback">{feedback}</div>}
        {query.isLoading || locating ? (
          <StateView
            type="loading"
            title={locating ? "正在核对设备信息" : "正在加载设备"}
            description="正在读取设备资料。"
          />
        ) : query.error ? (
          <StateView
            type="error"
            title="设备加载失败"
            description={formatApiError(query.error).message}
            requestId={formatApiError(query.error).requestId}
          />
        ) : inspection && summary.isError ? (
          <StateView type="error" title="巡检状态读取失败" description={formatApiError(summary.error).message}
            action={<Button onClick={() => void summary.refetch()}>重新读取</Button>} />
        ) : rows.length ? (
          <Table<JsonRecord>
            size={columns.size}
            rowKey="id"
            dataSource={rows}
            rowSelection={{
              selectedRowKeys,
              preserveSelectedRowKeys: true,
              onChange: (keys) => updateListView({ selectedRowKeys: keys }),
            }}
            rowClassName={(record) =>
              record.id === selected?.id ? "admin-selected-row" : ""
            }
            columns={inventoryColumns(columns.visible)}
            expandable={{
              expandedRowKeys,
              onExpandedRowsChange: (keys) => updateListView({ expandedRowKeys: [...keys] }),
              rowExpandable: (record) => categoryOf(record) === "gateway",
              expandedRowRender: (record, _index, _indent, expanded) => record.source_family==="lorawan_v2" ? <AdminDeviceNodes compact device={record}
                onData={node=>navigate(`/admin/devices/${record.id}?${new URLSearchParams({tab:"data",node})}`)}
                onConfig={(index,kind)=>navigate(`/admin/devices/${record.id}?${new URLSearchParams({tab:"configuration",node_index:String(index),config_tab:kind??"sensor",node:`gateway:${record.id}:node:${index}`})}`)}/>: expanded ? (
                <ExpandedChildList
                  deviceId={value(record.id, "")}
                  onRemove={(childId) =>
                    void removeChild(value(record.id, ""), childId)
                  }
                />
              ) : null,
            }}
            pagination={{
              current: page,
              pageSize,
              total: rows.length,
              showSizeChanger: true,
              showQuickJumper: true,
              pageSizeOptions: [20, 50, 100],
              showTotal: (total, range) => `${range[0]}-${range[1]} / 共 ${total} 台`,
              onChange: (nextPage, nextPageSize) => updateListView({
                page: nextPageSize !== pageSize ? 1 : nextPage,
                pageSize: nextPageSize,
              }),
            }}
            scroll={{ x: columns.width + 412 }}
          />
        ) : (
          <StateView
            type="empty"
            title="没有匹配的设备"
            description={
              hasDeviceFilters || category !== "standalone"
                ? "请调整搜索或筛选条件。"
                : "请先从数据源同步设备资产。"
            }
            action={hasDeviceFilters ? <Button onClick={resetDeviceFilters}>重置筛选</Button> : undefined}
          />
        )}
      </Card>
      {managementOverlays}
    </>
  );
}

type DetailQueryProps = {
  data?: JsonRecord;
  loading: boolean;
  error: unknown;
};

function confirmConfigSave(review: ConfigSaveReview,platformOnly=false) {
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (value: boolean) => { if (!settled) { settled = true; resolve(value); } };
    getAdminModal().confirm({
      title: platformOnly ? "仅保存平台资料？" : "保存设备配置？",
      width: 560,
      okText: "确认保存",
      cancelText: "继续编辑",
      okButtonProps: { danger: review.destructive },
      content: <div className="config-save-summary"><p>{review.changes.length ? review.changes.join("；") : "将核对当前源端配置"}</p>{review.warnings.length ? <Alert type="warning" showIcon title="配置提示" description={review.warnings.join("；")} /> : null}{!platformOnly && <p>只有原生配置变化才会写入数据源。源端保存不代表设备已经应用。</p>}</div>,
      onOk: () => finish(true),
      onCancel: () => finish(false),
      afterClose: () => finish(false),
    });
  });
}

function DeviceDetailPanel({
  device,
  isCamera,
  isCarbon,
  carbonData,
  carbonLoading,
  carbonError,
  attributes,
  attributesLoading,
  attributesError,
  lifecycleData,
  lifecycleLoading,
  lifecycleError,
  configData,
  configLoading,
  configError,
  returnListPath,
  onOpen,
  onUnassign,
}: {
  device: JsonRecord;
  isCamera: boolean;
  isCarbon: boolean;
  carbonData?: JsonRecord;
  carbonLoading: boolean;
  carbonError: unknown;
  attributes?: JsonRecord;
  attributesLoading: boolean;
  attributesError: unknown;
  lifecycleData?: JsonRecord;
  lifecycleLoading: boolean;
  lifecycleError: unknown;
  configData?: JsonRecord;
  configLoading: boolean;
  configError: unknown;
  returnListPath: string;
  onOpen: (mode: Exclude<Mode, null>, part?:string) => void;
  onUnassign: () => void;
}) {
  const [detailParams,setDetailParams]=useSearchParams();
  const activeTab=detailParams.get("tab")||"data";
  const dataNodeKey=detailParams.get("node")||"";
  const setActiveTab=(tab:string)=>setDetailParams(previous=>{const next=new URLSearchParams(previous);next.set("tab",tab);return next;},{replace:true});
  const setDataNodeKey=(node:string)=>setDetailParams(previous=>{const next=new URLSearchParams(previous);next.set("node",node);return next;},{replace:true});
  const openData=(node:string)=>setDetailParams(previous=>{const next=new URLSearchParams(previous);next.set("tab","data");next.set("node",node);next.delete("node_scope");return next;});
  const reportedInfo=useQuery({queryKey:["admin","device",String(device.id),"lorawan-info"],queryFn:()=>api.admin.lorawanInfo(String(device.id)),enabled:device.source_family==="lorawan_v2",staleTime:Infinity,refetchOnWindowFocus:false,retry:false});
  const events = (lifecycleData?.events as JsonRecord[] | undefined) ?? [];
  const capabilities = Array.isArray(device.operation_features) ? device.operation_features.map(String) : [];
  const latestConfig = (configData?.latest_config ?? {}) as JsonRecord;
  const snapshot = (configData?.latest_snapshot ?? {}) as JsonRecord;
  const sourceAttributes = (attributes?.attributes ?? {}) as JsonRecord;
  const attributeItems = Object.entries(sourceAttributes).filter(([key])=>key!=="battery"&&key!=="signal");
  const sourceDevice = (attributes?.source_device ?? {}) as JsonRecord;
  const carbonRuntime = (carbonData?.runtime ?? {}) as JsonRecord;
  const nodeQueryClient = useQueryClient();
  const navigateAfterDeletion = useNavigate();
  const carbonNodes = (carbonData?.nodes as JsonRecord[] | undefined) ?? [];
  const date = (input: unknown) => input ? new Intl.DateTimeFormat(document.documentElement.lang || "zh-CN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(String(input))) : "—";
  const inlineError = (error: unknown, title: string) => error ? <Alert type="warning" showIcon title={title} description={formatApiError(error).message} /> : null;
  const queryLoading = ({ loading, data, error }: DetailQueryProps) => loading && !data && !error;
  const displayedICCID = effectiveICCID(device, reportedInfo.data?.iccid);
  const overview = <div className="admin-device-detail-content">
    <section className="admin-detail-section">
      <div className="admin-detail-section-head"><div><h2>设备资料</h2><span>设备身份与平台状态</span></div><Button onClick={() => onOpen("edit")}>编辑</Button></div>
      <Descriptions bordered size="small" column={{ xs: 1, sm: 2, lg: 3 }} items={[
        { key: "assetNo", label: "资产编号", span: "filled", children: <Typography.Text strong copyable className="mono">{value(device.asset_no)}</Typography.Text> },
        { key: "product", label: "产品型号", span: "filled", children: [device.product_series_name, device.product_name].filter(Boolean).join(" / ") || "未设置" },
        ...(device.hardware_sn ? [{ key: "hardwareSN", label: "硬件 SN", children: <Typography.Text copyable className="mono">{value(device.hardware_sn)}</Typography.Text> }] : []),
        { key: "iccid", label: "物联卡 ICCID", children: displayedICCID ? <Space wrap><Typography.Text copyable className="mono">{value(displayedICCID)}</Typography.Text><AdminSIMUsage key={String(device.id)} deviceId={String(device.id)} iccid={String(displayedICCID)} /></Space> : <span className="mono">未记录</span> },
        { key: "type", label: "设备类型", children: deviceModelLabel(device) },
        { key: "externalId", label: device.source_family === "lorawan_v2" ? "采集网关标识" : "采集服务设备 ID", children: <Tooltip title="用于关联采集数据源中的设备；LoRaWAN V2 使用网关 SN，THCPN/Carbon 使用源数据库编号。">{(device.source_family === "lorawan_v2" ? device.external_key : device.external_device_id) ? <Typography.Text copyable className="mono">{value(device.source_family === "lorawan_v2" ? device.external_key : device.external_device_id)}</Typography.Text> : <span className="mono">未关联</span>}</Tooltip> },
        { key: "status", label: "平台状态", children: <Tag color={device.status === "active" ? "green" : "default"}>{deviceStatusLabel(value(device.status, ""))}</Tag> },
        { key: "created", label: "创建时间", children: date(device.created_at) },
        { key: "updated", label: "更新时间", children: date(device.updated_at) },
        { key: "activated", label: "激活时间", children: date(device.activated_at) },
      ]} />
    </section>
  </div>;
  const assets = <div className="admin-device-detail-content">
    {device.status === "active" && device.lifecycle_status !== "retired" && adminEdition.showClaimCredential && (device.device_type === "gateway" || device.device_type === "standalone" || device.device_type === "carbon_sink") ? <ClaimCredentialSection device={device} date={date} /> : null}
    <section className="admin-detail-section">
      <div className="admin-detail-section-head"><div><h2>{adminEdition.showWorkspaceAssignment ? "分配关系" : "项目与样地归属"}</h2><span>{adminEdition.showWorkspaceAssignment ? "设备当前所属的组织与资源位置" : "设备当前所属的项目与样地位置"}</span></div><Space><Button disabled={device.status !== "active" || device.lifecycle_status === "retired"} onClick={() => onOpen("assign")}>{adminEdition.showWorkspaceAssignment ? "调整分配" : "调整项目 / 样地"}</Button>{adminEdition.showWorkspaceAssignment && Boolean(device.workspace_id) && <Popconfirm title="解除组织分配？" description="设备将不再对该组织可见。" onConfirm={onUnassign}><Button danger>解除分配</Button></Popconfirm>}</Space></div>
      <Descriptions bordered size="small" column={{ xs: 1, sm: 2, lg: 3 }} items={[
        ...(adminEdition.showWorkspaceAssignment ? [{ key: "workspace", label: "组织", children: device.workspace_id ? value(device.workspace_name) : <Tag>未分配</Tag> }] : []),
        { key: "project", label: "项目", children: value(device.project_name, "未设置") },
        { key: "site", label: "样地", children: value(device.site_name, "未设置") },
        { key: "assigned", label: "分配时间", children: date(device.assigned_at) },
        { key: "assignedBy", label: "分配人", span: 2, children: value(device.assigned_by_name) },
      ]} />
    </section>
    <section className="admin-detail-section">
      <div className="admin-detail-section-head"><div><h2>生命周期</h2><span>当前阶段与最近一次状态变更</span></div><Space>
        {!adminEdition.lite && device.lifecycle_status === "online" && device.device_type !== "gateway_node" && <ReturnToStock deviceId={String(device.id)} name={String(device.name)} />}
        {device.lifecycle_status !== "retired" && <Button onClick={() => onOpen("lifecycle")}>更新生命周期</Button>}
      </Space></div>
      {inlineError(lifecycleError, "生命周期历史加载失败")}
      <Descriptions bordered size="small" column={{ xs: 1, sm: 3 }} items={[
        { key: "lifecycle", label: "当前阶段", children: <Tag color="blue">{deviceLifecycleLabel(value(device.lifecycle_status, ""))}</Tag> },
        { key: "lifecycleAt", label: "状态更新时间", children: date(device.lifecycle_updated_at) },
        { key: "eventCount", label: "历史记录", children: queryLoading({ loading: lifecycleLoading, data: lifecycleData, error: lifecycleError }) ? "加载中…" : `${events.length} 条` },
      ]} />
      {events.length ? <div className="admin-latest-event"><strong>{events[0].from_status ? `${deviceLifecycleLabel(value(events[0].from_status, ""))} → ` : ""}{deviceLifecycleLabel(value(events[0].to_status, ""))}</strong><span>{date(events[0].occurred_at)}{events[0].note ? ` · ${value(events[0].note)}` : ""}</span></div> : null}
    </section>
    <section className="admin-detail-section">
      <div className="admin-detail-section-head">
        <div><h2>删除设备</h2><span>仅允许删除从未使用的误建记录</span></div>
        <AdminDeviceDeletion target={{ deviceId: String(device.id), label: deviceModelLabel(device) }} onDeleted={() => {
          void nodeQueryClient.invalidateQueries({ predicate: query => query.queryKey.includes("admin") });
          navigateAfterDeletion(returnListPath, { replace: true });
        }} />
      </div>
    </section>
  </div>;
  const deviceControls = <div className="admin-device-detail-content">
    {isCamera ? <section className="admin-detail-section"><div className="admin-detail-section-head"><div><h2>视频站视频绑定</h2><span>管理当前视频站的萤石云通道和清晰度</span></div><Button onClick={() => onOpen("camera-edit")}>编辑绑定</Button></div></section> : null}
    {!isCamera&&<section className="admin-detail-section">
      <div className="admin-detail-section-head">
        <div><h2>设备维护</h2><span>配置、校准与固件升级</span></div>
        <Space wrap>
          <Link to={`/admin/standard-metrics?tab=streams&device_id=${device.id}`}><Button>数据流关联</Button></Link>
          {!isCamera&&<Button onClick={async()=>{if(!await confirmManualSync({title:"同步平台配置？",scope:"读取源端最新配置并更新平台数据指标，不重新向设备下发配置。"}))return;try{await api.admin.reconcileDeviceConfig(String(device.id));await nodeQueryClient.invalidateQueries({predicate:query=>query.queryKey.includes("admin")&&query.queryKey.includes(String(device.id))});}catch(error){Modal.error({title:"同步失败",content:formatApiError(error).message});}}}>同步平台配置</Button>}
          {capabilities.includes("calibratable") ? <Button onClick={() => onOpen("calibration")}>设备校准</Button> : null}
          {capabilities.includes("firmware_update") ? <Button onClick={() => onOpen("firmware")}>固件升级</Button> : null}
        </Space>
      </div>
    </section>}
    <DeviceAbilities device={device} onEdit={()=>onOpen("capabilities")}/>
  </div>;
  const configuration = <div className="admin-device-detail-content">
    <section className="admin-detail-section">
      <div className="admin-detail-section-head"><div><h2>{isCarbon ? "碳汇站配置" : "THCPN 配置"}</h2><span>显示源端已保存的配置，实际生效以设备回报为准。</span></div><Button onClick={() => onOpen("config", "full")}>编辑完整配置</Button></div>
      {inlineError(configError, "设备配置加载失败")}
      {queryLoading({ loading: configLoading, data: configData, error: configError }) ? <div className="admin-inline-loading">正在加载配置…</div> : configData ? <><Descriptions bordered size="small" column={{ xs: 1, sm: 2, lg: 4 }} items={[
        { key: "external", label: "外部设备 ID", children: value(configData.external_device_id) },
        { key: "version", label: "配置版本", children: value(latestConfig.version, latestConfig.id) },
        { key: "sourceTime", label: "源库更新时间", children: date(latestConfig.updated_at ?? latestConfig.created_at) },
        ...(!isCarbon ? [{ key: "syncTime", label: "平台同步时间", children: date(snapshot.synced_at) }] : []),
        { key: "dataCount", label: "采集项", children: `${Array.isArray(latestConfig.data_json) ? latestConfig.data_json.length : 0} 项` },
        { key: "imageCount", label: "图片类型", children: `${Array.isArray(latestConfig.image_json) ? latestConfig.image_json.length : 0} 项` },
        { key: "sampling", label: "采集策略", span: 2, children: describeSamplingControl(latestConfig.control_json) },
      ]} />{!isCarbon && latestConfig.id && snapshot.external_config_id && String(latestConfig.id) !== String(snapshot.external_config_id) ? <Alert className="admin-config-warning" type="warning" showIcon title="源配置与平台快照不一致" description="源数据库配置已变化，平台数据流和绑定可能尚未同步。" /> : null}
        <StationSections id={String(device.id)} carbon={isCarbon} detail={configData} onEdit={part=>onOpen("config",part)}/>
      </> : null}
    </section>
  </div>;
  const statusCards = <AdminRuntimeCards deviceId={String(device.id)} name={String(device.name)} keys={stationStatusKeys}
    snapshot={stationSnapshot(sourceAttributes,isCarbon?carbonRuntime:undefined)}
    loading={isCarbon?carbonLoading:attributesLoading}/>;
  const runtime = <div className="admin-device-detail-content">
    {!isCarbon && <>
    <section className="admin-detail-section">
      <div className="admin-detail-section-head"><div><h2>源设备实时状态</h2><span>直接读取 THCPN devices 表，不写入平台业务库</span></div></div>
      {inlineError(attributesError, "源设备状态加载失败")}
      {queryLoading({ loading: attributesLoading, data: attributes, error: attributesError }) ? <div className="admin-inline-loading">正在读取源设备状态…</div> : Object.keys(sourceDevice).length ? <Descriptions bordered size="small" column={{ xs: 1, sm: 2, lg: 4 }} items={[
        { key: "runtime-status", label: "源运行状态", children: <Tag color={Number(sourceDevice.active) === 0 ? "default" : "green"}>{value(sourceDevice.status, "未知")}{Number(sourceDevice.active) === 0 ? " · 停用" : ""}</Tag> },
        { key: "runtime-version", label: "当前设备版本", children: value(sourceDevice.current_device_version, sourceDevice.version) },
        { key: "runtime-update", label: "源库更新时间", children: date(sourceDevice.updated_at) },
        { key: "runtime-type", label: "源设备类型", children: value(sourceDevice.device_type) },
        { key: "runtime-location", label: "实时经纬度", span: 2, children: sourceDevice.lat !== undefined && sourceDevice.lon !== undefined ? <span className="mono">{Number(sourceDevice.lat).toFixed(6)}, {Number(sourceDevice.lon).toFixed(6)}</span> : "暂无定位" },
        { key: "runtime-altitude", label: "实时海拔", children: sourceDevice.alt !== undefined ? `${Number(sourceDevice.alt).toFixed(1)} m` : "—" },
        { key: "runtime-name", label: "源设备名称", children: value(sourceDevice.name) },
      ]} /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="源设备不存在或当前不可读取" />}
    </section>
    <section className="admin-detail-section">
      <div className="admin-detail-section-head"><div><h2>设备运行状态</h2></div><Button onClick={() => onOpen("attributes")}>查看原始属性</Button></div>
      {inlineError(attributesError, "设备属性加载失败")}
      {statusCards}
      {attributeItems.length>0 && <div className="admin-attribute-grid">{attributeItems.map(([key,raw])=>{
        const item=raw as JsonRecord;
        const parsed=item.parsed_value??item.raw_value;
        return <div key={key}><Settings2 size={17}/><span>{key}</span><strong>{typeof parsed==="object"?JSON.stringify(parsed):value(parsed)}</strong><small>{date(item.sampled_at)}</small></div>;
      })}</div>}
    </section>
    </>}
  </div>;
  const carbonManagement = <div className="admin-device-detail-content">
    <section className="admin-detail-section">
      <div className="admin-detail-section-head"><div><h2>碳汇数据概览</h2><span>展示源库中当前设备的最新数据，不判断实时在线状态</span></div></div>
      {inlineError(carbonError, "碳汇数据加载失败")}
      {statusCards}
      {queryLoading({ loading: carbonLoading, data: carbonData, error: carbonError }) ? <div className="admin-inline-loading">正在读取碳汇数据…</div> : carbonData ? <Descriptions bordered size="small" column={{ xs: 1, sm: 2, lg: 4 }} items={[
        { key: "external", label: "源设备 ID", children: value(carbonData.external_device_id) },
        { key: "nodes", label: "节点数量", children: `${value(carbonData.nodes_count, 0)} 个` },
        { key: "sample", label: "最新数据", children: date(carbonData.latest_sample_at) },
        { key: "flux", label: "最新通量", children: date(carbonData.latest_flux_at) },
        { key: "network", label: "网络", children: value(carbonRuntime.network) },
        { key: "refreshed", label: "读取时间", children: date(carbonData.refreshed_at) },
      ]} /> : null}
    </section>
    <section className="admin-detail-section">
      <div className="admin-detail-section-head"><div><h2>节点最新数据</h2><span>每个采集节点最后一次写入源库的时间</span></div></div>
      {carbonNodes.length ? <Table rowKey="node_id" size="small" pagination={false} dataSource={carbonNodes} columns={[
        { title: "节点", render: (_, item) => <span>{value(item.name, `节点 ${value(item.node_id)}`)}<NodeNameEditor name={value(item.custom_name, "")} onSave={async name => {await api.admin.renameNode(String(device.id), Number(item.node_id), name); await invalidateNodeNames(nodeQueryClient);}}/></span> },
        { title: "数据状态", width: 120, render: (_, item) => <Tag color={item.status === "has_data" ? "green" : "default"}>{item.status === "has_data" ? "有数据" : "暂无数据"}</Tag> },
        { title: "最新数据", render: (_, item) => date(item.latest_sample_at) },
        { title: "最新通量", render: (_, item) => date(item.latest_flux_at) },
      ]} /> : !carbonLoading && !carbonError ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无节点数据" /> : null}
    </section>
  </div>;
  return <Card className="admin-device-detail">
    <Tabs className="admin-device-detail-tabs" activeKey={activeTab} onChange={setActiveTab} items={[
    { key: "data", destroyOnHidden:isCamera, label: isCamera?"视频预览":"数据查看", children: isCamera?<AdminDeviceCamera deviceId={String(device.id)} onEdit={()=>onOpen("camera-edit")}/>:isCarbon?<AdminDeviceCarbon deviceId={String(device.id)} onExport={()=>setActiveTab("exports")}/>:<AdminDeviceData device={device} nodeKey={dataNodeKey} onNodeChange={setDataNodeKey} onExport={()=>setActiveTab("exports")}/> },
    { key: "overview", label: "设备信息", children: <>{device.source_family==="lorawan_v2"&&device.device_type==="gateway"&&<LoRaGatewayStatus deviceId={String(device.id)} name={String(device.name)} sn={value(device.external_key, "")}/>} {isCarbon&&<section className="admin-detail-section"><div className="admin-detail-section-head"><div><h2>设备运行状态</h2></div></div>{inlineError(carbonError,"设备状态加载失败")}{statusCards}</section>}{overview}{device.source_family==="lorawan_v2"&&device.device_type==="gateway"&&<><LoRaWANGatewayDetailsEditor deviceId={String(device.id)}/><AdminReportedLocation deviceId={String(device.id)}/></>}{!isCamera&&device.source_family!=="lorawan_v2"&&!isCarbon&&runtime}</> },
    { key: "installation", label: "安装档案", children: <AdminDeviceInstallation key={String(device.id)} device={device}/> },
    { key: "maintenance", label: "运维记录", destroyOnHidden: true, children: <DeviceOperations key={String(device.id)} deviceId={String(device.id)} /> },
    ...(device.device_type==="gateway" ? [{ key:"nodes",label:"节点管理",children:<AdminDeviceNodes device={device} onData={openData} onHistory={()=>setDetailParams({tab:"data",node:"",node_scope:"history"})} onConfig={(index,kind)=>setDetailParams({tab:"configuration",node_index:String(index),config_tab:kind??"sensor",node:`gateway:${device.id}:node:${index}`})} onTopology={device.source_family!=="lorawan_v2"?()=>onOpen("child"):undefined}/> }] : []),
    ...(isCarbon ? [{key:"carbon",label:"节点与状态",children:carbonManagement}] : []),
    {key:"images",label:"图片通道",children:<ImageChannels key={String(device.id)} device={device as unknown as import("@thcpn/api").Device}/>},
    {key:"configuration",label:"设备配置",children:<>{deviceControls}{device.source_family==="lorawan_v2"?<LoRaWANV2ConfigPanel deviceId={String(device.id)}/>:!isCamera?configuration:null}</>},
    ...(!isCamera?[{ key:"exports", label:"下载任务", children:<AdminExportsPage device={device}/> }]:[]),
    {key:"assets",label:"资产管理",children:assets},
    ...(!isCamera?[{key:"logs",label:device.source_family==="lorawan_v2"?"网关日志":"设备日志",children:device.source_family==="lorawan_v2"?<LoRaWANV2LogsPanel deviceId={String(device.id)} deviceName={value(device.name,"未命名设备")}/>:<DeviceLogsPanel deviceId={String(device.id)} deviceName={value(device.name,"未命名设备")}/>}]:[]),
    ]} />
  </Card>;
}

function ClaimCredentialSection({ device, date }: { device: JsonRecord; date: (input: unknown) => string }) {
  const deviceId = value(device.id, "");
  const [printOpen, setPrintOpen] = useState(false);
  const query = useQuery({
    queryKey: ["admin", "device", deviceId, "claim-credential"],
    queryFn: () => api.admin.deviceClaimCredential(deviceId),
  });
  const credential = query.data;
  const configuredBase = (import.meta as ImportMeta & { env?: Record<string, string> }).env?.VITE_DEVICE_CLAIM_BASE_URL;
  const publicBase = usePlatformBaseUrl(configuredBase);
  const claimUrl = credential?.claim_path ? `${publicBase}${credential.claim_path}` : "";
  const recordPrint = async () => {
    await api.admin.markDeviceClaimCredentialPrinted(deviceId);
    await query.refetch();
  };
  return <section className="admin-detail-section">
    <div className="admin-detail-section-head"><div><h2>永久认领铭牌</h2><span>二维码和手动认领码永久有效，可在设备解绑后重复使用</span></div>{credential ? <Space><Button onClick={() => void navigator.clipboard.writeText(`${claimUrl}\n资产编号: ${credential.asset_no ?? ""}\n认领码: ${credential.manual_code}`)}>复制</Button><Button type="primary" onClick={() => setPrintOpen(true)}>打印铭牌</Button></Space> : null}</div>
    {query.isLoading ? <div className="admin-inline-loading">正在加载永久铭牌…</div> : query.error ? <Alert type="warning" showIcon title="永久铭牌加载失败" description={formatApiError(query.error).message} /> : credential ? <div className="admin-claim-credential">
      <QRCodeSVG id={`claim-qr-${deviceId}`} value={claimUrl} size={148} level="M" marginSize={2} />
      <Descriptions bordered size="small" column={1} items={[
        { key: "url", label: "认领地址", children: <span className="mono admin-break-value">{claimUrl}</span> },
        { key: "assetNo", label: "资产编号", children: <span className="mono">{credential.asset_no ?? ""}</span> },
        { key: "code", label: "手动认领码", children: <strong className="mono">{credential.manual_code}</strong> },
        { key: "state", label: "当前状态", children: <Tag color={credential.is_claimable ? "green" : "blue"}>{credential.is_claimable ? "可认领" : "已分配，解绑后可再次认领"}</Tag> },
        { key: "printed", label: "最近打印", children: date(credential.printed_at) },
      ]} />
    </div> : null}
    {credential ? <DeviceClaimLabelPrint open={printOpen} onClose={() => setPrintOpen(false)}
      claimUrl={claimUrl} assetNo={credential.asset_no ?? ""} manualCode={credential.manual_code ?? ""} onPrinted={recordPrint} /> : null}
  </section>;
}

function DeviceForm({
  configPart,
  mode,
  form,
  devices,
  deviceId,
  busy,
  onGetEarliestData,
  earliestLoading,
  earliestFeedback,
}: {
  mode: Mode;
  form: FormInstance<any>;
  devices: JsonRecord[];
  deviceId: string;
  busy: boolean;
  onGetEarliestData: () => void;
  earliestLoading: boolean;
  earliestFeedback: string;
  configPart:string;
}) {
  const current = devices.find(item => item.id === deviceId);
  const configVersion = Form.useWatch("expected_config_id", { form, preserve: true });
  const workspaceId = Form.useWatch("target_workspace_id", form);
  const projectId = Form.useWatch("project_id", form);
  const workspaces = useQuery({
    queryKey: ["admin", "workspaces", "assignment"],
    queryFn: api.workspaces.adminList,
    enabled: mode === "assign",
  });
  useEffect(() => {
    if (!adminEdition.showWorkspaceAssignment && mode === "assign" && !workspaceId && workspaces.data?.items?.[0]?.id) {
      form.setFieldValue("target_workspace_id", String(workspaces.data.items[0].id));
    }
  }, [form, mode, workspaceId, workspaces.data?.items]);
  const projects = useQuery({
    queryKey: ["admin", "projects", workspaceId],
    queryFn: () => api.projects.adminList(workspaceId),
    enabled: Boolean(workspaceId) && mode === "assign",
  });
  const sites = useQuery({
    queryKey: ["admin", "sites", workspaceId, projectId],
    queryFn: () => api.sites.adminList(workspaceId, projectId),
    enabled: Boolean(workspaceId) && mode === "assign",
  });
  const device = devices.find(item => item.id === deviceId);
  const family = device?.device_type === "camera" ? "camera" : value(device?.source_family, "");
  const catalog = useQuery({
    queryKey: ["admin", "product-catalog"],
    queryFn: api.admin.productCatalog,
    enabled: mode === "edit" || mode === "capabilities",
  });
  const capabilityDefinitions = useQuery({
    queryKey: ["admin", "metadata", "capabilities"],
    queryFn: api.admin.metadata,
    enabled: mode === "capabilities",
  });
  const workspaceOptions = (workspaces.data?.items ?? []).map((item) => ({
    value: value(item.id, ""),
    label: value(item.name, value(item.id)),
  }));
  const projectOptions = (projects.data?.items ?? []).map((item) => ({
    value: value(item.id, ""),
    label: value(item.name, value(item.id)),
  }));
  const siteOptions = (sites.data?.items ?? []).map((item) => ({
    value: value(item.id, ""),
    label: value(item.name, value(item.id)),
  }));
  if (mode === "edit")
    return (
      <>
        <Form.Item name="name" label="设备名称" rules={[{ required: true }]}>
          <Input />
        </Form.Item>
        <Form.Item name="product_model_id" label="产品型号"
          tooltip="变更型号后，沿用型号的运维能力会随之更新。单台指定值保留。">
          <ProductModelPicker catalog={catalog.data} targetKind="device" sourceFamily={family} disabled={!catalog.data}/>
        </Form.Item>
        {catalog.error && <Alert type="error" title={formatApiError(catalog.error).message}/>}
        <Form.Item name="hardware_sn" label="硬件 SN（选填）" normalize={text => text?.trim()}>
          <Input maxLength={128} placeholder="填写出厂铭牌上的 SN" />
        </Form.Item>
        <Form.Item name="iccid" label="物联卡 ICCID" extra={devices.find(item => item.id === deviceId)?.source_family === "lorawan_v2" ? "未收到有效上报时使用手填值；留空可清除手填记录。" : "19–20 位数字或字母 A–F；留空可清除。"} rules={[{ pattern: /^[0-9A-Fa-f]{19,20}$/, message: "请输入 19–20 位数字或字母 A–F的 ICCID" }]} normalize={text => text?.trim()}>
          <Input maxLength={20} placeholder="请输入物联卡 ICCID" />
        </Form.Item>
        <div className="drawer-grid">
          <Form.Item name="device_type" label="设备角色">
            <Select
              options={["standalone", "gateway", "gateway_node", "camera", "carbon_sink"].map(
                (item) => ({
                  value: item,
                  label: deviceTopologyRoleLabel(item),
                }),
              )}
            />
          </Form.Item>
          <Form.Item name="status" label="平台状态">
            <Select disabled={current?.lifecycle_status === "retired"}
              options={deviceStatusOptions.map((item) => ({ value: item.value, label: deviceStatusLabel(item.value) }))}
            />
          </Form.Item>
        </div>
        <Form.Item noStyle shouldUpdate>{() => form.getFieldValue("status") === "disabled" && current?.status === "active" ?
          <Form.Item name="status_reason" label="停用原因" preserve={false} rules={[{required:true, whitespace:true}]} extra="暂停巡检、分配和设备控制，保留历史查询。"><Input.TextArea maxLength={500} /></Form.Item> : null}</Form.Item>
      </>
    );
  if (mode === "assign")
    return (
      <>
        {adminEdition.showWorkspaceAssignment ? (
          <Form.Item
            name="target_workspace_id"
            label="目标组织"
            rules={[{ required: true, message: "请选择组织" }]}
          >
            <Select
              showSearch
              optionFilterProp="label"
              loading={workspaces.isLoading}
              options={workspaceOptions}
              onChange={() =>
                form.setFieldsValue({ project_id: undefined, site_id: undefined })
              }
            />
          </Form.Item>
        ) : (
          <Form.Item name="target_workspace_id" hidden rules={[{ required: true, message: "缺少默认空间配置" }]}>
            <Input />
          </Form.Item>
        )}
        <div className="drawer-grid">
          <Form.Item name="project_id" label="项目">
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              disabled={!workspaceId}
              loading={projects.isLoading}
              options={projectOptions}
              onChange={() => form.setFieldValue("site_id", undefined)}
            />
          </Form.Item>
          <Form.Item name="site_id" label="站点">
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              disabled={!workspaceId}
              loading={sites.isLoading}
              options={siteOptions}
            />
          </Form.Item>
        </div>
        <Alert
          type="info"
          showIcon
          title={adminEdition.showWorkspaceAssignment ? "项目与站点选项会随组织自动更新；网关节点自动继承网关归属" : "网关节点会自动继承网关的项目与站点归属"}
        />
      </>
    );
  if (mode === "calibration")
    return (
      <>
        <Form.Item name="calibration_type" label="校准流程" rules={[{ required: true }]}>
          <Select options={[
            { value: "zero_point", label: "零点校准" },
            { value: "span", label: "量程校准" },
            { value: "factory_reset", label: "恢复出厂校准" },
            { value: "custom", label: "自定义流程" },
          ]} />
        </Form.Item>
        <Form.Item name="parameters" label="设备参数 JSON">
          <Input.TextArea rows={6} spellCheck={false} />
        </Form.Item>
      </>
    );
  if (mode === "child")
    return (
      <>
        <Form.Item
          name="child_device_id"
          label="选择未组网节点"
          rules={[{ required: true, message: "请选择子设备" }]}
        >
          <Select
            showSearch
            optionFilterProp="label"
            options={devices
              .filter((item) => categoryFor(item) === "gateway_node")
              .map((item) => ({
                value: value(item.id, ""),
                label: `${value(item.name, "未命名")} · ${value(item.asset_no)}`,
              }))}
          />
        </Form.Item>
        <div className="drawer-note">
          <GitBranch size={15} />
          当前设备将成为父网关。系统会校验数据源、设备类型和现有拓扑关系。
        </div>
      </>
    );
  if (mode === "lifecycle")
    return (
      <>
        <Form.Item
          name="lifecycle_status"
          label="新生命周期"
          rules={[{ required: true }]}
        >
          <Select
            options={deviceLifecycleOptions.filter(item => item.value !== "inbound" && item.value !== current?.lifecycle_status).map((item) => ({ value: item.value, label: deviceLifecycleLabel(item.value) }))}
          />
        </Form.Item>
        <Form.Item
          name="occurred_at"
          label="状态生效时间"
          rules={[{ required: true, message: "请选择状态生效时间" }]}
        >
          <DatePicker showTime style={{ width: "100%" }} />
        </Form.Item>
        <Space direction="vertical" style={{ width: "100%", marginBottom: 16 }}>
          <Button loading={earliestLoading} onClick={onGetEarliestData}>获取设备最早一条数据</Button>
          {earliestFeedback ? <div className="drawer-note">{earliestFeedback}</div> : null}
        </Space>
        <Form.Item noStyle shouldUpdate>{() => {
          const retiring = form.getFieldValue("lifecycle_status") === "retired";
          return <Form.Item name="note" label={retiring ? "退役原因" : "变更说明"} rules={[{required:retiring, whitespace:retiring}]}
            extra={retiring ? "退役后自动停用，无法重新启用，保留历史数据与正式观测时间。" : "变更生命周期不会修改正式观测时间。"}>
            <Input.TextArea rows={4} maxLength={500} />
          </Form.Item>;
        }}</Form.Item>
      </>
    );
  if (mode === "capabilities")
    return (
      <>
        {family !== "camera" && <Form.Item name="operation_overrides" label="运维能力">
          <OperationSettings level="device" model={catalog.data?.models.find(model => model.id === device?.product_model_id)}/>
        </Form.Item>}
        <Form.Item name="capabilities" label="其他扩展能力">
          <Select
            mode="multiple"
            allowClear
            showSearch
            optionFilterProp="label"
            loading={capabilityDefinitions.isLoading}
            options={(capabilityDefinitions.data?.items ?? []).filter(item=>!automatic(item.code) && !isOperation(item.code)).map((item) => ({
              value: value(item.code, ""),
              label: `${value(item.name, String(item.code ?? "—"))} · ${value(item.code)}`,
              disabled: item.status !== "active",
            }))}
            placeholder="选择运维与扩展能力"
          />
        </Form.Item>
        <Alert
          type="warning"
          showIcon
          title="单台指定优先于型号默认值"
          description="选择自动或沿用型号可恢复继承。此操作不会下发设备配置。"
        />
      </>
    );
  if (mode === "config")
    return (
      <>
        <Alert
          type="info"
          showIcon
          title="设备配置编辑"
          description={family === "carbon" ? "碳汇站使用原生配置。选择标准指标会填入名称和单位，保存前请核对设备参数。" : "仅修改标准指标关联、显示名称、说明、型号、观测位置或影像类型时，不生成新设备配置。"}
        />
        {configPart==="full" && <ConfigCopyPicker key={deviceId} targetDeviceId={deviceId} configKind="设备完整配置"
          disabled={busy || !(Number(configVersion) > 0)}
          read={async source => {
            const detail = await api.admin.deviceConfig(String(source.id));
            const draft = copiedDeviceConfigFields(detail);
            return { draft, summary: `源端配置版本 ${String((detail.latest_config as JsonRecord).id)} · 数据、图片和控制配置`, preview: JSON.stringify({ data_json: JSON.parse(draft.data_json), image_json: JSON.parse(draft.image_json), control_json: JSON.parse(draft.control_json) }, null, 2) };
          }}
          onCopy={draft => form.setFieldsValue({ ...draft, platform_positions: [], platform_observations: [], platform_images: [] })} />}
        <DeviceConfigEditor key={deviceId+configPart} initialPart={configPart==="full"?undefined:configPart} sourceFamily={String(devices.find(device => device.id === deviceId)?.source_family ?? "")} deviceId={deviceId} form={form} />
      </>
    );
  if (mode === "camera") return <><Form.Item name="name" label="视频站名称" rules={[{ required: true }]}><Input /></Form.Item><CameraCreateFields form={form} /></>;
  if (mode === "attributes") return null;
  return (
    <>
      <CameraBindingFields editing />
      <Form.Item name="status" label="绑定状态">
        <Select
          options={[
            { value: "active", label: "启用" },
            { value: "disabled", label: "停用" },
          ]}
        />
      </Form.Item>
    </>
  );
}

const categoryFor = (item: JsonRecord) =>
  value(item.topology_role || item.device_type, "standalone");

function ExpandedChildList({
  deviceId,
  onRemove,
}: {
  deviceId: string;
  onRemove: (id: string) => void;
}) {
  const query = useQuery(deviceChildrenQuery(deviceId));
  if (query.isPending)
    return (
      <StateView
        type="loading"
        title="正在加载节点"
        description="正在读取网关拓扑关系。"
      />
    );
  if (query.isError)
    return (
      <StateView
        type="error"
        title="子节点加载失败"
        description={formatApiError(query.error).message}
        action={<Button onClick={() => void query.refetch()}>重试</Button>}
      />
    );
  return <ChildList items={query.data?.items ?? []} onRemove={onRemove} />;
}

function ChildList({ items, onRemove }: { items: JsonRecord[]; onRemove: (id: string) => void }) {
  if (!items.length)
    return (
      <StateView
        type="empty"
        title="暂无子节点"
        description="可通过拓扑操作添加同一数据源中的节点。"
      />
    );
  return (
    <div className="admin-child-list">
      {items.map((item) => {
        const device = (item.device ?? item) as JsonRecord;
        return (
          <div key={value(device.id)}>
            <div>
              <strong>{value(device.name, "未命名节点")}</strong>
              <span className="mono">
                {value(device.asset_no)}
              </span>
            </div>
            <div>
              <Tag color={device.workspace_id ? "blue" : "default"}>
                {device.workspace_id ? "已分配" : "未分配"}
              </Tag>
              <Popconfirm
                title="移除拓扑关系？"
                description="只解除父子关系，不删除设备资产。"
                onConfirm={() => onRemove(value(device.id, ""))}
              >
                <Button
                  type="text"
                  danger
                  icon={<Trash2 size={14} />}
                  aria-label="移除节点"
                />
              </Popconfirm>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function StructuredDetail({
  mode,
  detail,
  busy,
  onRemove,
}: {
  mode: Mode;
  detail: unknown;
  busy: boolean;
  onRemove: (id: string) => void;
}) {
  if (busy && (mode === "child" || mode === "lifecycle" || mode === "attributes"))
    return (
      <StateView
        type="loading"
        title="正在加载详情"
        description="正在读取设备记录。"
      />
    );
  if (!detail || typeof detail !== "object") return null;
  const record = detail as JsonRecord;
  if (mode === "child")
    return (
      <section className="drawer-structured-detail">
        <h3>当前拓扑节点</h3>
        <ChildList
          items={(record.items as JsonRecord[]) ?? []}
          onRemove={onRemove}
        />
      </section>
    );
  if (mode === "lifecycle") {
    const events = (record.events as JsonRecord[]) ?? [];
    return (
      <section className="drawer-structured-detail">
        <h3>生命周期历史</h3>
        {events.length ? (
          <div className="lifecycle-timeline">
            {events.map((event) => (
              <div key={value(event.id)}>
                <i />
                <div>
                  <strong>
                    {event.from_status
                      ? deviceLifecycleLabel(value(event.from_status, ""))
                      : "初始"}{" "}
                    → {deviceLifecycleLabel(value(event.to_status, ""))}
                  </strong>
                  <span>
                    {event.occurred_at
                      ? new Intl.DateTimeFormat(document.documentElement.lang || "zh-CN", {
                          dateStyle: "medium",
                          timeStyle: "short",
                        }).format(new Date(value(event.occurred_at)))
                      : "—"}
                  </span>
                  {event.note ? <p>{value(event.note)}</p> : null}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <StateView
            type="empty"
            title="暂无历史事件"
            description="首次更新生命周期后会在这里形成可追溯记录。"
          />
        )}
      </section>
    );
  }
  if (mode === "attributes") {
    const attributes = (record.attributes as JsonRecord) ?? {};
    return (
      <section className="drawer-structured-detail">
        <h3>最新设备属性</h3>
        {Object.keys(attributes).length ? (
          <div className="drawer-grid">
            {Object.entries(attributes).map(([key, item]) => {
              const attribute = item as JsonRecord;
              const parsed = attribute.parsed_value ?? attribute.raw_value;
              return (
                <div key={key} className="detail-field">
                  <span>{key === "battery" ? "电池" : key === "signal" ? "信号" : key}</span>
                  <strong>{typeof parsed === "object" ? JSON.stringify(parsed) : value(parsed)}</strong>
                  <small>{value(attribute.sampled_at)}</small>
                </div>
              );
            })}
          </div>
        ) : <StateView type="empty" title="暂无设备属性" description="THCPN 当前没有返回电池、信号或扩展信息。" />}
      </section>
    );
  }
  return null;
}

function ConfigContext({ detail }: { detail: JsonRecord }) {
  const latest = (detail.latest_config ?? {}) as JsonRecord;
  const snapshot = (detail.latest_snapshot ?? {}) as JsonRecord;
  const time = (input: unknown) =>
    input
      ? new Intl.DateTimeFormat(document.documentElement.lang || "zh-CN", {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(new Date(String(input)))
      : "—";
  return (
    <section className="config-context">
      <h3>当前配置范围</h3>
      <div>
        <span>
          <small>外部设备 ID</small>
          <strong>{value(detail.external_device_id)}</strong>
        </span>
        <span>
          <small>配置版本</small>
          <strong>{value(latest.version, "未标记")}</strong>
        </span>
        <span>
          <small>外部更新时间</small>
          <strong>{time(latest.updated_at)}</strong>
        </span>
        <span>
          <small>平台同步时间</small>
          <strong>{time(snapshot.synced_at)}</strong>
        </span>
      </div>
    </section>
  );
}

function ConfigApplyResult({
  result,
  onClose,
}: {
  result: { deviceName: string; response: JsonRecord };
  onClose: () => void;
}) {
  const [recovered, setRecovered] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [recoveryError, setRecoveryError] = useState("");
  const response = result.response;
  const writeState = response.write_state as JsonRecord | undefined;
  const unchanged = writeState?.source === "unchanged";
  const needsRecovery = writeState?.platform === "failed" && !recovered;
  const recover = async () => {
    if (!await confirmManualSync({reason:"recovery",title:"恢复平台同步？",scope:"重新读取源端配置并恢复平台指标绑定，不重复下发配置。"})) return;
    setRecovering(true);
    setRecoveryError("");
    try { await api.admin.reconcileDeviceConfig(String(response.device_id)); setRecovered(true); }
    catch (error) { setRecoveryError(formatApiError(error).message); }
    finally { setRecovering(false); }
  };
  const count = (key: string) =>
    Array.isArray(response[key]) ? response[key].length : 0;
  const warnings = Array.isArray(response.warnings)
    ? (response.warnings as JsonRecord[])
    : [];
  const config = (response.config ?? {}) as JsonRecord;
  return (
    <Card className="section-gap sync-result">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">配置应用结果 · {result.deviceName}</h2>
          <div className="panel-kicker">
            外部配置版本 {value(config.version, value(config.id))}{" "}
            {unchanged ? (writeState?.platform === "synced" ? "平台资料已更新，未创建设备配置" : "原生配置无变化，未创建新版本") : `${needsRecovery ? "源端已接受，平台同步失败" : "已同步至平台"}；设备是否应用尚未确认`}
          </div>
        </div>
        <Space>
          <Tag color={warnings.length ? "orange" : "green"}>
            {unchanged ? "未下发" : needsRecovery ? "需要恢复同步" : recovered ? "同步已恢复" : warnings.length ? `${warnings.length} 条警告` : "平台同步成功"}
          </Tag>
          {needsRecovery && <Button loading={recovering} onClick={recover}>重新同步平台</Button>}
          <Button type="text" onClick={onClose}>
            关闭
          </Button>
        </Space>
      </div>
      {Boolean(response.positionResult) && <Alert type="warning" title={String(response.positionResult)}/>}
      {Boolean(response.imageResult) && <Alert type="warning" title={String(response.imageResult)}/>}
      {recoveryError && <div role="alert">{recoveryError}</div>}
      {!unchanged && <div className="sync-result-metrics">
        <div>
          <strong>{count("data_streams")}</strong>
          <span>生效 DataStream</span>
        </div>
        <div>
          <strong>{count("bindings")}</strong>
          <span>生效 Binding</span>
        </div>
        <div>
          <strong>{count("disabled_data_streams")}</strong>
          <span>禁用 DataStream</span>
        </div>
        <div>
          <strong>{count("disabled_bindings")}</strong>
          <span>禁用 Binding</span>
        </div>
      </div>}
      {warnings.length ? (
        <div className="sync-warnings">
          {warnings.map((warning, index) => (
            <div key={`${value(warning.code, "warning")}-${index}`}>
              <strong>{value(warning.code, "warning")}</strong>
              <span>{value(warning.message, "配置应用返回警告")}</span>
            </div>
          ))}
        </div>
      ) : null}
    </Card>
  );
}

type SourceCreationKind =
  | "thcpn_standard"
  | "thcpn_gateway"
  | "thcpn_node"
  | "carbon"
  | "lorawan_v2"
  | "camera";

const sourceFamilyForCreationKind = (kind: SourceCreationKind | undefined) =>
	kind === "carbon" ? "carbon" : kind === "lorawan_v2" ? "lorawan_v2" : kind && kind !== "camera" ? "thcpn" : undefined;

function DeviceCreateForm({
  form,
  sources,
  sourcesLoading,
}: {
  form: FormInstance<any>;
  sources: JsonRecord[];
  sourcesLoading: boolean;
}) {
  const catalog = useQuery({ queryKey: ["admin", "product-catalog"], queryFn: api.admin.productCatalog });
  const [manual, setManual] = useState(false);
  const modelId = Form.useWatch("product_model_id", form);
  const model = catalog.data?.models.find(m => m.id === modelId);
  const sourceKind = Form.useWatch("source_kind", form) as SourceCreationKind | undefined;
  const sourceFamily = sourceFamilyForCreationKind(sourceKind);
  const availableSources = useMemo(
    () =>
      sources.filter(
        (source) =>
          source.status === "active" && source.source_family === sourceFamily,
      ),
    [sourceFamily, sources],
  );

  useEffect(() => {
    if (!sourceFamily) return;
    const selectedSourceID = String(form.getFieldValue("data_source_id") ?? "");
    if (availableSources.length === 1) {
      form.setFieldValue("data_source_id", String(availableSources[0].id));
    } else if (
      !availableSources.some(
        (source) => String(source.id) === selectedSourceID,
      )
    ) {
      form.setFieldValue("data_source_id", undefined);
    }
  }, [availableSources, form, sourceFamily, sourceKind]);

  const resetSource = (kind?: SourceCreationKind, name = "") => {
    form.setFieldsValue({
      source_kind: kind,
      data_source_id: undefined,
      name,
      iccid: undefined,
      hardware_sn: undefined,
      version: kind?.startsWith("thcpn_") ? "2.0" : undefined,
      nodes_count: kind === "carbon" ? 16 : undefined,
      device_serial: "",
      channel_no: kind === "camera" ? 1 : undefined,
      default_quality: kind === "camera" ? "standard" : undefined,
      is_encrypted: kind === "camera" ? false : undefined,
      validate_code_secret_ref: "",
      target_workspace_id: undefined,
      project_id: undefined,
      site_id: undefined,
    });
  };

  const showSourcePicker = Boolean(sourceFamily);
  const noMatchingSource =
    showSourcePicker && !sourcesLoading && availableSources.length === 0;
  return (
    <>
      {!manual && <Form.Item
        label="产品型号"
        name="product_model_id"
        rules={[{required:true, message:"请选择启用的产品型号"}]}
      >
        <ProductModelPicker
          catalog={catalog.data}
          targetKind="device"
          disabled={catalog.isLoading || undefined}
          onChange={id => {
            const next = catalog.data?.models.find(item => item.id === id);
            const family = next?.source_family;
            resetSource(family === "thcpn" ? undefined : family, next?.name_zh);
          }}
        />
      </Form.Item>}
      {catalog.error && !manual && <Alert type="error" title={formatApiError(catalog.error).message} />}
      <Form.Item>
        <Checkbox checked={manual} onChange={e => {
          setManual(e.target.checked);
          form.setFieldValue("product_model_id", undefined);
          resetSource();
        }}>暂不指定型号，手动选择接入方式</Checkbox>
      </Form.Item>
      {model && !manual && <Descriptions size="small" column={1} style={{marginBottom:16}} items={[
        { key: "family", label: "接入服务", children: {
          thcpn: "THCPN", lorawan_v2: "LoRaWAN V2 网关", carbon: "碳汇服务", camera: "视频接入",
        }[model.source_family] },
        ...(model.source_family !== "camera" ? [{
          key: "operations", label: "默认运维能力",
          children: <OperationSettings level="model" value={model.operation_defaults} disabled/>,
        }] : []),
      ]}/>}
      <Form.Item
        name="source_kind"
        hidden={!manual && model?.source_family !== "thcpn"}
        label={manual ? "设备类型" : "THCPN 设备角色"}
        rules={[{ required: true, message: "请选择设备角色" }]}
      >
        <Select
          placeholder="请选择设备角色"
          onChange={(kind: SourceCreationKind) => resetSource(kind, model?.name_zh)}
          options={[
            { value: "thcpn_standard", label: "标准站" },
            { value: "thcpn_gateway", label: "网关" },
            { value: "thcpn_node", label: "节点" },
            ...(manual ? [
              { value: "carbon", label: "碳汇站" },
              { value: "lorawan_v2", label: "LoRa V2 网关" },
              { value: "camera", label: "视频站" },
            ] : []),
          ]}
        />
      </Form.Item>
      {showSourcePicker ? (
        <Form.Item
          name="data_source_id"
          label="数据源"
          rules={[{ required: true, message: "请选择数据源" }]}
        >
          <Select
            showSearch
            optionFilterProp="label"
            placeholder="请选择已启用的数据源"
            loading={sourcesLoading}
            disabled={noMatchingSource || undefined}
            options={availableSources.map((source) => ({
              value: String(source.id),
              label: value(source.name, "未命名数据源"),
            }))}
          />
        </Form.Item>
      ) : null}
      {noMatchingSource ? (
        <Alert
          type="warning"
          showIcon
          title="没有可用的数据源"
          description={
            <Link to="/admin/sources">前往数据源管理，配置并启用匹配的数据源。</Link>
          }
        />
      ) : null}
      {sourceKind && <>
        <Form.Item name="name" label="设备名称" rules={[{ required: true, whitespace:true, max:sourceKind === "carbon" ? 32 : 255 }]}>
          <Input maxLength={sourceKind === "carbon" ? 32 : 255}/>
        </Form.Item>
        <Form.Item name="hardware_sn" label="硬件 SN（选填）" normalize={text => text?.trim()}>
          <Input maxLength={128} placeholder="填写出厂铭牌上的 SN" />
        </Form.Item>
        <Form.Item name="iccid" label="物联卡 ICCID（选填）" rules={[{
          pattern: /^[0-9A-Fa-f]{19,20}$/, message: "请输入 19–20 位数字或字母 A–F 的 ICCID",
        }]} normalize={text => text?.trim()}>
          <Input maxLength={20} />
        </Form.Item>
      </>}
      {sourceFamily === "thcpn" &&
        <Form.Item name="version" label="版本" rules={[{ required: true }]}>
          <Select options={[{ value: "1.0", label: "1.0" }, { value: "2.0", label: "2.0" }]} />
        </Form.Item>}
      {sourceKind === "carbon" &&
        <Form.Item name="nodes_count" label="节点数" rules={[{ required: true }]}>
          <InputNumber min={1} precision={0} style={{ width: "100%" }} />
        </Form.Item>}
      {sourceKind === "lorawan_v2" &&
        <Alert type="info" showIcon title="网关 SN 将自动生成" description="创建后自动写入默认网关配置，可在设备信息中查看 SN。" />}
      {sourceKind === "camera" ? <CameraCreateFields form={form} /> : null}
    </>
  );
}

function CameraCreateFields({ form }: { form: FormInstance<any> }) {
  const workspaceId = Form.useWatch("target_workspace_id", form);
  const projectId = Form.useWatch("project_id", form);
  const workspaces = useQuery({
    queryKey: ["admin", "workspaces", "camera-create"],
    queryFn: api.workspaces.adminList,
  });
  useEffect(() => {
    if (!adminEdition.showWorkspaceAssignment && !workspaceId && workspaces.data?.items?.[0]?.id) {
      form.setFieldValue("target_workspace_id", String(workspaces.data.items[0].id));
    }
  }, [form, workspaceId, workspaces.data?.items]);
  const projects = useQuery({
    queryKey: ["admin", "projects", "camera-create", workspaceId],
    queryFn: () => api.projects.adminList(workspaceId),
    enabled: Boolean(workspaceId),
  });
  const sites = useQuery({
    queryKey: ["admin", "sites", "camera-create", workspaceId, projectId],
    queryFn: () => api.sites.adminList(workspaceId, projectId),
    enabled: Boolean(workspaceId),
  });
  const workspaceOptions = (workspaces.data?.items ?? []).map((item) => ({
    value: value(item.id, ""),
    label: value(item.name, value(item.id)),
  }));
  const projectOptions = (projects.data?.items ?? []).map((item) => ({
    value: value(item.id, ""),
    label: value(item.name, value(item.id)),
  }));
  const siteOptions = (sites.data?.items ?? []).map((item) => ({
    value: value(item.id, ""),
    label: value(item.name, value(item.id)),
  }));
  return (
    <>
      <Form.Item
        name="device_serial"
        label="萤石设备序列号"
        rules={[{ required: true, message: "请输入萤石设备序列号" }]}
      >
        <Input />
      </Form.Item>
      <CameraBindingFields />
      {adminEdition.showWorkspaceAssignment ? (
        <Form.Item name="target_workspace_id" label="目标组织">
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            loading={workspaces.isLoading}
            options={workspaceOptions}
            placeholder="可选，留空则只创建系统资产"
            onChange={() =>
              form.setFieldsValue({ project_id: undefined, site_id: undefined })
            }
          />
        </Form.Item>
      ) : (
        <Form.Item name="target_workspace_id" hidden>
          <Input />
        </Form.Item>
      )}
      <div className="drawer-grid">
        <Form.Item name="project_id" label="项目">
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            disabled={!workspaceId}
            loading={projects.isLoading}
            options={projectOptions}
            onChange={() => form.setFieldValue("site_id", undefined)}
          />
        </Form.Item>
        <Form.Item name="site_id" label="站点">
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            disabled={!workspaceId}
            loading={sites.isLoading}
            options={siteOptions}
          />
        </Form.Item>
      </div>
    </>
  );
}

function CameraBindingFields({ editing = false }: { editing?: boolean }) {
  return (
    <>
      <div className="drawer-grid">
        {editing && (
          <Form.Item
            name="device_serial"
            label="萤石设备序列号"
            rules={[{ required: true }]}
          >
            <Input />
          </Form.Item>
        )}
        <Form.Item
          name="channel_no"
          label="通道号"
          rules={[{ required: true }]}
        >
          <InputNumber min={1} precision={0} style={{ width: "100%" }} />
        </Form.Item>
        <Form.Item name="default_quality" label="默认清晰度">
          <Select
            options={["fluent", "standard", "hd", "ultra_hd"].map((item) => ({
              value: item,
              label: item,
            }))}
          />
        </Form.Item>
      </div>
      <Form.Item name="is_encrypted" label="设备加密">
        <Select
          options={[
            { value: false, label: "未加密" },
            { value: true, label: "已加密" },
          ]}
        />
      </Form.Item>
      <Form.Item name="validate_code_secret_ref" label="验证码 Secret 引用">
        <Input placeholder="例如 env://EZVIZ_VALIDATE_CODE" />
      </Form.Item>
    </>
  );
}

function drawerTitle(mode: Mode, selected: JsonRecord | null) {
  if (mode === "create-device") return "创建设备";
  if (mode === "camera" && !selected) return "创建视频站";
  const name = value(selected?.name, "设备");
  return (
    (
      {
        edit: "编辑资料",
        assign: adminEdition.showWorkspaceAssignment ? "分配组织" : "分配项目 / 站点",
        child: "添加子节点",
        lifecycle: "更新生命周期",
        capabilities: "设备能力",
        config: "设备完整配置",
        calibration: "设备校准",
        firmware: "固件升级",
        camera: "创建视频站",
        "camera-edit": "编辑视频站视频绑定",
      } as Record<string, string>
    )[mode ?? ""] + ` · ${name}`
  );
}
