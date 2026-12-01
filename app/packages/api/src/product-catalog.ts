import type { ProductBusinessType, ProductCatalog, DeviceMapItem } from "./index";

type DeviceProduct = {
  product_model_id?: unknown;
  product_name?: unknown;
  product_series_id?: unknown;
  product_series_name?: unknown;
};

export const deviceBusinessCategories = ["all", "standalone", "network", "carbon", "camera"] as const;

export function mapDeviceProduct(device: DeviceMapItem): DeviceProduct {
  const model = device.environment?.product;
  const series = device.environment?.product_series;
  return { product_model_id: model?.id, product_name: model?.name_zh, product_series_id: series?.id, product_series_name: series?.name_zh };
}

type DeviceBusinessLike = {
  business_type?: unknown;
  device_type?: unknown;
  source_family?: unknown;
};

type FilterItem = { value: string; label: string; children?: FilterItem[] };

function productModelIdOf(device: DeviceProduct): string | undefined {
  if (typeof device.product_model_id === "string" && device.product_model_id) return device.product_model_id;
  return undefined;
}

// Resolve user-facing business category: explicit product_series.business_type first,
// falling back to device topology/source_family for unassigned legacy devices.
export function resolveDeviceBusinessType(device: DeviceBusinessLike): ProductBusinessType {
  if (
    device.business_type === "standalone" ||
    device.business_type === "network" ||
    device.business_type === "carbon" ||
    device.business_type === "camera"
  ) {
    return device.business_type;
  }
  if (device.device_type === "camera") return "camera";
  if (device.device_type === "gateway" || device.device_type === "gateway_node") return "network";
  if (device.device_type === "carbon_sink" || device.source_family === "carbon") return "carbon";
  return "standalone";
}

// The catalog supplies choices before the first assignment. Inventory also includes retired models.
export function deviceProductFilters(devices: DeviceProduct[], catalog?: ProductCatalog, locale = "zh-CN", includeNodeModels = false): FilterItem[] {
  const groups = new Map<string, FilterItem>();
  const seenModels = new Set<string>();
  const label = (entry: { name_zh: string; name_en: string }) =>
    locale === "en-US" && entry.name_en ? entry.name_en : entry.name_zh;
  for (const series of catalog?.series ?? []) {
    if ((includeNodeModels || series.target_kind === "device") && series.status === "active") {
      groups.set(series.id, { value: series.id, label: label(series), children: [] });
    }
  }
  for (const model of catalog?.models ?? []) {
    const series = groups.get(model.series_id);
    if (!series?.children || model.status !== "active") continue;
    series.children.push({ value: model.id, label: label(model) });
    seenModels.add(model.id);
  }
  for (const device of devices) {
    const modelId = productModelIdOf(device);
    if (!modelId || seenModels.has(modelId) || typeof device.product_name !== "string" || !device.product_name) continue;
    const model = { value: modelId, label: device.product_name };
    seenModels.add(modelId);
    if (typeof device.product_series_id === "string" && typeof device.product_series_name === "string" && device.product_series_name) {
      const id = device.product_series_id;
      const group = groups.get(id);
      if (group?.children) group.children.push(model);
      else groups.set(id, { value: id, label: device.product_series_name, children: [model] });
    } else {
      groups.set(modelId, model);
    }
  }
  const byLabel = (a: FilterItem, b: FilterItem) => a.label.localeCompare(b.label, locale, { numeric: true });
  for (const group of groups.values()) group.children?.sort(byLabel);
  return [...groups.values()].sort(byLabel);
}

export function matchesDeviceProduct(device: DeviceProduct, filter: string) {
  if (!filter) return true;
  const modelId = productModelIdOf(device);
  if (filter === "unset") return !modelId;
  return modelId === filter || device.product_series_id === filter;
}
