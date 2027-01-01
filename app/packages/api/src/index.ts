export { deviceBusinessCategories, mapDeviceProduct, deviceProductFilters, matchesDeviceProduct, resolveDeviceBusinessType } from "./product-catalog";
import type { InspectionDevice, InspectionEvent, InspectionMetric, InspectionOverview, InspectionTemplate } from "./device-inspection";
export type { InspectionDevice, InspectionEvent, InspectionKind, InspectionMetric, InspectionOverview, InspectionTemplate } from "./device-inspection";
export * from "./runtime-status";
export * from "./dashboard";
import type { DashboardOverview } from "./dashboard";
export { isCurrentGatewayNode, nodeOptionLabel, nodeHistoryNotice } from "./node-display";
export { isMeasurement, streamPurpose, streamPurposeLabel } from "./stream-purpose";
import { formatLimitError } from "./limit-errors";
import { publicErrorMessages } from "./error-messages";
import type { components, operations } from "./openapi";
export * from "./display-labels";
export * from "./sampling-profile";
export * from "./node-time-schedule";

type Schema<Name extends keyof components["schemas"]> =
  components["schemas"][Name];

export type User = Schema<"UserProfile"> & { is_demo?: boolean };
export type NodeRuntime = Schema<"NodeRuntime">;
type DeviceInventoryRequest = operations["adminDownloadDeviceInventory"]["requestBody"]["content"]["application/json"];
export type InventoryDeviceField = NonNullable<DeviceInventoryRequest["fields"]>[number];
export type InventoryNodeField = NonNullable<DeviceInventoryRequest["node_fields"]>[number];
export type SendCodeResponse = Schema<"SendCodeResponse">;
export type MfaStatus = Schema<"MfaStatusResponse">;
export type TotpSetup = Schema<"TotpSetupResponse">;
export type AuthSession = Schema<"AuthSession">;
export type Workspace = Schema<"Workspace"> & { is_demo_workspace?: boolean };
export type WorkspaceMembership = Schema<"WorkspaceMembership">;
export type WorkspaceWithMembership = Schema<"WorkspaceWithMembership">;
export type WorkspaceMember = Schema<"WorkspaceMember">;
export type WorkspaceBillingSummary = Schema<"WorkspaceBillingSummary">;
export type WorkspaceApiKey = Schema<"WorkspaceApiKey">;
export type WorkspaceApiKeyList = Schema<"WorkspaceApiKeyList">;
export type WorkspaceApiKeyCreated = Schema<"CreatedWorkspaceApiKey">;

export type AccessibleWorkspace = Workspace & {
  membership: WorkspaceMembership;
};

export type Device = Omit<Schema<"Device">, "device_type" | "serial_no"> & { device_type: string; source_workspace_name?: string; source_project_name?: string; source_site_name?: string };
export type DemoAccount = { user_id: string; username: string; name: string; status: string; workspace_id: string; workspace_name: string; device_count: number; created_at: string };
export type DemoPoolDevice = Schema<"DemoPoolDevice">;
export type DemoAccountDevice = Pick<DemoPoolDevice, "id" | "name" | "asset_no" | "device_type" | "status" | "selected" | "from_pool" | "demo_name"> & { source_workspace_id?: string; source_workspace_name?: string; source_project_name?: string; source_site_name?: string; added_at?: string };
export type LoginVisual = { id: string; url: string; original_filename: string; created_at: string };
export type DeviceProfile = Schema<"DeviceProfile">;
export type DeviceProfileImage = Schema<"DeviceProfileImage">;
export type ProductBusinessType = Schema<"ProductBusinessType">;
export type ProductTargetKind = Schema<"ProductTargetKind">;
export type ProductSourceFamily = Schema<"ProductSourceFamily">;
export type ProductSeries = Schema<"ProductSeries">;
export type ProductModel = Schema<"ProductModel">;
export type ProductCatalog = Schema<"ProductCatalogResponse">;
export type PhysicalNodeProductUpdate = Schema<"PhysicalNodeProductUpdate">;
export type DeviceTaxonomyTerm = Schema<"DeviceTaxonomyTerm">;
export type DeviceEnvironmentValues = Schema<"DeviceEnvironmentValues">;
export type DeviceEnvironment = Schema<"DeviceEnvironment">;
export type SiteEnvironment = Schema<"SiteEnvironment">;
export type DeviceMapItem = Schema<"DeviceMapItem">;
export type DeviceMapResult = { items: DeviceMapItem[]; total: number; located: number; unlocated: number; unclassified: number };
export type SourceOperation = Schema<"SourceOperation">;
export type GatewayNode = Schema<"GatewayNode">;
export type LoRaWANNodeDiscoveryList = operations["listAdminLoRaWANNodeDiscoveries"]["responses"][200]["content"]["application/json"];
export type LoRaWANNodeDiscovery = LoRaWANNodeDiscoveryList["data"][number];
export type LoRaWANV2TimeConfig = Schema<"LoRaWANV2TimeConfig">;
export type LoRaWANGatewayDetails = Schema<"LoRaWANGatewayDetails">;
export type ObservationStarts = Schema<"ObservationStarts">;
export type DeviceInstallation = Schema<"AdminDeviceInstallation">;
export type DeviceMaintenanceRecord = Schema<"AdminDeviceMaintenanceRecord">;
export type DeviceInstallationInput = operations["adminSaveDeviceInstallation"]["requestBody"]["content"]["application/json"];
export type DeviceDeliveryInput = operations["adminUpdateDeviceDelivery"]["requestBody"]["content"]["application/json"];
export type LoRaWANGatewayConnection = Schema<"LoRaWANV2GatewayConnection">;
export type LoRaWANGatewayActivity = Schema<"LoRaWANV2GatewayActivity">;
export type LoRaWANV2GatewayInfo = Schema<"LoRaWANV2ReportedInfo">;
export type DeviceNodeTarget = Schema<"DeviceNodeTarget">;
export type DeviceInteractionContext = Schema<"DeviceInteractionContext">;
export type DeviceChild = Schema<"DeviceChild">;
const autoCodes = new Set(["telemetry","image_capture","configurable","video_stream","ndvi_processing"]);
export function isDerivedCapability(code: unknown) { return autoCodes.has(String(code)); }

export type ImageType = Schema<"ImageType">;
export type AdminImageChannel = Schema<"AdminImageChannel">;
export type ImageTypeUpdate = Schema<"ImageTypeUpdate">;
export type DataStream = Schema<"DataStream"> & { computed?: boolean };
export type AtlasConfig = Schema<"AtlasConfig">;
export type AtlasView = Schema<"AtlasView">;
export type AtlasSaveRequest = Schema<"AtlasSaveRequest">;
export type DeviceMetadata = {
  id: string;
  device_id: string;
  key: string;
  name: string;
  value_type: "number" | "string" | "boolean";
  value: number | string | boolean;
  unit?: string;
  created_at: string;
  updated_at: string;
};
export type DeviceMetadataInput = Pick<DeviceMetadata, "key" | "name" | "value_type" | "value"> & { unit?: string };
export type ComputedDataStream = {
  data_stream_id: string;
  device_id: string;
  code: string;
  name: string;
  unit?: string;
  status: "active" | "disabled" | "archived";
  formula: string;
  referenced_stream_codes: string[];
  referenced_metadata_keys: string[];
  enabled: boolean;
  created_at: string;
  updated_at: string;
};
export type TelemetryPoint = Schema<"TelemetryPoint">;
export type TelemetrySeries = Schema<"TelemetrySeries">;

function runtimeHistory(admin:boolean){
  return async (deviceId:string,metric:import("./runtime-status").StatusMetric,range:{startTime:string;endTime:string})=>{
    if(metric!=="battery" && metric!=="signal")throw new Error("不支持的运行状态");
    const result=await request<Schema<"DeviceRuntimeHistory">>(
      `/api/v1/${admin?"admin/":""}devices/${encodeURIComponent(deviceId)}/runtime/history${queryString({metric,start_time:range.startTime,end_time:range.endTime})}`
    );
    // Local chart identifier only. Source attributes have no platform stream binding.
    const series:TelemetrySeries={data_stream_id:metric,code:metric,name:metric,points:result.points,
      source_count:result.points.length,returned_count:result.points.length,sampled:false,complete:true};
    return [series];
  };
}
export type TelemetryQueryResponse = Schema<"TelemetryQueryResponse">;
export type EarliestDeviceData = Schema<"EarliestDeviceTelemetryResponse">;
export type MediaItem = Schema<"MediaItem">;
export type MediaListResponse = Schema<"MediaListResponse">;
export type CameraLiveSession = Schema<"CameraLiveSessionResponse">;
export type Dataset = Schema<"Dataset">;
export type ExportJob = Schema<"ExportJob">;
export type THCPNLatestAttributesResponse = Schema<"THCPNLatestAttributesResponse">;
export type THCPNDeviceRuntimeBatchResponse = Schema<"THCPNDeviceRuntimeBatchResponse">;
export type THCPNDeviceLogListResponse = Schema<"THCPNDeviceLogListResponse">;
export type THCPNDeviceLogAccessResponse = Schema<"THCPNDeviceLogAccessResponse">;
export type StandardMetric = Schema<"StandardMetric">;
export type ObservationDetails = Schema<"ObservationDetails">;
export type ObservationField = Schema<"ObservationField">;
export type ObservationFieldChange = Schema<"ObservationFieldChange">;
export type SensorTemplateCandidate = Schema<"SensorTemplateCandidate">;
export type SensorTemplate = Schema<"SensorTemplate">;
export type SensorMetric = Schema<"SensorMetric">;
export type SensorTemplateListResponse = Schema<"SensorTemplateListResponse">;
export type SensorTemplateRequest = Schema<"SensorTemplateRequest">;
export type LoRaWANV2TemplateSensorConfigRequest = Schema<"LoRaWANV2TemplateSensorConfigRequest">;
export type LoRaWANV2AdvancedSensorConfigRequest = Schema<"LoRaWANV2AdvancedSensorConfigRequest">;
export type SamplingProfile = Schema<"SamplingProfileResponse">;
export type UpdateSamplingProfile = Schema<"UpdateSamplingProfileRequest">;
export type DeviceCaptureConfig = Schema<"DeviceCaptureConfig">;
export type DeviceCaptureField = Schema<"DeviceCaptureField">;
export type DeviceCaptureItem = Schema<"DeviceCaptureItem">;
export type UpdateDeviceCaptureConfig = Schema<"UpdateDeviceCaptureConfig">;
export type WorkspaceNodeSensorConfig = Schema<"WorkspaceNodeSensorConfig">;
export type UpdateWorkspaceNodeSensorConfig = Schema<"UpdateWorkspaceNodeSensorConfig">;
export type CaptureConfigSaveResult = Schema<"CaptureConfigSaveResult">;
export type DevicePublicAccess = Schema<"DevicePublicAccess">;
export type PublicDevice = Schema<"PublicDevice">;
export type PublicDeviceStream = Schema<"PublicDeviceStream">;
export type DeviceClaimCredential = {
  asset_no?: string;
  device_id: string;
  device_name: string;
  device_type: string;
  claim_slug?: string;
  claim_path?: string;
  manual_code?: string;
  printed_at?: string;
  created_at: string;
  child_count: number;
  is_assigned: boolean;
  is_claimable: boolean;
};
export type DeviceClaimResult = {
  device_id: string;
  assignment_id: string;
  workspace_id: string;
  device_name: string;
  device_type: string;
  child_count: number;
};
export type LoginResponse = Schema<"LoginResponse">;
export type AdminUser = {
  id: string;
  name: string;
  email: string;
  status: "active" | "disabled";
  last_login_at?: string;
  created_at?: string;
  updated_at?: string;
};
export type AdminLoginResponse = {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  refresh_expires_in: number;
  admin: AdminUser;
};

export type ApiEnvelope<T> = T & { request_id?: string };
export type ListResponse<T> = { items: T[]; total?: number; page?: number; page_size?: number };
export type FirmwareReleaseTarget = {
  id: string; release_id: string; device_id: string; device_name: string; workspace_name?: string;
  data_source_id: string; gateway_sn: string; external_device_id?: number; upstream_firmware_id?: number;
  status: "pending" | "publishing" | "completed" | "failed"; retry_count: number;
  error_message?: string; published_at?: string; created_at: string; updated_at: string;
};
export type FirmwareRelease = {
  id: string; firmware_id?: string; original_filename: string; object_key: string; public_url: string; content_type: string;
  size_bytes: number; version: string; firmware_version: number; verify_value: string;
  source_family: "thcpn" | "carbon" | "lorawan_v2"; build_id?: number;
  status: "publishing" | "partial" | "completed" | "failed"; created_by?: string;
  created_at: string; updated_at: string; targets: FirmwareReleaseTarget[];
};
export type FirmwareArtifact = Omit<FirmwareRelease, "firmware_id" | "status" | "targets" | "updated_at"> & {
  data_source_id: string; data_source_name: string; device_type: string; product_id?: string; archived: boolean;
};
export type FirmwareCandidate = Schema<"FirmwareCandidate">;
export type JsonRecord = Record<string, unknown>;
export type ProcessingProcessor = {
  code: string; version: string; name: string; description: string;
  manifest: { category?: "image" | "timeseries"; required_capability?: string; execution?: JsonRecord; alignment?: { mode?: string; tolerance_seconds?: number }; inputs?: Array<{ code: string; name: string; kind: string; image_type?: ImageType; required?: boolean; ui?: { calibration_board?: { required?: boolean; shape?: "rectangle"; label?: string } } }>; outputs?: Array<{ code: string; name: string; kind: string; unit?: string }>; triggers?: string[]; parameters?: JsonRecord; ui?: { legend?: Array<{name: string; color: string}>; analysis_roi?: { required?: boolean; shape?: "rectangle"; label?: string } } };
  enabled: boolean; synced_at: string;
};
export type ProcessingPlan = {
  id: string; code: string; name: string; description: string; status: "draft" | "published" | "disabled";
  current_version: number; published_version?: number; processor_code: string; processor_version: string;
  processor_manifest: ProcessingProcessor["manifest"]; parameters: JsonRecord; trigger: JsonRecord; target_types: Array<"device" | "site">;
  created_at: string; updated_at: string;
};
export type ProcessingPreview = {
  preview_token: string;
  outputs: Array<{ code: string; kind: string; value?: number | Record<string, number | string>; url?: string; unit?: string }>;
};
export type ProcessingTask = {
  input_issue?: string;
  id: string; workspace_id: string; name: string; description: string;
  target_type: "device" | "site"; target_id: string; target_name: string;
  status: "active" | "paused" | "archived"; current_version: number;
  processor_code: string; processor_version: string;
  plan_id?: string; plan_version?: number; plan_name?: string; plan_snapshot?: JsonRecord;
  processor_manifest: ProcessingProcessor["manifest"]; config: JsonRecord; trigger: JsonRecord;
  start_at: string; inputs?: Array<JsonRecord>; outputs?: Array<{ code: string; name: string; kind: string; unit?: string; content_type?: string }>; created_at: string; updated_at: string;
  last_execution_status?: string; last_execution_at?: string;
};
export type ProcessingResult = {
  id: string; output_code: string; kind: "metric" | "record" | "artifact";
  observed_at?: string; numeric_value?: number; unit?: string; record: JsonRecord;
  url?: string; content_type?: string; created_at: string;
};
export type ProcessingExecution = {
  id: string; task_id: string; task_version: number; input_key: string; status: string; attempt: number;
  observed_at?: string; queued_at?: string; started_at?: string; finished_at?: string;
  error_message: string; inputs?: Array<{ slot_code: string; kind: string; url?: string; observed_at?: string; metadata?: JsonRecord }>; created_at: string; results: ProcessingResult[];
};
export type WallboardTemplate = { code: string; version: number; component_key: string; name: string; description: string; cover: string; scene: "organization" | "site" | "device"; default_refresh_seconds: number; config_schema: JsonRecord; sample_data: JsonRecord; status: "published" | "unpublished"; tier: "free" | "premium"; display_price: string; contact_copy: string; can_create: boolean };
export type Wallboard = { id: string; workspace_id: string; name: string; template_code: string; template_version: number; template_name: string; component_key: string; config: { device_id?: string; device_ids?: string[]; telemetry_stream_ids?: string[]; comparison_stream?: string; image_stream_ids?: string[]; trend_hours?: number }; status: "active" | "archived"; created_by: string; created_at: string; updated_at: string };
export type WallboardDevice = { id: string; name: string; status: string; device_type: string; site_id?: string; site_name?: string; latitude?: number; longitude?: number; location_source: "device" | "site" | "unconfigured"; battery?: number; signal?: number; last_reported_at?: string; runtime_error?: string };
export type WallboardSnapshot = { generated_at: string; workspace: { id: string; name: string }; sites: Array<{ id: string; name: string; latitude?: number; longitude?: number }>; devices: WallboardDevice[]; metrics: Array<{ data_stream_id: string; device_id: string; name: string; unit?: string; latest_value?: number; latest_at?: string; points: Array<{ ts: string; value: number }> }>; images: Array<{ data_stream_id: string; name: string; items: MediaItem[] }> };
export type AlertRule = { id:string;workspace_id:string;name:string;type:"telemetry_threshold"|"device_offline";severity:"warning"|"critical";device_id:string;device_name:string;data_stream_id?:string;data_stream_name?:string;unit?:string;condition_mode?:"above"|"below"|"outside";lower?:number;upper?:number;duration_seconds:number;recovery_delta:number;offline_after_seconds?:number;channels:Array<"in_app"|"email">;recipient_user_ids:string[];enabled:boolean;effective_status:"active"|"disabled"|"paused_plan";evaluation_state:"normal"|"pending"|"firing";last_evaluated_at?:string;last_observed_at?:string;last_value?:number;last_error?:string;created_at:string;updated_at:string };
export type AlertEvent = { id:string;rule_id:string;rule_name:string;workspace_id:string;device_id:string;device_name:string;data_stream_id?:string;data_stream_name?:string;unit?:string;severity:"warning"|"critical";title:string;content:string;trigger_value?:number;trigger_observed_at?:string;triggered_at:string;resolved_at?:string;resolved_value?:number;acknowledged_at?:string;acknowledged_by?:string };
export type CarbonNodeStatus = Schema<"CarbonNodeStatus">;
export type CarbonOverview = Schema<"CarbonOverview">;
export type CarbonFluxPoint = {
  node_id: number;
  period: string;
  period_at: string;
  field: string;
  nee?: number;
  er?: number;
  gpp?: number;
};
export type CarbonFluxResponse = {
  device_id: string;
  node_id: number;
  field: string;
  start: string;
  end: string;
  points: CarbonFluxPoint[];
};
export type CarbonPeriodSummary = {
  node_id: number;
  period: string;
  period_at: string;
  fields: string[];
  flux_fields: string[];
};
export type CarbonSensorSample = {
  ts: string;
  co2?: number;
  temperature?: number;
  humidity?: number;
  temp_l?: number;
  humi_l?: number;
  temp_b?: number;
  humi_b?: number;
  stemp?: number;
  shumi?: number;
};
export type CarbonRawPhase = {
  room: "light" | "black" | string;
  field: string;
  start_at?: string;
  end_at?: string;
  samples: number;
  complete: boolean;
  points: CarbonSensorSample[];
};
export type CarbonPeriodDetail = {
  device_id: string;
  external_device_id: number;
  node_id: number;
  period: string;
  period_at: string;
  field: string;
  flux?: { field: string; nee?: number; er?: number; gpp?: number };
  phases: CarbonRawPhase[];
  warnings?: string[];
};

const queryString = (
  values: Record<string, string | number | boolean | undefined | null>,
) => {
  const params = new URLSearchParams();
  Object.entries(values).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "")
      params.set(key, String(value));
  });
  const value = params.toString();
  return value ? `?${value}` : "";
};

const jsonRequest = <T>(path: string, method: string, body?: unknown) =>
  request<T>(path, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const adminReasonRequest = <T>(path: string, method: string, reason: string, body?: JsonRecord) =>
  jsonRequest<T>(path, method, { ...body, reason: reason.trim() });

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly requestId?: string;
  readonly details?: unknown;

  constructor(
    message: string,
    status: number,
    requestId?: string,
    details?: unknown,
    code?: string,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.details = details;
  }
}

export const apiErrorEvent = "thcpn:api-error";

const isAbortError = (error: unknown) =>
  (typeof DOMException !== "undefined" && error instanceof DOMException && error.name === "AbortError") ||
  (error instanceof Error && error.name === "AbortError");

const notifyApiError = (error: unknown) => {
  if (isAbortError(error)) return;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(apiErrorEvent, { detail: error }));
  }
};

type TokenPair = { accessToken: string; refreshToken: string };

const tokenKey = "thcpn.auth.tokens";
const adminTokenKey = "thcpn.admin.auth.tokens";
export const authClearedEvent = "thcpn:auth-cleared";
export const adminAuthClearedEvent = "thcpn:admin-auth-cleared";
const isAdminContext = () => typeof window !== "undefined" && window.location.pathname.startsWith("/admin");
const baseUrl =
  (import.meta as ImportMeta & { env?: Record<string, string> }).env
    ?.VITE_API_BASE_URL ?? "";

export const openApiDocsUrl = `${baseUrl}/api/v1/open/docs`;

export const authStorage = {
  read(): TokenPair | null {
    try {
      const raw = localStorage.getItem(tokenKey);
      return raw ? (JSON.parse(raw) as TokenPair) : null;
    } catch {
      return null;
    }
  },
  write(tokens: TokenPair) {
    localStorage.setItem(tokenKey, JSON.stringify(tokens));
  },
  clear() {
    localStorage.removeItem(tokenKey);
    window.dispatchEvent(new Event(authClearedEvent));
  },
};

export const adminAuthStorage = {
  read(): TokenPair | null {
    try {
      const raw = localStorage.getItem(adminTokenKey);
      return raw ? (JSON.parse(raw) as TokenPair) : null;
    } catch {
      return null;
    }
  },
  write(tokens: TokenPair) { localStorage.setItem(adminTokenKey, JSON.stringify(tokens)); },
  clear() { localStorage.removeItem(adminTokenKey); window.dispatchEvent(new Event(adminAuthClearedEvent)); },
};

const parseResponse = async (response: Response) => {
  const requestId = response.headers.get("x-request-id") ?? undefined;
  const text = await response.text();
  let body: any = undefined;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = text;
  }
  if (!response.ok) {
    const rawCandidate =
      body?.error?.message ??
      body?.message ??
      (typeof body?.error === "string" ? body.error : undefined);
    const trimmedCandidate =
      typeof rawCandidate === "string" ? rawCandidate.trim() : "";
    const statusText = response.statusText?.trim() ?? "";
    const message = trimmedCandidate || statusText || `HTTP ${response.status}`;
    throw new ApiError(
      message,
      response.status,
      body?.error?.request_id ?? body?.request_id ?? requestId,
      body,
      body?.error?.code ?? body?.code,
    );
  }
  return { body, requestId };
};

export type DeviceDeletion = {
  allowed: boolean;
  reasons: string[];
  state: "eligible" | "blocked" | "deleted" | "unknown" | "partial";
  name: string;
  confirmation: string;
  device_type: string;
  scope: string;
  expected_id: number;
  operation_id?: string;
};

export type AdminQueueSnapshot = Schema<"AdminQueueSnapshot">;
export type WorkspaceTrafficRow = Schema<"WorkspaceTrafficRow">;
export type BrowserImageUsage = Schema<"BrowserImageUsage">;

// Capture only successful media responses from the signed-in platform application.
let imageListener: ((data: unknown) => void) | undefined;
export function observeImageResponses(listener: (data: unknown) => void) {
  imageListener = listener;
  return () => { if (imageListener === listener) imageListener = undefined; };
}

// Optional analytics must never trigger the interactive refresh/logout flow.
export async function reportImageUsage(workspace: string, usage: BrowserImageUsage) {
  const token = authStorage.read()?.accessToken;
  if (!token || isAdminContext()) return;
  await fetch(`${baseUrl}/api/v1/workspaces/${encodeURIComponent(workspace)}/traffic/images`, {
    method: "POST", keepalive: true, body: JSON.stringify(usage),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  });
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  retry = true,
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (
    init.body &&
    !(typeof FormData !== "undefined" && init.body instanceof FormData) &&
    !headers.has("Content-Type")
  )
    headers.set("Content-Type", "application/json");
  const adminRequest = isAdminContext();
  const observe = !adminRequest && /\/(media|profile|snapshot)(?:[/?]|$)/.test(path) ? imageListener : undefined;
  const storage = adminRequest ? adminAuthStorage : authStorage;
  const tokens = storage.read();
  if (tokens?.accessToken)
    headers.set("Authorization", `Bearer ${tokens.accessToken}`);

  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, { ...init, headers });
  } catch (error) {
    notifyApiError(error);
    throw error;
  }
  try {
    const { body } = await parseResponse(response);
    if (observe && imageListener === observe) observe(body);
    return body as T;
  } catch (error) {
    if (
      error instanceof ApiError &&
      error.status === 401 &&
      error.message !== "current password is incorrect" &&
      retry &&
      tokens?.refreshToken
    ) {
      try {
        const refreshed = await request<{ access_token: string; refresh_token: string }>(
          adminRequest ? "/api/v1/admin/auth/refresh" : "/api/v1/auth/refresh",
          {
            method: "POST",
            body: JSON.stringify({ refresh_token: tokens.refreshToken }),
          },
          false,
        );
        storage.write({
          accessToken: refreshed.access_token,
          refreshToken: refreshed.refresh_token,
        });
        return request<T>(path, init, false);
      } catch {
        storage.clear();
      }
    }
    notifyApiError(error);
    throw error;
  }
}

async function anonymousRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(`${baseUrl}${path}`, { ...init, headers, credentials: "same-origin" });
  const { body } = await parseResponse(response);
  return body as T;
}

async function download(path: string, init: RequestInit = {}): Promise<Blob> {
  const headers = new Headers(init.headers);
  const storage = isAdminContext() ? adminAuthStorage : authStorage;
  const tokens = storage.read();
  if (tokens?.accessToken)
    headers.set("Authorization", `Bearer ${tokens.accessToken}`);
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, { ...init, headers });
  } catch (error) {
    notifyApiError(error);
    throw error;
  }
  if (!response.ok) {
    try {
      await parseResponse(response);
    } catch (error) {
      notifyApiError(error);
      throw error;
    }
  }
  return response.blob();
}

export const formatApiError = (error: unknown) => {
  const english = typeof document !== "undefined" && document.documentElement.lang === "en-US";
  if (error instanceof ApiError) {
    const admin = isAdminContext();
    const messages: Record<string, { zh: string; en: string }> = {
      invalid_argument: { zh: "请求参数不正确", en: "Invalid request parameters" },
      unauthorized: { zh: "登录状态已失效，请重新登录", en: "Your session has expired. Please sign in again" },
      permission_denied: { zh: "没有执行此操作的权限", en: "You do not have permission for this action" },
      not_found: { zh: "请求的资源不存在", en: "The requested resource was not found" },
      conflict: { zh: "当前状态不允许此操作，请刷新查看最新状态", en: "This action is unavailable in the current state. Refresh and check the latest status" },
      rate_limited: { zh: "操作过于频繁，请稍后重试", en: "Too many requests. Try again later" },
      data_source_error: admin
        ? { zh: "数据源暂时不可用，请检查数据源连接配置或结合请求编号查看平台日志", en: "The data source is temporarily unavailable. Check the data source connection or inspect platform logs with the request ID" }
        : { zh: "数据源暂时不可用，请稍后重试；如持续失败，请联系系统管理员检查连接", en: "The data source is temporarily unavailable. Try again later or ask an administrator to check the connection" },
      internal: admin
        ? { zh: "服务暂时不可用，请重试或结合请求编号查看平台日志", en: "The service is temporarily unavailable. Try again or inspect platform logs with the request ID" }
        : { zh: "服务暂时不可用，请稍后重试；如持续失败，请提供请求编号联系管理员", en: "The service is temporarily unavailable. Try again later or contact support with the request ID" },
      service_unavailable: { zh: "服务暂时不可用，请稍后重试", en: "The service is temporarily unavailable. Try again later" },
      export_too_large: { zh: "导出范围过大，请缩短时间范围或减少设备数量", en: "The export is too large. Select fewer devices or a shorter time range" },
    };
    const statusFallbacks: Record<number, { zh: string; en: string }> = {
      400: messages.invalid_argument,
      401: messages.unauthorized,
      403: messages.permission_denied,
      404: messages.not_found,
      409: messages.conflict,
      413: { zh: "上传内容过大，超出服务器限制，请压缩或缩小范围后重试", en: "The uploaded payload is too large. Reduce the size and try again" },
      429: messages.rate_limited,
      500: messages.internal,
      502: messages.service_unavailable,
      503: messages.service_unavailable,
      504: { zh: "服务响应超时，请稍后重试", en: "The server timed out. Please try again later" },
    };
    const normalizedCode = error.code?.toLowerCase();
    const localized = normalizedCode ? messages[normalizedCode] : statusFallbacks[error.status];
    const envelope = error.details as { error?: { details?: { reason?: string; retry_after_seconds?: number; locked_until?: string; field?: string; maximum?: number; actual?: number; unit?: string } } } | undefined;
    const detail = envelope?.error?.details;
    const rawMsg = error.message.trim();
    const known = publicErrorMessages[rawMsg];
    const limitMessage = formatLimitError(detail, english);
    const locked = detail?.reason === "ACCOUNT_LOCKED" || ["account is temporarily locked", "administrator account is temporarily locked"].includes(rawMsg);
    const seconds = detail?.retry_after_seconds;
    const genericFallback = admin
      ? (english ? "The request failed. Try again or inspect platform logs with the request ID" : "操作未完成，请重试或结合请求编号查看平台日志")
      : (english ? "The request failed. Try again or contact support with the request ID" : "操作未完成，请重试；如持续失败，请提供请求编号联系管理员");
    let message = localized?.[english ? "en" : "zh"] ?? genericFallback;
    if (error.status < 500 || normalizedCode === "assistant_provider_error") {
      const isGenericHttpText = !rawMsg || /^HTTP \d{3}$/.test(rawMsg);
      if (known) message = english ? rawMsg : known;
      else if (!isGenericHttpText && (normalizedCode === "invalid_argument" || /[\u3400-\u9fff]/.test(rawMsg))) message = rawMsg;
      else if (!normalizedCode && !isGenericHttpText && !statusFallbacks[error.status]) message = rawMsg;
      if (limitMessage) message = limitMessage;
      if (locked) {
        const minutes = typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds / 60) : undefined;
        message = english
          ? `Account temporarily locked.${minutes ? ` Try again in ${minutes} minute(s).` : " Please try again later."}`
          : `账号暂时锁定，${minutes ? `请在约 ${minutes} 分钟后重试` : "请稍后重试"}；如忘记密码，请重置密码或联系管理员`;
      }
    }
    return {
      message,
      code: error.code,
      requestId: error.requestId,
      status: error.status,
    };
  }
  return {
    message: error instanceof Error && !/failed to fetch|fetch failed|networkerror|network request failed|load failed/i.test(error.message)
      ? error.message
      : english
        ? "Unable to connect. Check your network and try again"
        : "网络连接失败，请检查网络后重试",
    code: undefined,
    requestId: undefined,
    status: 0,
  };
};

export const formatApiErrorText = (error: unknown) => {
  const item = formatApiError(error);
  if (!item.requestId) return item.message;
  const english = typeof document !== "undefined" && document.documentElement.lang === "en-US";
  return english ? `${item.message} (Request ID: ${item.requestId})` : `${item.message}（请求编号：${item.requestId}）`;
};

export type SystemSettingField = {key:string;group:string;label:string;default:number;min:number;max:number;unit:string;kind?:"switch"};
export type SystemPolicy = {values:Record<string,number>;version:number;billing_enabled:boolean;public_base_url:string;updated_at?:string};
export type SystemSettings = SystemPolicy & {defaults:Record<string,number>;fields:SystemSettingField[];default_public_base_url?:string};
export type SystemSettingsChange = {id:number;actor_name:string;before:Record<string,number>;after:Record<string,number>;before_public_base_url:string;after_public_base_url:string;reason:string;created_at:string};

export type AssistantQuestion = Schema<"AssistantQuestion">;
export type AssistantAnswer = Schema<"AssistantAnswer">;
export type AssistantConversation = Schema<"AssistantConversation">;
export type AssistantTranscript = Schema<"AssistantTranscript">;
const conversationsPath = (workspaceId: string, id?: string) =>
  "/api/v1/workspaces/"+encodeURIComponent(workspaceId)+"/assistant/conversations"+(id ? "/"+encodeURIComponent(id) : "");
export type AssistantConfig = Schema<"AssistantConfigInput">;
export type AssistantUsage = Schema<"AssistantUsage">;

export const api = {
  assistant: {
    status: () => request<{enabled:boolean}>("/api/v1/assistant/status"),
    conversations: (workspaceId: string, search: string, page: number) =>
      request<{items:AssistantConversation[];has_more:boolean}>(conversationsPath(workspaceId)+queryString({search,page})),
    transcript: (workspaceId: string, id: string, before = 0) =>
      request<AssistantTranscript>(conversationsPath(workspaceId,id)+queryString({before})),
    rename: (workspaceId: string, item: AssistantConversation, title: string) =>
      jsonRequest<AssistantConversation>(conversationsPath(workspaceId,item.id),"PATCH",{title,revision:item.revision}),
    remove: (workspaceId: string, item: AssistantConversation) =>
      request<{deleted:boolean}>(conversationsPath(workspaceId,item.id)+queryString({revision:item.revision}),{method:"DELETE"}),
    ask: (workspaceId: string, input: AssistantQuestion) => jsonRequest<AssistantAnswer>("/api/v1/workspaces/"+encodeURIComponent(workspaceId)+"/assistant", "POST", input),
  },
  dashboard: (workspaceId: string, days: 7 | 30 = 7) =>
    request<DashboardOverview>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/dashboard?days=${days}`),
 systemPolicy: () => request<SystemPolicy>("/api/v1/system/policy", {}, false),
  health: () => request<{ status: string }>("/healthz", {}, false),
  ready: () => request<{ status: string }>("/readyz", {}, false),
  metrics: () => request<string>("/metrics", {}, false),
  downloadSignedObject: (params: JsonRecord) =>
    download(
      `/api/v1/objects/download${queryString(params as Record<string, string | number | boolean>)}`,
    ),
  auth: {
    loginVisuals: () => request<ListResponse<LoginVisual>>("/api/v1/auth/login-visuals", {}, false),
    login: (payload: {
      identifier: string;
      password: string;
      mfa_code?: string;
    }) =>
      request<LoginResponse>(
        "/api/v1/auth/password/login",
        { method: "POST", body: JSON.stringify(payload) },
        false,
      ),
    demoLogin: (payload: { username: string; password: string; mfa_code?: string }) =>
      request<LoginResponse>("/api/v1/auth/demo/login", { method: "POST", body: JSON.stringify(payload) }, false),
    register: (payload: {
      name: string;
      phone?: string;
      email?: string;
      password: string;
    }) =>
      request<LoginResponse>(
        "/api/v1/auth/password/register",
        { method: "POST", body: JSON.stringify(payload) },
        false,
      ),
    smsSend: (payload: { phone: string }) =>
      jsonRequest<SendCodeResponse>("/api/v1/auth/sms/send", "POST", payload),
    smsLogin: (payload: JsonRecord) =>
      jsonRequest<LoginResponse>("/api/v1/auth/sms/login", "POST", payload),
    smsRegister: (payload: JsonRecord) =>
      jsonRequest<LoginResponse>("/api/v1/auth/sms/register", "POST", payload),
    devRegister: (payload: JsonRecord) =>
      jsonRequest<JsonRecord>("/api/v1/auth/register", "POST", payload),
    refresh: (refreshToken: string) =>
      jsonRequest<LoginResponse>("/api/v1/auth/refresh", "POST", {
        refresh_token: refreshToken,
      }),
    completeInitialPassword: (payload: { password_change_token: string; password: string }) =>
      jsonRequest<LoginResponse>("/api/v1/auth/password/complete-initial", "POST", payload),
    changePassword: (payload: { current_password: string; new_password: string }) =>
      jsonRequest<{ signed_out: boolean }>("/api/v1/auth/password/change", "POST", payload),
    sendPasswordResetCode: (phone: string) =>
      jsonRequest<SendCodeResponse>("/api/v1/auth/password/reset/send", "POST", { phone }),
    resetPassword: (payload: { phone: string; code: string; new_password: string }) =>
      jsonRequest<{ reset: boolean }>("/api/v1/auth/password/reset", "POST", payload),
    logout: (refreshToken?: string) =>
      jsonRequest<void>(
        "/api/v1/auth/logout",
        "POST",
        refreshToken ? { refresh_token: refreshToken } : {},
      ),
    sessions: () => request<ListResponse<AuthSession>>("/api/v1/auth/sessions"),
    revokeSession: (id: string) =>
      request<void>(`/api/v1/auth/sessions/${encodeURIComponent(id)}`, {
        method: "DELETE",
      }),
    sendEmailCode: (email: string) =>
      jsonRequest<SendCodeResponse>("/api/v1/auth/email/send", "POST", {
        email,
      }),
    verifyEmailCode: (email: string, code: string) =>
      jsonRequest<{ user: User }>("/api/v1/auth/email/verify", "POST", {
        email,
        code,
      }),
    mfaStatus: () => request<MfaStatus>("/api/v1/auth/mfa"),
    mfaSetup: () =>
      jsonRequest<TotpSetup>("/api/v1/auth/mfa/totp/setup", "POST", {}),
    mfaEnable: (code: string) =>
      jsonRequest<MfaStatus>("/api/v1/auth/mfa/totp/enable", "POST", { code }),
    mfaDisable: (code: string) =>
      jsonRequest<void>("/api/v1/auth/mfa/totp", "DELETE", { code }),
  },
  adminAuth: {
    login: (payload: { email: string; password: string }) =>
      request<AdminLoginResponse>("/api/v1/admin/auth/password/login", { method: "POST", body: JSON.stringify(payload) }, false),
    refresh: (refreshToken: string) =>
      request<AdminLoginResponse>("/api/v1/admin/auth/refresh", { method: "POST", body: JSON.stringify({ refresh_token: refreshToken }) }, false),
    logout: (refreshToken?: string) =>
      request<void>("/api/v1/admin/auth/logout", { method: "POST", body: JSON.stringify({ refresh_token: refreshToken ?? "" }) }, false),
    changePassword: (payload: { current_password: string; new_password: string }) =>
      jsonRequest<{ signed_out: boolean }>("/api/v1/admin/auth/password/change", "POST", payload),
    me: () => request<{ admin: AdminUser }>("/api/v1/admin/me"),
  },
  me: Object.assign(
    () => request<{ user: User }>("/api/v1/me"),
    {
      get: () => request<{ user: User }>("/api/v1/me"),
      update: (payload: { name: string }) => jsonRequest<{ user: User }>("/api/v1/me", "PATCH", payload),
    },
  ),
  workspaces: {
    list: () =>
      request<ListResponse<WorkspaceWithMembership>>("/api/v1/workspaces"),
    create: (payload: { name: string; organization_type: string }) =>
      request<WorkspaceWithMembership>("/api/v1/workspaces", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    update: (workspaceId: string, payload: { name: string }) =>
      jsonRequest<WorkspaceWithMembership>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}`, "PATCH", payload),
    billing: (workspaceId: string) => request<WorkspaceBillingSummary>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/billing`),
    apiKeys: (workspaceId: string, page = 1, signal?: AbortSignal) => request<WorkspaceApiKeyList>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/api-keys?page=${page}`, { signal, cache: "no-store" }),
    createApiKey: (workspaceId: string, payload: Schema<"CreateWorkspaceApiKeyRequest">) => jsonRequest<WorkspaceApiKeyCreated>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/api-keys`, "POST", payload),
    revokeApiKey: (workspaceId: string, keyId: string) => request<void>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/api-keys/${encodeURIComponent(keyId)}`, { method: "DELETE" }),
    adminList: (filters: JsonRecord = {}) =>
      request<ListResponse<JsonRecord>>(`/api/v1/admin/workspaces${queryString(filters as Record<string, string | number | boolean>)}`),
  },
  atlas: {
    list: (workspaceId: string) => request<ListResponse<AtlasView> & { can_manage: boolean }>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/wallboards`),
    get: (workspaceId: string, id: string) => request<AtlasView>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/wallboards/${encodeURIComponent(id)}`),
    create: (workspaceId: string, payload: AtlasSaveRequest) => jsonRequest<AtlasView>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/wallboards`, "POST", payload),
    update: (workspaceId: string, id: string, payload: AtlasSaveRequest) => jsonRequest<AtlasView>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/wallboards/${encodeURIComponent(id)}`, "PUT", payload),
    archive: (workspaceId: string, id: string) => request<void>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/wallboards/${encodeURIComponent(id)}`, { method: "DELETE" }),
  },
  adminAtlas: {
    options: () => request<{sites: JsonRecord[]; projects: JsonRecord[]}>("/api/v1/admin/wallboard-options"),
    list: (_scope: string) => request<ListResponse<AtlasView> & { can_manage: boolean }>(`/api/v1/admin/wallboards`),
    get: (_scope: string, id: string) => request<AtlasView>(`/api/v1/admin/wallboards/${encodeURIComponent(id)}`),
    create: (_scope: string, payload: AtlasSaveRequest) => jsonRequest<AtlasView>(`/api/v1/admin/wallboards`, "POST", payload),
    update: (_scope: string, id: string, payload: AtlasSaveRequest) => jsonRequest<AtlasView>(`/api/v1/admin/wallboards/${encodeURIComponent(id)}`, "PUT", payload),
    archive: (_scope: string, id: string) => request<void>(`/api/v1/admin/wallboards/${encodeURIComponent(id)}`, { method: "DELETE" }),
  },
  wallboards: {
    templates: () => request<ListResponse<WallboardTemplate>>("/api/v1/wallboard-templates"),
    preview: (code: string) => request<{ template: WallboardTemplate; snapshot: WallboardSnapshot }>(`/api/v1/wallboard-templates/${encodeURIComponent(code)}/preview`),
    list: (workspaceId: string) => request<ListResponse<Wallboard>>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/wallboards`),
    get: (workspaceId: string, id: string) => request<Wallboard>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/wallboards/${encodeURIComponent(id)}`),
    create: (workspaceId: string, payload: JsonRecord) => jsonRequest<Wallboard>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/wallboards`, "POST", payload),
    update: (workspaceId: string, id: string, payload: JsonRecord) => jsonRequest<Wallboard>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/wallboards/${encodeURIComponent(id)}`, "PUT", payload),
    archive: (workspaceId: string, id: string) => request<void>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/wallboards/${encodeURIComponent(id)}`, { method: "DELETE" }),
    snapshot: (workspaceId: string, id: string) => request<WallboardSnapshot>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/wallboards/${encodeURIComponent(id)}/snapshot`),
  },
  alerts: {
    rules: (workspaceId:string) => request<ListResponse<AlertRule>>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/alert-rules`),
    createRule: (workspaceId:string,payload:JsonRecord) => jsonRequest<AlertRule>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/alert-rules`,"POST",payload),
    updateRule: (workspaceId:string,id:string,payload:JsonRecord) => jsonRequest<AlertRule>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/alert-rules/${encodeURIComponent(id)}`,"PATCH",payload),
    archiveRule: (workspaceId:string,id:string) => request<void>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/alert-rules/${encodeURIComponent(id)}`,{method:"DELETE"}),
    events: (workspaceId:string,filters:Record<string,string|undefined>={}) => request<ListResponse<AlertEvent>>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/alert-events${queryString(filters)}`),
    acknowledge: (workspaceId:string,id:string) => jsonRequest<AlertEvent>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/alert-events/${encodeURIComponent(id)}/acknowledge`,"POST",{}),
  },
  notifications: {
    list: (workspaceId?: string, limit = 50) => request<JsonRecord>(`/api/v1/notifications${queryString({ workspace_id: workspaceId, limit })}`),
    read: (id: string) => jsonRequest<void>(`/api/v1/notifications/${encodeURIComponent(id)}/read`, "POST", {}),
    readAll: (workspaceId?: string) => jsonRequest<void>(`/api/v1/notifications/read-all${queryString({ workspace_id: workspaceId })}`, "POST", {}),
    announcements: (workspaceId?: string) => request<JsonRecord>(`/api/v1/announcements${queryString({ workspace_id: workspaceId })}`),
    readAnnouncement: (id: string) => jsonRequest<void>(`/api/v1/announcements/${encodeURIComponent(id)}/read`, "POST", {}),
  },
  projects: {
    list: (workspaceId: string) =>
      request<ListResponse<JsonRecord>>(
        `/api/v1/projects${queryString({ workspace_id: workspaceId })}`,
      ),
    adminList: (workspaceId?: string) =>
      request<ListResponse<JsonRecord>>(
        `/api/v1/admin/projects${queryString({ workspace_id: workspaceId })}`,
      ),
    get: (id: string) =>
      request<JsonRecord>(`/api/v1/projects/${encodeURIComponent(id)}`),
    create: (payload: JsonRecord) =>
      jsonRequest<JsonRecord>(isAdminContext() ? "/api/v1/admin/projects" : "/api/v1/projects", "POST", payload),
    update: (id: string, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(
        `${isAdminContext() ? "/api/v1/admin/projects" : "/api/v1/projects"}/${encodeURIComponent(id)}`,
        "PATCH",
        payload,
      ),
  },
  sites: {
    list: (workspaceId: string, projectId?: string) =>
      request<ListResponse<JsonRecord>>(
        `/api/v1/sites${queryString({ workspace_id: workspaceId, project_id: projectId })}`,
      ),
    adminList: (workspaceId?: string, projectId?: string) =>
      request<ListResponse<JsonRecord>>(
        `/api/v1/admin/sites${queryString({ workspace_id: workspaceId, project_id: projectId })}`,
      ),
    get: (id: string) =>
      request<JsonRecord>(`/api/v1/sites/${encodeURIComponent(id)}`),
    create: (payload: JsonRecord) =>
      jsonRequest<JsonRecord>(isAdminContext() ? "/api/v1/admin/sites" : "/api/v1/sites", "POST", payload),
    update: (id: string, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(
        `${isAdminContext() ? "/api/v1/admin/sites" : "/api/v1/sites"}/${encodeURIComponent(id)}`,
        "PATCH",
        payload,
      ),
    environment: (id: string) => request<SiteEnvironment>(`${isAdminContext() ? "/api/v1/admin/sites" : "/api/v1/sites"}/${encodeURIComponent(id)}/environment`),
    updateEnvironment: (id: string, payload: JsonRecord) => jsonRequest<SiteEnvironment>(`${isAdminContext() ? "/api/v1/admin/sites" : "/api/v1/sites"}/${encodeURIComponent(id)}/environment`, "PATCH", payload),
  },
  members: {
    list: (workspaceId: string) =>
      request<ListResponse<JsonRecord>>(
        `${isAdminContext() ? "/api/v1/admin/workspaces" : "/api/v1/workspaces"}/${encodeURIComponent(workspaceId)}/members`,
      ),
    add: (workspaceId: string, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(
        `${isAdminContext() ? "/api/v1/admin/workspaces" : "/api/v1/workspaces"}/${encodeURIComponent(workspaceId)}/members`,
        "POST",
        payload,
      ),
    update: (workspaceId: string, memberId: string, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(
        `${isAdminContext() ? "/api/v1/admin/workspaces" : "/api/v1/workspaces"}/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(memberId)}`,
        "PATCH",
        payload,
      ),
    remove: (workspaceId: string, memberId: string) =>
      request<void>(
        `${isAdminContext() ? "/api/v1/admin/workspaces" : "/api/v1/workspaces"}/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(memberId)}`,
        { method: "DELETE" },
      ),
  },
  permissions: {
    catalog: () => request<JsonRecord>("/api/v1/permissions/catalog"),
  },
  demoDevices: {
    list: (workspaceId: string, scope: "selected" | "available" | "all", q = "", limit = 20, offset = 0) =>
      request<Schema<"DemoDeviceCatalog">>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/demo-devices${queryString({ scope, q, limit, offset })}`),
    select: (workspaceId: string, id: string) =>
      request<void>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/demo-devices/${encodeURIComponent(id)}`, { method: "PUT" }),
    remove: (workspaceId: string, id: string) =>
      request<void>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/demo-devices/${encodeURIComponent(id)}`, { method: "DELETE" }),
  },
  devices: {
    list: (
      workspaceId: string,
      filters: { projectId?: string; siteId?: string } = {},
    ) => {
      const params = new URLSearchParams({ workspace_id: workspaceId });
      if (filters.projectId) params.set("project_id", filters.projectId);
      if (filters.siteId) params.set("site_id", filters.siteId);
      return request<ListResponse<Device>>(`/api/v1/devices?${params}`);
    },
    get: (id: string) =>
      request<Device>(`/api/v1/devices/${encodeURIComponent(id)}`),
    gatewayDetails: (id:string) => request<LoRaWANGatewayDetails>(`/api/v1/devices/${encodeURIComponent(id)}/gateway-details`),
    observationStarts: (id:string,nodeIndex=0) => request<ObservationStarts>(`/api/v1/devices/${encodeURIComponent(id)}/observation-start?node_index=${nodeIndex}`),
    installation: (id: string) => request<Schema<"DeviceInstallationSummary">>(`/api/v1/devices/${encodeURIComponent(id)}/installation`),
    tags: (id: string, workspace: string) => request<{tags:string[]}>(`/api/v1/devices/${encodeURIComponent(id)}/tags?${new URLSearchParams({workspace_id:workspace})}`),
    setTags: (id: string, workspace: string, tags: string[]) => jsonRequest<{tags:string[]}>(`/api/v1/devices/${encodeURIComponent(id)}/tags?${new URLSearchParams({workspace_id:workspace})}`,"PUT",{tags}),
    runtimeHistory: runtimeHistory(false),
    latestAttributes: (id: string) =>
      request<THCPNLatestAttributesResponse>(
        `/api/v1/devices/${encodeURIComponent(id)}/attributes/latest`,
      ),
    runtime: async (deviceIds: string[]) => {
      const batches = Array.from(
        { length: Math.ceil(deviceIds.length / 200) },
        (_, index) => deviceIds.slice(index * 200, (index + 1) * 200),
      );
      const responses = await Promise.all(
        batches.map((ids) =>
          request<THCPNDeviceRuntimeBatchResponse>(
            `/api/v1/devices/runtime?${new URLSearchParams({ device_ids: ids.join(",") })}`,
          ),
        ),
      );
      return {
        items: responses.flatMap((item) => item.items),
        failures: responses.flatMap((item) => item.failures),
        refreshed_at: responses.at(-1)?.refreshed_at ?? new Date().toISOString(),
      } satisfies THCPNDeviceRuntimeBatchResponse;
    },
    update: (id: string, payload: JsonRecord) =>
      jsonRequest<Device>(
        `/api/v1/devices/${encodeURIComponent(id)}`,
        "PATCH",
        payload,
      ),
    profile: (id: string) =>
      request<DeviceProfile>(
        `/api/v1/devices/${encodeURIComponent(id)}/profile`,
      ),
    updateProfile: (id: string, payload: JsonRecord) =>
      jsonRequest<DeviceProfile>(
        `/api/v1/devices/${encodeURIComponent(id)}/profile`,
        "PATCH",
        payload,
      ),
    environment: (id: string) => request<DeviceEnvironment>(`/api/v1/devices/${encodeURIComponent(id)}/environment`),
    updateEnvironment: (id: string, payload: JsonRecord) => jsonRequest<DeviceEnvironment>(`/api/v1/devices/${encodeURIComponent(id)}/environment`, "PATCH", payload),
    taxonomy: () => request<ListResponse<DeviceTaxonomyTerm>>("/api/v1/device-taxonomy/catalog"),
    productCatalog: () => request<ProductCatalog>("/api/v1/product-catalog"),
    map: (workspaceId: string, includeChildren = false) => request<DeviceMapResult>(`/api/v1/device-map?workspace_id=${encodeURIComponent(workspaceId)}&include_children=${includeChildren}`),
    samplingProfile: (id: string) =>
      request<SamplingProfile>(
        `/api/v1/devices/${encodeURIComponent(id)}/sampling-profile`,
      ),
    updateSamplingProfile: (id: string, payload: UpdateSamplingProfile) =>
      jsonRequest<SamplingProfile>(
        `/api/v1/devices/${encodeURIComponent(id)}/sampling-profile`,
        "PATCH",
        payload,
      ),
    publicAccess: (id: string) =>
      request<DevicePublicAccess>(
        `/api/v1/devices/${encodeURIComponent(id)}/public-access`,
      ),
    updatePublicAccess: (id: string, payload: { enabled: boolean; password_enabled: boolean; password?: string }) =>
      jsonRequest<DevicePublicAccess>(
        `/api/v1/devices/${encodeURIComponent(id)}/public-access`,
        "PATCH",
        payload,
      ),
    metadata: (id: string) =>
      request<ListResponse<DeviceMetadata>>(
        `/api/v1/devices/${encodeURIComponent(id)}/metadata`,
      ),
    replaceMetadata: (id: string, items: DeviceMetadataInput[]) =>
      jsonRequest<ListResponse<DeviceMetadata>>(
        `/api/v1/devices/${encodeURIComponent(id)}/metadata`,
        "PUT",
        { items },
      ),
    computedStreams: (id: string) =>
      request<ListResponse<ComputedDataStream>>(
        `/api/v1/devices/${encodeURIComponent(id)}/computed-streams`,
      ),
    createComputedStream: (
      id: string,
      payload: { code: string; name: string; unit?: string; formula: string; enabled?: boolean },
    ) =>
      jsonRequest<ComputedDataStream>(
        `/api/v1/devices/${encodeURIComponent(id)}/computed-streams`,
        "POST",
        payload,
      ),
    updateComputedStream: (
      id: string,
      streamId: string,
      payload: Partial<{ code: string; name: string; unit: string; formula: string; enabled: boolean }>,
    ) =>
      jsonRequest<ComputedDataStream>(
        `/api/v1/devices/${encodeURIComponent(id)}/computed-streams/${encodeURIComponent(streamId)}`,
        "PATCH",
        payload,
      ),
    deleteComputedStream: (id: string, streamId: string) =>
      request<void>(
        `/api/v1/devices/${encodeURIComponent(id)}/computed-streams/${encodeURIComponent(streamId)}`,
        { method: "DELETE" },
      ),
    previewComputedStream: (
      id: string,
      payload: { formula: string; streams: Record<string, number>; metadata?: Record<string, number> },
    ) =>
      jsonRequest<{
        value: number;
        referenced_stream_codes: string[];
        referenced_metadata_keys: string[];
      }>(
        `/api/v1/devices/${encodeURIComponent(id)}/computed-streams/preview`,
        "POST",
        payload,
      ),
    uploadProfileImages: (id: string, files: File[]) => {
      const body = new FormData();
      files.forEach((file) => body.append("files", file));
      return request<ListResponse<DeviceProfileImage>>(
        `/api/v1/devices/${encodeURIComponent(id)}/profile/images`,
        { method: "POST", body },
      );
    },
    updateProfileImage: (id: string, imageId: string, payload: JsonRecord) =>
      jsonRequest<DeviceProfileImage>(
        `/api/v1/devices/${encodeURIComponent(id)}/profile/images/${encodeURIComponent(imageId)}`,
        "PATCH",
        payload,
      ),
    reorderProfileImages: (id: string, imageIds: string[]) =>
      jsonRequest<ListResponse<DeviceProfileImage>>(
        `/api/v1/devices/${encodeURIComponent(id)}/profile/images/order`,
        "PUT",
        { image_ids: imageIds },
      ),
    deleteProfileImage: (id: string, imageId: string) =>
      request<void>(
        `/api/v1/devices/${encodeURIComponent(id)}/profile/images/${encodeURIComponent(imageId)}`,
        { method: "DELETE" },
      ),
    updateNodeLocation: (id: string, index: number, location: {latitude: number | null; longitude: number | null}) => jsonRequest(`/api/v1/devices/${encodeURIComponent(id)}/nodes/${index}/location`, "PATCH", location),
    renameNode: (id: string, index: number, name: string) => jsonRequest<{name: string; custom_name: string}>(`/api/v1/devices/${encodeURIComponent(id)}/nodes/${index}`, "PATCH", {name}),
    nodeTimeConfig: (id: string, index: number) => request<LoRaWANV2TimeConfig | null>(`/api/v1/devices/${encodeURIComponent(id)}/nodes/${index}/time-config`),
    updateNodeTimeConfig: (id: string, index: number, content: string) =>
      jsonRequest<LoRaWANV2TimeConfig>(`/api/v1/devices/${encodeURIComponent(id)}/nodes/${index}/time-config`, "PATCH", { content }),
    nodeTimeConfigs: (id: string, index: number) => request<LoRaWANV2TimeConfig[]>(`/api/v1/devices/${encodeURIComponent(id)}/nodes/${index}/time-configs`),
    nodeTimeConfigDetail: (id: string, index: number, configId: number) => request<LoRaWANV2TimeConfig>(`/api/v1/devices/${encodeURIComponent(id)}/nodes/${index}/time-configs/${configId}`),
    lorawanConnection: (id:string) => request<LoRaWANGatewayConnection>(`/api/v1/devices/${encodeURIComponent(id)}/lorawan-v2/connection`),
    lorawanActivity: (id:string) => request<LoRaWANGatewayActivity>(`/api/v1/devices/${encodeURIComponent(id)}/lorawan-v2/activity`),
    lorawanInfo: (id: string) => request<LoRaWANV2GatewayInfo | null>(`/api/v1/devices/${encodeURIComponent(id)}/lorawan-v2/info`),
    nodes: (id: string, scope: "bound" | "history" | "all" = "bound") => request<Schema<"GatewayNodeList">>(`/api/v1/devices/${encodeURIComponent(id)}/nodes${queryString({scope})}`),
    nodeRuntime: (id: string, indices?: number[]) => request<{ items: NodeRuntime[]; refreshed_at: string }>(`/api/v1/devices/${encodeURIComponent(id)}/nodes/runtime${queryString({node_indices:indices?.join(",")})}`),
    reconcileConfig: (id: string) => jsonRequest<JsonRecord>(`/api/v1/devices/${encodeURIComponent(id)}/config/resync`, "POST", {}),
    captureConfig: (id: string) => request<DeviceCaptureConfig>(`/api/v1/devices/${encodeURIComponent(id)}/capture-config`),
    updateCaptureConfig: (id: string, payload: UpdateDeviceCaptureConfig) => jsonRequest<CaptureConfigSaveResult>(`/api/v1/devices/${encodeURIComponent(id)}/capture-config`, "PATCH", payload),
    nodeSensorConfig: (id: string, index: number) => request<WorkspaceNodeSensorConfig>(`/api/v1/devices/${encodeURIComponent(id)}/nodes/${index}/sensor-config`),
    updateNodeSensorConfig: (id: string, index: number, payload: UpdateWorkspaceNodeSensorConfig) => jsonRequest<CaptureConfigSaveResult>(`/api/v1/devices/${encodeURIComponent(id)}/nodes/${index}/sensor-config`, "PATCH", payload),
    context: (id: string) => request<DeviceInteractionContext>(`/api/v1/devices/${encodeURIComponent(id)}/context`),
    children: (id: string) =>
      request<ListResponse<DeviceChild>>(
        `/api/v1/devices/${encodeURIComponent(id)}/children`,
      ),
    liveSession: (id: string) =>
      jsonRequest<CameraLiveSession>(
        `/api/v1/devices/${encodeURIComponent(id)}/camera/live-session`,
        "POST",
        {},
      ),
    calibrate: (id: string, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(
        `/api/v1/devices/${encodeURIComponent(id)}/calibrations`,
        "POST",
        payload,
      ),
    firmwareUpgrade: (id: string, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(
        `/api/v1/devices/${encodeURIComponent(id)}/firmware-upgrades`,
        "POST",
        payload,
      ),
    transfer: (id: string, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(
        `/api/v1/devices/${encodeURIComponent(id)}/transfer`,
        "POST",
        payload,
      ),
    unbind: (id: string) =>
      request<void>(`/api/v1/devices/${encodeURIComponent(id)}/unbind`, {
        method: "POST",
      }),
  },
  carbon: {
    overview: (deviceId: string) =>
      request<CarbonOverview>(`/api/v1/devices/${encodeURIComponent(deviceId)}/carbon/overview`),
    flux: (
      deviceId: string,
      input: { nodeId: number; field: string; start?: string; end?: string },
    ) =>
      request<CarbonFluxResponse>(
        `/api/v1/devices/${encodeURIComponent(deviceId)}/carbon/flux${queryString({ node_id: input.nodeId, field: input.field, start: input.start, end: input.end })}`,
      ),
    periods: (
      deviceId: string,
      input: { nodeId: number; start?: string; end?: string },
    ) =>
      request<ListResponse<CarbonPeriodSummary>>(
        `/api/v1/devices/${encodeURIComponent(deviceId)}/carbon/periods${queryString({ node_id: input.nodeId, start: input.start, end: input.end })}`,
      ),
    period: (deviceId: string, input: { nodeId: number; field: string; period: string }) =>
      request<CarbonPeriodDetail>(
        `/api/v1/devices/${encodeURIComponent(deviceId)}/carbon/periods/${encodeURIComponent(input.period)}${queryString({ node_id: input.nodeId, field: input.field })}`,
      ),
    export: (deviceId: string, payload: { export_type: "carbon_flux_csv" | "carbon_raw_csv"; node_id: number; field: string; start_time: string; end_time: string; limit?: number }) =>
      jsonRequest<ExportJob>(
        `/api/v1/devices/${encodeURIComponent(deviceId)}/carbon/exports`,
        "POST",
        payload,
      ),
  },
  deviceClaims: {
    entry: (slug: string) =>
      anonymousRequest<{ login_required: boolean }>(
        `/api/v1/device-claims/${encodeURIComponent(slug)}`,
      ),
    resolve: (payload: { claim_slug?: string; asset_no?: string; code?: string }) =>
      jsonRequest<DeviceClaimCredential>("/api/v1/device-claims/resolve", "POST", payload),
    claim: (
      payload: {
        claim_slug?: string;
        asset_no?: string;
        code?: string;
        workspace_id: string;
        project_id?: string;
        site_id?: string;
      },
      idempotencyKey: string,
    ) =>
      request<DeviceClaimResult>("/api/v1/device-claims/claim", {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
        body: JSON.stringify(payload),
      }),
  },
  publicDevices: {
    get: (slug: string) =>
      anonymousRequest<PublicDevice>(`/api/v1/public/devices/${encodeURIComponent(slug)}`),
    unlock: (slug: string, password: string) =>
      anonymousRequest<void>(`/api/v1/public/devices/${encodeURIComponent(slug)}/unlock`, {
        method: "POST",
        body: JSON.stringify({ password }),
      }),
    telemetry: (slug: string) =>
      anonymousRequest<TelemetryQueryResponse>(`/api/v1/public/devices/${encodeURIComponent(slug)}/telemetry`),
    images: (slug: string, streamId: string, page = 1, pageSize = 24) =>
      anonymousRequest<MediaListResponse>(
        `/api/v1/public/devices/${encodeURIComponent(slug)}/images${queryString({ data_stream_id: streamId, page, page_size: pageSize })}`,
      ),
  },
  dataStreams: {
    list: (deviceId: string) =>
      request<ListResponse<DataStream>>(
        `/api/v1/data-streams?device_id=${encodeURIComponent(deviceId)}`,
      ),
    get: (id: string) =>
      request<DataStream>(`/api/v1/data-streams/${encodeURIComponent(id)}`),
  },
  telemetry: {
    device: (
      deviceId: string,
      input: { startTime: string; endTime: string; limit?: number; adaptive?: boolean; targetPoints?: number; dataStreamIds?: string[] },
    ) => {
      const params = new URLSearchParams({
        start_time: input.startTime,
        end_time: input.endTime,
      });
      if (input.limit) params.set("limit", String(input.limit));
      if (input.adaptive !== undefined) params.set("adaptive", String(input.adaptive));
      if (input.targetPoints) params.set("target_points", String(input.targetPoints));
      if (input.dataStreamIds?.length) {
        params.set("data_stream_ids", [...input.dataStreamIds].sort().join(","));
      }
      return request<TelemetryQueryResponse>(
        `/api/v1/devices/${encodeURIComponent(deviceId)}/telemetry?${params}`,
      );
    },
    dataStream: (
      id: string,
      input: { startTime: string; endTime: string; limit?: number; adaptive?: boolean; targetPoints?: number },
    ) =>
      request<TelemetryQueryResponse>(
        `/api/v1/data-streams/${encodeURIComponent(id)}/telemetry${queryString({ start_time: input.startTime, end_time: input.endTime, limit: input.limit, adaptive: input.adaptive, target_points: input.targetPoints })}`,
      ),
    dataset: (
      id: string,
      input: { startTime?: string; endTime?: string; limit?: number } = {},
    ) =>
      request<JsonRecord>(
        `/api/v1/datasets/${encodeURIComponent(id)}/telemetry${queryString({ start_time: input.startTime, end_time: input.endTime, limit: input.limit })}`,
      ),
  },
  media: {
    device: (id: string, input: JsonRecord) =>
      request<MediaListResponse>(
        `/api/v1/devices/${encodeURIComponent(id)}/media${queryString(input as Record<string, string | number | boolean>)}`,
      ),
    images: (id: string, input: JsonRecord, signal?: AbortSignal) =>
      request<MediaListResponse>(
        `/api/v1/devices/${encodeURIComponent(id)}/media/images${queryString(input as Record<string, string | number | boolean>)}`,
        { signal },
      ),
    videos: (id: string, input: JsonRecord) =>
      request<MediaListResponse>(
        `/api/v1/devices/${encodeURIComponent(id)}/media/videos${queryString(input as Record<string, string | number | boolean>)}`,
      ),
    dataStream: (id: string, input: JsonRecord) =>
      request<MediaListResponse>(
        `/api/v1/data-streams/${encodeURIComponent(id)}/media${queryString(input as Record<string, string | number | boolean>)}`,
      ),
    prepareDownload: (payload: JsonRecord) =>
      request<JsonRecord>(
        `/api/v1/media/download${queryString({ token: String(payload.token ?? "") })}`,
      ),
    remove: (payload: JsonRecord) =>
      request<JsonRecord>(
        `/api/v1/media${queryString({ token: String(payload.token ?? "") })}`,
        { method: "DELETE" },
      ),
  },
  datasets: {
    list: (workspaceId: string, projectId?: string) =>
      request<ListResponse<Dataset>>(
        `/api/v1/datasets${queryString({ workspace_id: workspaceId, project_id: projectId })}`,
      ),
    get: (id: string) =>
      request<Dataset>(`/api/v1/datasets/${encodeURIComponent(id)}`),
    create: (payload: JsonRecord) =>
      jsonRequest<Dataset>("/api/v1/datasets", "POST", payload),
    update: (id: string, payload: JsonRecord) =>
      jsonRequest<Dataset>(
        `/api/v1/datasets/${encodeURIComponent(id)}`,
        "PATCH",
        payload,
      ),
    remove: (id: string) =>
      request<void>(`/api/v1/datasets/${encodeURIComponent(id)}`, {
        method: "DELETE",
      }),
    export: (id: string, payload: JsonRecord = {}) =>
      jsonRequest<ExportJob>(
        `/api/v1/datasets/${encodeURIComponent(id)}/export`,
        "POST",
        payload,
      ),
  },
  exports: {
    list: (workspaceId?: string, mine = true, limit = 100) =>
      request<ListResponse<ExportJob>>(
        `/api/v1/export-jobs${queryString({ workspace_id: workspaceId, mine, limit })}`,
      ),
    get: (id: string) =>
      request<ExportJob>(`/api/v1/export-jobs/${encodeURIComponent(id)}`),
    create: (payload: JsonRecord) =>
      jsonRequest<ExportJob>("/api/v1/export-jobs", "POST", payload),
    download: (id: string) =>
      request<JsonRecord>(
        `/api/v1/export-jobs/${encodeURIComponent(id)}/download`,
      ),
  },
  processing: {
    plans: () => request<ListResponse<ProcessingPlan>>("/api/v1/processing/plans"),
    list: (workspaceId: string) => request<ListResponse<ProcessingTask>>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/processing-tasks`),
    get: (workspaceId: string, taskId: string) => request<ProcessingTask>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/processing-tasks/${encodeURIComponent(taskId)}`),
    results: (workspaceId: string, taskId: string, range: { start_time: string; end_time: string }) =>
      request<ListResponse<ProcessingExecution>>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/processing-tasks/${encodeURIComponent(taskId)}/results${queryString(range)}`),
    downloadResults: (workspaceId: string, taskId: string, range: { start_time: string; end_time: string }) =>
      download(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/processing-tasks/${encodeURIComponent(taskId)}/results/download${queryString(range)}`),
    executions: (workspaceId: string, taskId: string) => request<ListResponse<ProcessingExecution>>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/processing-tasks/${encodeURIComponent(taskId)}/executions`),
    preview: (workspaceId: string, payload: JsonRecord) => jsonRequest<ProcessingPreview>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/processing-tasks/preview`, "POST", payload),
    create: (workspaceId: string, payload: JsonRecord) => jsonRequest<ProcessingTask>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/processing-tasks`, "POST", payload),
    status: (workspaceId: string, taskId: string, status: string) => jsonRequest<ProcessingTask>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/processing-tasks/${encodeURIComponent(taskId)}/status`, "PATCH", { status }),
    artifact: (url: string) => request<{ url: string; expires_at: string }>(url),
  },
  accessGrants: {
    list: (
      workspaceId?: string,
      scope?: { type: string; id: string },
    ) =>
      request<ListResponse<JsonRecord>>(
        `${isAdminContext() ? "/api/v1/admin/access-grants" : "/api/v1/access-grants"}${queryString({ workspace_id: workspaceId, scope_type: scope?.type, scope_id: scope?.id })}`,
      ),
    mine: () => request<ListResponse<JsonRecord>>("/api/v1/access-grants/mine"),
    create: (payload: JsonRecord) =>
      jsonRequest<JsonRecord>(isAdminContext() ? "/api/v1/admin/access-grants" : "/api/v1/access-grants", "POST", payload),
    revoke: (id: string) =>
      request<void>(`${isAdminContext() ? "/api/v1/admin/access-grants" : "/api/v1/access-grants"}/${encodeURIComponent(id)}`, {
        method: "DELETE",
      }),
  },
  invitations: {
    list: (
      workspaceId?: string,
      scope?: { type: string; id: string },
    ) =>
      request<ListResponse<JsonRecord>>(
        `${isAdminContext() ? "/api/v1/admin/invitations" : "/api/v1/invitations"}${queryString({ workspace_id: workspaceId, scope_type: scope?.type, scope_id: scope?.id })}`,
      ),
    mine: () => request<ListResponse<JsonRecord>>("/api/v1/invitations/mine"),
    create: (payload: JsonRecord) =>
      jsonRequest<JsonRecord>(isAdminContext() ? "/api/v1/admin/invitations" : "/api/v1/invitations", "POST", payload),
    accept: (id: string) =>
      jsonRequest<JsonRecord>(
        `/api/v1/invitations/${encodeURIComponent(id)}/accept`,
        "POST",
        {},
      ),
    revoke: (id: string) =>
      request<void>(`${isAdminContext() ? "/api/v1/admin/invitations" : "/api/v1/invitations"}/${encodeURIComponent(id)}`, {
        method: "DELETE",
      }),
  },
  audit: {
    list: (workspaceId: string, limit = 100) =>
      request<ListResponse<JsonRecord>>(
        `${isAdminContext() ? "/api/v1/admin/audit-logs" : "/api/v1/audit-logs"}${queryString({ workspace_id: workspaceId, limit })}`,
      ),
  },
    admin: {
    inspectionOverview: (date: string) => request<InspectionOverview>(`/api/v1/admin/device-inspection${queryString({date})}`),
    inspectionEvents: (params: {status: string; q?: string; page: number; device_id?:string; owner_id?:string; kind?:string}) => request<{items: InspectionEvent[]; total: number}>(`/api/v1/admin/device-inspection/events${queryString(params)}`),
    inspectionDevices: (params: {state: string; q?: string; page: number}) => request<{items: InspectionDevice[]; total: number}>(`/api/v1/admin/device-inspection/devices${queryString(params)}`),
    inspectionMetrics: () => request<{items: InspectionMetric[]}>("/api/v1/admin/device-inspection/metrics"),
    inspectionTemplates: () => request<{items: InspectionTemplate[]}>("/api/v1/admin/device-inspection/templates"),
    saveInspectionTemplate: (item: InspectionTemplate) => jsonRequest<InspectionTemplate>("/api/v1/admin/device-inspection/templates","PUT",item),
    inspectionEngineers: () => request<{items:{id:string;name:string}[]}>("/api/v1/admin/device-inspection/engineers"),
    inspectionSummary: () => request<{items:{id:string;state:string;latest:string|null}[]}>("/api/v1/admin/device-inspection/summary"),
    followInspection: (payload:operations["adminInspectionFollowUp"]["requestBody"]["content"]["application/json"]) => jsonRequest<{updated:number;skipped:number}>("/api/v1/admin/device-inspection/actions","POST",payload),
    deviceHistory: (id:string,page:number) => request<{items:{at:string;title:string;detail?:string;actor?:string}[];total:number}>("/api/v1/admin/devices/"+encodeURIComponent(id)+"/history"+queryString({page})),
    settings: {
      assistant: () => request<Schema<"AssistantSettings">>("/api/v1/admin/settings/assistant"),
      saveAssistant: (input: AssistantConfig) => jsonRequest<Schema<"AssistantSettings">>("/api/v1/admin/settings/assistant", "PUT", input),
      clearAssistant: () => request<Schema<"AssistantSettings">>("/api/v1/admin/settings/assistant", {method:"DELETE"}),
      assistantUsage: (month: string, search: string, page: number) => request<{items:AssistantUsage[];total:number}>("/api/v1/admin/settings/assistant/usage"+queryString({month,search,page})),
      sim: () => request<Schema<"TiBiotSettings">>("/api/v1/admin/settings/tibiot"),
      saveSIM: (input: {username:string; password:string}) => jsonRequest<Schema<"TiBiotSettings">>("/api/v1/admin/settings/tibiot","PUT",input),
      clearSIM: () => request<Schema<"TiBiotSettings">>("/api/v1/admin/settings/tibiot",{method:"DELETE"}),
      get: () => request<SystemSettings>("/api/v1/admin/settings"),
      update: (values:Record<string,number>, reason:string) => jsonRequest<SystemSettings>("/api/v1/admin/settings","PUT",{values,reason}),
      updateDeployment: (publicBaseUrl:string, reason:string) => jsonRequest<SystemSettings>("/api/v1/admin/settings","PUT",{public_base_url:publicBaseUrl,reason}),
      history: () => request<ListResponse<SystemSettingsChange>>("/api/v1/admin/settings/history"),
    },
    workspaces: {
      list: (filters: JsonRecord = {}) => request<ListResponse<JsonRecord>>(`/api/v1/admin/workspaces${queryString(filters as Record<string, string | number | boolean>)}`),
      get: (id: string) => request<JsonRecord>(`/api/v1/admin/workspaces/${encodeURIComponent(id)}`),
      updateStatus: (id: string, reason: string, payload: JsonRecord) => adminReasonRequest<JsonRecord>(`/api/v1/admin/workspaces/${encodeURIComponent(id)}/status`, "PATCH", reason, payload),
      transferOwner: (id: string, reason: string, payload: JsonRecord) => adminReasonRequest<JsonRecord>(`/api/v1/admin/workspaces/${encodeURIComponent(id)}/transfer-owner`, "POST", reason, payload),
      billing: (id: string) => request<JsonRecord>(`/api/v1/admin/workspaces/${encodeURIComponent(id)}/billing`),
      billingHistory: (id: string) => request<JsonRecord>(`/api/v1/admin/workspaces/${encodeURIComponent(id)}/billing/history`),
      grantEntitlement: (id: string, reason: string, payload: JsonRecord) => adminReasonRequest<JsonRecord>(`/api/v1/admin/workspaces/${encodeURIComponent(id)}/billing/entitlements`, "POST", reason, payload),
      revokeEntitlement: (id: string, grantId: string, reason: string) => adminReasonRequest<JsonRecord>(`/api/v1/admin/workspaces/${encodeURIComponent(id)}/billing/entitlements/${encodeURIComponent(grantId)}/revoke`, "POST", reason),
      grantProfessional: (id: string, reason: string, payload: JsonRecord) => adminReasonRequest<JsonRecord>(`/api/v1/admin/workspaces/${encodeURIComponent(id)}/billing/grants`, "POST", reason, payload),
      addTrafficPack: (id: string, reason: string, payload: JsonRecord) => adminReasonRequest<JsonRecord>(`/api/v1/admin/workspaces/${encodeURIComponent(id)}/billing/traffic-packs`, "POST", reason, payload),
      billingRisks: (risk?: string) => request<ListResponse<JsonRecord>>(`/api/v1/admin/billing/workspaces${queryString({ risk })}`),
    },
    queues: () => request<AdminQueueSnapshot>("/api/v1/admin/queues"),
    traffic: (start: string, end: string) => request<{ items: WorkspaceTrafficRow[] }>(`/api/v1/admin/traffic${queryString({ start, end })}`),
    permissionsCatalog: () => request<JsonRecord>("/api/v1/admin/permissions/catalog"),
    processingPlans: {
      processors: () => request<ListResponse<ProcessingProcessor>>("/api/v1/admin/processing/processors"),
      list: () => request<ListResponse<ProcessingPlan>>("/api/v1/admin/processing/plans"),
      create: (payload: JsonRecord) => jsonRequest<ProcessingPlan>("/api/v1/admin/processing/plans", "POST", payload),
      update: (id: string, payload: JsonRecord) => jsonRequest<ProcessingPlan>(`/api/v1/admin/processing/plans/${encodeURIComponent(id)}`, "PUT", payload),
      publish: (id: string) => jsonRequest<ProcessingPlan>(`/api/v1/admin/processing/plans/${encodeURIComponent(id)}/publish`, "POST", {}),
      disable: (id: string) => jsonRequest<ProcessingPlan>(`/api/v1/admin/processing/plans/${encodeURIComponent(id)}/disable`, "POST", {}),
    },
    announcements: {
      list: () => request<JsonRecord>("/api/v1/admin/announcements"),
      create: (payload: JsonRecord) => jsonRequest<JsonRecord>("/api/v1/admin/announcements", "POST", payload),
      setStatus: (id: string, status: string) => jsonRequest<void>(`/api/v1/admin/announcements/${encodeURIComponent(id)}/status`, "PATCH", { status }),
      sendNotification: (payload: JsonRecord) => jsonRequest<JsonRecord>("/api/v1/admin/notifications", "POST", payload),
    },
    sources: () =>
      request<ListResponse<Record<string, unknown>>>(
        "/api/v1/admin/data-sources",
      ),
    createSource: (payload: JsonRecord) =>
      jsonRequest<JsonRecord>("/api/v1/admin/data-sources", "POST", payload),
    updateSource: (id: string, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(
        `/api/v1/admin/data-sources/${encodeURIComponent(id)}`,
        "PATCH",
        payload,
      ),
    createSourceDevice: (id: string, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(
        `/api/v1/admin/data-sources/${encodeURIComponent(id)}/devices`,
        "POST",
        payload,
      ),
    retrySourceDeviceSync: (id: string, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(
        `/api/v1/admin/data-sources/${encodeURIComponent(id)}/devices/sync`,
        "POST",
        payload,
      ),
    syncStation: (id: string, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(
        `/api/v1/admin/data-sources/${encodeURIComponent(id)}/thcpn-standard-station/devices`,
        "POST",
        payload,
      ),
    syncAllDevices: (id: string) =>
      jsonRequest<JsonRecord>(
        `/api/v1/admin/data-sources/${encodeURIComponent(id)}/thcpn-standard-station/devices/sync-all`,
        "POST",
        {},
      ),
    carbonDevices: (id: string) =>
      request<ListResponse<Record<string, unknown>>>(
        `/api/v1/admin/data-sources/${encodeURIComponent(id)}/carbon-sink/devices`,
      ),
    syncCarbonDevice: (id: string, payload: { external_device_id: number }) =>
      jsonRequest<JsonRecord>(
        `/api/v1/admin/data-sources/${encodeURIComponent(id)}/carbon-sink/devices`,
        "POST",
        payload,
      ),
    syncAllCarbonDevices: (id: string) =>
      jsonRequest<JsonRecord>(
        `/api/v1/admin/data-sources/${encodeURIComponent(id)}/carbon-sink/devices/sync-all`,
        "POST",
        {},
      ),
    syncGateway: (id: string, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(
        `/api/v1/admin/data-sources/${encodeURIComponent(id)}/thcpn-standard-station/gateways`,
        "POST",
        payload,
      ),
    loraWANV2Health: (id: string) =>
      request<JsonRecord>(`/api/v1/admin/data-sources/${encodeURIComponent(id)}/lorawan-v2/health`),
    loraWANV2Gateways: (id: string, input: JsonRecord = {}) =>
      request<JsonRecord>(`/api/v1/admin/data-sources/${encodeURIComponent(id)}/lorawan-v2/gateways${queryString(input as Record<string, string | number | boolean>)}`),
    createLoRaWANV2Gateway: (id: string, payload: Schema<"LoRaWANV2CreateGatewayRequest">) =>
      jsonRequest<JsonRecord>(`/api/v1/admin/data-sources/${encodeURIComponent(id)}/lorawan-v2/gateways`, "POST", payload),
    loraWANV2Gateway: (id: string, sn: string) =>
      request<JsonRecord>(`/api/v1/admin/data-sources/${encodeURIComponent(id)}/lorawan-v2/gateways/${encodeURIComponent(sn)}`),
    loraWANV2Firmwares: (id: string, input: JsonRecord = {}) =>
      request<Schema<"LoRaWANV2FirmwareListResponse">>(`/api/v1/admin/data-sources/${encodeURIComponent(id)}/lorawan-v2/firmwares${queryString(input as Record<string, string | number | boolean>)}`),
    createLoRaWANV2Firmware: (id: string, sn: string, payload: Schema<"LoRaWANV2CreateFirmwareRequest">) =>
      jsonRequest<Schema<"LoRaWANV2Firmware">>(`/api/v1/admin/data-sources/${encodeURIComponent(id)}/lorawan-v2/gateways/${encodeURIComponent(sn)}/firmwares`, "POST", payload),
    loraWANV2Firmware: (id: string, firmwareID: string | number) =>
      request<Schema<"LoRaWANV2Firmware">>(`/api/v1/admin/data-sources/${encodeURIComponent(id)}/lorawan-v2/firmwares/${encodeURIComponent(String(firmwareID))}`),
    deleteLoRaWANV2Firmware: (id: string, firmwareID: string | number) =>
      request<void>(`/api/v1/admin/data-sources/${encodeURIComponent(id)}/lorawan-v2/firmwares/${encodeURIComponent(String(firmwareID))}`, { method: "DELETE" }),
    loraWANV2GatewayConfigs: (id: string, sn: string, input: JsonRecord = {}) =>
      request<JsonRecord>(`/api/v1/admin/data-sources/${encodeURIComponent(id)}/lorawan-v2/gateways/${encodeURIComponent(sn)}/configs${queryString(input as Record<string, string | number | boolean>)}`),
    createLoRaWANV2GatewayConfig: (id: string, sn: string, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(`/api/v1/admin/data-sources/${encodeURIComponent(id)}/lorawan-v2/gateways/${encodeURIComponent(sn)}/configs`, "POST", payload),
    loraWANV2GatewayConfig: (id: string, sn: string, configID: string | number) =>
      request<JsonRecord>(`/api/v1/admin/data-sources/${encodeURIComponent(id)}/lorawan-v2/gateways/${encodeURIComponent(sn)}/configs/${encodeURIComponent(String(configID))}`),
    loraWANV2NodeSensorConfigs: (id: string, sn: string, node: number, input: JsonRecord = {}) =>
      request<JsonRecord>(`/api/v1/admin/data-sources/${encodeURIComponent(id)}/lorawan-v2/gateways/${encodeURIComponent(sn)}/nodes/${node}/sensor-configs${queryString(input as Record<string, string | number | boolean>)}`),
    createLoRaWANV2NodeSensorConfig: (id: string, sn: string, node: number, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(`/api/v1/admin/data-sources/${encodeURIComponent(id)}/lorawan-v2/gateways/${encodeURIComponent(sn)}/nodes/${node}/sensor-configs`, "POST", payload),
    latestLoRaWANV2NodeSensorConfig: (id: string, sn: string, node: number) =>
      request<JsonRecord>(`/api/v1/admin/data-sources/${encodeURIComponent(id)}/lorawan-v2/gateways/${encodeURIComponent(sn)}/nodes/${node}/sensor-configs/latest`),
    loraWANV2NodeSensorConfig: (id: string, sn: string, node: number, configID: string | number) =>
      request<JsonRecord>(`/api/v1/admin/data-sources/${encodeURIComponent(id)}/lorawan-v2/gateways/${encodeURIComponent(sn)}/nodes/${node}/sensor-configs/${encodeURIComponent(String(configID))}`),
    createLoRaWANV2NodeTimeConfig: (id: string, sn: string, node: number, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(`/api/v1/admin/data-sources/${encodeURIComponent(id)}/lorawan-v2/gateways/${encodeURIComponent(sn)}/nodes/${node}/time-config`, "POST", payload),
    loraWANV2GatewayLogs: (id: string, sn: string, input: JsonRecord = {}) =>
      request<JsonRecord>(`/api/v1/admin/data-sources/${encodeURIComponent(id)}/lorawan-v2/gateways/${encodeURIComponent(sn)}/logs${queryString(input as Record<string, string | number | boolean>)}`),
    deviceLoRaWANV2GatewayLogs: (id: string, input: JsonRecord = {}) =>
      request<JsonRecord>(`/api/v1/admin/devices/${encodeURIComponent(id)}/lorawan-v2/logs${queryString(input as Record<string, string | number | boolean>)}`),
    updateNodeLocation: (id: string, index: number, location: {latitude: number | null; longitude: number | null}) => jsonRequest(`/api/v1/admin/devices/${encodeURIComponent(id)}/nodes/${index}/location`, "PATCH", location),
    renameNode: (id: string, index: number, name: string) => jsonRequest<{name: string; custom_name: string}>(`/api/v1/admin/devices/${encodeURIComponent(id)}/nodes/${index}`, "PATCH", {name}),
    nodeTimeConfig: (id: string, index: number) => request<LoRaWANV2TimeConfig | null>(`/api/v1/admin/devices/${encodeURIComponent(id)}/nodes/${index}/time-config`),
    nodeTimeConfigs: (id: string, index: number) => request<LoRaWANV2TimeConfig[]>(`/api/v1/admin/devices/${encodeURIComponent(id)}/nodes/${index}/time-configs`),
    nodeTimeConfigDetail: (id: string, index: number, configId: number) => request<LoRaWANV2TimeConfig>(`/api/v1/admin/devices/${encodeURIComponent(id)}/nodes/${index}/time-configs/${configId}`),
    lorawanConnection: (id:string) => request<LoRaWANGatewayConnection>(`/api/v1/admin/devices/${encodeURIComponent(id)}/lorawan-v2/connection`),
    lorawanActivity: (id:string) => request<LoRaWANGatewayActivity>(`/api/v1/admin/devices/${encodeURIComponent(id)}/lorawan-v2/activity`),
    simUsage: (id: string, view: "overview" | "history" | "day", date?: string) =>
      request<Schema<"AdminSIMUsage">>(`/api/v1/admin/devices/${encodeURIComponent(id)}/sim-usage?${new URLSearchParams({ view, ...(date ? { date } : {}) })}`),
    lorawanInfo: (id: string) => request<LoRaWANV2GatewayInfo | null>(`/api/v1/admin/devices/${encodeURIComponent(id)}/lorawan-v2/info`),
    deviceNodes: (id: string, scope: "bound" | "history" | "all" = "bound") => request<Schema<"GatewayNodeList">>(`/api/v1/admin/devices/${encodeURIComponent(id)}/nodes${queryString({scope})}`),
    nodeRuntime: (id:string, indices?:number[]) => request<{items:NodeRuntime[];refreshed_at:string}>(`/api/v1/admin/devices/${encodeURIComponent(id)}/nodes/runtime${queryString({node_indices:indices?.join(",")})}`),
    reconcileDeviceConfig: (id: string) => jsonRequest<JsonRecord>(`/api/v1/admin/devices/${encodeURIComponent(id)}/config/resync`, "POST", {}),
    startSourceSync: (id: string) => request<SourceOperation>(`/api/v1/admin/data-sources/${encodeURIComponent(id)}/sync`, { method: "POST" }),
    deviceSourceConfig: (id: string, kind: "gateway" | "sensor", input: JsonRecord = {}) => request<JsonRecord>(`/api/v1/admin/devices/${encodeURIComponent(id)}/source-config/${kind}${queryString(input as Record<string, string | number | boolean>)}`),
    updateDeviceSourceConfig: (id: string, kind: "gateway" | "sensor" | "time", body: JsonRecord, nodeIndex?: number) => jsonRequest<JsonRecord>(`/api/v1/admin/devices/${encodeURIComponent(id)}/source-config/${kind}${queryString({ node_index: nodeIndex })}`, "POST", body),
    sourceOperations: (id: string) => request<ListResponse<SourceOperation>>(`/api/v1/admin/data-sources/${encodeURIComponent(id)}/operations`),
    sourceOperation: (id: string) => request<SourceOperation>(`/api/v1/admin/source-operations/${encodeURIComponent(id)}`),
    deviceContext: (id: string) => request<DeviceInteractionContext>(`/api/v1/admin/devices/${encodeURIComponent(id)}/context`),
    deviceTelemetry: (id: string, input: {startTime:string;endTime:string;dataStreamIds:string[];targetPoints?:number}) => request<TelemetryQueryResponse>(`/api/v1/admin/devices/${encodeURIComponent(id)}/telemetry${queryString({start_time:input.startTime,end_time:input.endTime,data_stream_ids:input.dataStreamIds.join(","),adaptive:true,target_points:input.targetPoints ?? 2,limit:500})}`),
    deviceEarliestTelemetry: (id: string) => request<EarliestDeviceData>(`/api/v1/admin/devices/${encodeURIComponent(id)}/telemetry/earliest`),
    queryDeviceTelemetry: (id: string, input: {startTime:string;endTime:string;dataStreamIds?:string[];limit?:number;dataPhase?:string}) => request<TelemetryQueryResponse>(`/api/v1/admin/devices/${encodeURIComponent(id)}/telemetry${queryString({start_time:input.startTime,end_time:input.endTime,data_stream_ids:input.dataStreamIds?.join(","),adaptive:false,limit:input.limit ?? 5000,data_phase:input.dataPhase})}`),
    deviceMedia: (id: string, input: Record<string,string|number>) => request<MediaListResponse>(`/api/v1/admin/devices/${encodeURIComponent(id)}/media${queryString(input)}`),
    downloadMedia: (url: string) => {
      if (!url.startsWith("/api/v1/admin/media/download?")) throw new Error("Invalid administrator media URL");
      return request<{url:string}>(url);
    },
    deleteMedia: (url: string) => {
      if (!url.startsWith("/api/v1/admin/media?")) throw new Error("Invalid administrator media URL");
      return request<void>(url,{method:"DELETE"});
    },
    exportJobs: (deviceId?:string) => request<ListResponse<ExportJob>>(`/api/v1/admin/export-jobs${queryString({device_id:deviceId,limit:200})}`),
    createExport: (payload:JsonRecord) => jsonRequest<ExportJob>("/api/v1/admin/export-jobs","POST",payload),
    exportDownload: (id:string) => request<{url:string}>(`/api/v1/admin/export-jobs/${encodeURIComponent(id)}/download`),
    deviceProfile: (id:string) => request<DeviceProfile>(`/api/v1/admin/devices/${encodeURIComponent(id)}/profile`),
    gatewayDetails: (id:string) => request<LoRaWANGatewayDetails>(`/api/v1/admin/devices/${encodeURIComponent(id)}/gateway-details`),
    saveGatewayDetails: (id:string,payload:LoRaWANGatewayDetails) => jsonRequest<LoRaWANGatewayDetails>(`/api/v1/admin/devices/${encodeURIComponent(id)}/gateway-details`,"PUT",payload),
    observationStarts: (id:string,nodeIndex=0) => request<ObservationStarts>(`/api/v1/admin/devices/${encodeURIComponent(id)}/observation-start?node_index=${nodeIndex}`),
    setObservationStart: (id:string,payload:{node_index:number;starts_at:string|null;reason:string}) => jsonRequest<ObservationStarts>(`/api/v1/admin/devices/${encodeURIComponent(id)}/observation-start`,"PUT",payload),
    deviceInstallation: (id:string) => request<DeviceInstallation>(`/api/v1/admin/devices/${encodeURIComponent(id)}/installation`),
    deviceMaintenanceRecords: (id: string, page: number, pageSize: number) =>
      request<Schema<"AdminDeviceMaintenancePage">>(
        `/api/v1/admin/devices/${encodeURIComponent(id)}/maintenance-records${queryString({ page, page_size: pageSize })}`,
      ),
    createDeviceMaintenanceRecord: (id: string, input: { maintained_at: string; content: string; images: File[]; kind:string; outcome:string; engineer_id?:string; event_ids?:string[] }) => {
      const body = new FormData();
      body.append("maintained_at", input.maintained_at);
      body.append("kind",input.kind);
      body.append("outcome",input.outcome);
      if(input.engineer_id) body.append("engineer_id",input.engineer_id);
      input.event_ids?.forEach(event=>body.append("event_ids",event));
      body.append("content", input.content);
      input.images.forEach(file => body.append("images", file));
      return request<DeviceMaintenanceRecord>(`/api/v1/admin/devices/${encodeURIComponent(id)}/maintenance-records`, { method: "POST", body });
    },
    deviceMaintenanceImage: (id: string, recordId: string, imageNumber: number, signal: AbortSignal) => download(
      `/api/v1/admin/devices/${encodeURIComponent(id)}/maintenance-records/${encodeURIComponent(recordId)}/images/${imageNumber}`, { signal },
    ),
    saveDeviceInstallation: (id:string,payload:DeviceInstallationInput) => jsonRequest<DeviceInstallation>(`/api/v1/admin/devices/${encodeURIComponent(id)}/installation`,"PUT",payload),
    updateDeviceDelivery: (id: string, payload: DeviceDeliveryInput) =>
      jsonRequest<operations["adminUpdateDeviceDelivery"]["responses"][200]["content"]["application/json"]>(
        `/api/v1/admin/devices/${encodeURIComponent(id)}/installation/delivery`, "PATCH", payload,
      ),
    updateDeviceProfile: (id:string,payload:JsonRecord) => jsonRequest<DeviceProfile>(`/api/v1/admin/devices/${encodeURIComponent(id)}/profile`,"PATCH",payload),
    setDeviceLocation: (id:string,location:{latitude:number|null;longitude:number|null}) => jsonRequest<DeviceProfile>(`/api/v1/admin/devices/${encodeURIComponent(id)}/profile/location`,"PATCH",location),
    uploadDeviceImages: (id:string,files:File[]) => {
      const body=new FormData(); files.forEach(file=>body.append("files",file));
      return request<ListResponse<DeviceProfileImage>>(`/api/v1/admin/devices/${encodeURIComponent(id)}/profile/images`,{method:"POST",body});
    },
    updateDeviceImage: (id:string,imageId:string,payload:JsonRecord) => jsonRequest<DeviceProfileImage>(`/api/v1/admin/devices/${encodeURIComponent(id)}/profile/images/${encodeURIComponent(imageId)}`,"PATCH",payload),
    deleteDeviceImage: (id:string,imageId:string) => request<void>(`/api/v1/admin/devices/${encodeURIComponent(id)}/profile/images/${encodeURIComponent(imageId)}`,{method:"DELETE"}),
    reorderDeviceImages: (id:string,ids:string[]) => jsonRequest(`/api/v1/admin/devices/${encodeURIComponent(id)}/profile/images/order`,"PUT",{image_ids:ids}),
    samplingProfile: (id:string) => request<SamplingProfile>(`/api/v1/admin/devices/${encodeURIComponent(id)}/sampling-profile`),
    updateSamplingProfile: (id:string,payload:JsonRecord) => jsonRequest<SamplingProfile>(`/api/v1/admin/devices/${encodeURIComponent(id)}/sampling-profile`,"PATCH",payload),
    carbonFlux: (id:string,input:Record<string,string|number>) => request<CarbonFluxResponse>(`/api/v1/admin/devices/${encodeURIComponent(id)}/carbon/flux${queryString(input)}`),
    carbonPeriods: (id:string,input:Record<string,string|number>) => request<ListResponse<CarbonPeriodSummary>>(`/api/v1/admin/devices/${encodeURIComponent(id)}/carbon/periods${queryString(input)}`),
    carbonPeriod: (id:string,period:string,input:Record<string,string|number>) => request<CarbonPeriodDetail>(`/api/v1/admin/devices/${encodeURIComponent(id)}/carbon/periods/${encodeURIComponent(period)}${queryString(input)}`),
    cameraLive: (id:string) => jsonRequest<CameraLiveSession>(`/api/v1/admin/devices/${encodeURIComponent(id)}/camera/live-session`,"POST",{}),
    deviceDeletion: (id: string, input?: JsonRecord) => {
      const path = `/api/v1/admin/devices/${encodeURIComponent(id)}/deletion`;
      return input ? jsonRequest<DeviceDeletion>(path, "DELETE", input) : request<DeviceDeletion>(path);
    },
    physicalNodeDeletion: (sourceId: string, sn: string, id: number, input?: JsonRecord) => {
      const path = `/api/v1/admin/data-sources/${encodeURIComponent(sourceId)}/lorawan-v2/nodes/${encodeURIComponent(sn)}/${id}/deletion`;
      return input ? jsonRequest<DeviceDeletion>(path, "DELETE", input) : request<DeviceDeletion>(path);
    },
    pendingPhysicalNodeDeletions: (sourceId: string) =>
      request<{items: Array<{id: number; sn: string}>}>(`/api/v1/admin/data-sources/${encodeURIComponent(sourceId)}/lorawan-v2/node-deletions`),
    sourcePhysicalNodes: (sourceId:string,input:JsonRecord={}) => request<JsonRecord>(`/api/v1/admin/data-sources/${encodeURIComponent(sourceId)}/lorawan-v2/nodes${queryString(input as Record<string,string|number|boolean>)}`),
    registerPhysicalNode: (sourceId:string,input:JsonRecord) => jsonRequest<JsonRecord>(`/api/v1/admin/data-sources/${encodeURIComponent(sourceId)}/lorawan-v2/nodes`,"POST",input),
    updatePhysicalNodeProduct: (sourceId: string, nodeId: string | number, productModelId: string | null) =>
      jsonRequest<PhysicalNodeProductUpdate>(
        `/api/v1/admin/data-sources/${encodeURIComponent(sourceId)}/lorawan-v2/nodes/${encodeURIComponent(String(nodeId))}`,
        "PATCH",
        { product_model_id: productModelId },
      ),
    physicalNodeGateways: (sourceId:string) => request<{items:Array<{id:string;name:string;sn:string}>}>(`/api/v1/admin/data-sources/${encodeURIComponent(sourceId)}/lorawan-v2/node-gateways`),
    previewPhysicalNodeCSV: (csv:string, skipFirstRow=false) => jsonRequest<{items:Array<{line:number;sn:string;node_index:number;error?:string}>}>("/api/v1/admin/lorawan-v2/nodes/csv-preview","POST",{csv,skip_first_row:skipFirstRow}),
    autoBindRecoveries: (id: string) =>
      request<{items: AutoBindRecovery[]}>(`/api/v1/admin/devices/${encodeURIComponent(id)}/lorawan-v2/auto-bind-recoveries`),
    restoreAutoBind: (id: string, candidate: AutoBindRecovery["candidate"]) =>
      jsonRequest<{restored: boolean}>(`/api/v1/admin/devices/${encodeURIComponent(id)}/lorawan-v2/auto-bind-recoveries`, "POST", candidate),
    ignoreNodeDiscovery: (deviceId: string, discoveryId: number) =>
      jsonRequest<{ status: "ignored" }>(`/api/v1/admin/devices/${encodeURIComponent(deviceId)}/lorawan-v2/node-discoveries/${discoveryId}/ignore`, "POST", {}),
    nodeDiscoveries: (id: string, page = 1, pageSize = 20) =>
      request<LoRaWANNodeDiscoveryList>(`/api/v1/admin/devices/${encodeURIComponent(id)}/lorawan-v2/node-discoveries${queryString({ page, page_size: pageSize })}`),
    physicalNodes: (id:string, input:JsonRecord={}) => request<JsonRecord>(`/api/v1/admin/devices/${encodeURIComponent(id)}/lorawan-v2/physical-nodes${queryString(input as Record<string,string|number|boolean>)}`),
    changePhysicalNode: (id:string, input:JsonRecord) => jsonRequest<JsonRecord>(`/api/v1/admin/devices/${encodeURIComponent(id)}/lorawan-v2/physical-nodes`,"POST",input),
    deviceLoRaWANV2Context: (id: string) =>
      request<JsonRecord>(`/api/v1/admin/devices/${encodeURIComponent(id)}/lorawan-v2/context`),
    loraWANV2NodeData: (id: string, sn: string, node: number, input: JsonRecord = {}) =>
      request<JsonRecord>(`/api/v1/admin/data-sources/${encodeURIComponent(id)}/lorawan-v2/gateways/${encodeURIComponent(sn)}/nodes/${node}/data${queryString(input as Record<string, string | number | boolean>)}`),
    loraWANV2GatewayInfos: (id: string, sn: string, input: JsonRecord = {}) =>
      request<JsonRecord>(`/api/v1/admin/data-sources/${encodeURIComponent(id)}/lorawan-v2/gateways/${encodeURIComponent(sn)}/infos${queryString(input as Record<string, string | number | boolean>)}`),
    boundDevices: (scope: "users" | "workspaces", id: string, page: number, search: string) =>
      request<{items: {id: string; name: string; asset_no: string; workspace: string; workspace_id: string; assigned_at: string}[]; total: number}>(`/api/v1/admin/${scope}/${encodeURIComponent(id)}/bound-devices${queryString({ page, search })}`),
    devices: () =>
      request<ListResponse<Record<string, unknown>>>("/api/v1/admin/devices"),
    downloadDeviceInventory: (deviceIds: string[], options?: Omit<DeviceInventoryRequest, "device_ids">) => download("/api/v1/admin/devices/export", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...options, device_ids: deviceIds }),
    }),
    firmwareReleases: (filters: Record<string, string | number | boolean | undefined> = {}) =>
      request<ListResponse<FirmwareRelease>>(`/api/v1/admin/firmware-releases${queryString(filters)}`),
    firmwareRelease: (id: string) =>
      request<FirmwareRelease>(`/api/v1/admin/firmware-releases/${encodeURIComponent(id)}`),
    firmwares: (filters: Record<string, string | number | boolean | undefined> = {}) =>
      request<ListResponse<FirmwareArtifact>>(`/api/v1/admin/firmwares${queryString(filters)}`),
    firmwareCandidates: async (firmwareId?: string) => {
      const items: FirmwareCandidate[] = [];
      for (let page = 1; ; page++) {
        const result = await request<ListResponse<FirmwareCandidate>>(`/api/v1/admin/firmware-candidates${queryString({ firmware_id: firmwareId, page, page_size: 100 })}`);
        items.push(...result.items);
        if (result.items.length < 100) return { items };
      }
    },
    archiveFirmware: (id: string, archived: boolean) => jsonRequest<void>(`/api/v1/admin/firmwares/${encodeURIComponent(id)}`, "PATCH", { archived }),
    publishFirmware: (input: { firmware_id: string; device_ids: string[]; idempotency_key: string }) => jsonRequest<FirmwareRelease>("/api/v1/admin/firmware-releases", "POST", input),
    uploadFirmware: (input: { file: File; version: string; verifyValue: string; buildId?: string; dataSourceId: string; idempotencyKey: string }) => {
      const body = new FormData();
      body.append("file", input.file); body.append("version", input.version); body.append("verify_value", input.verifyValue);
      if (input.buildId) body.append("build_id", input.buildId);
      body.append("data_source_id", input.dataSourceId); body.append("idempotency_key", input.idempotencyKey);
      return request<FirmwareArtifact>("/api/v1/admin/firmwares", { method: "POST", body });
    },
    createFirmwareRelease: (input: { file: File; version: string; verifyValue: string; buildId?: string; deviceIds: string[]; idempotencyKey: string }) => {
      const body = new FormData();
      body.append("file", input.file);
      body.append("version", input.version);
      body.append("verify_value", input.verifyValue);
      if (input.buildId) body.append("build_id", input.buildId);
      body.append("idempotency_key", input.idempotencyKey);
      input.deviceIds.forEach((id) => body.append("device_ids[]", id));
      return request<FirmwareRelease>("/api/v1/admin/firmware-releases", { method: "POST", body });
    },
    retryFirmwareReleaseTarget: (releaseId: string, targetId: string) =>
      jsonRequest<FirmwareRelease>(`/api/v1/admin/firmware-releases/${encodeURIComponent(releaseId)}/targets/${encodeURIComponent(targetId)}/retry`, "POST", {}),
    ensureDeviceClaimCredentials: () =>
      jsonRequest<{ created: number }>("/api/v1/admin/device-claims/ensure", "POST", {}),
    deviceClaimCredential: (id: string) =>
      request<DeviceClaimCredential>(
        `/api/v1/admin/devices/${encodeURIComponent(id)}/claim-credential`,
      ),
    markDeviceClaimCredentialPrinted: (id: string) =>
      jsonRequest<void>(
        `/api/v1/admin/devices/${encodeURIComponent(id)}/claim-credential/printed`,
        "POST",
        {},
      ),
    deviceAttributes: (id: string) =>
      request<THCPNLatestAttributesResponse>(
        `/api/v1/admin/devices/${encodeURIComponent(id)}/attributes/latest`,
      ),
    imageChannels: (params: Record<string, string | number>) => request<{items: AdminImageChannel[]; total: number}>(`/api/v1/admin/image-channels${queryString(params)}`),
    setImageTypes: (id: string, items: ImageTypeUpdate[]) =>
      jsonRequest<void>(`/api/v1/admin/devices/${encodeURIComponent(id)}/image-types`, "PATCH", { items }),
    deviceDataStreams: (id: string) =>
      request<ListResponse<DataStream>>(
        `/api/v1/admin/data-streams?device_id=${encodeURIComponent(id)}`,
      ),
    dataStreamTelemetry: (
      id: string,
      input: {
        startTime: string;
        endTime: string;
        limit?: number;
        adaptive?: boolean;
        targetPoints?: number;
      },
    ) =>
      request<TelemetryQueryResponse>(
        `/api/v1/admin/data-streams/${encodeURIComponent(id)}/telemetry${queryString({
          start_time: input.startTime,
          end_time: input.endTime,
          limit: input.limit,
          adaptive: input.adaptive,
          target_points: input.targetPoints,
        })}`,
      ),
    deviceImages: (id: string, input: Record<string, string | number>) =>
      request<MediaListResponse>(
        `/api/v1/admin/devices/${encodeURIComponent(id)}/media/images${queryString(input)}`,
      ),
    runtimeHistory: runtimeHistory(true),
    carbonOverview: (id: string) =>
      request<CarbonOverview>(
        `/api/v1/admin/devices/${encodeURIComponent(id)}/carbon/overview`,
      ),
    deviceRuntime: async (deviceIds: string[]) => {
      const batches = Array.from(
        { length: Math.ceil(deviceIds.length / 200) },
        (_, index) => deviceIds.slice(index * 200, (index + 1) * 200),
      );
      const responses = await Promise.all(
        batches.map((ids) =>
          request<THCPNDeviceRuntimeBatchResponse>(
            `/api/v1/admin/devices/runtime?${new URLSearchParams({ device_ids: ids.join(",") })}`,
          ),
        ),
      );
      return {
        items: responses.flatMap((item) => item.items),
        failures: responses.flatMap((item) => item.failures),
        refreshed_at: responses.at(-1)?.refreshed_at ?? new Date().toISOString(),
      } satisfies THCPNDeviceRuntimeBatchResponse;
    },
    deviceLogs: (id: string, input: JsonRecord = {}) =>
      request<THCPNDeviceLogListResponse>(
        `/api/v1/admin/devices/${encodeURIComponent(id)}/logs${queryString(input as Record<string, string | number | boolean>)}`,
      ),
    deviceLogPreview: (id: string, logUUID: string) =>
      request<THCPNDeviceLogAccessResponse>(
        `/api/v1/admin/devices/${encodeURIComponent(id)}/logs/${encodeURIComponent(logUUID)}/preview`,
      ),
    deviceLogDownload: (id: string, logUUID: string) =>
      download(
        `/api/v1/admin/devices/${encodeURIComponent(id)}/logs/${encodeURIComponent(logUUID)}/download`,
      ),
    platformLogs: (input: JsonRecord = {}) =>
      request<ListResponse<JsonRecord>>(
        `/api/v1/admin/platform-logs${queryString(input as Record<string, string | number | boolean>)}`,
      ),
    platformLog: (id: string | number) =>
      request<JsonRecord>(`/api/v1/admin/platform-logs/${encodeURIComponent(String(id))}`),
    platformLogPolicy: () => request<JsonRecord>("/api/v1/admin/platform-logs/policy"),
    rebuildPlatformLogIndex: () =>
      jsonRequest<JsonRecord>("/api/v1/admin/platform-logs/index/rebuild", "POST", {}),
    exportPlatformLogs: (input: JsonRecord = {}) =>
      download(`/api/v1/admin/platform-logs/export${queryString(input as Record<string, string | number | boolean>)}`),
    platformLogFiles: () => request<ListResponse<JsonRecord>>("/api/v1/admin/platform-logs/files"),
    downloadPlatformLogFile: (name: string) => download(`/api/v1/admin/platform-logs/files/${encodeURIComponent(name)}/download`),
    updateDevice: (id: string, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(
        `/api/v1/admin/devices/${encodeURIComponent(id)}`,
        "PATCH",
        payload,
      ),
    deviceChildren: (id: string) =>
      request<ListResponse<JsonRecord>>(
        `/api/v1/admin/devices/${encodeURIComponent(id)}/children`,
      ),
    addDeviceChild: (id: string, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(
        `/api/v1/admin/devices/${encodeURIComponent(id)}/children`,
        "POST",
        payload,
      ),
    removeDeviceChild: (id: string, childId: string) =>
      request<void>(
        `/api/v1/admin/devices/${encodeURIComponent(id)}/children/${encodeURIComponent(childId)}`,
        { method: "DELETE" },
      ),
    deviceConfigHistory: (id:string,before=0) => request<{items:Schema<"DeviceConfig">[];has_more:boolean}>(
      `/api/v1/admin/devices/${encodeURIComponent(id)}/config/history?before_id=${before}`),
    deviceConfig: (id: string) =>
      request<JsonRecord>(
        `/api/v1/admin/devices/${encodeURIComponent(id)}/config`,
      ),
    deviceEnvironment: (id: string) => request<DeviceEnvironment>(`/api/v1/admin/devices/${encodeURIComponent(id)}/environment`),
    siteEnvironment: (id: string) => request<SiteEnvironment>(`/api/v1/admin/sites/${encodeURIComponent(id)}/environment`),
    updateSiteEnvironment: (id: string, payload: JsonRecord) => jsonRequest<SiteEnvironment>(`/api/v1/admin/sites/${encodeURIComponent(id)}/environment`, "PATCH", payload),
    updateDeviceEnvironment: (id: string, payload: JsonRecord) => jsonRequest<DeviceEnvironment>(`/api/v1/admin/devices/${encodeURIComponent(id)}/environment`, "PATCH", payload),
    bulkUpdateDeviceEnvironment: (payload: JsonRecord) => jsonRequest<JsonRecord>("/api/v1/admin/devices/environment/bulk", "POST", payload),
    deviceTaxonomy: () => request<ListResponse<DeviceTaxonomyTerm>>("/api/v1/admin/metadata/device-taxonomy"),
    upsertDeviceTaxonomy: (payload: JsonRecord) => jsonRequest<DeviceTaxonomyTerm>("/api/v1/admin/metadata/device-taxonomy", "POST", payload),
    deleteDeviceTaxonomy: (id: string) => request<void>(`/api/v1/admin/metadata/device-taxonomy/${encodeURIComponent(id)}`, { method: "DELETE" }),
    productCatalog: () => request<ProductCatalog>("/api/v1/admin/metadata/product-catalog"),
    upsertProductSeries: (payload: JsonRecord) => jsonRequest<ProductSeries>("/api/v1/admin/metadata/product-series", "POST", payload),
    deleteProductSeries: (id: string) => request<void>(`/api/v1/admin/metadata/product-series/${encodeURIComponent(id)}`, { method: "DELETE" }),
    upsertProductModel: (payload: JsonRecord) => jsonRequest<ProductModel>("/api/v1/admin/metadata/product-models", "POST", payload),
    deleteProductModel: (id: string) => request<void>(`/api/v1/admin/metadata/product-models/${encodeURIComponent(id)}`, { method: "DELETE" }),
    deviceMap: (includeChildren = false) => request<DeviceMapResult>(`/api/v1/admin/device-map?include_children=${includeChildren}`),
    standardMetrics: () => request<{items: StandardMetric[]}>("/api/v1/admin/standard-metrics"),
    saveStandardMetric: (item: StandardMetric) => jsonRequest<StandardMetric>(`/api/v1/admin/standard-metrics/${encodeURIComponent(item.code)}`, "PUT", item),
    streamObservations: (params: Record<string, string | number>) => request<{items: ObservationField[]; total: number}>(`/api/v1/admin/stream-observations${queryString(params)}`),
    setStreamObservations: (items: ObservationFieldChange[]) => jsonRequest<void>("/api/v1/admin/stream-observations", "PATCH", {items}),
    duplicateSensorTemplates: () => request<{groups: SensorTemplateCandidate[][]}>("/api/v1/admin/sensor-templates/duplicates"),
    mergeSensorTemplates: (keep_id: number, items: SensorTemplateCandidate[]) => jsonRequest<void>("/api/v1/admin/sensor-templates/merge", "POST", {keep_id,items:items.map(({id,updated_at})=>({id,updated_at}))}),
    sensorTemplates: (id: string, input: JsonRecord = {}) =>
      request<SensorTemplateListResponse>(
        `/api/v1/admin/devices/${encodeURIComponent(id)}/sensor-templates${queryString(input as Record<string, string | number | boolean>)}`,
      ),
    platformSensorTemplates: (input: JsonRecord = {}) =>
      request<SensorTemplateListResponse>(
        `/api/v1/admin/sensor-templates${queryString(input as Record<string, string | number | boolean>)}`,
      ),
    createSensorTemplate: (payload: SensorTemplateRequest) =>
      jsonRequest<SensorTemplate>(
        "/api/v1/admin/sensor-templates",
        "POST",
        payload,
      ),
    importSensorTemplates: (dataSourceId: string) =>
      jsonRequest<{ imported: number; skipped: number; invalid: number }>(
        "/api/v1/admin/sensor-templates/import",
        "POST",
        { data_source_id: dataSourceId },
      ),
    updateSensorTemplate: (id: number, payload: SensorTemplateRequest) =>
      jsonRequest<SensorTemplate>(
        `/api/v1/admin/sensor-templates/${id}`,
        "PUT",
        payload,
      ),
    deleteSensorTemplate: (id: number) =>
      request<void>(`/api/v1/admin/sensor-templates/${id}`, {
        method: "DELETE",
      }),
    updateDeviceConfig: (id: string, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(
        `/api/v1/admin/devices/${encodeURIComponent(id)}/config`,
        "POST",
        payload,
      ),
    lifecycle: (id: string) =>
      request<JsonRecord>(
        `/api/v1/admin/devices/${encodeURIComponent(id)}/lifecycle`,
      ),
    updateLifecycle: (id: string, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(
        `/api/v1/admin/devices/${encodeURIComponent(id)}/lifecycle`,
        "PATCH",
        payload,
      ),
    capabilities: (id: string) =>
      request<JsonRecord>(
        `/api/v1/admin/devices/${encodeURIComponent(id)}/capabilities`,
      ),
    appendCapabilities: (id: string, capabilities: string[]) =>
      jsonRequest<JsonRecord>(`/api/v1/admin/devices/${encodeURIComponent(id)}/capabilities`, "POST", { capabilities }),
    updateCapabilities: (id: string, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(
        `/api/v1/admin/devices/${encodeURIComponent(id)}/capabilities`,
        "PATCH",
        payload,
      ),
    assignDevice: (id: string, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(
        `/api/v1/admin/devices/${encodeURIComponent(id)}/assignment`,
        "POST",
        payload,
      ),
    unassignDevice: (id: string) =>
      request<void>(
        `/api/v1/admin/devices/${encodeURIComponent(id)}/assignment`,
        { method: "DELETE" },
      ),
    calibrateDevice: (id: string, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(
        `/api/v1/admin/devices/${encodeURIComponent(id)}/calibrations`,
        "POST",
        payload,
      ),
    upgradeDeviceFirmware: (id: string, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(
        `/api/v1/admin/devices/${encodeURIComponent(id)}/firmware-upgrades`,
        "POST",
        payload,
      ),
    createCamera: (payload: JsonRecord) =>
      jsonRequest<JsonRecord>("/api/v1/admin/cameras", "POST", payload),
    camera: (id: string) =>
      request<JsonRecord>(`/api/v1/admin/cameras/${encodeURIComponent(id)}`),
    updateCamera: (id: string, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(
        `/api/v1/admin/cameras/${encodeURIComponent(id)}`,
        "PATCH",
        payload,
      ),
    metadata: () =>
      request<ListResponse<Record<string, unknown>>>(
        "/api/v1/admin/metadata/device-capabilities",
      ),
    createCapabilityDefinition: (payload: JsonRecord) =>
      jsonRequest<JsonRecord>(
        "/api/v1/admin/metadata/device-capabilities",
        "POST",
        payload,
      ),
    updateCapabilityDefinition: (code: string, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(
        `/api/v1/admin/metadata/device-capabilities/${encodeURIComponent(code)}`,
        "PATCH",
        payload,
      ),
    roles: () =>
      request<ListResponse<JsonRecord>>("/api/v1/admin/metadata/system-roles"),
    updateRole: (code: string, payload: JsonRecord) =>
      jsonRequest<JsonRecord>(
        `/api/v1/admin/metadata/system-roles/${encodeURIComponent(code)}`,
        "PATCH",
        payload,
      ),
    createProject: (payload: JsonRecord) => jsonRequest<JsonRecord>("/api/v1/admin/projects", "POST", payload),
    updateProject: (id: string, reason: string, payload: JsonRecord) => adminReasonRequest<JsonRecord>(`/api/v1/admin/projects/${encodeURIComponent(id)}`, "PATCH", reason, payload),
    createSite: (payload: JsonRecord) => jsonRequest<JsonRecord>("/api/v1/admin/sites", "POST", payload),
    updateSite: (id: string, reason: string, payload: JsonRecord) => adminReasonRequest<JsonRecord>(`/api/v1/admin/sites/${encodeURIComponent(id)}`, "PATCH", reason, payload),
    members: {
      list: (workspaceId: string) => request<ListResponse<JsonRecord>>(`/api/v1/admin/workspaces/${encodeURIComponent(workspaceId)}/members`),
      add: (workspaceId: string, reason: string, payload: JsonRecord) => adminReasonRequest<JsonRecord>(`/api/v1/admin/workspaces/${encodeURIComponent(workspaceId)}/members`, "POST", reason, payload),
      update: (workspaceId: string, memberId: string, reason: string, payload: JsonRecord) => adminReasonRequest<JsonRecord>(`/api/v1/admin/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(memberId)}`, "PATCH", reason, payload),
      remove: (workspaceId: string, memberId: string, reason: string) => adminReasonRequest<void>(`/api/v1/admin/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(memberId)}`, "DELETE", reason),
    },
    grants: {
      list: (workspaceId: string) => request<ListResponse<JsonRecord>>(`/api/v1/admin/access-grants${queryString({ workspace_id: workspaceId })}`),
      create: (payload: JsonRecord) => jsonRequest<JsonRecord>("/api/v1/admin/access-grants", "POST", payload),
      revoke: (id: string, reason: string) => adminReasonRequest<void>(`/api/v1/admin/access-grants/${encodeURIComponent(id)}`, "DELETE", reason),
    },
    invitations: {
      list: (workspaceId: string) => request<ListResponse<JsonRecord>>(`/api/v1/admin/invitations${queryString({ workspace_id: workspaceId })}`),
      create: (payload: JsonRecord) => jsonRequest<JsonRecord>("/api/v1/admin/invitations", "POST", payload),
      revoke: (id: string, reason: string) => adminReasonRequest<void>(`/api/v1/admin/invitations/${encodeURIComponent(id)}`, "DELETE", reason),
    },
    audit: (workspaceId: string, filters: JsonRecord = {}) => request<ListResponse<JsonRecord>>(`/api/v1/admin/audit-logs${queryString({ workspace_id: workspaceId, ...(filters as Record<string, string | number | boolean>) })}`),
    users: {
      list: (filters: JsonRecord = {}) => request<ListResponse<JsonRecord>>(`/api/v1/admin/users${queryString(filters as Record<string, string | number | boolean>)}`),
      get: (id: string) => request<JsonRecord>(`/api/v1/admin/users/${encodeURIComponent(id)}`),
      create: (payload: JsonRecord) => jsonRequest<JsonRecord>("/api/v1/admin/users", "POST", payload),
      update: (id: string, payload: JsonRecord) => jsonRequest<JsonRecord>(`/api/v1/admin/users/${encodeURIComponent(id)}`, "PATCH", payload),
      updateStatus: (id: string, payload: JsonRecord) => jsonRequest<void>(`/api/v1/admin/users/${encodeURIComponent(id)}/status`, "PATCH", payload),
      revokeAllSessions: (id: string, payload: JsonRecord) => jsonRequest<void>(`/api/v1/admin/users/${encodeURIComponent(id)}/sessions/revoke-all`, "POST", payload),
      unlock: (id: string, payload: JsonRecord) => jsonRequest<void>(`/api/v1/admin/users/${encodeURIComponent(id)}/unlock`, "POST", payload),
      resetMFA: (id: string, payload: JsonRecord) => jsonRequest<void>(`/api/v1/admin/users/${encodeURIComponent(id)}/mfa`, "DELETE", payload),
      temporaryPassword: (id: string, payload: JsonRecord) => jsonRequest<JsonRecord>(`/api/v1/admin/users/${encodeURIComponent(id)}/temporary-password`, "POST", payload),
      deletionCheck: (id: string) => request<JsonRecord>(`/api/v1/admin/users/${encodeURIComponent(id)}/deletion-check`),
      workspaces: (id: string) => request<ListResponse<JsonRecord>>(`/api/v1/admin/users/${encodeURIComponent(id)}/workspaces`),
      sessions: (id: string) => request<ListResponse<JsonRecord>>(`/api/v1/admin/users/${encodeURIComponent(id)}/sessions`),
      activity: (id: string, filters: JsonRecord = {}) => request<ListResponse<JsonRecord>>(`/api/v1/admin/users/${encodeURIComponent(id)}/activity${queryString(filters as Record<string, string | number | boolean>)}`),
      remove: (id: string, payload: JsonRecord) => jsonRequest<void>(`/api/v1/admin/users/${encodeURIComponent(id)}`, "DELETE", payload),
    },
    demoPool: {
      list: (scope: "all" | "pool", q = "", limit = 20, offset = 0) =>
        request<Schema<"DemoDeviceCatalog">>(`/api/v1/admin/demo-device-pool${queryString({ scope, q, limit, offset })}`),
      add: (id: string) => request<void>(`/api/v1/admin/demo-device-pool/${encodeURIComponent(id)}`, { method: "PUT" }),
      withdraw: (id: string) => request<void>(`/api/v1/admin/demo-device-pool/${encodeURIComponent(id)}`, { method: "DELETE" }),
    },
    demoAccounts: {
      list: () => request<ListResponse<DemoAccount>>("/api/v1/admin/demo-accounts"),
      get: (userId: string) => request<DemoAccount>(`/api/v1/admin/demo-accounts/${encodeURIComponent(userId)}`),
      create: (payload: { username: string; name: string; password: string }) => jsonRequest<DemoAccount>("/api/v1/admin/demo-accounts", "POST", payload),
      update: (userId: string, payload: { name?: string; status?: string }) => jsonRequest<DemoAccount>(`/api/v1/admin/demo-accounts/${encodeURIComponent(userId)}`, "PATCH", payload),
      resetPassword: (userId: string, password: string) => jsonRequest<void>(`/api/v1/admin/demo-accounts/${encodeURIComponent(userId)}/reset-password`, "POST", { password }),
      devices: (userId: string, q = "", limit = 20, offset = 0) => request<ListResponse<DemoAccountDevice>>(`/api/v1/admin/demo-accounts/${encodeURIComponent(userId)}/devices${queryString({ q, limit, offset })}`),
      poolSummary: (userId: string) => request<Schema<"DemoPoolSummary">>(`/api/v1/admin/demo-accounts/${encodeURIComponent(userId)}/pool-selection`),
      selectPool: (userId: string) => request<Schema<"DemoPoolSelectionResult">>(`/api/v1/admin/demo-accounts/${encodeURIComponent(userId)}/pool-selection`, { method: "POST" }),
      addDevice: (userId: string, id: string) => request<void>(`/api/v1/admin/demo-accounts/${encodeURIComponent(userId)}/devices/${encodeURIComponent(id)}`, { method: "PUT" }),
      removeDevice: (userId: string, id: string) => request<void>(`/api/v1/admin/demo-accounts/${encodeURIComponent(userId)}/devices/${encodeURIComponent(id)}`, { method: "DELETE" }),
    },
    loginVisuals: {
      list: () => request<ListResponse<LoginVisual>>("/api/v1/auth/login-visuals"),
      upload: (file: File) => { const body = new FormData(); body.append("file", file); return request<LoginVisual>("/api/v1/admin/login-visuals", { method: "POST", body }); },
      remove: (id: string) => request<void>(`/api/v1/admin/login-visuals/${encodeURIComponent(id)}`, { method: "DELETE" }),
    },
    administrators: {
      list: () => request<ListResponse<JsonRecord>>("/api/v1/admin/administrators"),
      create: (payload: JsonRecord) => jsonRequest<JsonRecord>("/api/v1/admin/administrators", "POST", payload),
      updateStatus: (id: string, payload: JsonRecord) => jsonRequest<void>(`/api/v1/admin/administrators/${encodeURIComponent(id)}/status`, "PATCH", payload),
      unlock: (id: string, payload: JsonRecord) => jsonRequest<void>(`/api/v1/admin/administrators/${encodeURIComponent(id)}/unlock`, "POST", payload),
      revokeAllSessions: (id: string, payload: JsonRecord) => jsonRequest<void>(`/api/v1/admin/administrators/${encodeURIComponent(id)}/sessions/revoke-all`, "POST", payload),
      temporaryPassword: (id: string, payload: JsonRecord) => jsonRequest<JsonRecord>(`/api/v1/admin/administrators/${encodeURIComponent(id)}/temporary-password`, "POST", payload),
    },
  },
};

export {
  configFieldsFromDetail,
  parseDeviceConfig,
  validateConfigField,
  type DeviceConfigFields,
} from "./device-config";

export { request };

export type AutoBindRecovery = {
  candidate: {id: number; node_sn: string; node_index: number; version: string};
  blocked: boolean;
  ignored: boolean;
  occupied: boolean;
};
