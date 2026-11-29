import { Cascader } from "antd";
import type { DeviceTaxonomyTerm } from "@thcpn/api";

export function ProductModelPicker({ terms, value, onChange, disabled, id }: {
  terms: DeviceTaxonomyTerm[];
  value?: string;
  onChange?: (modelId?: string) => void;
  disabled?: boolean;
  id?: string;
}) {
  const selected = terms.find(term => term.kind === "product" && term.id === value);
  const options = terms.filter(term => term.kind === "product_series").map(series => {
    const models = terms.filter(term => term.kind === "product" && term.parent_id === series.id &&
      (term.status === "active" || term.id === value));
    return {
      value: series.id, label: series.name_zh, disabled: series.status !== "active" || !models.length,
      children: models.map(model => ({ value: model.id, label: model.name_zh, disabled: model.status !== "active" })),
    };
  });
  const parent = options.find(series => series.value === selected?.parent_id);
  if (selected && !parent) {
    options.push({ value: "legacy", label: "待归类", disabled: true,
      children: [{ value: selected.id, label: selected.name_zh, disabled: true }] });
  }
  return <Cascader id={id} disabled={disabled} allowClear showSearch placeholder="选择系列 / 型号"
    options={options} value={selected ? [parent?.value ?? "legacy", selected.id] : []}
    onChange={path => onChange?.(path?.[1])} />;
}
