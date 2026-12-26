import { useState } from "react";
import { AutoComplete, Collapse } from "antd";
import { connectionLabel, protocolLabel, readV1TemplateJSON, splitTemplateFields, templateFields } from "./thcpn-template";
import { MergeTemplates } from "./sensor-address";
import { CommandEditor, SDIAddress } from "./command-editor";
import { is485, parseRead, templateCRCOrder, type CRCOrder } from "./modbus-command";
import { StandardSelect } from "./standard-fields";
import { keyValidator, allocateKey } from "./sensor-key";
import { LoRaProtocolFields, attachMetricInfo, collectMetricInfo, splitLoRaContent, buildLoRaContent, type LoRaVisualItem } from './lora-protocol-fields';
export { attachMetricInfo, collectMetricInfo } from './lora-protocol-fields';
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import {
  Alert,
  Button,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Tabs,
} from "@thcpn/admin-ui";
import {
  api,
  formatApiError,
  type SensorTemplateRequest,
  type SensorTemplate,
} from "@thcpn/api";
import { PageHeader, Panel, StateView } from "@thcpn/ui";

type EditorState =
  | { mode: "create"; source?: SensorTemplate }
  | { mode: "edit"; source: SensorTemplate }
  | null;

const initialValues = {
  sensor_type: "",
  description: "",
  port: "485",
  port_num: 0,
  driver: "modbusrtu",
  port_nums: [],
  status: "active",
  command: undefined,
  wait_time: 60,
  metrics: [],
  metrics_json: "[]",
  params_json: '{\n  "command": "",\n  "wait_time": 60,\n  "contents": []\n}',
  lora_enabled: false,
  lora_items: [],
  lora_content_json: "[]",
};

type JsonObject = Record<string, unknown>;

const driverPorts: Record<string, string> = {
  modbusrtu: "485", ad: "ad", rain: "uart", sdi12: "sdi", "li-720": "sdi", sht40: "i2c",
  gmp343: "c_485", vaisala: "c_485", pe609: "c_485",
  zog_th: "c_485", zog_wspd: "c_485", zog_wdir: "c_485", zog_irr: "c_485", zog_rain: "c_485", zog_pre: "c_485",
};
const driverOptions = Object.entries(driverPorts).map(([value, bus]) => ({ value, label: `${value} · ${bus}` }));

export function v1ToV2Content(item: Pick<SensorTemplate, "port" | "params"> & { port_num?: number; metrics?: SensorTemplate["metrics"] }): unknown[] {
  const params = item.params as JsonObject;
  const metrics = templateFields(params, item.metrics ?? []);
  const mappings = metrics.map(metric => [metric.key, metric.decode ?? "", (metric.info as JsonObject)?.unit ?? ""]);
  const port = (item.port ?? "").toLowerCase();
  if (port === "485") return [["485", [params.command ?? "", mappings]]];
  if (port === "ad") return [["ad", mappings, item.port_num ?? 0]];
  if (port === "sdi") return [["sdi", [String(params.command ?? ""), metrics.map(metric => [metric.key, String(metric.decode ?? "")])]]];
  return [];
}

const knownParamKeys = new Set(["command", "wait_time", "contents"]);

function splitParams(params: JsonObject) {
  const extras = Object.fromEntries(
    Object.entries(params).filter(([key]) => !knownParamKeys.has(key)),
  );
  return {
    command: params.command,
    wait_time: params.wait_time ?? 60,
    metrics: Array.isArray(params.contents) ? params.contents : [],
    extras,
  };
}

function parseParamsJSON(raw: unknown): JsonObject {
  const parsed = JSON.parse(String(raw ?? "{}"));
  if (!parsed || Array.isArray(parsed) || typeof parsed !== "object") {
    throw new Error("采集参数必须是 JSON 对象");
  }
  return parsed as JsonObject;
}



export function AdminSensorsPage({ version = "v1" }: { version?: "v1" | "v2" }) {
  const [copyToV2, setCopyToV2] = useState(false);
  const queryClient = useQueryClient();
  const isV2 = version === "v2" || copyToV2;
  const title = `传感器模板 ${version.toUpperCase()}`;
  const [page, setPage] = useState(1);
  const [keyword, setKeyword] = useState("");
  const [status, setStatus] = useState<string>();
  const [editor, setEditor] = useState<EditorState>(null);
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importSource, setImportSource] = useState<string>();
  const [paramsMode, setParamsMode] = useState("visual");
  const [crcOrder, setCRCOrder] = useState<CRCOrder>("low_high");
  const [paramExtras, setParamExtras] = useState<JsonObject>({});
  const [form] = Form.useForm();
  const driver = Form.useWatch("driver", form);
  const port = Form.useWatch("port", { form, preserve: true });
  const query = useQuery({
    queryKey: ["admin", "sensor-templates", version, keyword, status, page],
    queryFn: () =>
      api.admin.platformSensorTemplates({
        q: keyword,
        source_family: version === "v2" ? "lorawan_v2" : "thcpn",
        status: status ?? "",
        page,
        page_size: 20,
      }),
  });
  const sources = useQuery({
    queryKey: ["admin", "data-sources", "sensor-import"],
    queryFn: api.admin.sources,
    enabled: importOpen,
  });

  const openEditor = (
    mode: "create" | "edit",
    source?: SensorTemplate,
    targetV2 = version === "v2",
  ) => {
    const isV2 = targetV2;
    setCopyToV2(version === "v1" && targetV2);
    const item = source;
    const params = (item?.params ?? {}) as JsonObject;
    const visual = splitParams(params);
    if (version === "v1") {
      visual.metrics = templateFields(params, item?.metrics ?? []);
    } else {
      const metadata = new Map(item?.metrics.map(x => [x.key, x.standard_code]));
      visual.metrics = visual.metrics.map((field: JsonObject) => ({ ...field, standard_code: metadata.get(String(field.key)) }));
    }
    form.resetFields();
    const editable = { ...params, contents: visual.metrics };
    const variants = ((item as unknown as JsonObject)?.variants ??
      {}) as JsonObject;
    const lora = (variants.lorawan_v2 ?? {}) as JsonObject;
    setCRCOrder(parseRead(visual.command, templateCRCOrder(variants))?.crc_order ?? templateCRCOrder(variants));
    const loraContent = Array.isArray(lora.content) ? lora.content : targetV2 && version === "v1" && item ? v1ToV2Content(item) : [];
    const loraItems = attachMetricInfo(splitLoRaContent(loraContent), visual.metrics);
    form.setFieldsValue(
      item
        ? {
            sensor_type: item.sensor_type,
            description: item.description ?? "",
            port: item.port ?? "",
            port_num: item.port_num,
            driver: item.driver ?? "",
            port_nums: item.port_nums.map(String),
            status: item.status,
            command: visual.command,
            wait_time: visual.wait_time,
            metrics: visual.metrics,
            params_json: JSON.stringify(editable, null, 2),
            lora_enabled: isV2,
            lora_items: loraItems,
            lora_content_json: JSON.stringify(loraContent, null, 2),
          }
        : { ...initialValues, lora_enabled: isV2 },
    );
    setParamExtras(item ? visual.extras : {});
    setParamsMode(isV2 && loraItems.length !== loraContent.length ? "json" : "visual");
    setEditor(
      mode === "edit" && item
        ? { mode, source: item }
        : { mode: "create", source: item },
    );
    setFeedback("");
  };

  const save = async () => {
    try {
      await form.validateFields();
      const values = form.getFieldsValue(true);
      let params: Record<string, unknown>;
      if (paramsMode === "json") {
        try {
          params = parseParamsJSON(values.params_json);
          if (!isV2) params = readV1TemplateJSON(params, values.metrics_json);
        } catch (error) {
          form.setFields([
            { name: "params_json", errors: [error instanceof Error && !(error instanceof SyntaxError) ? error.message : "请检查 JSON 格式"] },
          ]);
          return;
        }
      } else {
        params = {
          ...paramExtras,
          command: values.command,
          wait_time: values.wait_time ?? 0,
          contents: isV2 ? collectMetricInfo(values.lora_items ?? []) : values.metrics ?? [],
        };
      }
      let loraContent: unknown[] = [];
      if (isV2) {
        try {
          loraContent =
            paramsMode === "json"
              ? JSON.parse(String(values.lora_content_json ?? "[]"))
              : buildLoRaContent(values.lora_items ?? []);
        } catch {
          setFeedback("LoRaWAN V2 配置不是有效的 JSON 数组");
          return;
        }
        if (!Array.isArray(loraContent) || !loraContent.length) {
          setFeedback("请至少添加一个 LoRaWAN V2 协议项");
          return;
        }
      }
      const entries = (Array.isArray(params.contents) ? params.contents : []) as JsonObject[];
      const { contents, metrics } = isV2
        ? { contents: entries.map(({ standard_code, ...raw }) => raw), metrics: entries }
        : splitTemplateFields(entries);
      params = { ...params, contents };
      const read = !isV2 && is485(values.port)
        ? parseRead(params.command, crcOrder) : undefined;
      const payload: SensorTemplateRequest = {
        sensor_type: values.sensor_type.trim(),
        description: values.description?.trim() ?? "",
        port: isV2 ? "" : values.port?.trim() ?? "",
        port_num: isV2 ? 0 : values.port_num ?? 0,
        driver: isV2 ? "" : values.driver?.trim() ?? "",
        port_nums: (isV2 ? [] : values.port_nums ?? [])
          .map((value: string | number) => Number(value))
          .filter(Number.isInteger),
        params: isV2 ? { contents: params.contents ?? [] } : params,
        metrics,
        variants: isV2 ? {
          lorawan_v2: { content: loraContent },
        } : {
          thcpn: {
            ...(read ? { modbus_read: read } : {}),
            port: values.port?.trim() ?? "",
            port_num: values.port_num ?? 0,
            port_nums: (values.port_nums ?? [])
              .map(Number)
              .filter(Number.isInteger),
            driver: values.driver?.trim() ?? "",
            params,
          },
        },
        status: values.status,
      };
      setBusy(true);
      if (editor?.mode === "edit") {
        await api.admin.updateSensorTemplate(editor.source.id, payload);
      } else {
        await api.admin.createSensorTemplate(payload);
      }
      setEditor(null);
      setCopyToV2(false);
      form.resetFields();
      await query.refetch();
      await queryClient.invalidateQueries({ predicate: q => q.queryKey.includes("sensor-templates") });
      if (copyToV2) setFeedback("已复制到传感器模板 V2，原 V1 模板保持不变。请前往传感器模板 V2 查看。");
    } catch (error) {
      if ((error as { errorFields?: unknown }).errorFields) return;
      const detail = formatApiError(error);
      setFeedback(
        `${detail.message}${detail.requestId ? ` · request id ${detail.requestId}` : ""}`,
      );
    } finally {
      setBusy(false);
    }
  };

  const changeParamsMode = (nextMode: string) => {
    if (nextMode === paramsMode) return;
    if (nextMode === "json") {
      const values = form.getFieldsValue(true);
      const params = {
        ...paramExtras,
        ...(!isV2 ? { command: values.command, wait_time: values.wait_time ?? 0 } : {}),
        contents: isV2 ? collectMetricInfo(values.lora_items ?? []) : values.metrics ?? [],
      };
      if (isV2) form.setFieldValue("lora_content_json", JSON.stringify(buildLoRaContent(values.lora_items ?? []), null, 2));
      if (!isV2) {
        const { contents, metrics } = splitTemplateFields(params.contents);
        params.contents = contents;
        form.setFieldValue("metrics_json", JSON.stringify(metrics, null, 2));
      }
      form.setFieldValue("params_json", JSON.stringify(params, null, 2));
      form.setFields([{ name: "params_json", errors: [] }]);
      setParamsMode("json");
      return;
    }
    try {
      let params = parseParamsJSON(form.getFieldValue("params_json"));
      if (!isV2) params = readV1TemplateJSON(params, form.getFieldValue("metrics_json"));
      const visual = splitParams(params);
      let loraItems: LoRaVisualItem[] = [];
      if (isV2) {
        const content = JSON.parse(String(form.getFieldValue("lora_content_json") ?? "[]"));
        if (!Array.isArray(content)) throw new Error("Invalid protocol array");
        loraItems = attachMetricInfo(splitLoRaContent(content), visual.metrics);
        if (loraItems.length !== content.length) throw new Error("Unsupported protocol");
      }
      form.setFieldsValue({
        ...(isV2 ? { lora_items: loraItems } : {}),
        command: visual.command,
        wait_time: visual.wait_time,
        metrics: visual.metrics,
      });
      form.setFields([{ name: "params_json", errors: [] }]);
      setParamExtras(visual.extras);
      setParamsMode("visual");
    } catch (error) {
      form.setFields([
        {
          name: "params_json",
          errors: [!isV2 && error instanceof Error && !(error instanceof SyntaxError) ? error.message : "请先修正 JSON，才能切换到可视化编辑"],
        },
      ]);
    }
  };

  const remove = async (id: number) => {
    try {
      await api.admin.deleteSensorTemplate(id);
      await query.refetch();
    } catch (error) {
      const detail = formatApiError(error);
      setFeedback(detail.message);
    }
  };

  const importTemplates = async () => {
    if (!importSource) return;
    setBusy(true);
    try {
      const result = await api.admin.importSensorTemplates(importSource);
      setFeedback(
        `导入 ${result.imported} 个，跳过重复 ${result.skipped} 个，无效 ${result.invalid} 个`,
      );
      setImportOpen(false);
      setImportSource(undefined);
      await query.refetch();
    } catch (error) {
      const detail = formatApiError(error);
      setFeedback(detail.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        eyebrow="Assets / sensor templates"
        title={title}
        description={version === "v2" ? "用于 LoRaWAN V2 的独立协议与指标模板。修改仅影响后续配置。" : "用于 THCPN 标准站和组网站。模板修改仅影响后续添加的传感器。"}
        actions={
          <Space>
            {version === "v1" && <MergeTemplates />}
            {version === "v1" && <Button
              icon={<Download size={14} />}
              onClick={() => setImportOpen(true)}
            >
              从数据源导入
            </Button>}
            <Button
              type="primary"
              icon={<Plus size={14} />}
              onClick={() => openEditor("create")}
            >
              新增模板
            </Button>
          </Space>
        }
      />
      <Panel>
        <div className="admin-list-toolbar">
          <Input
            allowClear
            prefix={<Search size={14} />}
            value={keyword}
            placeholder="搜索型号、说明或驱动"
            onChange={(event) => {
              setKeyword(event.target.value);
              setPage(1);
            }}
          />
          <Select
            allowClear
            value={status}
            placeholder="全部状态"
            options={[
              { value: "active", label: "启用" },
              { value: "disabled", label: "停用" },
            ]}
            onChange={(value) => {
              setStatus(value);
              setPage(1);
            }}
            style={{ width: 140 }}
          />
          <Button
            icon={<RefreshCw size={14} />}
            onClick={() => void query.refetch()}
          >
            刷新
          </Button>
        </div>
        {feedback && (
          <Alert
            type="error"
            showIcon
            message={feedback}
            closable
            onClose={() => setFeedback("")}
          />
        )}
        {query.error ? (
          <StateView
            type="error"
            title="传感器模板加载失败"
            description={formatApiError(query.error).message}
            requestId={formatApiError(query.error).requestId}
          />
        ) : (
          <Table
            rowKey="id"
            size="small"
            loading={query.isLoading}
            dataSource={query.data?.items ?? []}
            pagination={{
              current: page,
              pageSize: 20,
              total: query.data?.total ?? 0,
              showSizeChanger: false,
              showTotal: (total) => `共 ${total} 个模板`,
              onChange: setPage,
            }}
            scroll={{ x: version === "v1" ? 850 : 980 }}
            columns={[
              {
                title: "传感器",
                render: (_, item) => (
                  <div>
                    <strong>{item.sensor_type}</strong>
                    <div className="cell-sub">{item.description || "—"}</div>
                  </div>
                ),
              },
              ...(version === "v1" ? [{
                title: "采集协议", width: 160,
                render: (_: unknown, item: SensorTemplate) => <div>{protocolLabel(item)}<div className="cell-sub">{connectionLabel(item)}</div></div>,
              }] : []),
              {
                title: "指标",
                render: (_, item) => (
                  <Space size={[4, 4]} wrap>
                    {item.metrics.slice(0, 6).map((metric) => (
                      <Tag key={`${item.id}-${metric.key}`}>
                        {metric.name || metric.key}{metric.standard_code && " · " + metric.standard_code}
                      </Tag>
                    ))}
                    {item.metrics.length > 6 && (
                      <Tag>+{item.metrics.length - 6}</Tag>
                    )}
                    {!item.metrics.length && "—"}
                  </Space>
                ),
              },
              ...(version === "v2" ? [{
                title: "数据源协议", width: 170, render: () => <Tag color="cyan">LoRa V2</Tag>,
              }] : []),
              {
                title: "状态",
                width: 80,
                render: (_, item) => (
                  <Tag color={item.status === "active" ? "green" : "default"}>
                    {item.status === "active" ? "启用" : "停用"}
                  </Tag>
                ),
              },
              {
                title: "操作",
                width: version === "v1" ? 300 : 210,
                fixed: "right",
                render: (_, item) => (
                  <Space size={2}>
                    <Button
                      type="link"
                      size="small"
                      icon={<Pencil size={13} />}
                      onClick={() => openEditor("edit", item)}
                    >
                      编辑
                    </Button>
                    <Button
                      type="link"
                      size="small"
                      icon={<Copy size={13} />}
                      onClick={() => openEditor("create", item)}
                    >
                      复制
                    </Button>
                    {version === "v1" && <Button type="link" size="small" icon={<Copy size={13} />} onClick={() => openEditor("create", item, true)}>复制到 V2</Button>}
                    <Popconfirm
                      title="删除传感器模板？"
                      description="已有设备配置不会受影响。"
                      onConfirm={() => void remove(item.id)}
                    >
                      <Button
                        type="link"
                        danger
                        size="small"
                        icon={<Trash2 size={13} />}
                      >
                        删除
                      </Button>
                    </Popconfirm>
                  </Space>
                ),
              },
            ]}
          />
        )}
      </Panel>
      <Drawer
        title={copyToV2 ? "复制到传感器模板 V2" : `${editor?.mode === "edit" ? "编辑" : "新增"}${title}`}
        open={Boolean(editor)}
        width={920}
        onClose={() => { setEditor(null); setCopyToV2(false); }}
        extra={
          <Space>
            <Button onClick={() => { setEditor(null); setCopyToV2(false); }}>取消</Button>
            <Button type="primary" loading={busy} onClick={() => void save()}>
              保存
            </Button>
          </Space>
        }
      >
        {copyToV2 && <Alert type="warning" showIcon title="另存为独立的 V2 模板，不修改原模板或设备配置" description="已带入指标资料。485、AD、SDI 配置会生成转换草稿，请核对命令、解析规则、端口及地址；SDI 会带入原地址和数据项序号。其他协议需手动填写 V2 协议项，可在 JSON 模式查看原指标资料。V1 等待时间不会复制。" />}
        <Form form={form} layout="vertical" initialValues={initialValues}>
          <Form.Item
            name="sensor_type"
            label="传感器型号"
            rules={[{ required: true, message: "请输入传感器型号" }]}
          >
            <Input placeholder="例如 HCD6818" />
          </Form.Item>
          <Form.Item name="description" label="说明">
            <Input.TextArea rows={2} />
          </Form.Item>
          <div className="admin-form-grid">
            {!isV2 && <Form.Item name="driver" label="设备驱动" rules={[{ required: true, whitespace: true }]}>
              <AutoComplete options={driverOptions} placeholder="选择或输入驱动" allowClear
                filterOption={(q, item) => String(item?.label).toLowerCase().includes(q.toLowerCase())}
                onSelect={value => form.setFieldValue("port", driverPorts[value])} />
            </Form.Item>}
            <Form.Item name="status" label="状态">
              <Select
                options={[
                  { value: "active", label: "启用" },
                  { value: "disabled", label: "停用" },
                ]}
              />
            </Form.Item>
          </div>
          {!isV2 && <div className="config-form-grid">
            <Form.Item name="port" label="接口类型" rules={[{ required: true, whitespace: true }]}><Input /></Form.Item>
            <Form.Item name="port_num" label="默认端口编号" rules={[{ required: true }]}><InputNumber min={0} precision={0} style={{ width: "100%" }} /></Form.Item>
          </div>}
          <div className="sensor-template-params">
            <Tabs
              destroyOnHidden={!isV2}
              activeKey={paramsMode}
              onChange={changeParamsMode}
              items={[
                {
                  key: "visual",
                  label: "可视化编辑",
                  children: (
                    <>
                      {!isV2 && <div className="config-form-grid">
                        <Form.Item name="command" label={port === "sdi" ? "SDI 地址" : "设备采集命令"} style={{gridColumn:"1 / -1"}}>
                          {port === "sdi" ? <SDIAddress /> : <CommandEditor modbus={is485(port) || String(driver).toLowerCase() === "modbusrtu"}
                            crcOrder={crcOrder} onOrderChange={setCRCOrder} />}
                        </Form.Item>
                        <Form.Item name="wait_time" label="等待时间">
                          <InputNumber min={0} style={{ width: "100%" }} />
                        </Form.Item>
                      </div>}
                      {!isV2 && <><div className="visual-subsection-head"><strong>上报字段与平台指标</strong></div>
                      <Form.List name="metrics">
                        {(fields, { add, remove, move }) => (
                          <div className="metric-editor-list">
                            {fields.map((field, index) => (
                              <div
                                className="metric-editor-row"
                                key={field.key}
                              >
                                <div className="metric-editor-index">
                                  {index + 1}
                                </div>
                                <div className="metric-editor-fields">
                                  <Form.Item
                                    name={[field.name, "key"]}
                                    label="上报 Key"
                                    rules={[
                                      { required: true, message: "必填" }, keyValidator,
                                    ]}
                                  >
                                    <Input />
                                  </Form.Item>
                                  <Form.Item
                                    name={[field.name, "decode"]}
                                    label="解码规则"
                                    className="v1-decode"
                                  >
                                    <Input className="code-input" />
                                  </Form.Item>
                                  <Form.Item name={[field.name, "standard_code"]} label="标准观测指标" className="v1-standard">
                                    <StandardSelect onPick={m => {
                                      const path = ["metrics", field.name];
                                      const current = form.getFieldValue(path) ?? {};
                                      const keys = (form.getFieldValue("metrics") ?? []).map((x: JsonObject) => x?.key);
                                      if (!current.key) form.setFieldValue([...path, "key"], allocateKey(m.short_key, new Set(keys)));
                                      if (!current.info?.name) form.setFieldValue([...path, "info", "name"], m.name);
                                      if (!current.info?.unit) form.setFieldValue([...path, "info", "unit"], m.unit);
                                    }} />
                                  </Form.Item>
                                  <Form.Item
                                    name={[field.name, "info", "name"]}
                                    label="平台名称"
                                    rules={[
                                      { required: true, message: "必填" },
                                    ]}
                                  >
                                    <Input />
                                  </Form.Item>
                                  <Form.Item
                                    name={[field.name, "info", "unit"]}
                                    label="平台单位"
                                  >
                                    <Input />
                                  </Form.Item>
                                </div>
                                <Space orientation="vertical" size={0}>
                                  <Button
                                    type="text"
                                    icon={<ChevronUp size={13} />}
                                    disabled={index === 0}
                                    onClick={() => move(index, index - 1)}
                                  />
                                  <Button
                                    type="text"
                                    icon={<ChevronDown size={13} />}
                                    disabled={index === fields.length - 1}
                                    onClick={() => move(index, index + 1)}
                                  />
                                  <Button
                                    type="text"
                                    danger
                                    icon={<Trash2 size={13} />}
                                    onClick={() => remove(index)}
                                  />
                                </Space>
                              </div>
                            ))}
                            <Button
                              block
                              type="dashed"
                              icon={<Plus size={14} />}
                              onClick={() =>
                                add({
                                  key: "",
                                  info: { name: "", unit: "" },
                                })
                              }
                            >
                              添加指标
                            </Button>
                          </div>
                        )}
                      </Form.List>
                      <Collapse ghost items={[{key:"advanced",label:"高级设置",forceRender:true,children:
                        <div className="config-form-grid">
                          <Form.Item name="port_nums" label="可选端口编号" style={{gridColumn:"1 / -1"}}>
                            <Select mode="tags" tokenSeparators={[",", " "]} />
                          </Form.Item>
                        </div>,
                      }]} />
                      </>}
                      {isV2 && <>
                        <div className="visual-subsection-head"><strong>协议配置</strong></div>
<LoRaProtocolFields template />
                      </>}
                      {Object.keys(paramExtras).length > 0 && (
                        <Alert
                          type="info"
                          showIcon
                          message={`已保留 ${Object.keys(paramExtras).length} 个扩展参数`}
                          description="扩展参数不会丢失，可在 JSON 编辑中查看和修改。"
                        />
                      )}
                    </>
                  ),
                },
                {
                  key: "json",
                  label: "JSON 编辑",
                  children: (
                    <>
                    <Form.Item
                      label={isV2 ? "数据指标 JSON" : "设备采集协议 JSON"}
                      name="params_json"
                      extra={isV2 ? "维护 contents 中的指标 Key、名称和单位。" : undefined}
                      rules={[{ required: true, message: "请输入参数 JSON" }]}
                    >
                      <Input.TextArea
                        rows={isV2 ? 24 : 12}
                        className="mono"
                        spellCheck={false}
                      />
                    </Form.Item>
                    {!isV2 && <Form.Item label="平台指标 JSON" name="metrics_json" rules={[{ required: true, message: "请输入平台指标" }]}>
                      <Input.TextArea rows={12} className="mono" spellCheck={false} />
                    </Form.Item>}
                    {isV2 && (
                                <Form.Item
                                  name="lora_content_json"
                                  label="LoRaWAN V2 原生配置"
                                  rules={[
                                    { required: true },
                                    {
                                      validator: async (_, value) => {
                                        const parsed = JSON.parse(
                                          String(value ?? "[]"),
                                        );
                                        if (
                                          !Array.isArray(parsed) ||
                                          !parsed.length
                                        )
                                          throw new Error("必须是非空数组");
                                      },
                                    },
                                  ]}
                                >
                                  <Input.TextArea
                                    rows={12}
                                    className="mono"
                                    spellCheck={false}
                                  />
                                </Form.Item>
                    )}
                    </>
                  ),
                },
              ]}
            />

          </div>
        </Form>
      </Drawer>
      <Modal
        title="从 THCPN 数据源导入模板"
        open={importOpen}
        okText="开始导入"
        confirmLoading={busy}
        okButtonProps={{ disabled: !importSource }}
        onOk={() => void importTemplates()}
        onCancel={() => setImportOpen(false)}
      >
        <Alert
          type="info"
          showIcon
          message="这是一次显式迁移操作"
          description="读取所选源库的 sensors 表并写入平台模板库。相同型号、端口、驱动和参数的模板会跳过；导入后请在本页面继续维护。"
          style={{ marginBottom: 16 }}
        />
        <Select
          style={{ width: "100%" }}
          loading={sources.isLoading}
          value={importSource}
          placeholder="选择 THCPN 数据源"
          options={(
            (sources.data?.items ?? []) as Array<{
              id: string;
              name: string;
              status?: string;
            }>
          ).map((source) => ({
            value: source.id,
            label: `${source.name}${source.status === "disabled" ? "（已停用）" : ""}`,
          }))}
          onChange={setImportSource}
        />
      </Modal>
    </>
  );
}
