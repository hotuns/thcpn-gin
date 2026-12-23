import { parseDeviceConfig, type DeviceConfigFields, type JsonRecord } from "@thcpn/api";
import type { ConfigSaveReview } from "./config-save-types";

export type THCPNConfigDraft = {
  sensors: JsonRecord[];
  images: JsonRecord[];
  control: JsonRecord;
  expectedConfigId: number;
};

export type ConfigChangeSummary = {
  sensorsAdded: number;
  sensorsRemoved: number;
  metricsBefore: number;
  metricsAfter: number;
  metricsChanged: boolean;
  imagesAdded: number;
  imagesRemoved: number;
  controlChanged: boolean;
};

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export function configDraftFromDetail(detail: JsonRecord): THCPNConfigDraft {
  const latest = (detail.latest_config ?? {}) as JsonRecord;
  const data = detail.editable_data_json ?? latest.data_json;
  const images = detail.editable_image_json ?? latest.image_json;
  return {
    sensors: Array.isArray(data) ? clone(data as JsonRecord[]) : [],
    images: Array.isArray(images) ? clone(images as JsonRecord[]) : [],
    control: latest.control_json && typeof latest.control_json === "object" && !Array.isArray(latest.control_json)
      ? clone(latest.control_json as JsonRecord)
      : {},
    expectedConfigId: Number(latest.id ?? 0),
  };
}

export function parseAdvancedConfig(input: { data: string; image: string; control: string }, expectedConfigId: number): THCPNConfigDraft {
  const sensors = JSON.parse(input.data);
  const images = JSON.parse(input.image);
  const control = JSON.parse(input.control);
  if (!Array.isArray(sensors)) throw new Error("数据通道必须是 JSON 数组");
  if (!Array.isArray(images)) throw new Error("图片通道必须是 JSON 数组");
  if (!control || Array.isArray(control) || typeof control !== "object") throw new Error("控制配置必须是 JSON 对象");
  return { sensors, images, control, expectedConfigId };
}

export function advancedConfigFromDraft(draft: THCPNConfigDraft) {
  return {
    data: JSON.stringify(draft.sensors, null, 2),
    image: JSON.stringify(draft.images, null, 2),
    control: JSON.stringify(draft.control, null, 2),
  };
}

export function configPayloadFromDraft(draft: THCPNConfigDraft): JsonRecord {
  return {
    data_json: clone(draft.sensors),
    image_json: clone(draft.images),
    control_json: clone(draft.control),
    expected_config_id: draft.expectedConfigId,
  };
}

export function sensorMetrics(sensor: JsonRecord): JsonRecord[] {
  const params = (sensor.params ?? {}) as JsonRecord;
  return Array.isArray(params.contents) ? params.contents as JsonRecord[] : [];
}

export function duplicateSensorWarnings(sensors: JsonRecord[]): string[] {
  const seen = new Map<string, number>();
  const warnings: string[] = [];
  sensors.forEach((sensor, index) => {
    const params = (sensor.params ?? {}) as JsonRecord;
    const command = String(params.command ?? "").trim().toLowerCase();
    if (!command) return;
    const key = [sensor.port, sensor.sensor, sensor.port_num, command].map((item) => String(item ?? "").trim().toLowerCase()).join("|");
    const previous = seen.get(key);
    if (previous !== undefined) warnings.push(`传感器 ${previous + 1} 与 ${index + 1} 使用相同端口、驱动和命令`);
    else seen.set(key, index);
  });
  return warnings;
}

export function validateVisualConfig(draft: THCPNConfigDraft, originalKeys: string[] = [], originalImageKeys: string[] = []): string[] {
  const legacy = new Set(originalKeys);
  const legacyImages = new Set(originalImageKeys);
  const errors: string[] = [];
  const imageKeys = new Set<string>();
  draft.sensors.forEach((sensor, index) => {
    const metrics = sensorMetrics(sensor);
    const keys = new Set<string>();
    metrics.forEach((metric, metricIndex) => {
      const key = String(metric.key ?? "").trim();
      if (!key) errors.push(`传感器 ${index + 1} 的指标 ${metricIndex + 1} 缺少 key`);
      else if (new TextEncoder().encode(key).length > 8 && !legacy.has(key)) errors.push(`传感器 ${index + 1} 的 Key “${key}”超过 8 字节`);
      else if (keys.has(key)) errors.push(`传感器 ${index + 1} 的指标 key “${key}”重复`);
      else keys.add(key);
    });
  });
  draft.images.forEach((image, index) => {
    const key = String(image.key ?? "");
    if (!key || key !== key.trim()) errors.push(`图片通道 ${index + 1} 的 Key 不能为空或带首尾空格`);
    else if (!legacyImages.has(key) && new TextEncoder().encode(key).length > 8) errors.push(`图片通道 ${index + 1} 的 Key “${key}”超过 8 字节`);
    else if (imageKeys.has(key)) errors.push(`图片通道 key “${key}”重复`);
    else imageKeys.add(key);
  });
  if (draft.expectedConfigId <= 0) errors.push("缺少源配置版本，请重新加载");
  return errors;
}

export type ParsedSchedule = { minutes: number[]; hours: number[]; wildcardHours: boolean; valid: boolean };

export function parseTwoFieldSchedule(input: unknown): ParsedSchedule {
  const parts = String(input ?? "").trim().split(/\s+/);
  if (parts.length !== 2) return { minutes: [], hours: [], wildcardHours: false, valid: false };
  const minutes = parseNumberList(parts[0], 0, 59);
  const wildcardHours = parts[1] === "*";
  const hours = wildcardHours ? [] : parseNumberList(parts[1], 0, 23);
  return { minutes: minutes ?? [], hours: hours ?? [], wildcardHours, valid: Boolean(minutes && (wildcardHours || hours)) };
}

export function formatTwoFieldSchedule(minutes: number[], hours: number[], wildcardHours: boolean): string {
  return `${normalizeNumbers(minutes).join(",")} ${wildcardHours ? "*" : normalizeNumbers(hours).join(",")}`;
}

function parseNumberList(input: string, min: number, max: number): number[] | null {
  if (!input) return null;
  const values = input.split(",").map((item) => Number(item.trim()));
  if (!values.length || values.some((item) => !Number.isInteger(item) || item < min || item > max)) return null;
  return normalizeNumbers(values);
}

function normalizeNumbers(values: number[]) {
  return Array.from(new Set(values)).sort((a, b) => a - b);
}

export function configChangeSummary(before: THCPNConfigDraft, after: THCPNConfigDraft): ConfigChangeSummary {
  const sensorChanges = multisetChanges(before.sensors.map(sensorSignature), after.sensors.map(sensorSignature));
  const imageChanges = multisetChanges(before.images.map(imageSignature), after.images.map(imageSignature));
  return {
    sensorsAdded: sensorChanges.added,
    sensorsRemoved: sensorChanges.removed,
    metricsBefore: before.sensors.reduce((total, sensor) => total + sensorMetrics(sensor).length, 0),
    metricsAfter: after.sensors.reduce((total, sensor) => total + sensorMetrics(sensor).length, 0),
    metricsChanged: JSON.stringify(before.sensors.map(sensorMetrics)) !== JSON.stringify(after.sensors.map(sensorMetrics)),
    imagesAdded: imageChanges.added,
    imagesRemoved: imageChanges.removed,
    controlChanged: JSON.stringify(before.control) !== JSON.stringify(after.control),
  };
}

function sensorSignature(sensor: JsonRecord) {
  const keys = sensorMetrics(sensor).map(metric => String(metric.key ?? "")).sort();
  if (keys.length) return JSON.stringify(keys);
  const params = (sensor.params ?? {}) as JsonRecord;
  return [sensor.sensorType, sensor.sensor, sensor.port, sensor.port_num, params.command].map((item) => String(item ?? "")).join("|");
}

function connectionChanges(before: THCPNConfigDraft, after: THCPNConfigDraft) {
  const old = new Map(before.sensors.map(sensor => [sensorSignature(sensor), sensor]));
  return after.sensors.flatMap(sensor => {
    const prior = old.get(sensorSignature(sensor));
    if (!prior) return [];
    const label = sensor.sensorType || sensorMetrics(sensor)[0]?.key || "传感器";
    return [["port", "接口"], ["sensor", "驱动"], ["port_num", "端口编号"]].flatMap(([field, name]) =>
      prior[field] === sensor[field] ? [] : [`${label} · ${name} ${prior[field] ?? "未设置"} → ${sensor[field] ?? "未设置"}`]);
  });
}

function imageSignature(image: JsonRecord) {
  return String(image.key ?? "");
}

function multisetChanges(before: string[], after: string[]) {
  const counts = new Map<string, number>();
  before.forEach((item) => counts.set(item, (counts.get(item) ?? 0) + 1));
  let added = 0;
  after.forEach((item) => {
    const remaining = counts.get(item) ?? 0;
    if (remaining > 0) counts.set(item, remaining - 1);
    else added += 1;
  });
  const removed = Array.from(counts.values()).reduce((total, count) => total + count, 0);
  return { added, removed };
}

export function cloneConfigValue<T>(value: T): T {
  return clone(value);
}

// Preview only. The server restores legacy values and rejects an unexpected
// protocol change when the operator confirms a platform-only review.
function protocolView(draft: THCPNConfigDraft) {
  const copy = clone(draft);
  for (const channel of copy.images) {
    for (const field of ["name", "desc", "sensorType", "port_nums"]) delete channel[field];
  }
  for (const sensor of copy.sensors) {
    for (const field of ["id", "created_at", "sensorType", "description", "desc", "sensor_type", "port_nums"]) delete sensor[field];
    for (const metric of sensorMetrics(sensor)) {
      const info = metric.info as JsonRecord | undefined;
      if (!info || typeof info !== "object" || Array.isArray(info)) continue;
      for (const field of ["name", "unit", "type", "index", "min", "max"]) delete info[field];
      if (!Object.keys(info).length) delete metric.info;
    }
  }
  // The visual editor can reorder object properties. Only array order is significant.
  return JSON.stringify(copy, (_, value) => value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
}

export function prepareTHCPNConfigSave(fields: DeviceConfigFields, original: JsonRecord): ConfigSaveReview {
  const payload = parseDeviceConfig(fields);
  const after = parseAdvancedConfig({ data: fields.data_json, image: fields.image_json, control: fields.control_json }, fields.expected_config_id);
  const before = configDraftFromDetail(original);
  const validation = validateVisualConfig(after, before.sensors.flatMap(sensorMetrics).map(m => String(m.key)), before.images.map(image => String(image.key)));
  if (validation.length) throw new Error(validation.join("；"));
  const countKeys = (sensors: JsonRecord[]) => {
    const counts = new Map<string, number>();
    for (const m of sensors.flatMap(sensorMetrics)) {
      const key = String(m.key ?? "");
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  };
  const oldKeys = countKeys(before.sensors);
  for (const [key, count] of countKeys(after.sensors)) {
    if (count > 1 && count > (oldKeys.get(key) ?? 0)) throw new Error("同一设备的上报 Key 重复：" + key);
  }
  if (original.metadata_revision != null) payload.expected_metadata_revision = original.metadata_revision;
  if (protocolView(before) === protocolView(after)) {
    payload.platform_only = true;
    return { payload, warnings: [], destructive: false, changes: [
      JSON.stringify(before) === JSON.stringify(after) ? "设备采集协议未修改" : "仅更新平台资料，设备采集协议不变",
    ] };
  }
  const summary = configChangeSummary(before, after);
  const connections = connectionChanges(before, after);
  return { payload, warnings: duplicateSensorWarnings(after.sensors), destructive: summary.sensorsRemoved > 0 || summary.imagesRemoved > 0, changes: [
    ...connections,
    summary.sensorsAdded ? `新增 ${summary.sensorsAdded} 个传感器` : "",
    summary.sensorsRemoved ? `删除 ${summary.sensorsRemoved} 个传感器` : "",
    summary.metricsChanged ? (summary.metricsBefore !== summary.metricsAfter ? `指标 ${summary.metricsBefore} → ${summary.metricsAfter}` : "指标定义已修改") : "",
    summary.imagesAdded ? `新增 ${summary.imagesAdded} 个图片通道` : "",
    summary.imagesRemoved ? `删除 ${summary.imagesRemoved} 个图片通道` : "",
    !summary.imagesAdded && !summary.imagesRemoved && JSON.stringify(before.images) !== JSON.stringify(after.images) ? "图片通道已修改" : "",
    summary.controlChanged ? "控制策略已修改" : "",
    !connections.length && !summary.metricsChanged && JSON.stringify(before.sensors) !== JSON.stringify(after.sensors) ? "传感器配置已修改" : "",
  ].filter(Boolean) };
}
