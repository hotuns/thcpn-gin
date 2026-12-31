import { useMemo } from "react";
import { Alert, Descriptions, Form, Input, InputNumber, Tabs } from "@thcpn/admin-ui";
import { Collapse, type FormInstance } from "antd";
import { CarbonSensorList } from "./carbon-sensor-fields";
import { validateConfigField, type DeviceConfigFields } from "@thcpn/api";
import { carbonControlFields, isCarbonObject, parseCarbonConfigContent, validateCarbonConfig } from "./carbon-config-model";

export function CarbonConfigEditor({ form,initialPart }: { initialPart?:string;form: FormInstance<DeviceConfigFields> }) {
  const data = Form.useWatch("data_json", { form, preserve: true }) ?? "[]";
  const image = Form.useWatch("image_json", { form, preserve: true }) ?? "[]";
  const control = Form.useWatch("control_json", { form, preserve: true }) ?? "{}";
  const parsed = useMemo(() => {
    try {
      const draft = parseCarbonConfigContent({ data_json: data, image_json: image, control_json: control });
      return { draft, errors: validateCarbonConfig(draft) };
    } catch (error) { return { draft: null, errors: [error instanceof Error ? error.message : "Carbon 配置 JSON 无效"] }; }
  }, [data, image, control]);
  const sensors = (parsed.draft?.data ?? []).filter(isCarbonObject);
  const visual = parsed.draft && sensors.length === parsed.draft.data.length && sensors.every(sensor => {
    const params = sensor.params;
    return isCarbonObject(params) && (params.contents === undefined ||
      (Array.isArray(params.contents) && params.contents.every(isCarbonObject)));
  });
  return <section aria-label="Carbon 配置编辑器" className="visual-config-editor">
    <Form.Item name="expected_config_id" hidden><InputNumber /></Form.Item>
    {parsed.errors.length ? <Alert type="error" showIcon title="请修正 Carbon 配置" description={parsed.errors.join("；")} style={{ marginBlock: 12 }} /> : null}
    <Tabs tabBarStyle={initialPart?{display:"none"}:undefined} defaultActiveKey={initialPart==="images"?"image":initialPart==="control"?"control":"data"} items={[
      { key: "data", label: `传感器 ${sensors.length}`, forceRender: true, children: <>
        {visual &&
          <CarbonSensorList items={sensors} onChange={items => form.setFieldValue("data_json", JSON.stringify(items, null, 2))} />}
        <Collapse ghost items={[{key: "raw", label: "高级设置 · 原生 JSON", forceRender: true, children:
          <Form.Item name="data_json" label="碳汇站采集配置" rules={[{ required: true }, { validator: (_, value) => validateConfigField(value, "array") }]}>
            <Input.TextArea aria-label="Carbon 采集配置 JSON" rows={18} className="code-input" spellCheck={false} />
          </Form.Item>
        }]} />
      </> },
      { key: "image", label: "图片配置", forceRender: true, children: <Form.Item name="image_json" label="Carbon 图片配置 · image_json" extra="无图片配置时保留 []。" rules={[{ required: true }, { validator: (_, value) => validateConfigField(value, "array") }]}>
        <Input.TextArea aria-label="Carbon 图片配置 JSON" rows={12} className="code-input" spellCheck={false} />
      </Form.Item> },
      { key: "control", label: "控制计划", forceRender: true, children: <>
        <Descriptions size="small" column={{ xs: 1, md: 2 }} items={carbonControlFields.map(({ key, label }) => {
          const value = String(parsed.draft?.control[key] ?? "");
          return { key, label: `${label} · ${key}`, children: value.trim() ? value : "未设置（空白字符串）" };
        })} />
        <Form.Item name="control_json" label="Carbon 控制配置 · control_json" extra="计划格式：分钟列表 小时列表；例如 0 *、50 8,12,16。空字符串可以保留。" rules={[{ required: true }, { validator: (_, value) => validateConfigField(value, "object") }]} style={{ marginTop: 16 }}>
          <Input.TextArea aria-label="Carbon 控制配置 JSON" rows={12} className="code-input" spellCheck={false} />
        </Form.Item>
      </> },
    ]} />
  </section>;
}
