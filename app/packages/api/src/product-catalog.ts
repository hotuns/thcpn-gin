type DeviceProduct = {
  product_term_id?: unknown;
  product_name?: unknown;
  product_series_id?: unknown;
  product_series_name?: unknown;
};

type FilterItem = { value: string; label: string; children?: FilterItem[] };

// Use the assignments returned with the inventory so retired dictionary entries are still searchable.
export function deviceProductFilters(devices: DeviceProduct[]): FilterItem[] {
  const groups = new Map<string, FilterItem>();
  const seenModels = new Set<string>();
  for (const device of devices) {
    if (typeof device.product_term_id !== "string" || typeof device.product_name !== "string") continue;
    if (seenModels.has(device.product_term_id)) continue;
    const model = { value: device.product_term_id, label: device.product_name };
    seenModels.add(model.value);
    if (typeof device.product_series_id === "string" && typeof device.product_series_name === "string") {
      const id = device.product_series_id;
      const group = groups.get(id);
      if (group?.children) group.children.push(model);
      else groups.set(id, { value: id, label: device.product_series_name, children: [model] });
    } else {
      groups.set(model.value, model);
    }
  }
  const byLabel = (a: FilterItem, b: FilterItem) => a.label.localeCompare(b.label, "zh-CN", { numeric: true });
  for (const group of groups.values()) group.children?.sort(byLabel);
  return [...groups.values()].sort(byLabel);
}

export function matchesDeviceProduct(device: DeviceProduct, filter: string) {
  if (!filter) return true;
  if (filter === "unset") return !device.product_term_id;
  return device.product_term_id === filter || device.product_series_id === filter;
}
