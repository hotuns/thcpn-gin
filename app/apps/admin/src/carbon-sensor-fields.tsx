import { useState } from "react";
import { Alert, AutoComplete, Button, Empty, Form, Input, InputNumber, Modal, Select, Space, Table, Tag } from "antd";
import { ChevronDown, ChevronUp, Pencil, Plus, Trash2 } from "lucide-react";
import type { JsonRecord } from "@thcpn/api";
import { isCarbonObject, validateCarbonConfig } from "./carbon-config-model";
import { SensorContents } from "./device-sensor-fields";
import { SDIAddress } from "./command-editor";
import { DeviceCommandField } from "./device-command-field";
import { is485 } from "./modbus-command";

const metrics = (sensor: JsonRecord): JsonRecord[] => {
  const params = sensor.params;
  return isCarbonObject(params) && Array.isArray(params.contents) ? params.contents.filter(isCarbonObject) : [];
};
const keys = (items: JsonRecord[]) => items.flatMap(metrics).map(m => String(m.key ?? "")).filter(Boolean);
const choices = (items: JsonRecord[], field: string) => Array.from(new Set(items.map(item => item[field])
  .filter((s): s is string => typeof s === "string" && !!s))).map(value => ({value}));

function CarbonSensorDialog({ sensor, items, onCancel, onSave }: {
  sensor?: JsonRecord; items: JsonRecord[]; onCancel: () => void; onSave: (draft: JsonRecord) => void;
}) {
  const [form] = Form.useForm<JsonRecord>();
  const [error, setError] = useState("");
  const port = Form.useWatch("hardware_interface_type", form);
  const driver = Form.useWatch("software_interface_type", form);
  const channels = sensor?.allowed_hardware_interface_channels;
  const modbus = is485(port) || /modbus/i.test(String(driver));
  const sdi = /^sdi(?:-?12)?$/i.test(String(port));
  const fixed = new Set(keys(sensor ? [sensor] : []));
  const occupied = () => [...keys(items), ...keys([form.getFieldsValue(true)])];
  const save = () => {
    const draft: JsonRecord = structuredClone(form.getFieldsValue(true));
    // Carbon has its own native sampling schema. Use the dictionary only to fill
    // the wire fields. Never send a platform association to the PLC.
    const params = draft.params;
    if (isCarbonObject(params) && params.command === "" && (!isCarbonObject(sensor?.params) || sensor.params.command !== "")) params.command = null;
    for (const metric of metrics(draft)) delete metric.__observation;
    const errors = validateCarbonConfig({ data: [draft], images: [], control: {} });
    if (errors.length) return setError(errors.join("；"));
    onSave(draft);
  };
  return <Modal open title={sensor ? "编辑传感器" : "添加传感器"} width={980} onCancel={onCancel}
    okText="应用到草稿" onOk={() => form.submit()}>
    <Form form={form} layout="vertical" initialValues={sensor ?? {params: {command: null, wait_time: 0, contents: []}}}
      onFinish={save} onValuesChange={() => setError("")}>
      <div className="config-form-grid">
        <Form.Item label="传感器 ID" name="sensor_id" rules={[{required:true}]}><InputNumber min={1} precision={0} /></Form.Item>
        <Form.Item label="说明" name="description"><Input /></Form.Item>
      </div>
      <div className="visual-subsection-head"><strong>设备采集协议</strong></div>
      <div className="config-form-grid config-form-grid-3">
        <Form.Item name="hardware_interface_type" label="硬件接口" rules={[{required:true, whitespace:true}]}>
          <AutoComplete options={choices(items,"hardware_interface_type")} />
        </Form.Item>
        <Form.Item name="software_interface_type" label="协议类型" rules={[{required:true, whitespace:true}]}>
          <AutoComplete options={choices(items,"software_interface_type")} />
        </Form.Item>
        <Form.Item name="hardware_interface_channel" label="硬件通道" rules={[{required:true}]}>
          {Array.isArray(channels) ? <Select options={channels.map(value => ({ value, label: String(value) }))} />
            : <InputNumber min={0} precision={0} />}
        </Form.Item>
      </div>
      {sdi ? <Form.Item name={["params", "command"]} label="SDI 地址"><SDIAddress /></Form.Item>
        : <DeviceCommandField name={["params", "command"]} modbus={modbus}
            required={modbus && (!sensor || !!(sensor.params as JsonRecord | undefined)?.command)} />}
      <Form.Item name={["params","wait_time"]} label="等待时间"><InputNumber min={0} precision={0} /></Form.Item>
      <SensorContents source="carbon" fixedKeys={fixed} occupied={occupied} />
      {error && <Alert showIcon type="error" title={error} />}
    </Form>
  </Modal>;
}

export function CarbonSensorList({ items, onChange }: {items: JsonRecord[]; onChange: (items: JsonRecord[]) => void}) {
  const [editing, setEditing] = useState<number>();
  const move = (from: number, to: number) => {
    const next = [...items];
    [next[from],next[to]] = [next[to],next[from]];
    onChange(next);
  };
  return <div className="visual-config-section">
    <div className="visual-config-toolbar"><strong>数据传感器</strong></div>
    {items.length ? <Table size="small" pagination={false} rowKey={item => items.indexOf(item)}
      dataSource={items} scroll={{x:810}} columns={[
        {title:"传感器",render:(_, item) => <><strong>{String(item.description || "传感器")}</strong>
          <div className="cell-sub">ID {String(item.sensor_id)}</div></>},
        {title:"接口 / 通道",render:(_, item) => [item.hardware_interface_type,item.hardware_interface_channel].join(" · ")},
        {title:"采集命令",render:(_, item) => <><code>{String((item.params as JsonRecord)?.command ?? "无命令")}</code>
          <div className="cell-sub">{String(item.software_interface_type)}</div></>},
        {title:"采集指标",render:(_, item) => <Space wrap size={4}>{metrics(item).map((m,index) =>
          <Tag key={index}>{String((m.info as JsonRecord)?.name || m.key)}</Tag>)}</Space>},
        {title:"操作",width:170,fixed:"right",render:(_, __, index) => <Space size={0}>
          <Button type="text" icon={<Pencil size={13} />} onClick={() => setEditing(index)}>编辑</Button>
          <Button type="text" aria-label="上移传感器" disabled={!index} icon={<ChevronUp size={13} />} onClick={() => move(index,index-1)} />
          <Button type="text" aria-label="下移传感器" disabled={index === items.length-1} icon={<ChevronDown size={13} />} onClick={() => move(index,index+1)} />
          <Button type="text" danger aria-label="删除传感器" icon={<Trash2 size={13} />} onClick={() => onChange(items.filter((_,i) => index !== i))} />
        </Space>},
      ]} /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="尚未配置数据传感器" />}
    <Button className="sensor-list-add" type="dashed" block icon={<Plus size={14} />}
      onClick={() => setEditing(items.length)}>添加传感器</Button>
    {editing != null && <CarbonSensorDialog sensor={items[editing]} items={items} onCancel={() => setEditing(undefined)}
      onSave={sensor => {
        const next = [...items];
        next[editing] = sensor;
        onChange(next);
        setEditing(undefined);
      }} />}
  </div>;
}
