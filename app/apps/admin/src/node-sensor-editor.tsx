import { useEffect, useMemo, useRef, useState } from "react";
import type { PositionEditorProps } from "./sensor-positions";
import { Alert, Button, Form, Input, Tabs } from "@thcpn/admin-ui";
import { SensorCatalogButton } from "./sensor-catalog";
import type { DataStream, JsonRecord, SensorTemplate } from "@thcpn/api";
import { LoRaProtocolFields, attachMetricInfo, buildLoRaContent, collectMetricInfo, protocolLabel, reservedNodeKeys, splitLoRaContent, type LoRaVisualItem } from "./lora-protocol-fields";
import { allocateKey } from "./sensor-key";
import { matchingRule } from "./modbus-command";
import { useStandards } from "./standard-fields";

export function readNodeSensorDraft(contentJSON: string, metricsJSON: string, streams: DataStream[] = []) {
  const content = JSON.parse(contentJSON);
  const metrics = JSON.parse(metricsJSON);
  if (!Array.isArray(content) || !Array.isArray(metrics)) throw new Error("协议配置和指标语义必须是 JSON 数组");
  const items = splitLoRaContent(content);
  if (items.length !== content.length) throw new Error("包含暂不支持的协议，请使用 JSON 编辑以保留原始配置");
  const result = attachMetricInfo(items, metrics.map((metric: JsonRecord) => {
    const { key, ...info } = metric;
    return { key, info };
  }));
  for (const item of result) {
    for (const field of item.mappings ?? []) {
      // Older unmanaged nodes can have wire keys without a metrics snapshot.
      // Fill the display name only. A key or alias never identifies a standard.
      if (field.key && field.info && field.info.name == null) {
        field.info.name = streams.find(s => s.code === field.key)?.name || field.key;
      }
    }
  }
  return result;
}

export function serializeNodeSensorDraft(items: LoRaVisualItem[]) {
  return {
    content: JSON.stringify(buildLoRaContent(items), null, 2),
    metrics: JSON.stringify(collectMetricInfo(items).map(metric => ({ key: metric.key, ...(metric.standard_code ? { standard_code: metric.standard_code } : {}), ...(metric.info as JsonRecord) })), null, 2),
  };
}

// A connection edit must not re-encode old mappings, units or unused tuple fields.
export function applyNodeSensorEdit(contentJSON: string, metricsJSON: string, items: LoRaVisualItem[], streams?: DataStream[]) {
  const before = readNodeSensorDraft(contentJSON, metricsJSON, streams);
  const original = serializeNodeSensorDraft(before);
  const draft = serializeNodeSensorDraft(items);
  if (draft.metrics === original.metrics && JSON.parse(metricsJSON).length) draft.metrics = metricsJSON;
  if (draft.content === original.content) return { ...draft, content: contentJSON };
  if (before.length !== items.length) return draft;

  const raw = JSON.parse(contentJSON);
  const next = JSON.parse(draft.content);
  items.forEach((item, index) => {
    const old = before[index];
    if (old.kind !== item.kind) return;
    const key = item.kind === "485" ? "command" : item.kind === "ad" ? "port" : "address";
    const adjusted = { ...old, [key]: item[key] };
    if (JSON.stringify(buildLoRaContent([adjusted])[0]) !== JSON.stringify(next[index])) return;
    const tuple = raw[index];
    if (item[key] !== old[key]) {
      if (item.kind === "ad") tuple[2] = next[index][2];
      else {
        if (!Array.isArray(tuple[1])) return;
        const slot = item.kind === "iic" ? 1 : 0;
        tuple[1][slot] = next[index][1][slot];
      }
    }
    next[index] = tuple;
  });
  return { ...draft, content: JSON.stringify(next, null, 2) };
}

function NodeTemplateCommand({ template }: { template: SensorTemplate }) {
  const items = splitLoRaContent(template.variants?.lorawan_v2?.content);
  if (!items.length) return "无可用协议";
  return <>{items.map((item, index) => <div key={index}>
    {item.command && <code>{item.command}</code>}
    <div className="cell-sub">{[
      protocolLabel(item.kind), item.model,
      item.kind === "ad" && `端口 ${item.port}`,
      item.address && `地址 ${item.address}`,
    ].filter(Boolean).join(" · ")}</div>
  </div>)}</>;
}

export function NodeSensorEditor({ contentJSON, metricsJSON, originalContent, positions, onChange }: {
  positions: PositionEditorProps;
  originalContent: string;
  contentJSON: string; metricsJSON: string;
  onChange: (content: string, metrics: string) => void;
}) {
  const form = Form.useFormInstance();
  const initialized = useRef(false);
  const [mode, setMode] = useState("visual");
  const [error, setError] = useState("");
  const standards = useStandards();
  const fixedKeys = useMemo(() => new Set(splitLoRaContent(JSON.parse(originalContent))
    .flatMap(x => (x.mappings ?? []).map(m => m.key ?? "")).filter(Boolean)), [originalContent]);
  const [inherited, setInherited] = useState<Set<string>>(new Set());
  useEffect(() => {
    try {
      const next = readNodeSensorDraft(contentJSON, metricsJSON, positions.streams);
      // Keep the editor's template title and checksum hint when the parent
      // echoes a visual change. Neither belongs in the node's native tuples.
      const current = form.getFieldValue("lora_items") as LoRaVisualItem[] | undefined;
      if (!initialized.current || !current || JSON.stringify(serializeNodeSensorDraft(current)) !== JSON.stringify(serializeNodeSensorDraft(next))) {
        form.setFieldValue("lora_items", next);
      }
      initialized.current = true;
      setError("");
    } catch (cause) {
      setMode("json");
      setError(cause instanceof Error ? cause.message : "无法读取配置");
    }
  }, [contentJSON, metricsJSON, form, positions.streams]);

  const addTemplate = (template: SensorTemplate) => {
    const variant = template.variants?.lorawan_v2;
    if (!Array.isArray(variant?.content) || !variant.content.length) throw new Error("该模板缺少可用的节点协议配置");
    const current = readNodeSensorDraft(contentJSON, metricsJSON, positions.streams);
    const added = readNodeSensorDraft(JSON.stringify(variant.content), JSON.stringify(template.metrics.map(({raw, ...fields}) => fields)));
    // Keep existing V2 keys intact. A repeated template needs different keys
    // on the same node, even when the installer changes only the address.
    const used = new Set([...reservedNodeKeys, ...fixedKeys, ...positions.streams.map(s => s.code),
      ...current.flatMap(x => (x.mappings ?? []).map(m => m.key ?? ""))]);
    const unlinked = new Set(inherited);
    for (const [index, item] of added.entries()) {
      item.sensorType = template.sensor_type;
      if (item.kind === "485" && Array.isArray(variant.command_rules)) {
        item.commandRule = matchingRule(item.command, variant.command_rules[index]);
      }
      for (const m of item.mappings ?? []) {
        if (!m.key) continue;
        const metric = standards.data?.items.find(s => s.enabled && s.code === m.info?.standard_code);
        m.key = allocateKey(metric?.short_key ?? m.key, used);
        if (!metric) {
          if (m.info) delete m.info.standard_code;
          unlinked.add(m.key);
        }
        used.add(m.key);
      }
    }
    // Appending a template must not rewrite tuples on older protocols.
    const items = [...(form.getFieldValue("lora_items") ?? current), ...added];
    const metrics = serializeNodeSensorDraft(items).metrics;
    form.setFieldValue("lora_items", items);
    setInherited(unlinked);
    onChange(JSON.stringify([...JSON.parse(contentJSON), ...buildLoRaContent(added)], null, 2), metrics);
    setMode("visual"); setError("");
  };
  return <>
    {standards.isError && <Alert type="warning" showIcon title="标准指标库加载失败" action={<Button size="small" onClick={() => void standards.refetch()}>重试</Button>} />}
    {error && <Alert type="warning" showIcon title={error} />}
    <Tabs destroyOnHidden activeKey={mode} onChange={next => {
      if (next === "visual") {
        try { readNodeSensorDraft(contentJSON, metricsJSON, positions.streams); setError(""); }
        catch (cause) { setError(cause instanceof Error ? cause.message : "JSON 格式错误"); return; }
      }
      setMode(next);
    }} items={[
      { key: "visual", label: "可视化编辑", children: <LoRaProtocolFields positions={positions} fixedKeys={fixedKeys} legacyKeys={inherited} /> },
      { key: "json", label: "JSON 编辑", children: <>
        <Form.Item label="数据指标 JSON" extra="每项包含 key、name，可配置 type、unit、min、max。"><Input.TextArea className="mono" rows={12} spellCheck={false} value={metricsJSON} onChange={event => onChange(contentJSON, event.target.value)} /></Form.Item>
        <Form.Item label="LoRaWAN V2 原生配置" extra="ad / 485 / sdi / iic 协议数组。"><Input.TextArea className="mono" rows={12} spellCheck={false} value={contentJSON} onChange={event => onChange(event.target.value, metricsJSON)} /></Form.Item>
      </> },
    ]} />
    <Form.Item className="sensor-list-add">
      <SensorCatalogButton source="lorawan_v2" disabled={!standards.data}
        renderCommand={item => <NodeTemplateCommand template={item} />} onAdd={addTemplate} />
    </Form.Item>
  </>;
}
