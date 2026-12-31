import { Alert, Button, Form, Input, InputNumber, Select, Space } from '@thcpn/admin-ui';
import { Tag } from "antd";
import { ChevronUp, ChevronDown, Trash2, Plus } from 'lucide-react';
import { CommandEditor, SDIAddress } from "./command-editor";
import { DeviceCommandField } from "./device-command-field";
import { matchingRule, type AddressRule } from "./modbus-command";
import { SensorStandardField } from "./sensor-standard-field";
import { DeviceMetricRow } from "./device-sensor-fields";
import { SensorPositions, type PositionEditorProps } from "./sensor-positions";

export const reservedNodeKeys = new Set(["rssi", "snr", "battery", "sd_card_rate", "longitude", "latitude", "altitude"]);
type JsonObject = Record<string, unknown>;
export type LoRaVisualItem = {
  kind: "ad" | "485" | "sdi" | "iic";
  port?: number;
  command?: string;
  // Template hints are for the editor only. buildLoRaContent emits native tuples.
  commandRule?: AddressRule;
  sensorType?: string;
  address?: string;
  model?: string;
  mappings?: Array<{
    info?: JsonObject;
    key?: string;
    rule?: string;
    unit?: string;
    index?: string;
  }>;
};

export function splitLoRaContent(content: unknown, rules?: unknown): LoRaVisualItem[] {
  if (!Array.isArray(content)) return [];
  return content.flatMap<LoRaVisualItem>((raw, index) => {
    if (!Array.isArray(raw) || typeof raw[0] !== "string") return [];
    const kind = raw[0] as LoRaVisualItem["kind"];
    const inner = Array.isArray(raw[1]) ? raw[1] : [];
    if (kind === "ad")
      return [
        {
          kind,
          port: Number(raw[2] ?? 0),
          mappings: (Array.isArray(raw[1]) ? raw[1] : []).map((item) => ({
            key: item?.[0],
            rule: item?.[1],
            unit: item?.[2],
          })),
        },
      ];
    if (kind === "485")
      return [
        {
          kind,
          command: String(inner[0] ?? ""),
          ...(Array.isArray(rules) && rules[index] ? {commandRule: matchingRule(inner[0], rules[index])} : {}),
          mappings: (Array.isArray(inner[1]) ? inner[1] : []).map((item) => ({
            key: item?.[0],
            rule: item?.[1],
            unit: item?.[2],
          })),
        },
      ];
    if (kind === "sdi")
      return [
        {
          kind,
          address: String(inner[0] ?? ""),
          mappings: (Array.isArray(inner[1]) ? inner[1] : []).map((item) => ({
            key: item?.[0],
            index: String(item?.[1] ?? ""),
          })),
        },
      ];
    if (kind === "iic")
      return [
        {
          kind,
          model: String(inner[0] ?? ""),
          address: String(inner[1] ?? ""),
          mappings: (Array.isArray(inner[2]) ? inner[2] : []).map((key) => ({
            key: String(key),
          })),
        },
      ];
    return [];
  });
}

export function attachMetricInfo(items: LoRaVisualItem[], metrics: JsonObject[]): LoRaVisualItem[] {
  return items.map(item => ({ ...item, mappings: item.mappings?.map(mapping => {
    const metric = metrics.find(metric => metric.key === mapping.key);
    return { ...mapping, info: { ...((metric?.info ?? {}) as JsonObject), ...(metric?.standard_code ? { standard_code: metric.standard_code } : {}), unit: mapping.unit ?? (metric?.info as JsonObject)?.unit ?? "" } };
  }) }));
}

export function collectMetricInfo(items: LoRaVisualItem[]): JsonObject[] {
  return items.flatMap(item => (item.mappings ?? []).map(mapping => {
    const { standard_code, ...info } = mapping.info ?? {};
    return { key: mapping.key, ...(standard_code ? { standard_code } : {}), info: { ...info, unit: info.unit ?? "" } };
  }));
}

export function buildLoRaContent(items: LoRaVisualItem[]): unknown[] {
  return (items ?? []).map((item) => {
    const mappings = item.mappings ?? [];
    if (item.kind === "ad")
      return [
        "ad",
        mappings.map((entry) => [entry.key, entry.rule, entry.info?.unit ?? entry.unit ?? ""]),
        Number(item.port ?? 0),
      ];
    if (item.kind === "485")
      return [
        "485",
        [
          item.command ?? "",
          mappings.map((entry) => [entry.key, entry.rule, entry.info?.unit ?? entry.unit ?? ""]),
        ],
      ];
    if (item.kind === "sdi")
      return [
        "sdi",
        [
          item.address ?? "",
          mappings.map((entry) => [entry.key, entry.index ?? ""]),
        ],
      ];
    return [
      "iic",
      [
        item.model ?? "",
        item.address ?? "",
        mappings.map((entry) => entry.key),
      ],
    ];
  });
}


const protocolOptions = [
  { value: "ad", label: "AD 模拟量" }, { value: "485", label: "RS-485" },
  { value: "sdi", label: "SDI-12" }, { value: "iic", label: "IIC" },
];

export function protocolLabel(kind: LoRaVisualItem["kind"]) {
  return protocolOptions.find(option => option.value === kind)?.label ?? kind;
}

function MappingRule({ kind, index }: { kind: LoRaVisualItem["kind"]; index: number }) {
  if (kind === "iic") return null;
  const sdi = kind === "sdi";
  const label = sdi ? "返回索引" : "解码规则";
  return <Form.Item name={[index, sdi ? "index" : "rule"]} label={label}
    rules={[{ required: true, message: "请输入" + label }]}>
    <Input className="code-input" />
  </Form.Item>;
}

export function LoRaProtocolFields({ template = false, positions, legacyKeys, fixedKeys = new Set<string>() }: {
  template?: boolean; positions?: PositionEditorProps; legacyKeys?: ReadonlySet<string>; fixedKeys?: ReadonlySet<string>;
}) {
  const form = Form.useFormInstance();
  const occupied = () => [
    ...((form.getFieldValue("lora_items") ?? []) as LoRaVisualItem[]).flatMap(x => x?.mappings?.map(m => m?.key ?? "") ?? []),
    ...reservedNodeKeys, ...fixedKeys, ...(positions?.streams ?? []).map(s => s.code),
  ];
  return <Form.Item noStyle shouldUpdate>{({getFieldValue}) =>
    <Form.List name="lora_items">{(fields, { add, remove, move }) =>
      <div className="lora-protocol-list">
        {fields.map(({key, name}, index) => {
          const item = getFieldValue(["lora_items", name]) as LoRaVisualItem;
          const kind = item?.kind;
          const metrics = (item?.mappings ?? []).map(m => ({key: m?.key ?? "", name: String(m?.info?.name ?? "")}));
          return <div key={key} className="lora-protocol-item">
            <div className="lora-protocol-item-head">
              <strong>{template ? "协议项" : "传感器"} {index + 1}
                {!template && <>{item?.sensorType && ` · ${item.sensorType}`} <Tag>{protocolLabel(kind)}</Tag>
                  {kind === "iic" && item.model && <Tag>{item.model}</Tag>}</>}
              </strong>
              <Space size={2}>
                <Button type="text" aria-label={template ? "上移协议项" : "上移传感器"} icon={<ChevronUp size={13} />} disabled={!index} onClick={() => move(index, index - 1)} />
                <Button type="text" aria-label={template ? "下移协议项" : "下移传感器"} icon={<ChevronDown size={13} />} disabled={index === fields.length - 1} onClick={() => move(index, index + 1)} />
                <Button type="text" danger aria-label={template ? "移除协议项" : "移除传感器"} icon={<Trash2 size={13} />} onClick={() => {
                  if (positions) positions.onChange(positions.drafts.filter(d => !metrics.some(m => m.key === d.key)));
                  remove(index);
                }} />
              </Space>
            </div>
            <div className="config-form-grid config-form-grid-3">
              {template && <Form.Item name={[name, "kind"]} label="协议类型" rules={[{ required: true, message: "请选择协议" }]}>
                <Select options={protocolOptions} />
              </Form.Item>}
              {kind === "ad" && <Form.Item name={[name, "port"]} label="AD 端口" rules={[{ required: true, message: "请输入端口" }]}>
                <InputNumber min={0} precision={0} style={{ width: "100%" }} />
              </Form.Item>}
              {kind === "485" && (template
                ? <Form.Item name={[name, "command"]} label="请求命令" style={{ gridColumn: "1 / -1" }}
                    rules={[{ required: true, message: "请输入命令" }]}>
                    <CommandEditor rule={item.commandRule} onRuleChange={rule => form.setFieldValue(["lora_items", name, "commandRule"], rule)} />
                  </Form.Item>
                : <DeviceCommandField name={[name, "command"]} rule={item.commandRule} modbus required />)}
              {kind === "sdi" && <Form.Item name={[name, "address"]} label="SDI 地址" rules={[{ required: true, message: "请输入地址" }]}>
                <SDIAddress />
              </Form.Item>}
              {kind === "iic" && <>
                {template && <Form.Item name={[name, "model"]} label="IIC 型号" rules={[{ required: true, message: "请输入型号" }]}><Input /></Form.Item>}
                <Form.Item name={[name, "address"]} label="IIC 地址" rules={[{ required: true, message: "请输入地址" }]}><Input placeholder="例如 0x44" /></Form.Item>
              </>}
            </div>
            {kind ? <Form.List name={[name, "mappings"]}>{(mappings, actions) =>
              <div className="metric-editor-list">
                {mappings.map(mapping => {
                  const path = ["lora_items", name, "mappings", mapping.name];
                  const rule = <MappingRule index={mapping.name} kind={kind} />;
                  return template
                    ? <div className="lora-template-metric-row template-metric-row" key={mapping.key}>
                      <SensorStandardField path={path} name={[mapping.name, "info", "standard_code"]} template
                        legacyKeys={legacyKeys} occupied={occupied} />
                      {rule}
                      <Button aria-label="移除指标" type="text" danger icon={<Trash2 size={13} />} onClick={() => actions.remove(mapping.name)} />
                    </div>
                    : <DeviceMetricRow key={mapping.key} path={path} index={mapping.name} fixedKeys={fixedKeys}
                      reserved={reservedNodeKeys} source="lorawan_v2" occupied={occupied} observations={positions}
                      legacyKeys={legacyKeys} remove={() => actions.remove(mapping.name)}>{rule}</DeviceMetricRow>;
                })}
                <Button type="dashed" block icon={<Plus size={14} />}
                  onClick={() => actions.add({ key: "", rule: "", info: { name: "", type: "", unit: "" }, index: "" })}>
                  添加指标
                </Button>
              </div>}
            </Form.List> : template ? <Alert type="info" message="请先选择协议类型" /> : null}
            {kind && !template && positions && <SensorPositions {...positions} metrics={metrics.filter(m => !reservedNodeKeys.has(m.key))} />}
          </div>;
        })}
        {template && <Button type="dashed" block icon={<Plus size={14} />} onClick={() => add({ kind: "485", command: "", mappings: [] })}>
          添加协议项
        </Button>}
      </div>}
    </Form.List>}
  </Form.Item>;
}
