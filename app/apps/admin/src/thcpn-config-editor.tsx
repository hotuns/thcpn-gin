import { channelIdentity, type ChannelDraft } from "./channel-config";
import { connectionLabel, templateDraft } from "./thcpn-template";
import { CommandEditor, SDIAddress } from "./command-editor";
import { inspectCommand, is485, isWrite, templateCRCOrder, type CRCOrder } from "./modbus-command";
import { allocateKey, keyValidator } from "./sensor-key";
import { SensorPositions, type PositionDraft } from "./sensor-positions";
import { StandardSelect, useStandards } from "./standard-fields";
import { imageTypes } from "./admin-image-types";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, Copy, Pencil, Plus, Trash2 } from "lucide-react";
import { Alert, Button, Collapse, Empty, Form, Input, InputNumber, Modal, Select, Space, Table, Tabs, Tag, type FormInstance } from "antd";
import { api, formatApiError, type DataStream, type JsonRecord, type ObservationDetails } from "@thcpn/api";
import {
  advancedConfigFromDraft,
  cloneConfigValue,
  duplicateSensorWarnings,
  formatTwoFieldSchedule,
  parseAdvancedConfig,
  parseTwoFieldSchedule,
  sensorMetrics,
  validateVisualConfig,
  type THCPNConfigDraft,
} from "./thcpn-config-model";

const text = (value: unknown, fallback = "—") => value === null || value === undefined || value === "" ? fallback : String(value);

export function THCPNVisualConfigEditor({ deviceId, form, initialPart }: { initialPart?:string;deviceId: string; form: FormInstance<any> }) {
  const watchOptions = { form, preserve: true };
  const dataText = Form.useWatch("data_json", watchOptions) ?? "[]";
  const imageText = Form.useWatch("image_json", watchOptions) ?? "[]";
  const controlText = Form.useWatch("control_json", watchOptions) ?? "{}";
  const expectedConfigId = Number(Form.useWatch("expected_config_id", watchOptions) ?? 0);
  const [activeTab, setActiveTab] = useState(initialPart??"sensors");
  const [parseError, setParseError] = useState("");
  const parsed = useMemo(() => {
    try {
      return { draft: parseAdvancedConfig({ data: dataText, image: imageText, control: controlText }, expectedConfigId), error: "" };
    } catch (error) {
      return { draft: null, error: error instanceof Error ? error.message : "配置 JSON 无效" };
    }
  }, [dataText, imageText, controlText, expectedConfigId]);
  const draft = parsed.draft;
  const updateDraft = (next: THCPNConfigDraft) => {
    const advanced = advancedConfigFromDraft(next);
    form.setFieldsValue({ data_json: advanced.data, image_json: advanced.image, control_json: advanced.control, expected_config_id: next.expectedConfigId });
    setParseError("");
  };
  const switchTab = (next: string) => {
    if (next !== "advanced" && !draft) {
      setParseError(parsed.error);
      return;
    }
    setActiveTab(next);
    setParseError("");
  };
  const originalText = Form.useWatch("original_data", watchOptions);
  const originalKeys = useMemo(() => {
    try {
      const sensors = JSON.parse(originalText ?? "[]");
      return Array.isArray(sensors) ? sensors.flatMap(sensorMetrics).map(m => String(m.key)) : [];
    } catch { return []; }
  }, [originalText]);
  const originalImages = Form.useWatch("original_image", watchOptions);
  const originalImageKeys = useMemo(() => {
    try {
      const images = JSON.parse(originalImages ?? "[]");
      return Array.isArray(images) ? images.map(image => String(image.key)) : [];
    } catch { return []; }
  }, [originalImages]);
  const errors = draft ? validateVisualConfig(draft, originalKeys, originalImageKeys) : [];
  const warnings = draft ? duplicateSensorWarnings(draft.sensors) : [];

  return <div className="visual-config-editor">
    <Form.Item name="expected_config_id" hidden><InputNumber /></Form.Item>
    {(parseError || (activeTab !== "advanced" && parsed.error)) && <Alert type="error" showIcon title="配置格式无效" description={parseError || parsed.error} />}
    {activeTab !== "advanced" && errors.length > 0 && <Alert type="error" showIcon title="请修正配置" description={errors.join("；")} />}
    {warnings.length > 0 && <Alert type="warning" showIcon title="发现共享总线冲突" description={`${warnings.join("；")}。管理员确认后仍可保存。`} />}
    <Tabs tabBarStyle={initialPart?{display:"none"}:undefined} activeKey={activeTab} onChange={switchTab} items={[
      { key: "sensors", label: `传感器 ${draft?.sensors.length ?? 0}`, children: draft ? <SensorList deviceId={deviceId} draft={draft} updateDraft={updateDraft} /> : null },
      { key: "images", label: `图片通道 ${draft?.images.length ?? 0}`, children: draft ? <ImageList deviceId={deviceId} form={form} draft={draft} updateDraft={updateDraft} /> : null },
      { key: "control", label: "控制策略", children: draft ? <ControlEditor draft={draft} updateDraft={updateDraft} /> : null },
      { key: "advanced", label: "高级 JSON", children: <AdvancedEditor /> },
    ]} />
  </div>;
}

type PendingObservation = ObservationDetails & { key: string };

function SensorCommand({ item }: { item: JsonRecord }) {
  const command = (item.params as JsonRecord | undefined)?.command;
  const { draft } = inspectCommand(command);
  const details = [connectionLabel(item), draft && `地址 ${draft.address}`, draft && isWrite(draft.fn) && "写操作"].filter(Boolean).join(" · ");
  return <div><code>{text(command, "无命令")}</code>{details && <div className="cell-sub">{details}</div>}</div>;
}

function SensorList({ deviceId, draft, updateDraft }: { deviceId: string; draft: THCPNConfigDraft; updateDraft: (draft: THCPNConfigDraft) => void }) {
  const [catalogOpen, setCatalogOpen] = useState(false);
  const form = Form.useFormInstance();
  const [editing, setEditing] = useState<{ index: number; entry: JsonRecord; defaults: PendingObservation[]; insert?: boolean; crcOrder?: CRCOrder }>();
  const streams = useQuery({ queryKey: ["admin","device",deviceId,"streams"], queryFn: () => api.admin.deviceDataStreams(deviceId) });
  const standards = useStandards();
  const historical = new Map((streams.data?.items ?? []).map(x => [x.code, x.observation]));
  const positions = (): PositionDraft[] => form.getFieldValue("platform_positions") ?? [];
  const pending = (): PendingObservation[] => form.getFieldValue("platform_observations") ?? [];
  const canAdd = !!streams.data && !streams.isError && !streams.isFetching && !!standards.data;
  const addInstance = (source: JsonRecord, template: JsonRecord[] = [], at = draft.sensors.length, crcOrder?: CRCOrder) => {
    const entry = cloneConfigValue(source);
    delete entry.id;
    delete entry.created_at;
    const used = new Set([...historical.keys(), ...draft.sensors.flatMap(sensorMetrics).map(m => String(m.key))]);
    const defaults = sensorMetrics(entry).map(m => {
      const oldKey = String(m.key ?? "");
      const metric = template.find(x => x.key === oldKey);
      const standard = metric?.standard_code ?? (template.length ? undefined : pending().find(x => x.key === oldKey)?.standard_code ?? historical.get(oldKey)?.standard_code);
      const active = standards.data?.items.find(x => x.enabled && x.code === standard);
      const key = allocateKey(oldKey, used, active?.short_key);
      used.add(key);
      m.key = key;
      return { key, standard_code: active?.code };
    });
    setCatalogOpen(false);
    setEditing({ index: at, entry, defaults, insert: true, crcOrder });
  };
  const saveInstance = (value: JsonRecord, defaults: PendingObservation[], changes: PositionDraft[]) => {
    if (!editing) return;
    const next = cloneConfigValue(draft);
    const replacing = !editing.insert;
    const previous = replacing ? sensorMetrics(editing.entry).map(x => x.key) : [];
    next.sensors.splice(editing.index, replacing ? 1 : 0, value);
    form.setFieldValue("platform_observations", [...pending().filter(x => !previous.includes(x.key)), ...defaults]);
    form.setFieldValue("platform_positions", [...positions().filter(x => !previous.includes(x.key)), ...changes]);
    updateDraft(next);
    setEditing(undefined);
  };
  const move = (index: number, direction: -1 | 1) => {
    const next = cloneConfigValue(draft);
    const target = index + direction;
    if (target < 0 || target >= next.sensors.length) return;
    [next.sensors[index], next.sensors[target]] = [next.sensors[target], next.sensors[index]];
    updateDraft(next);
  };
  return <div className="visual-config-section">
    <div className="visual-config-toolbar"><div><strong>数据传感器</strong>{positions().length > 0 && <span>{positions().length} 项观测位置待保存</span>}</div><Button type="primary" disabled={!canAdd} icon={<Plus size={14} />} onClick={() => setCatalogOpen(true)}>添加传感器</Button></div>
    {standards.isError && <Alert type="error" message="标准指标加载失败，暂停添加和复制传感器" action={<Button onClick={() => standards.refetch()}>重试</Button>} />}
    {streams.isError && <Alert type="error" message="历史 Key 加载失败，暂停添加和复制传感器" action={<Button onClick={() => streams.refetch()}>重试</Button>} />}
    {draft.sensors.length ? <Table rowKey={(item) => String(draft.sensors.indexOf(item))} size="small" pagination={false} dataSource={draft.sensors} scroll={{ x: 840 }} columns={[
      { title: "传感器", render: (_, item) => <div><strong>{text(item.sensorType, text(sensorMetrics(item)[0]?.key, "传感器"))}</strong>{item.description ? <div className="cell-sub">{text(item.description)}</div> : null}</div> },
      { title: "采集命令", width: 186, render: (_, item) => <SensorCommand item={item} /> },
      { title: "指标", width: 250, render: (_, item) => { const metrics = sensorMetrics(item); return <div className="sensor-metric-tags"><span>{metrics.length} 项</span>{metrics.slice(0, 4).map((metric, index) => <Tag key={`${text(metric.key)}-${index}`}>{text(((metric.info ?? {}) as JsonRecord).name, text(metric.key))}</Tag>)}</div>; } },
      { title: "操作", width: 190, fixed: "right", render: (_, __, index) => <Space size={2}><Button type="text" icon={<Pencil size={13} />} onClick={() => setEditing({ index, entry: draft.sensors[index], defaults: pending() })}>编辑</Button><Button type="text" icon={<Copy size={13} />} aria-label="复制传感器" disabled={!canAdd} onClick={() => addInstance(draft.sensors[index], [], index + 1)} /><Button type="text" icon={<ChevronUp size={13} />} disabled={index === 0} aria-label="上移传感器" onClick={() => move(index, -1)} /><Button type="text" icon={<ChevronDown size={13} />} disabled={index === draft.sensors.length - 1} aria-label="下移传感器" onClick={() => move(index, 1)} /><Button type="text" danger icon={<Trash2 size={13} />} aria-label="删除传感器" onClick={() => { const next = cloneConfigValue(draft); next.sensors.splice(index, 1); const remaining = new Set(next.sensors.flatMap(sensorMetrics).map(m => m.key)); form.setFieldValue("platform_observations", pending().filter(x => remaining.has(x.key))); form.setFieldValue("platform_positions", positions().filter(x => remaining.has(x.key))); updateDraft(next); }} /></Space> },
    ]} /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="尚未配置数据传感器" />}
    <SensorCatalogModal deviceId={deviceId} open={catalogOpen} onClose={() => setCatalogOpen(false)} onAdd={(entry, metrics, order) => addInstance(entry, metrics, draft.sensors.length, order)} />
    {editing && <SensorEditorModal adding={!!editing.insert} crcOrder={editing.crcOrder} value={editing.entry} defaults={editing.defaults} historical={historical} streams={streams.isError ? undefined : streams.data?.items} positions={editing.insert ? [] : positions()} open onClose={() => setEditing(undefined)} onSave={saveInstance} />}
  </div>;
}

function SensorCatalogModal({ deviceId, open, onClose, onAdd }: { deviceId: string; open: boolean; onClose: () => void; onAdd: (entry: JsonRecord, metrics: JsonRecord[], order: CRCOrder) => void }) {
  const [q, setQ] = useState("");
  const [port, setPort] = useState<string | undefined>();
  const [driver, setDriver] = useState<string | undefined>();
  const [page, setPage] = useState(1);
  const query = useQuery({ queryKey: ["admin", "device", deviceId, "sensor-templates", q, port, driver, page], queryFn: () => api.admin.sensorTemplates(deviceId, { q, port: port ?? "", driver: driver ?? "", status: "active", page, page_size: 12 }), enabled: open });
  const items = ((query.data?.items ?? []) as JsonRecord[]);
  const ports = Array.from(new Set(items.map((item) => text(item.port, "")).filter(Boolean)));
  const drivers = Array.from(new Set(items.map((item) => text(item.driver, "")).filter(Boolean)));
  return <Modal title="从平台模板添加传感器" open={open} onCancel={onClose} footer={null} width={920} destroyOnHidden>
    <div className="sensor-catalog-toolbar"><Input.Search allowClear placeholder="搜索型号、说明或驱动" value={q} onChange={(event) => { setQ(event.target.value); setPage(1); }} /><Select allowClear placeholder="全部端口" value={port} options={ports.map((value) => ({ value, label: value }))} onChange={(value) => { setPort(value); setPage(1); }} /><Select allowClear placeholder="全部驱动" value={driver} options={drivers.map((value) => ({ value, label: value }))} onChange={(value) => { setDriver(value); setPage(1); }} /></div>
    {query.error ? <Alert type="error" showIcon title="传感器模板加载失败" description={formatApiError(query.error).message} /> : <Table rowKey="id" loading={query.isLoading} size="small" dataSource={items} pagination={{ current: page, pageSize: 12, total: Number(query.data?.total ?? 0), showSizeChanger: false, onChange: setPage }} columns={[
      { title: "型号", render: (_, item) => <div><strong>{text(item.sensor_type)}</strong><div className="cell-sub">{text(item.description, "无说明")}</div></div> },
      { title: "采集命令", width: 186, render: (_, item) => <SensorCommand item={item} /> },
      { title: "指标", width: 300, render: (_, item) => { const metrics = (item.metrics ?? []) as JsonRecord[]; return <div className="sensor-metric-tags"><span>{metrics.length} 项</span>{metrics.slice(0, 5).map((metric) => <Tag key={text(metric.key)}>{text(metric.name, text(metric.key))}</Tag>)}{metrics.length > 5 ? <Tag>其余 {metrics.length - 5} 项</Tag> : null}</div>; } },
      { title: "", width: 90, render: (_, item) => <Button type="primary" disabled={item.valid === false} onClick={() => onAdd(templateDraft(item), (item.metrics ?? []) as JsonRecord[], templateCRCOrder(item.variants))}>添加</Button> },
    ]} />}
  </Modal>;
}

const sensorFields = ["id", "sensorType", "description", "sensor_type", "sensor", "port", "port_num", "port_nums", "params", "created_at"];
const parameterFields = ["command", "wait_time", "contents"];
const pickFields = (data: JsonRecord, keys: string[]): JsonRecord =>
  Object.fromEntries(keys.filter(key => key in data).map(key => [key, data[key]]));

function SensorEditorModal({ adding, crcOrder, value, open, defaults, historical, streams, positions, onClose, onSave }: {
  adding: boolean; crcOrder?: CRCOrder;
  value: JsonRecord; open: boolean; defaults: PendingObservation[]; historical: Map<string, ObservationDetails | undefined>;
  streams?: DataStream[]; positions: PositionDraft[];
  onClose: () => void; onSave: (value: JsonRecord, defaults: PendingObservation[], changes: PositionDraft[]) => void;
}) {
  const [form] = Form.useForm<JsonRecord>();
  const [positionDrafts, setPositionDrafts] = useState(() => positions.filter(x => sensorMetrics(value).some(m => m.key === x.key)));
  const [fieldsEdited, setFieldsEdited] = useState(false);
  const contents = Form.useWatch(["params", "contents"], { form, preserve: true }) as JsonRecord[] | undefined;
  const driver = Form.useWatch("sensor", { form, preserve: true });
  const port = Form.useWatch("port", { form, preserve: true });
  const modbus = is485(port) || String(driver).toLowerCase() === "modbusrtu";
  const portNums = Form.useWatch("port_nums", { form, preserve: true });
  const portNum = Form.useWatch("port_num", { form, preserve: true });
  const [topExtras, setTopExtras] = useState<JsonRecord>({});
  const [paramExtras, setParamExtras] = useState<JsonRecord>({});
  const initialize = () => {
    const initial = cloneConfigValue(value);
    for (const metric of sensorMetrics(initial)) {
      const old = defaults.find(x => x.key === metric.key);
      if (old) metric.__observation = { ...old };
    }
    const params = ((initial.params ?? {}) as JsonRecord);
    setTopExtras(omitKeys(initial, sensorFields));
    setParamExtras(omitKeys(params, parameterFields));
    form.resetFields();
    form.setFieldsValue(initial);
  };
  const save = async () => {
    if (fieldsEdited || !positionDrafts.length) await form.validateFields();
    const fields = cloneConfigValue(form.getFieldsValue(true) as JsonRecord);
    const updated: PendingObservation[] = [];
    for (const metric of sensorMetrics(fields)) {
      const { standard_code } = (metric.__observation ?? {}) as ObservationDetails;
      const { position, depth_cm, height_cm } = positionDrafts.find(x => x.key === metric.key)?.value ?? {};
      delete metric.__observation;
      const key = String(metric.key ?? "");
      if (!historical.has(key) && (standard_code || position || depth_cm != null || height_cm != null)) {
        updated.push({ key, standard_code, position, depth_cm: depth_cm ?? undefined, height_cm: height_cm ?? undefined });
      }
    }
    const params = { ...pickFields((fields.params ?? {}) as JsonRecord, parameterFields), ...paramExtras };
    if (params.command === "" && (value.params as JsonRecord)?.command !== "") params.command = null;
    const base = pickFields(fields, sensorFields);
    const currentKeys = new Set(sensorMetrics(fields).map(m => m.key));
    const changes = positionDrafts.filter(x => currentKeys.has(x.key));
    // Do not normalize legacy driver fields or create port_nums on a metadata-only edit.
    const draft = fieldsEdited ? { ...base, ...topExtras, params } : value;
    onSave(draft, updated, changes);
  };
  return <Modal title={`编辑传感器 · ${text(value?.sensorType, text(sensorMetrics(value)[0]?.key, "传感器"))}`} open={open} onCancel={onClose} width={980} destroyOnHidden okText="保存传感器" onOk={() => void save()} afterOpenChange={(opened) => opened && initialize()}>
    <Form form={form} layout="vertical" preserve onValuesChange={() => setFieldsEdited(true)}>
      <div className="config-form-grid">
        <Form.Item name="sensorType" label="传感器型号"><Input /></Form.Item>
        <Form.Item name="description" label="说明"><Input /></Form.Item>
      </div>
      <div className="visual-subsection-head"><strong>设备采集协议</strong></div>
      <div className="config-form-grid config-form-grid-3">
        <Form.Item name="port" label="接口类型" rules={[{ required: adding, whitespace: true }]}><Input /></Form.Item>
        <Form.Item name="sensor" label="驱动" rules={[{ required: adding, whitespace: true }]}><Input /></Form.Item>
        <Form.Item name="port_num" label="端口编号" rules={[{ required: adding }]}>{Array.isArray(portNums) && portNums.length ? <Select showSearch options={portNumberOptions(portNums, portNum)} /> : <InputNumber min={0} precision={0} style={{ width: "100%" }} />}</Form.Item>
      </div>
      <Form.Item name={["params", "command"]} label={port === "sdi" ? "SDI 地址" : "协议命令"}>
        {port === "sdi" ? <SDIAddress /> : <CommandEditor modbus={modbus} crcOrder={crcOrder} />}
      </Form.Item>
      <Form.Item name={["params", "wait_time"]} label="等待时间"><InputNumber min={0} /></Form.Item>
      {!streams && <Alert type="warning" showIcon title="暂未读取数据流，观测位置不可编辑" />}
      {streams && <SensorPositions streams={streams} drafts={positionDrafts} onChange={setPositionDrafts}
        metrics={(contents ?? []).map(m => ({ key: String(m?.key ?? ""), name: String((m?.info as JsonRecord)?.name ?? "") }))} />}
      <div className="visual-subsection-head"><strong>上报字段与平台指标</strong></div>
      <Form.List name={["params", "contents"]}>{(fields, { add, remove, move }) => <div className="metric-editor-list">{fields.map((field, index) => <div className="metric-editor-row" key={field.key}><div className="metric-editor-index">{index + 1}</div><div className="metric-editor-fields"><Form.Item name={[field.name, "key"]} label="Key" rules={[{ required: true }, {validator: async (rule, key) => { if (!sensorMetrics(value).some(metric => metric.key === key)) await keyValidator.validator(rule, key); }}]}><Input /></Form.Item>
        <Form.Item name={[field.name, "decode"]} label="解码规则" className="v1-decode"><Input className="code-input" /></Form.Item>
        {!historical.has(String(contents?.[index]?.key)) && <Form.Item name={[field.name,"__observation","standard_code"]} label="标准观测指标" className="v1-standard">
          <StandardSelect onPick={metric => {
            const path = ["params", "contents", field.name, "info"];
            if (!form.getFieldValue([...path, "name"])) form.setFieldValue([...path, "name"], metric.name);
            if (!form.getFieldValue([...path, "unit"])) form.setFieldValue([...path, "unit"], metric.unit);
          }} />
        </Form.Item>}
        <Form.Item name={[field.name, "info", "name"]} label="平台名称"><Input placeholder={String(contents?.[index]?.key ?? "")} /></Form.Item>
        <Form.Item name={[field.name, "info", "unit"]} label="平台单位"><Input /></Form.Item></div><Space orientation="vertical" size={0}><Button type="text" icon={<ChevronUp size={13} />} disabled={index === 0} onClick={() => move(index, index - 1)} /><Button type="text" icon={<ChevronDown size={13} />} disabled={index === fields.length - 1} onClick={() => move(index, index + 1)} /><Button type="text" danger icon={<Trash2 size={13} />} onClick={() => remove(index)} /></Space></div>)}<Button block type="dashed" icon={<Plus size={14} />} onClick={() => add({ key: "" })}>添加指标</Button></div>}</Form.List>
      <Collapse ghost items={[{ key: "advanced", label: "高级设置", forceRender: true, children: <>
        <Form.Item name="sensor_type" label="设备适配类型"><Input /></Form.Item>
      <TypedKeyValueEditor title="参数扩展字段" value={paramExtras} reservedKeys={parameterFields} onChange={next => { setParamExtras(next); setFieldsEdited(true); }} />
      <TypedKeyValueEditor title="传感器扩展字段" value={topExtras} reservedKeys={sensorFields} onChange={next => { setTopExtras(next); setFieldsEdited(true); }} />
      </> }]} />
    </Form>
  </Modal>;
}

function ImageList({ deviceId, form, draft, updateDraft }: { deviceId:string;form:FormInstance;draft: THCPNConfigDraft; updateDraft: (draft: THCPNConfigDraft) => void }) {
  const channels=useQuery({queryKey:["admin","device",deviceId,"config-images"],queryFn:()=>api.admin.deviceDataStreams(deviceId),refetchOnWindowFocus:false});
  const drafts:ChannelDraft[]=Form.useWatch("platform_images",{form,preserve:true})??[];
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const current = creating ? { port: "http" } : editingIndex === null ? null : draft.images[editingIndex];
  const save = (image: JsonRecord) => {
    const next = cloneConfigValue(draft);
    if (creating) next.images.push(image);
    else if (editingIndex !== null) {
      const old = channelIdentity(next.images[editingIndex]);
      const { code, name } = channelIdentity(image);
      if (old.code === code && old.name !== name) {
        form.setFieldValue("platform_images", drafts.map(d =>
          d.code === code && d.name === old.name ? { ...d, name } : d));
      }
      next.images[editingIndex] = image;
    }
    updateDraft(next);
    setCreating(false);
    setEditingIndex(null);
  };
  return <div className="visual-config-section"><div className="visual-config-toolbar"><div><strong>图片通道</strong></div><Button type="primary" icon={<Plus size={14} />} onClick={() => setCreating(true)}>添加通道</Button></div>
    {draft.images.length ? <Table rowKey={(item) => String(draft.images.indexOf(item))} size="small" pagination={false} dataSource={draft.images} columns={[
      { title: "Key", dataIndex: "key", width: 130 }, { title: "名称", render: (_, item) => <div><strong>{text(item.name, text(item.key))}</strong><div className="cell-sub">{text(item.desc, "无说明")}</div></div> }, { title: "端口", width: 160, render: (_, item) => `${text(item.port)} / ${text(item.port_num)}` }, { title: "类型", dataIndex: "sensorType", width: 130 },
      {title:"平台影像类型",width:180,render:(_,image)=>{
        const {code,name}=channelIdentity(image);
        const previous=channels.data?.items.find(c=>c.type==="image" && c.status==="active" && c.code===code);
        const changed=drafts.find(c=>c.code===code && c.name===name);
        return <Select style={{width:"100%"}} allowClear placeholder={channels.isError?"通道读取失败":"未登记"} options={imageTypes}
          loading={channels.isPending} disabled={!channels.isSuccess || !code}
          value={changed?.type??previous?.image_type}
          onChange={type=>form.setFieldValue("platform_images",[...drafts.filter(c=>c.code!==code),...(type?[{code,name,type,previous}]:[])])}/>;
      }},
      { title: "操作", width: 120, render: (_, __, index) => <Space><Button type="text" icon={<Pencil size={13} />} onClick={() => setEditingIndex(index)}>编辑</Button><Button type="text" danger icon={<Trash2 size={13} />} onClick={() => { const next = cloneConfigValue(draft); next.images.splice(index, 1); updateDraft(next); }} /></Space> },
    ]} /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="尚未配置图片通道" />}
    <ImageEditorModal value={current} open={creating || editingIndex !== null} onClose={() => { setCreating(false); setEditingIndex(null); }} onSave={save} />
  </div>;
}

const imageFields = ["key", "name", "desc", "port", "port_num", "port_nums", "sensorType"];

function ImageEditorModal({ value, open, onClose, onSave }: { value: JsonRecord | null; open: boolean; onClose: () => void; onSave: (value: JsonRecord) => void }) {
  const [form] = Form.useForm<JsonRecord>();
  const portNums = Form.useWatch("port_nums", { form, preserve: true });
  const portNum = Form.useWatch("port_num", form);
  const [extras, setExtras] = useState<JsonRecord>({});
  const initialize = () => {
    const initial = cloneConfigValue(value ?? { port: "http" });
    setExtras(omitKeys(initial, imageFields));
    form.resetFields();
    form.setFieldsValue(initial);
  };
  const save = async () => {
    await form.validateFields();
    const fields = form.getFieldsValue(true) as JsonRecord;
    onSave({ ...pickFields(fields, imageFields), ...extras });
  };
  return <Modal title={value?.key ? `编辑图片通道 · ${text(value.key)}` : "添加图片通道"} open={open} onCancel={onClose} destroyOnHidden okText="保存通道" onOk={() => void save()} afterOpenChange={(opened) => opened && initialize()}>
    <Form form={form} layout="vertical" preserve>
      <div className="config-form-grid config-form-grid-3">
        <Form.Item name="key" label="图片 Key" rules={[{ required: true, whitespace: true }, {
          validator: async (_, key: string) => {
            if (key && key.trim() !== key) throw new Error("Key 不能带首尾空格");
            if (key && key !== value?.key && new TextEncoder().encode(key).length > 8) throw new Error("Key 最多 8 字节");
          },
        }]}><Input placeholder="例如 key1" /></Form.Item>
        <Form.Item name="port" label="接口类型" rules={[{ required: true, whitespace: true }]}><Input /></Form.Item>
        <Form.Item name="port_num" label="端口编号" rules={[{ required: true }]}>
          {Array.isArray(portNums) && portNums.length
            ? <Select showSearch options={portNumberOptions(portNums, portNum)} />
            : <InputNumber min={0} precision={0} style={{ width: "100%" }} />}
        </Form.Item>
      </div>
      <div className="config-form-grid config-form-grid-3">
        <Form.Item name="name" label="平台名称"><Input placeholder="默认显示图片 Key" /></Form.Item>
        <Form.Item name="sensorType" label="相机型号"><Input /></Form.Item>
        <Form.Item name="desc" label="说明"><Input /></Form.Item>
      </div>
      <TypedKeyValueEditor title="图片通道扩展字段" value={extras} reservedKeys={imageFields} onChange={setExtras} />
    </Form>
  </Modal>;
}

const scheduleFields = [
  ["data_capture_invl", "数据采集"], ["data_upload_invl", "数据上传"], ["img_capture_invl", "图片采集"], ["img_upload_invl", "图片上传"], ["misc_invl", "其他任务"],
] as const;

function ControlEditor({ draft, updateDraft }: { draft: THCPNConfigDraft; updateDraft: (draft: THCPNConfigDraft) => void }) {
  const known = new Set(scheduleFields.map(([key]) => key));
  const extras = Object.entries(draft.control).filter(([key]) => !known.has(key as typeof scheduleFields[number][0]));
  const setControl = (key: string, value: unknown) => { const next = cloneConfigValue(draft); if (value === undefined || value === "") delete next.control[key]; else next.control[key] = value; updateDraft(next); };
  const setExtras = (value: JsonRecord) => {
    const next = cloneConfigValue(draft);
    for (const key of Object.keys(next.control)) if (!known.has(key as typeof scheduleFields[number][0])) delete next.control[key];
    Object.assign(next.control, value);
    updateDraft(next);
  };
  return <div className="visual-config-section"><div className="visual-config-toolbar"><div><strong>控制与采集计划</strong><span>采集和上传计划独立设置，格式为“分钟 小时”</span></div></div><div className="schedule-editor-list">{scheduleFields.map(([key, label]) => <ScheduleEditor key={key} label={label} value={draft.control[key]} onChange={(value) => setControl(key, value)} />)}</div><div className="control-extra-list"><TypedKeyValueEditor title="其他控制字段" value={Object.fromEntries(extras)} reservedKeys={scheduleFields.map(([key]) => key)} onChange={setExtras} /></div></div>;
}

type ExtraValueType = "string" | "number" | "boolean" | "object" | "array" | "null";

function valueType(value: unknown): ExtraValueType {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "object") return typeof value as ExtraValueType;
  return "string";
}

function valueText(value: unknown) {
  return typeof value === "object" ? JSON.stringify(value, null, 2) : String(value ?? "");
}

function parseTypedValue(type: ExtraValueType, raw: string): unknown {
  if (type === "null") return null;
  if (type === "boolean") {
    if (raw !== "true" && raw !== "false") throw new Error("布尔值只能填写 true 或 false");
    return raw === "true";
  }
  if (type === "number") {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) throw new Error("请输入有效数字");
    return parsed;
  }
  if (type === "object" || type === "array") {
    const parsed = JSON.parse(raw);
    if (type === "array" ? !Array.isArray(parsed) : !parsed || Array.isArray(parsed) || typeof parsed !== "object") throw new Error(type === "array" ? "请输入 JSON 数组" : "请输入 JSON 对象");
    return parsed;
  }
  return raw;
}

function TypedKeyValueEditor({ title, value, reservedKeys, onChange }: { title: string; value: JsonRecord; reservedKeys: readonly string[]; onChange: (value: JsonRecord) => void }) {
  const [editing, setEditing] = useState<{ originalKey?: string; key: string; type: ExtraValueType; raw: string } | null>(null);
  const [error, setError] = useState("");
  const entries = Object.entries(value);
  const openEntry = (key?: string, item?: unknown) => { setError(""); setEditing({ originalKey: key, key: key ?? "", type: valueType(item), raw: key ? valueText(item) : "" }); };
  const save = () => {
    if (!editing) return;
    const key = editing.key.trim();
    if (!key) { setError("字段名不能为空"); return; }
    if (reservedKeys.includes(key)) { setError("该字段已由可视化表单管理"); return; }
    if (key !== editing.originalKey && Object.prototype.hasOwnProperty.call(value, key)) { setError("字段名不能重复"); return; }
    try {
      const next = { ...value };
      if (editing.originalKey && editing.originalKey !== key) delete next[editing.originalKey];
      next[key] = parseTypedValue(editing.type, editing.raw);
      onChange(next);
      setEditing(null);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "字段值无效"); }
  };
  return <div className="typed-extra-editor"><div className="visual-subsection-head"><div><strong>{title}</strong><span>完整维护模板中的厂商扩展配置</span></div><Button size="small" icon={<Plus size={13} />} onClick={() => openEntry()}>添加字段</Button></div>{entries.length ? <div className="typed-extra-list">{entries.map(([key, item]) => <div key={key}><code>{key}</code><Tag>{valueType(item)}</Tag><span>{valueText(item)}</span><Space size={2}><Button type="text" icon={<Pencil size={13} />} aria-label={`编辑 ${key}`} onClick={() => openEntry(key, item)} /><Button type="text" danger icon={<Trash2 size={13} />} aria-label={`删除 ${key}`} onClick={() => { const next = { ...value }; delete next[key]; onChange(next); }} /></Space></div>)}</div> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有扩展字段" />}<Modal title={editing?.originalKey ? "编辑扩展字段" : "添加扩展字段"} open={Boolean(editing)} onCancel={() => setEditing(null)} onOk={save} okText="保存字段" destroyOnHidden>{editing ? <div className="typed-extra-form"><label><span>字段名</span><Input value={editing.key} onChange={(event) => setEditing({ ...editing, key: event.target.value })} /></label><label><span>类型</span><Select value={editing.type} options={["string", "number", "boolean", "object", "array", "null"].map((item) => ({ value: item, label: item }))} onChange={(type) => setEditing({ ...editing, type, raw: type === "boolean" ? "false" : type === "object" ? "{}" : type === "array" ? "[]" : type === "null" ? "" : editing.raw })} /></label><label><span>值</span>{editing.type === "object" || editing.type === "array" ? <Input.TextArea rows={8} className="code-input" value={editing.raw} onChange={(event) => setEditing({ ...editing, raw: event.target.value })} /> : <Input disabled={editing.type === "null"} value={editing.raw} onChange={(event) => setEditing({ ...editing, raw: event.target.value })} />}</label>{error ? <Alert type="error" showIcon title={error} /> : null}</div> : null}</Modal></div>;
}

function omitKeys(value: JsonRecord, keys: readonly string[]): JsonRecord {
  const next = cloneConfigValue(value);
  for (const key of keys) delete next[key];
  return next;
}

function normalizeNumberValue(value: unknown) {
  const number = Number(value);
  return Number.isInteger(number) && String(value).trim() !== "" ? number : value;
}

function portNumberOptions(values: unknown[], current: unknown) {
  const candidates = [...values];
  if (current !== undefined && current !== null && current !== "" && !candidates.some((item) => String(item) === String(current))) candidates.unshift(current);
  return candidates.map(normalizeNumberValue).filter((item, index, items) => items.findIndex((candidate) => String(candidate) === String(item)) === index).map((item) => ({ value: item, label: String(item) }));
}

function ScheduleEditor({ label, value, onChange }: { label: string; value: unknown; onChange: (value: string) => void }) {
  const parsed = parseTwoFieldSchedule(value);
  const minuteOptions = Array.from({ length: 60 }, (_, item) => ({ value: item, label: String(item).padStart(2, "0") }));
  const hourOptions = Array.from({ length: 24 }, (_, item) => ({ value: item, label: String(item).padStart(2, "0") }));
  if (!parsed.valid) return <div className="schedule-editor-row advanced"><div><strong>{label}</strong><span>高级自定义计划</span></div><Input value={text(value, "")} onChange={(event) => onChange(event.target.value)} className="code-input" placeholder="分钟 小时" /><Button onClick={() => onChange("0 *")}>改为结构化</Button></div>;
  const update = (minutes: number[], hours: number[], wildcard = parsed.wildcardHours) => onChange(formatTwoFieldSchedule(minutes, hours, wildcard));
  return <div className="schedule-editor-row"><div><strong>{label}</strong><span>{text(value)}</span></div><label><span>分钟</span><Select mode="multiple" value={parsed.minutes} options={minuteOptions} onChange={(minutes) => update(minutes, parsed.hours)} /></label><label><span>小时</span><Select mode="multiple" disabled={parsed.wildcardHours} value={parsed.hours} options={hourOptions} onChange={(hours) => update(parsed.minutes, hours)} /></label><Select className="schedule-range-mode" value={parsed.wildcardHours ? "all" : "selected"} options={[{ value: "all", label: "每小时" }, { value: "selected", label: "指定小时" }]} onChange={(mode) => update(parsed.minutes, mode === "all" ? [] : parsed.hours.length ? parsed.hours : [0], mode === "all")} /></div>;
}

function AdvancedEditor() {
  return <div className="advanced-config-fields"><Alert type="warning" showIcon title="高级模式会直接修改完整配置" description="切换回可视化时会重新解析三段 JSON。未知厂商字段会保留，但 JSON 无效时不能保存。" /><Form.Item name="data_json" label="数据通道 · data_json" rules={[{ required: true }]}><Input.TextArea rows={14} className="code-input" spellCheck={false} /></Form.Item><Form.Item name="image_json" label="图片通道 · image_json" rules={[{ required: true }]}><Input.TextArea rows={10} className="code-input" spellCheck={false} /></Form.Item><Form.Item name="control_json" label="控制配置 · control_json" rules={[{ required: true }]}><Input.TextArea rows={10} className="code-input" spellCheck={false} /></Form.Item></div>;
}
