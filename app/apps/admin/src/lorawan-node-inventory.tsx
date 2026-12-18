import { AdminDeviceDeletion } from "./admin-device-deletion";
import { ProductModelPicker } from "./product-model-picker";
import { confirmManualSync } from "./manual-sync-confirm";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, App, Button, Card, Checkbox, Descriptions, Drawer, Form, Input, InputNumber, Modal, Progress, Select, Space, Table, Tag, Typography, Upload } from "antd";
import { api, formatApiError, formatApiErrorText, type JsonRecord } from "@thcpn/api";
import type { NodeInventoryView } from "./admin-device-list-state";
import { useInventoryColumns } from "./device-column-settings";
interface Node extends JsonRecord {
  id: number;
  physical_node_id?: string;
  sn: string;
  asset_no?: string;
  gateway_sn: string | null;
  node_index: number | null;
  product_model_id?: string | null;
  product_name?: string;
  product_series_id?: string | null;
  product_series_name?: string;
}
interface ImportRow { line: number; sn: string; node_index: number; error?: string; status?: string; message?: string; }
type Operation = { action: "register" | "bind" | "replace"; node?: Node };
const statusLabel: Record<string, string> = { pending: "等待", running: "正在新建并安装", completed: "已新建并安装", partial: "部分完成，请核对", failed: "失败", unknown: "结果未确认" };

export function LoRaWANNodeInventory({ initialView, onViewChange }: {
  initialView?: NodeInventoryView;
  onViewChange?: (view: NodeInventoryView) => void;
}) {
  const [params, setParams] = useSearchParams();
  const client = useQueryClient();
  const { message, modal } = App.useApp();
  const [form] = Form.useForm();
  const sources = useQuery({ queryKey: ["admin", "sources", "node-inventory"], queryFn: api.admin.sources });
  const productCatalog = useQuery({ queryKey: ["admin", "product-catalog"], queryFn: api.admin.productCatalog });
  const availableSources = (sources.data?.items ?? []).filter(s => s.source_family === "lorawan_v2" && s.status === "active");
  const incoming = params.get("gateway") ?? "";
  const sourceParam = params.get("source") ?? "";
  const context = useQuery({ queryKey: ["admin", incoming, "node-inventory-context"], queryFn: () => api.admin.deviceLoRaWANV2Context(incoming), enabled: !!incoming && !sourceParam });
  const sourceId = sourceParam || String(context.data?.data_source_id ?? (!incoming ? availableSources[0]?.id ?? "" : ""));
  const restoredView = initialView?.sourceParam === sourceParam && initialView.gatewayParam === incoming ? initialView : undefined;
  const [bound, setBound] = useState(restoredView?.bound ?? "all");
  const [search, setSearch] = useState(restoredView?.search ?? "");
  const [sn, setSN] = useState(restoredView?.sn ?? "");
  const [page, setPage] = useState(restoredView?.page ?? 1);
  const [gatewayId, setGatewayId] = useState(restoredView?.gatewayId ?? incoming);
  useLayoutEffect(() => {
    onViewChange?.({ sourceParam, gatewayParam: incoming, bound, search, sn, page, gatewayId });
  }, [onViewChange, sourceParam, incoming, bound, search, sn, page, gatewayId]);
  const gateways = useQuery({ queryKey: ["admin", sourceId, "node-gateways"], queryFn: () => api.admin.physicalNodeGateways(sourceId), enabled: !!sourceId });
  const gateway = gateways.data?.items.find(g => g.id === gatewayId);
  const query = useQuery({
    queryKey: ["admin", sourceId, "node-inventory", bound, sn, page, gatewayId],
    queryFn: () => api.admin.sourcePhysicalNodes(sourceId, { page, page_size: 20, ...(bound === "all" ? {} : { bound: bound === "bound" }), ...(sn ? { sn } : {}), ...(gateway ? { gateway_sn: gateway.sn } : {}) }),
    enabled: !!sourceId && gateways.isSuccess,
  });
  const pendingDeletions = useQuery({ queryKey: ["admin", sourceId, "node-deletions"], queryFn: () => api.admin.pendingPhysicalNodeDeletions(sourceId), enabled: !!sourceId });
  const [operation, setOperation] = useState<Operation | null>(null);
  const [detail, setDetail] = useState<Node | null>(null);
  const [detailModelId, setDetailModelId] = useState<string | undefined>();
  const [savingProduct, setSavingProduct] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "warning" | "error"; text: string } | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [fileName, setFileName] = useState("");
  const [previewing, setPreviewing] = useState(false);
  const [importing, setImporting] = useState(false);
  const stop = useRef(false);
  const [syncMessage, setSyncMessage] = useState("");
  const [skipFirstRow, setSkipFirstRow] = useState(false);
  const [csvText, setCSVText] = useState("");
  const locked = busy || importing;

  useEffect(() => {
    setDetailModelId(detail?.product_model_id ?? undefined);
  }, [detail]);

  const refresh = () => client.invalidateQueries({ predicate: q => q.queryKey[0] === "admin" });
  const chooseSource = (id: string) => { setParams(previous => { const next = new URLSearchParams(previous); next.set("source", id); next.delete("gateway"); return next; }, { replace: true }); setGatewayId(""); setPage(1); setSN(""); setSearch(""); setRows([]); setFeedback(null); };
  const open = (op: Operation) => { form.resetFields(); form.setFieldsValue({ sn: op.action === "bind" ? op.node?.sn : undefined, gateway_device_id: gatewayId || undefined, node_index: op.node?.node_index, product_model_id: undefined }); setFeedback(null); setOperation(op); };
  const execute = async (input: JsonRecord, register: boolean, targetGateway?: string) => {
    if (input.action === "reconcile" && !await confirmManualSync({ scope: "重新读取所选网关的节点配置与指标，并更新平台目录。" })) return;
    setBusy(true);
    try {
      const result = register ? await api.admin.registerPhysicalNode(sourceId, input) : await api.admin.changePhysicalNode(targetGateway!, input);
      setFeedback({ type: result.status === "completed" ? "success" : "warning", text: String(result.message) });
      setOperation(null);
      setDetail(null);
      await refresh();
      if (register && !result.bound) { setGatewayId(""); setBound("unbound"); setSN(String(input.sn)); setSearch(String(input.sn)); setPage(1); }
      if (result.status === "completed" && (result.bound || input.action === "bind" || input.action === "replace")) { setGatewayId(targetGateway ?? ""); setBound("all"); setSN(String(input.sn)); setSearch(String(input.sn)); setPage(1); }
      if (result.status === "completed" && input.action === "unbind") { setGatewayId(""); setBound("unbound"); setSN(String(input.sn)); setSearch(String(input.sn)); setPage(1); }
    } catch (error) {
      setFeedback({ type: "error", text: formatApiError(error).message + "；请刷新节点列表核对结果后再操作。" });
    } finally {
      setBusy(false);
    }
  };
  const submit = async () => {
    const values = await form.validateFields();
    if (!operation) return;
    const selected = gateways.data?.items.find(g => g.id === values.gateway_device_id);
    modal.confirm({
      title: operation.action === "register" ? "确认新建节点" : operation.action === "replace" ? "确认更换节点" : "确认安装节点",
      content: operation.action === "register"
        ? `新建 SN ${values.sn}${selected ? `，安装到 ${selected.name} 的序号 ${values.node_index}` : "，暂不安装"}。已有 SN 不复用。`
        : operation.action === "replace"
          ? `原 SN：${operation.node?.sn} → 新 SN：${values.sn}；沿用序号 ${operation.node?.node_index}，保留原名称、坐标、配置及该序号的历史数据。`
          : `将 ${values.sn} 安装到 ${selected?.name ?? operation.node?.gateway_sn} 的序号 ${operation.node?.node_index ?? values.node_index}。只更新关系，不发送硬件指令。`,
      onOk: () => {
        if (operation.action === "register") {
          return execute({
            sn: values.sn,
            ...(selected ? { gateway_device_id: selected.id, node_index: values.node_index } : {}),
            ...(values.product_model_id ? { product_model_id: values.product_model_id } : {}),
          }, true, selected?.id);
        }
        const g = operation.action === "replace" ? gateways.data?.items.find(g => g.sn === operation.node?.gateway_sn) : selected;
        return execute({ action: operation.action, sn: values.sn, node_index: operation.action === "replace" ? operation.node?.node_index : values.node_index }, false, g?.id);
      },
    });
  };
  const saveDetailProduct = async () => {
    if (!detail || !sourceId) return;
    setSavingProduct(true);
    try {
      const updated = await api.admin.updatePhysicalNodeProduct(sourceId, detail.physical_node_id ?? detail.id, detailModelId ?? null);
      setDetail(prev => prev ? {
        ...prev,
        product_model_id: updated.product_model_id ?? null,
        product_name: updated.product_name ?? "",
        product_series_id: updated.product_series_id ?? null,
        product_series_name: updated.product_series_name ?? "",
      } : null);
      void message.success("节点产品型号已保存");
      await refresh();
    } catch (error) {
      void message.error(formatApiErrorText(error));
    } finally {
      setSavingProduct(false);
    }
  };
  const unbind = (node: Node) => { const g = gateways.data?.items.find(g => g.sn === node.gateway_sn); if (!g) return; modal.confirm({ title: "确认解绑节点", content: `将 ${node.sn} 从 ${node.gateway_sn} 的序号 ${node.node_index} 解绑。该序号的名称、坐标、配置与历史保留，后续配置不再下发，该节点在所有网关的自动绑定将暂停。`, okText: "确认解绑", okButtonProps: { danger: true }, onOk: () => execute({ action: "unbind", sn: node.sn, node_index: node.node_index }, false, g.id) }); };
  const previewCSV = async (text: string, skip: boolean) => { setPreviewing(true); setRows([]); setFeedback(null); try { const result = await api.admin.previewPhysicalNodeCSV(text, skip); setRows(result.items.map(row => ({ ...row, status: "pending" }))); } catch (error) { setFeedback({ type: "error", text: formatApiError(error).message }); } finally { setPreviewing(false); } };
  const readCSV = async (file: File) => { if (file.size > 256 * 1024) { setFeedback({ type: "error", text: "CSV 请限制在 256 KB 内" }); return false; } setPreviewing(true); setRows([]); setFeedback(null); setSyncMessage(""); try { const text = await file.text(); setCSVText(text); const result = await api.admin.previewPhysicalNodeCSV(text, skipFirstRow); setRows(result.items.map(row => ({ ...row, status: "pending" }))); setFileName(file.name); } catch (error) { setFeedback({ type: "error", text: formatApiError(error).message }); } finally { setPreviewing(false); } return false; };
  const importRows = async () => {
    if (!gateway || rows.some(r => r.error) || rows.some(r => r.status !== "pending")) return;
    const target = gateway; const source = sourceId; stop.current = false; setImporting(true); setSyncMessage(""); let anyBound = false;
    try {
      for (let index = 0; index < rows.length; index++) {
        if (stop.current) break;
        const row = rows[index];
        setRows(previous => previous.map((r, i) => i === index ? { ...r, status: "running" } : r));
        try {
          const result = await api.admin.registerPhysicalNode(source, { sn: row.sn, node_index: row.node_index, gateway_device_id: target.id });
          anyBound = anyBound || Boolean(result.bound);
          setRows(previous => previous.map((r, i) => i === index ? { ...r, status: String(result.status), message: String(result.message) } : r));
          if (result.status === "unknown") { stop.current = true; break; }
        } catch (error) {
          setRows(previous => previous.map((r, i) => i === index ? { ...r, status: "failed", message: formatApiError(error).message } : r));
        }
      }
      if (stop.current) setSyncMessage("已停止后续行，已提交的操作不会撤回。");
    } finally {
      setImporting(false);
      if (anyBound) { setBound("all"); setSN(""); setSearch(""); setPage(1); }
      await refresh();
    }
  };
  const template = () => { const url = URL.createObjectURL(new Blob(["\ufeffsn,node_index\nNODE-SN-001,1\nNODE-SN-002,2\n"], { type: "text/csv;charset=utf-8" })); const a = document.createElement("a"); a.href = url; a.download = "lorawan-v2-nodes.csv"; a.click(); URL.revokeObjectURL(url); };
  const data = (query.data?.data ?? []) as Node[];
  const pagination = (query.data?.pagination ?? {}) as JsonRecord;
  const operationGateway = Form.useWatch("gateway_device_id", form);
  const columns = useInventoryColumns<Node>("node_v2", [
    { key:"asset_no", title:"资产编号", width:156, dataIndex:"asset_no", render: asset => asset || "—" },
    { key:"product_name", title:"产品型号", width:162, dataIndex:"product_name", render: name => name || "未设置" },
    { key:"bound", title:"安装状态", width:106, render: (_, n) => <Tag color={n.gateway_sn ? "blue" : "default"}>{n.gateway_sn ? "已安装" : "未安装"}</Tag> },
    { key:"gateway_sn", title:"当前网关 SN", width:220, dataIndex:"gateway_sn", render: sn => sn || "—" },
    { key:"node_index", title:"序号", width:72, dataIndex:"node_index", render: index => index ?? "—" },
    { key:"product_series_name", title:"产品系列", width:184, optional:true, dataIndex:"product_series_name", render: name => name || "—" },
    { key:"gateway_name", title:"网关名称", width:196, optional:true, render: (_, n) => gateways.data?.items.find(g => g.sn === n.gateway_sn)?.name || "—" },
    { key:"collection_id", title:"采集服务 ID", width:140, optional:true, dataIndex:"id", render: id => id ?? "—" },
  ]);
  const processed = rows.filter(r => r.status !== "pending" && r.status !== "running").length;

  return <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
    <Space wrap style={{ justifyContent: "space-between", width: "100%" }}>
      <Space className="admin-query-toolbar" wrap>
        <Select aria-label="节点数据源" placeholder="选择 LoRaWAN V2 数据源" style={{ width: 240 }} loading={sources.isFetching} value={sourceId || undefined} disabled={locked} options={availableSources.map(s => ({ value: String(s.id), label: String(s.name) }))} onChange={chooseSource} />
        <Select aria-label="节点网关筛选" placeholder="全部网关／未安装节点" allowClear style={{ width: 280 }} showSearch optionFilterProp="label" value={gateway?.id} loading={gateways.isFetching} disabled={locked} options={gateways.data?.items.map(g => ({ value: g.id, label: `${g.name} · ${g.sn}` }))} onChange={id => { setGatewayId(id ?? ""); setPage(1); }} />
      </Space>
      <Space wrap>
        <Button disabled={locked || !sourceId} onClick={() => { setRows([]); setFileName(""); setCSVText(""); setSkipFirstRow(false); setFeedback(null); setImportOpen(true); }}>CSV 新建并安装</Button>
        <Button type="primary" disabled={locked || !sourceId} onClick={() => open({ action: "register" })}>新建节点</Button>
      </Space>
    </Space>
    {(sources.error || gateways.error || context.error) && <Alert type="error" title={formatApiError(sources.error || gateways.error || context.error).message} />}
    {!sources.isLoading && !availableSources.length && <Alert type="warning" title="暂无启用的 LoRaWAN V2 数据源，请先配置数据源。" />}
    {gateways.isSuccess && !gateways.data.items.length && <Alert type="info" title="此数据源暂无已纳管网关" description="仍可独立新建节点。CSV 安装请先在网关v2中创建或同步网关。" />}
    {feedback && <Alert type={feedback.type} title={feedback.text} closable onClose={() => setFeedback(null)} />}
    <Space wrap style={{ justifyContent: "space-between", width: "100%" }}>
      <Space className="admin-query-toolbar" wrap>
        <Input.Search aria-label="节点SN精确搜索" placeholder="输入完整节点 SN" value={search} onChange={e => setSearch(e.target.value)} onSearch={value => { setSN(value.trim()); setPage(1); }} allowClear onClear={() => { setSN(""); setSearch(""); setPage(1); }} style={{ width: 320 }} />
        <Select aria-label="节点安装状态" value={bound} onChange={value => { setBound(value); setPage(1); }} options={[{ value: "all", label: "全部安装状态" }, { value: "bound", label: "已安装" }, { value: "unbound", label: "未安装" }]} style={{ width: 160 }} />
      </Space>
      <Space wrap>
        {gateway && <Button disabled={locked} onClick={() => void execute({ action: "reconcile" }, false, gateway.id)}>同步本网关指标</Button>}
        {columns.settings}
        <Button loading={query.isFetching} disabled={locked || !sourceId} onClick={() => void refresh()}>刷新</Button>
      </Space>
    </Space>
    {query.error && <Alert type="error" title="节点列表读取失败" description={formatApiError(query.error).message} />}
    <Table<Node>
      rowKey="sn"
      loading={query.isFetching || sources.isLoading}
      dataSource={data}
      size={columns.size}
      scroll={{ x: columns.width + 465 }}
      locale={{ emptyText: "暂无匹配的节点设备，可新建节点或导入 CSV。" }}
      pagination={{ current: page, pageSize: 20, total: Number(pagination.total_count ?? data.length), showSizeChanger: false, onChange: setPage }}
      columns={[
        { key: "sn", title: "节点 SN", dataIndex: "sn", width: 220, fixed: "left", render: sn => <Typography.Text copyable>{sn}</Typography.Text> },
        ...columns.visible,
        {
          title: "操作", key: "actions", width: 245, fixed: "right",
          render: (_, n) => {
            const managed = gateways.data?.items.some(g => g.sn === n.gateway_sn);
            return <Space wrap>
              <Button size="small" onClick={() => setDetail(n)}>设备资料</Button>
              {!n.gateway_sn && <Button size="small" disabled={locked} onClick={() => open({ action: "bind", node: n })}>安装</Button>}
              {n.gateway_sn && managed && <>
                <Button size="small" disabled={locked} onClick={() => open({ action: "replace", node: n })}>更换</Button>
                <Button danger size="small" disabled={locked} onClick={() => unbind(n)}>解绑</Button>
              </>}
            </Space>;
          },
        },
      ]}
    />
    <Modal title={operation?.action === "register" ? "新建节点设备" : operation?.action === "replace" ? "更换节点" : "安装节点"} open={!!operation} onCancel={() => { if (!busy) setOperation(null); }} confirmLoading={busy} okText="确认" onOk={() => void submit()} destroyOnHidden>
      {operation?.action === "replace" && <Alert type="warning" title={`更换 ${operation.node?.gateway_sn} 的 ${operation.node?.node_index} 号位置`} description={`原节点 ${operation.node?.sn} 将解绑，配置和历史保留。新 SN 必须已登记且未安装。`} />}
      <Form form={form} layout="vertical" preserve={false}>
        <Form.Item name="sn" label={operation?.action === "replace" ? "新节点 SN" : "节点 SN"} rules={[{ required: true, whitespace: true, max: 64 }]}><Input disabled={operation?.action === "bind"} placeholder="填写真实节点 SN" maxLength={64} /></Form.Item>
        {operation?.action === "register" && <Form.Item name="product_model_id" label="产品型号（选填）"><ProductModelPicker catalog={productCatalog.data} targetKind="node" sourceFamily="lorawan_v2" placeholder="选择 LoRaWAN 节点型号" /></Form.Item>}
        {operation?.action !== "replace" && <><Form.Item name="gateway_device_id" label="安装网关" rules={operation?.action === "bind" ? [{ required: true }] : []}><Select allowClear showSearch optionFilterProp="label" placeholder={operation?.action === "register" ? "暂不安装（只新建）" : "选择安装网关"} options={gateways.data?.items.map(g => ({ value: g.id, label: `${g.name} · ${g.sn}` }))} /></Form.Item>{operationGateway && <Form.Item name="node_index" label="序号" rules={[{ required: true }]}><InputNumber min={1} max={254} precision={0} /></Form.Item>}</>}
      </Form>{feedback?.type === "error" && <Alert type="error" title={feedback.text} />}
    </Modal>
    {pendingDeletions.data?.items.map(node => <AdminDeviceDeletion key={node.id} pending target={{ sourceId, sn: node.sn, nodeId: node.id }} onDeleted={() => void refresh()} />)}
    <Drawer title="节点设备资料" open={!!detail} onClose={() => setDetail(null)} size={520}>
      {detail && <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
        <Descriptions column={1} bordered items={[
          { key: "asset", label: "资产编号", children: detail.asset_no || "—" },
          { key: "sn", label: "节点 SN", children: <Typography.Text copyable>{detail.sn}</Typography.Text> },
          { key: "product", label: "当前型号", children: detail.product_name ? `${detail.product_series_name ? `${detail.product_series_name} / ` : ""}${detail.product_name}` : "未设置" },
          { key: "gateway", label: "当前网关", children: detail.gateway_sn || "未安装" },
          { key: "index", label: "序号", children: detail.node_index ?? "—" },
        ]} />
        <Card size="small" title="产品型号">
          <Space orientation="vertical" style={{ width: "100%" }}>
            <ProductModelPicker
              catalog={productCatalog.data}
              targetKind="node"
              sourceFamily="lorawan_v2"
              value={detailModelId}
              onChange={setDetailModelId}
              placeholder="选择 LoRaWAN 节点型号（可留空）"
            />
            <Button type="primary" size="small" loading={savingProduct} onClick={() => void saveDetailProduct()}>保存型号</Button>
          </Space>
        </Card>
        {gateways.data?.items.filter(g => g.sn === detail.gateway_sn).map(g => <Button key={g.id}><Link to={`/admin/devices/${g.id}?tab=nodes`}>查看所属网关与节点数据</Link></Button>)}
        <AdminDeviceDeletion target={{ sourceId, sn: detail.sn, nodeId: detail.id }} onChanged={() => void refresh()} onDeleted={() => { setDetail(null); void refresh(); }} />
      </Space>}
    </Drawer>
    <Modal title="CSV 批量新建节点并安装" open={importOpen} onCancel={() => { if (!importing) setImportOpen(false); }} footer={null} width={950} maskClosable={!importing} closable={!importing} destroyOnHidden>
      <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
        <Alert type="info" title="第一列 SN，第二列序号" description="使用 UTF-8 CSV，自动识别 sn,node_index 表头；其他表头请勾选“忽略第一行”，无表头时不要勾选。每行执行新建＋安装，不复用已有 SN，不覆盖已有位置；失败不回滚其他已成功行。" />
        <Select aria-label="CSV目标网关" disabled={importing || rows.some(r => r.status !== "pending")} placeholder="选择目标网关" value={gateway?.id} style={{ width: "100%" }} options={gateways.data?.items.map(g => ({ value: g.id, label: `${g.name} · ${g.sn}` }))} onChange={id => { setGatewayId(id); setPage(1); }} />
        <Checkbox checked={skipFirstRow} disabled={importing || previewing || rows.some(r => r.status !== "pending")} onChange={event => { const checked = event.target.checked; setSkipFirstRow(checked); if (csvText) void previewCSV(csvText, checked); }}>忽略第一行</Checkbox>
        <Space wrap><Button onClick={template}>下载 CSV 模板</Button><Upload accept=".csv,text/csv" showUploadList={false} beforeUpload={readCSV} disabled={importing || previewing}><Button loading={previewing} disabled={importing}>选择 CSV 并预览</Button></Upload><Typography.Text type="secondary">{fileName}</Typography.Text></Space>
        {feedback && <Alert type={feedback.type} title={feedback.text} />}
        {rows.length > 0 && <><Progress percent={Math.round(processed / rows.length * 100)} format={() => `${processed} / ${rows.length}`} /><Table<ImportRow> scroll={{ x: 640 }} size="small" rowKey="line" dataSource={rows} pagination={{ pageSize: 8 }} columns={[{ title: "行", dataIndex: "line", width: 55 }, { title: "SN", dataIndex: "sn" }, { title: "序号", dataIndex: "node_index", width: 70 }, { title: "校验／执行结果", render: (_, r) => <Space orientation="vertical" size={0}><Tag color={r.error || r.status === "failed" ? "red" : r.status === "completed" ? "green" : "default"}>{r.error || statusLabel[r.status ?? "pending"]}</Tag>{r.message && <Typography.Text type="secondary">{r.message}</Typography.Text>}</Space> }]} /></>}
        {syncMessage && <Alert title={syncMessage} />}
        <Space wrap><Button type="primary" loading={importing} disabled={!gateway || !rows.length || rows.some(r => r.error || r.status !== "pending") || previewing} onClick={() => modal.confirm({ title: "确认批量新建并安装", content: `将在 ${gateway?.name} 下按 CSV 的序号新建并安装 ${rows.length} 个节点。已有 SN 或已占用位置的行会失败，不执行替换。`, onOk: importRows })}>开始新建并安装</Button>{importing && <Button onClick={() => { stop.current = true; }}>停止后续行</Button>}<Button disabled={importing} onClick={() => setImportOpen(false)}>关闭</Button></Space>
      </Space>
    </Modal>
  </Space>;
}
