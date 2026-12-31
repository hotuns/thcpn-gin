import { Form } from "@thcpn/admin-ui";
import { StandardSelect } from "./standard-fields";
import { suggestMetricKey } from "./sensor-key";

type Path = (string | number)[];

// The form path points to the protocol field. The standard itself stays in
// platform metadata, whose location differs between V1, V2 and device drafts.
export function SensorStandardField({ path, name, occupied, legacyKeys, fixedKeys, onRekey, carbon = false, template = false }: {
  path: Path;
  name: Path;
  occupied: () => Iterable<string>;
  legacyKeys?: ReadonlySet<string>;
  fixedKeys?: ReadonlySet<string>;
  onRekey?: (from: string, to: string) => void;
  carbon?: boolean;
  template?: boolean;
}) {
  const form = Form.useFormInstance();
  return <Form.Item noStyle shouldUpdate>
    {() => {
      const row = form.getFieldValue(path) ?? {};
      const legacy = legacyKeys?.has(row.key);
      const fixed = fixedKeys?.has(row.key);
      const required = !row.key || (!legacy && !fixed);
      const label = <span>{carbon ? "从标准指标填写" : "标准观测指标"}
        {row.key && <code className="template-metric-key">Key {row.key}</code>}</span>;
      const original = [row.info?.name, row.info?.unit].filter(Boolean).join(" · ");
      return <Form.Item className="sensor-standard-field" name={name} label={label}
        rules={[{ required, message: "请选择标准观测指标，或新建后选用" }]}>
        <StandardSelect quickCreate allowClear={false}
          placeholder={required ? "搜索或选择标准指标" : (original || row.key) + (carbon ? "" : "（未关联）")}
          onPick={metric => {
            // Installed keys are wire identities. Only new fields may follow a
            // new selection, and their unsaved location follows the new key.
            const key = fixed ? undefined : suggestMetricKey(metric.short_key, occupied(), row.key, row.key);
            if (key && key !== row.key) {
              if (row.key) onRekey?.(row.key, key);
              form.setFieldValue([...path, "key"], key);
            }
            for (const field of ["name", "unit"] as const) {
              const value = row.info?.[field];
              if (template || carbon || !fixed || (!value && field === "name")) {
                form.setFieldValue([...path, "info", field], metric[field]);
              }
            }
          }} />
      </Form.Item>;
    }}
  </Form.Item>;
}
