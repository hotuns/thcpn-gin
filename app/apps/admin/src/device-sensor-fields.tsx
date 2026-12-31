import { useState } from "react";
import type { ReactNode } from "react";
import { Button, Form, Input, InputNumber, Space, Tooltip } from "antd";
import { ChevronDown, ChevronUp, Plus, Settings2, Trash2 } from "lucide-react";
import { StandardSelect } from "./standard-fields";
import { SensorStandardField } from "./sensor-standard-field";
import { isMeasurement, linkStandard, type PositionEditorProps } from "./sensor-positions";

type MetricProps = {
  path: (string | number)[];
  index: number;
  fixedKeys: ReadonlySet<string>;
  legacyKeys?: ReadonlySet<string>;
  occupied: () => Iterable<string>;
  observations?: PositionEditorProps;
  source: "thcpn" | "carbon" | "lorawan_v2";
  reserved?: ReadonlySet<string>;
  move?: (to: number) => void;
  last?: boolean;
  remove: () => void;
  children?: ReactNode;
};

export function DeviceMetricRow({ path, index, fixedKeys, legacyKeys, occupied, observations,
  source, reserved, move, last, remove, children }: MetricProps) {
  const [expanded, setExpanded] = useState(false);
  const lora = source === "lorawan_v2";
  const carbon = source === "carbon";
  return <Form.Item noStyle shouldUpdate>{({ getFieldValue }) => {
    const row = getFieldValue(path) ?? {};
    const key = String(row.key ?? "");
    const stream = observations?.streams.find(s => s.code === key);
    const pending = observations?.drafts.find(d => d.key === key);
    const locked = reserved?.has(key) || (stream && !isMeasurement(stream)) || (!carbon && !observations);
    const original = [row.info?.name || stream?.name || key, row.info?.unit || stream?.unit].filter(Boolean).join(" · ");
    const label = <span>标准观测指标 <code className="template-metric-key">Key {key}</code></span>;
    return <div className="metric-editor-row template-metric-row device-metric-row">
      <div className="metric-editor-index">{index + 1}</div>
      <div className="template-metric-fields">
        {locked ? <Form.Item label="上报字段"><Input value={original || key} readOnly suffix={<code>{key}</code>} /></Form.Item>
          : stream && observations
            ? <Form.Item className="sensor-standard-field" label={label}>
              <StandardSelect quickCreate reportedUnit={row.info?.unit ?? stream.unit} value={pending?.standardCode ?? stream.observation?.standard_code}
                placeholder={original + "（未关联）"} onChange={code => linkStandard(observations, stream, code)} />
            </Form.Item>
            : <SensorStandardField path={path} name={[index, lora ? "info" : "__observation", "standard_code"]}
              occupied={occupied} fixedKeys={fixedKeys} legacyKeys={legacyKeys} carbon={carbon}
              onRekey={(_, next) => {
                if (pending && observations) observations.onChange(observations.drafts.map(d => d === pending ? {...d, key: next} : d));
              }} />}
        {children}
      </div>
      <Space size={0}>
        <Tooltip title="更多指标设置"><Button type="text" aria-label="更多指标设置" aria-expanded={expanded}
          icon={<Settings2 size={14} />} onClick={() => setExpanded(v => !v)} /></Tooltip>
        {move && <>
          <Button aria-label="上移指标" type="text" icon={<ChevronUp size={14} />} disabled={!index} onClick={() => move(index - 1)} />
          <Button aria-label="下移指标" type="text" icon={<ChevronDown size={14} />} disabled={last} onClick={() => move(index + 1)} />
        </>}
        <Button aria-label="移除指标" type="text" danger icon={<Trash2 size={14} />} onClick={() => {
          if (pending && observations) observations.onChange(observations.drafts.filter(d => d !== pending));
          remove();
        }} />
      </Space>
      {expanded && <div className="device-metric-options">
        <Form.Item name={[index, "info", "name"]} label="显示名称"><Input placeholder={key} /></Form.Item>
        <Form.Item name={[index, "info", "unit"]} label="上报单位"><Input /></Form.Item>
        {lora && <Form.Item name={[index, "info", "type"]} label="类型"><Input /></Form.Item>}
        {carbon && <Form.Item name={[index, "info", "index"]} label="索引"><InputNumber precision={0} /></Form.Item>}
        {(lora || carbon) && <>
          <Form.Item name={[index, "info", "min"]} label="最小值"><InputNumber /></Form.Item>
          <Form.Item name={[index, "info", "max"]} label="最大值"><InputNumber /></Form.Item>
        </>}
      </div>}
    </div>;
  }}</Form.Item>;
}

export function SensorContents({ source, fixedKeys, legacyKeys, occupied, observations }: Pick<MetricProps,
  "source" | "fixedKeys" | "legacyKeys" | "occupied" | "observations">) {
  return <>
    <div className="visual-subsection-head"><strong>采集指标</strong></div>
    <Form.List name={["params", "contents"]}>{(fields, { add, remove, move }) =>
      <div className="metric-editor-list">
        {fields.map(({name, key}, i) => <DeviceMetricRow key={key} path={["params", "contents", name]} index={name}
          source={source} fixedKeys={fixedKeys} legacyKeys={legacyKeys} occupied={occupied} observations={observations}
          move={to => move(name, to)} last={i === fields.length - 1} remove={() => remove(name)}>
          <Form.Item name={[name, "decode"]} label="解码规则"><Input className="code-input" /></Form.Item>
        </DeviceMetricRow>)}
        <Button block type="dashed" icon={<Plus size={14} />} disabled={source !== "carbon" && !observations}
          onClick={() => add({ key: "" })}>添加指标</Button>
      </div>}
    </Form.List>
  </>;
}
