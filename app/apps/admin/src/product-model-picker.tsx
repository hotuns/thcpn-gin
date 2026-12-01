import { Cascader } from "antd";
import type { ProductCatalog, ProductTargetKind } from "@thcpn/api";

export function ProductModelPicker({
  catalog,
  targetKind,
  sourceFamily,
  value,
  onChange,
  disabled,
  id,
  placeholder = "选择系列 / 型号",
}: {
  catalog?: ProductCatalog;
  targetKind?: ProductTargetKind;
  sourceFamily?: string;
  value?: string;
  onChange?: (modelId?: string) => void;
  disabled?: boolean;
  id?: string;
  placeholder?: string;
}) {
  const seriesList = catalog?.series ?? [];
  const modelsList = catalog?.models ?? [];
  const selected = modelsList.find((model) => model.id === value);

  const options = seriesList
    .filter((series) => !targetKind || series.target_kind === targetKind || series.id === selected?.series_id)
    .map((series) => {
      const models = modelsList.filter((model) => {
        if (model.series_id !== series.id) return false;
        const isCurrent = model.id === value;
        if (!isCurrent && model.status !== "active") return false;
        if (!isCurrent && sourceFamily && model.source_family !== sourceFamily) return false;
        return true;
      });
      return {
        value: series.id,
        label: series.name_zh,
        disabled: (series.status !== "active" && series.id !== selected?.series_id) || !models.length,
        children: models.map((model) => ({
          value: model.id,
          label: model.name_zh,
          disabled: model.status !== "active" || (Boolean(sourceFamily) && model.source_family !== sourceFamily),
        })),
      };
    })
    .filter((series) => series.children.length > 0 || series.value === selected?.series_id);

  const parent = options.find((series) => series.value === selected?.series_id);
  if (selected && !parent) {
    options.push({
      value: "legacy",
      label: "其他产品",
      disabled: true,
      children: [{ value: selected.id, label: selected.name_zh, disabled: true }],
    });
  }

  return (
    <Cascader
      id={id}
      disabled={disabled}
      allowClear
      showSearch
      placeholder={placeholder}
      options={options}
      value={selected ? [parent?.value ?? "legacy", selected.id] : []}
      onChange={(path) => onChange?.(path?.[1] ? String(path[1]) : undefined)}
    />
  );
}
