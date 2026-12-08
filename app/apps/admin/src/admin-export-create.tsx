import { useMemo, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { Alert, App, Button, Checkbox, Flex, Form, Modal, Radio, Select, Space, Typography } from "antd";
import dayjs, { type Dayjs } from "dayjs";
import { api, formatApiError, nodeOptionLabel, type JsonRecord } from "@thcpn/api";
import { adminDeviceCategories, matchesAdminDeviceCategory } from "./admin-device-category-model";
import { operationsExportPayload, type OpsExportOptions } from "./admin-device-ops-model";
import { AdminTimeRange } from "./admin-time-range";

const exportCategories = [
  ...adminDeviceCategories.filter(({ key }) => key !== "node_v2"),
  { key: "gateway_node", label: "THCPN 组网节点" },
];
type ExportCategory = typeof exportCategories[number]["key"];

const deviceId = (device: JsonRecord) => String(device.id);
export const exportDeviceName = (device: JsonRecord) => String(device.name || device.asset_no || "未命名设备");
const exportDeviceLabel = (device: JsonRecord) => device.name && device.asset_no
  ? `${device.name} · ${device.asset_no}`
  : exportDeviceName(device);
const recentRange = (): [Dayjs, Dayjs] => [dayjs().subtract(7, "day"), dayjs()];
const carbonFields = ["A", "B", "C", "D"];

export function AdminExportCreate({ open, onClose, onCreated, device, devices, devicesLoading, devicesError, reloadDevices }: {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
  device?: JsonRecord;
  devices: JsonRecord[];
  devicesLoading: boolean;
  devicesError: Error | null;
  reloadDevices: () => void;
}) {
  const { message } = App.useApp();
  const [category, setCategory] = useState<ExportCategory>();
  const [ids, setIds] = useState<string[]>([]);
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(recentRange);
  const [format, setFormat] = useState<OpsExportOptions["format"]>(device?.device_type === "gateway_node" ? "telemetry_excel" : device?.device_type === "camera" ? "media_zip" : "zip");
  const [includeData, setIncludeData] = useState(true);
  const [includeStatus, setIncludeStatus] = useState(false);
  const [includeImages, setIncludeImages] = useState(device?.source_family !== "lorawan_v2");
  const [phase, setPhase] = useState("all");
  const [nodeScope, setNodeScope] = useState<"bound" | "history">("bound");
  const [nodeSelections, setNodeSelections] = useState<Record<string, string[]>>({});
  const [carbonSelections, setCarbonSelections] = useState<Record<string, number[]>>({});
  const [fieldSelections, setFieldSelections] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState(false);
  const [createError, setCreateError] = useState("");

  const { candidatesById, deviceOptions } = useMemo(() => {
    const candidates = device || !category ? [] : devices.filter(item => matchesAdminDeviceCategory(item, category, String(item.topology_role || item.device_type)));
    return {
      candidatesById: new Map(candidates.map(item => [deviceId(item), item])),
      deviceOptions: candidates.map(item => ({ value: deviceId(item), label: exportDeviceLabel(item) })),
    };
  }, [category, device, devices]);
  const selected = device ? [device] : ids.flatMap(id => {
    const item = candidatesById.get(id);
    return item ? [item] : [];
  });
  const kind = device ? String(device.device_type) : category;
  const lora = device ? device.source_family === "lorawan_v2" : category === "lorawan_v2";
  const carbon = kind === "carbon_sink";
  const gateway = kind === "gateway" || kind === "lorawan_v2";
  const combinedStandardZip = kind === "standalone" && format === "zip";
  const multiDevice = selected.length > 1;
  const gatewayTargets = useQueries({ queries: open && gateway && format === "zip" ? selected.map(item => ({
    queryKey: ["admin", "device", deviceId(item), "nodes", "exports", nodeScope],
    queryFn: () => api.admin.deviceNodes(deviceId(item), nodeScope),
  })) : [] });
  const carbonTargets = useQueries({ queries: open && carbon ? selected.map(item => ({
    queryKey: ["admin", "device", deviceId(item), "carbon-overview"],
    queryFn: () => api.admin.carbonOverview(deviceId(item)),
  })) : [] });
  const targetsUnavailable = [...gatewayTargets, ...carbonTargets].some(result => !result.isSuccess);

  const [imageSelection, setImageSelection] = useState<string[] | null>(null);
  const canSelectImages = !carbon && !lora && selected.length > 0 &&
    (format === "media_zip" || (format === "zip" && includeImages));
  const customImages = canSelectImages && imageSelection !== null;
  const imageDevices = selected.flatMap((item, index) => {
    const id = deviceId(item);
    if (!gateway || format !== "zip") return [{ id, owner: id, label: exportDeviceLabel(item) }];
    return (gatewayTargets[index]?.data?.items ?? []).flatMap(node =>
      node.target.kind === "device" && node.target.device_id && (!nodeSelections[id] || nodeSelections[id].includes(node.key))
        ? [{ id: node.target.device_id, owner: id, label: nodeOptionLabel(node) }] : []);
  });
  const streams = useQueries({ queries: open && customImages ? imageDevices.map(({ id }) => ({
    queryKey: ["admin", "device", id, "export-image-streams"],
    queryFn: () => api.admin.deviceDataStreams(id),
  })) : [] });
  const imageOptions = streams.flatMap((query, index) => (query.data?.items ?? [])
    .filter(stream => stream.type === "image" && stream.status === "active")
    .map(stream => ({ owner: imageDevices[index].owner, value: stream.id,
      label: [imageDevices[index].label, stream.name, stream.code].filter(Boolean).join(" · ") })));
  const chosenImages = imageOptions.filter(option => imageSelection?.includes(option.value));
  const imagesInvalid = customImages && (!chosenImages.length || streams.some(query => !query.isSuccess) ||
    (!combinedStandardZip && selected.some(item => !chosenImages.some(option => option.owner === deviceId(item)))));

  function changeCategory(next: ExportCategory) {
    setImageSelection(null);
    setCategory(next);
    setIds([]);
    setCreateError("");
    setNodeScope("bound");
    setNodeSelections({});
    setCarbonSelections({});
    setFieldSelections({});
    setIncludeData(true);
    setIncludeStatus(false);
    setIncludeImages(next !== "lorawan_v2");
    setFormat(next === "gateway_node" ? "telemetry_excel" : next === "camera" ? "media_zip" : "zip");
  }

  async function create() {
    if (!range || !selected.length || targetsUnavailable || imagesInvalid || busy) return;
    setCreateError("");
    setBusy(true);
    try {
      const start = range[0].toISOString();
      const end = range[1].toISOString();
      const requests = (combinedStandardZip ? selected.slice(0, 1) : selected).map((item, index) => {
        const id = deviceId(item);
        const nodes = gatewayTargets[index]?.data?.items ?? [];
        const chosen = nodeSelections[id];
        const carbonNodes = carbonTargets[index]?.data?.nodes.map(node => Number(node.node_id)) ?? [];
        try {
          const payload = operationsExportPayload(item, {
            start, end, format,
            data: includeData, images: includeImages, status: includeStatus,
            nodes: chosen ? nodes.filter(node => chosen.includes(node.key)) : nodes,
            carbonNodes: carbonSelections[id] ?? carbonNodes,
            fields: fieldSelections[id] ?? carbonFields,
            deviceIds: combinedStandardZip ? selected.map(deviceId) : undefined,
          });
          const channelIds = chosenImages.filter(option => combinedStandardZip || option.owner === id).map(option => option.value);
          return { ...payload, request_config: { ...payload.request_config, data_phase: phase,
            ...(customImages ? { image_stream_ids: channelIds } : {}) } };
        } catch (err) {
          const description = formatApiError(err).message;
          throw new Error(multiDevice && !combinedStandardZip ? `${exportDeviceLabel(item)}：${description}` : description);
        }
      });
      const payload = multiDevice && !combinedStandardZip ? {
        resource_type: "device_batch",
        resource_id: deviceId(selected[0]),
        export_type: "admin_device_bundle_zip",
        request_config: { start_time: start, end_time: end, data_phase: phase, parts: requests },
      } : requests[0];
      await api.admin.createExport(payload);
      onCreated();
      void message.success("导出任务已创建");
      if (!device) setIds([]);
      onClose();
    } catch (err) {
      setCreateError(formatApiError(err).message);
    } finally {
      setBusy(false);
    }
  }

  return <Modal title="新建后台导出" open={open} width={720} onCancel={() => {
    if (!busy) { setCreateError(""); onClose(); }
  }} onOk={() => void create()} confirmLoading={busy} okText="创建任务"
    okButtonProps={{ disabled: !selected.length || !range || targetsUnavailable || imagesInvalid }} destroyOnHidden styles={{ body: { maxHeight: "70vh", overflowY: "auto" } }}>
    <Form layout="vertical" disabled={busy}>
      <Alert type="info" title="后台任务仅管理员可见" style={{ marginBottom: 16 }} />
      {createError && <Alert type="error" title="导出任务创建失败" description={createError} style={{ marginBottom: 16 }} />}
      {device ? <Form.Item label="设备">{exportDeviceLabel(device)}</Form.Item> : <>
        {devicesError && <Alert type="error" title="设备列表加载失败" description={formatApiError(devicesError).message} action={<Button size="small" onClick={reloadDevices}>重试</Button>} style={{ marginBottom: 16 }} />}
        <Flex align="start" gap={12} wrap>
          <Form.Item label="设备分类" required style={{ width: 160 }}>
            <Select value={category} onChange={changeCategory} placeholder="请选择分类" options={exportCategories.map(({ key, label }) => ({ value: key, label }))} />
          </Form.Item>
          <Form.Item label={selected.length ? `设备（已选 ${selected.length} 台）` : "设备"} required style={{ flex: 1, minWidth: 230 }}>
            <Select mode="multiple" allowClear maxTagCount="responsive" loading={devicesLoading} disabled={!category || devicesLoading}
              showSearch={{ optionFilterProp: "label" }} value={ids} onChange={value => { setIds(value); setCreateError(""); }}
              placeholder={category ? "搜索设备名称或资产编号，可多选" : "请先选择设备分类"} notFoundContent="没有匹配的设备"
              options={deviceOptions} />
          </Form.Item>
        </Flex>
      </>}
      <Form.Item label="时间范围（北京时间）" required><AdminTimeRange value={range} onChange={setRange} style={{ width: "100%" }} presets={[{ label: "最近 6 小时", value: [dayjs().subtract(6, "hour"), dayjs()] }, { label: "最近 3 天", value: [dayjs().subtract(3, "day"), dayjs()] }, { label: "最近 7 天", value: recentRange() }]} /></Form.Item>
      <Form.Item label="数据阶段"><Select value={phase} onChange={setPhase} options={[{ value: "all", label: "全部数据" }, { value: "formal", label: "正式观测数据" }, { value: "testing", label: "调试数据" }]} /></Form.Item>
      {kind && !carbon && <Form.Item label="文件类型"><Radio.Group value={format} onChange={event => setFormat(event.target.value)} options={[
        ...(kind === "standalone" || gateway ? [{ value: "zip", label: lora ? "设备数据 / 运行状态 ZIP" : "设备数据 / 图片 ZIP" }] : []),
        { value: "telemetry_excel", label: "采集指标 Excel" }, { value: "telemetry_csv", label: "采集指标 CSV" },
        ...(!lora ? [{ value: "media_zip", label: "图片 ZIP" }] : []),
      ]} /></Form.Item>}
      {lora && format === "zip" && <Form.Item label="节点范围"><Select value={nodeScope} onChange={scope => { setNodeScope(scope); setNodeSelections({}); }} options={[{ value: "bound", label: "当前节点" }, { value: "history", label: "历史数据" }]} /></Form.Item>}
      {selected.map((item, index) => {
        const id = deviceId(item);
        const target = gatewayTargets[index] ?? carbonTargets[index];
        if (!target) return null;
        const label = selected.length > 1 ? `${exportDeviceLabel(item)} · 节点` : "节点";
        if (target.error) return <Form.Item key={id} label={label}><Alert type="error" title="节点加载失败" description={formatApiError(target.error).message} action={<Button size="small" onClick={() => void target.refetch()}>重试</Button>} /></Form.Item>;
        if (gateway) {
          const options = (gatewayTargets[index]?.data?.items ?? []).map(node => ({ value: node.key, label: nodeOptionLabel(node) }));
          return <Form.Item key={id} label={<Space>{label}<Button type="link" size="small" disabled={!options.length} onClick={() => setNodeSelections(previous => ({ ...previous, [id]: options.map(option => option.value) }))}>全选</Button></Space>} required={includeData || !includeStatus}>
            <Select mode="multiple" allowClear maxTagCount="responsive" showSearch={{ optionFilterProp: "label" }} loading={target.isFetching} disabled={target.isPending}
              placeholder="选择导出节点" notFoundContent="当前范围内没有节点" options={options} value={nodeSelections[id] ?? options.map(option => option.value)}
              onChange={value => setNodeSelections(previous => ({ ...previous, [id]: value }))} />
          </Form.Item>;
        }
        const options = (carbonTargets[index]?.data?.nodes ?? []).map(node => ({ value: Number(node.node_id), label: node.name || `Node ${node.node_id}` }));
        return <div key={id}>
          <Form.Item label={label} required>
            <Select mode="multiple" allowClear maxTagCount="responsive" showSearch={{ optionFilterProp: "label" }} loading={target.isFetching} disabled={target.isPending}
              placeholder="选择导出节点" notFoundContent="该设备没有节点" options={options} value={carbonSelections[id] ?? options.map(option => option.value)}
              onChange={value => setCarbonSelections(previous => ({ ...previous, [id]: value }))} />
          </Form.Item>
          <Form.Item label="地块" required><Checkbox.Group value={fieldSelections[id] ?? carbonFields}
            onChange={value => setFieldSelections(previous => ({ ...previous, [id]: value }))} options={carbonFields} /></Form.Item>
        </div>;
      })}
      {kind && (format === "zip" || carbon) && <Form.Item label="打包内容" required><Space wrap>
        <Checkbox checked={includeData} onChange={event => setIncludeData(event.target.checked)}>{carbon ? "通量数据" : "设备数据"}</Checkbox>
        {!lora && <Checkbox checked={includeImages} onChange={event => setIncludeImages(event.target.checked)}>{carbon ? "原始采样" : "采集图片"}</Checkbox>}
        {lora && <Checkbox checked={includeStatus} onChange={event => setIncludeStatus(event.target.checked)}>运行状态</Checkbox>}
      </Space></Form.Item>}
      {canSelectImages && <Form.Item label="图片类型">
        <Space direction="vertical" style={{ width: "100%" }}>
          <Radio.Group value={customImages ? "custom" : "all"} onChange={e => setImageSelection(e.target.value === "all" ? null : [])}
            options={[{ label: "全部图片", value: "all" }, { label: "指定通道", value: "custom" }]} />
          {customImages && <Select mode="multiple" allowClear maxTagCount="responsive" style={{ width: "100%" }}
            placeholder="选择图片通道" showSearch={{ optionFilterProp: "label" }} loading={streams.some(query => query.isPending)}
            options={imageOptions} value={chosenImages.map(option => option.value)} onChange={setImageSelection} />}
          {customImages && streams.some(query => query.isError) ? <Alert type="error" title="图片通道加载失败"
            action={<Button size="small" onClick={() => streams.filter(query => query.isError).forEach(query => void query.refetch())}>重试</Button>} />
            : imagesInvalid && !targetsUnavailable && !streams.some(query => query.isPending) && <Typography.Text type="warning">{combinedStandardZip ? "请至少选择一个图片通道" : "请为每台设备或网关至少选择一个图片通道"}</Typography.Text>}
        </Space>
      </Form.Item>}
      {multiDevice && <Typography.Text type="secondary">
        {format === "telemetry_excel" || format === "telemetry_csv"
          ? `每台设备生成一份 ${format === "telemetry_excel" ? "Excel" : "CSV"} 文件，统一打包为一份 ZIP。`
          : `将 ${selected.length} 台设备的所选内容打包为一份 ZIP。`}
      </Typography.Text>}
    </Form>
  </Modal>;
}
