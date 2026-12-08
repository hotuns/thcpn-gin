import { resolveDeviceBusinessType } from "@thcpn/api";
import type {
  DataStream,
  DeviceMapItem,
  GatewayNode,
  TelemetrySeries,
} from "@thcpn/api";
export type { AtlasConfig } from "@thcpn/api";
import type { AtlasConfig } from "@thcpn/api";

export const ATLAS_TEMPLATE = "atlas-tech";

export const defaultAtlasConfig: AtlasConfig = {
  trend_hours: 24,
  presentation: "deep-blue",
  layout: "balanced",
  default_kind: "all",
  default_inspector_tab: "readings",
  show_overview: true,
  show_images: true,
  show_trends: true,
  show_legend: true,
  filmstrip_expanded: false,
};

export type AtlasScopeMode = "all" | "sites" | "devices";

export function detectScopeMode(config: Pick<AtlasConfig, "site_ids" | "device_ids">): AtlasScopeMode {
  if (config.site_ids && config.site_ids.length > 0) return "sites";
  if (config.device_ids && config.device_ids.length > 0) return "devices";
  return "all";
}

export function located(device: Pick<DeviceMapItem, "latitude" | "longitude">) {
  return (
    typeof device.latitude === "number" &&
    typeof device.longitude === "number" &&
    Number.isFinite(device.latitude) &&
    Number.isFinite(device.longitude) &&
    Math.abs(device.latitude) <= 90 &&
    Math.abs(device.longitude) <= 180
  );
}

/**
 * Returns true only for top-level stations and gateways (excluding both V1 `gateway_node`
 * child devices and V2 indexed nodes carrying `gateway_device_id`).
 */
export function isAtlasStation(
  device: Pick<DeviceMapItem, "device_type" | "gateway_device_id">,
): boolean {
  return !device.gateway_device_id && device.device_type !== "gateway_node";
}

export function isCameraStation(
  device: Pick<DeviceMapItem, "device_type" | "business_type">,
): boolean {
  return device.device_type === "camera" || resolveDeviceBusinessType(device) === "camera";
}

/**
 * Scopes devices (including virtual LoRaWAN nodes whose parent gateway matches)
 * by configured `site_ids` or `device_ids`, plus optional text search & category filter.
 */
export function scopeDevices(
  items: DeviceMapItem[],
  config: Pick<AtlasConfig, "site_ids" | "device_ids">,
): DeviceMapItem[] {
  const siteIds = config.site_ids ?? [];
  const deviceIds = config.device_ids ?? [];
  if (!siteIds.length && !deviceIds.length) return items;

  const gatewayById = new Map<string, DeviceMapItem>();
  for (const item of items) {
    if (!item.gateway_device_id) gatewayById.set(item.device_id, item);
  }

  return items.filter((d) => {
    const parent = d.gateway_device_id ? gatewayById.get(d.gateway_device_id) : undefined;
    if (siteIds.length > 0) {
      const effectiveSite = d.site_id ?? parent?.site_id;
      if (!effectiveSite || !siteIds.includes(effectiveSite)) return false;
    }
    if (deviceIds.length > 0) {
      const matchesSelf = deviceIds.includes(d.device_id);
      const matchesGateway = Boolean(d.gateway_device_id && deviceIds.includes(d.gateway_device_id));
      if (!matchesSelf && !matchesGateway) return false;
    }
    return true;
  });
}

// Saved atlas views use the original carbon_sink key.
export function atlasCategory(kind: string) {
  if (kind === "carbon_sink") return "carbon";
  if (kind === "gateway") return "network";
  return kind;
}

export function matchesAtlasCategory(device: DeviceMapItem, kind: string) {
  return kind === "all" || resolveDeviceBusinessType(device) === atlasCategory(kind);
}

export function filterDevices(
  items: DeviceMapItem[],
  ids: string[],
  search: string,
  kind: string,
) {
  const q = search.trim().toLocaleLowerCase();
  const base = ids.length ? scopeDevices(items, { device_ids: ids }) : items;
  return base.filter(
    (d) =>
      matchesAtlasCategory(d, kind) &&
      (!q || `${d.name} ${d.asset_no ?? ""}`.toLocaleLowerCase().includes(q)),
  );
}

export function streamCatalog(streams: DataStream[], nodes: GatewayNode[]) {
  const map = new Map(
    streams
      .filter((s) => s.status === "active")
      .map((s) => [s.id, { ...s, node: "" }]),
  );
  for (const node of nodes)
    for (const stream of node.streams)
      if (stream.status === "active")
        map.set(stream.id, {
          ...stream,
          device_id:
            node.target.kind === "device"
              ? node.target.device_id
              : node.target.gateway_device_id,
          node: node.name,
        });
  return [...map.values()];
}

export function timeRange(hours: number, now = Date.now()) {
  return {
    start: new Date(now - hours * 3600000).toISOString(),
    end: new Date(now).toISOString(),
  };
}

export function validRange(start: string, end: string) {
  const duration = Date.parse(end) - Date.parse(start);
  return Number.isFinite(duration) && duration > 0 && duration <= 30 * 86400000;
}

export function seriesSummary(series?: TelemetrySeries) {
  const points = (series?.points ?? [])
    .filter(
      (p) => Number.isFinite(p.value) && Number.isFinite(Date.parse(p.ts)),
    )
    .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  const values = points.map((p) => p.value);
  return {
    points,
    latest: points.at(-1),
    min: values.length ? Math.min(...values) : undefined,
    max: values.length ? Math.max(...values) : undefined,
    mean: values.length
      ? values.reduce((a, b) => a + b, 0) / values.length
      : undefined,
  };
}

export const numberLabel = (v?: number) =>
  v == null
    ? "—"
    : new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 }).format(v);
