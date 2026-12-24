import { useState } from "react";
import { Alert, App, Button, Input, InputNumber, Modal, Popconfirm, Segmented, Select, Space, Table } from "@thcpn/admin-ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, formatApiError, type SensorTemplateCandidate } from "@thcpn/api";
import { inspectRead, makeRead, type CRCOrder, type RegisterRead } from "./modbus-command";

type EditorMode = "fields" | "raw";

export function CommandEditor({ value, onChange, modbus = true, crcOrder, onOrderChange }: {
  value?: string; onChange?: (v: string) => void; modbus?: boolean;
  crcOrder?: CRCOrder; onOrderChange?: (order: CRCOrder) => void;
}) {
  const [localOrder, setLocalOrder] = useState<CRCOrder>(crcOrder ?? "low_high");
  const [view, setView] = useState<EditorMode>();
  const preferred = onOrderChange ? crcOrder ?? localOrder : localOrder;
  const rememberOrder = onOrderChange ?? setLocalOrder;
  const result = inspectRead(value, preferred);
  const read = "read" in result ? result.read : undefined;
  const mode = view ?? (read || !value ? "fields" : "raw");
  const rawInput = <Input className="code-input" aria-label="原始请求命令" value={value ?? ""}
    onChange={e => {
      const raw = e.target.value;
      setView("raw");
      const parsed = inspectRead(raw, preferred);
      if ("crc" in parsed && parsed.crc === "valid") rememberOrder(parsed.read.crc_order);
      onChange?.(raw);
    }} />;

  // A legacy entry may lack port and driver metadata. A recognizable command is sufficient.
  if (!modbus && !read && view !== "fields") return rawInput;
  const update = (patch: Partial<RegisterRead>) => {
    const next = { ...(read ?? { address: 1, function: 3, register: 0, count: 1, crc_order: preferred }), ...patch };
    const command = makeRead(next);
    if (command) {
      rememberOrder(next.crc_order);
      onChange?.(command);
    }
  };
  const orderSelect = <label>CRC16 字节顺序 <Select<CRCOrder> aria-label="CRC16 字节顺序"
    style={{ width: 155 }} value={read?.crc_order ?? preferred}
    options={[{value: "low_high", label: "低字节在前（默认）"}, {value: "high_low", label: "高字节在前"}]}
    onChange={order => read ? update({ crc_order: order }) : rememberOrder(order)} /></label>;
  return <Space orientation="vertical" style={{ width: "100%" }}>
    <Segmented<EditorMode> value={mode} onChange={setView}
      options={[{ label: "分项设置", value: "fields" }, { label: "原始命令", value: "raw" }]} />
    {mode === "raw" ? rawInput : <>
      {read ? <Space wrap>
        <label>通信地址 <InputNumber style={{ width: 76 }} precision={0} min={0} max={255} value={read.address} onChange={n => n != null && update({address: n})} /></label>
        <label>功能码 <Select value={read.function} options={[{value: 3, label: "03"}, {value: 4, label: "04"}]} onChange={fn => update({ function: fn })} /></label>
        <label>起始寄存器 <InputNumber min={0} precision={0} max={65536-read.count} value={read.register} onChange={n => n != null && update({register: n})} /></label>
        <label>读取数量 <InputNumber min={1} precision={0} max={Math.min(125,65536-read.register)} value={read.count} onChange={n => n != null && update({count: n})} /></label>
        {orderSelect}
      </Space> : <Space wrap>
        {orderSelect}
        {value ? <Popconfirm title="用新的读寄存器命令替换当前命令？" okText="替换" cancelText="取消" onConfirm={() => update({})}>
          <Button size="small">重新生成读寄存器命令</Button>
        </Popconfirm> : <Button size="small" onClick={() => update({})}>生成 Modbus 读寄存器命令</Button>}
      </Space>}
      {value && <Input className="code-input" aria-label="当前请求命令" value={value} readOnly />}
    </>}
    {"reason" in result ? result.reason && <Alert showIcon type="info" title={result.reason} /> :
      result.crc !== "valid" && <Alert showIcon type="warning"
        title={result.crc === "missing" ? "CRC16 校验码不完整" : "CRC16 校验不匹配"}
        action={<Button size="small" onClick={() => update({})}>重新计算 CRC16</Button>} />}
  </Space>;
}

export function MergeTemplates() {
  const [open, setOpen] = useState(false);
  const [keep, setKeep] = useState<Record<number, number>>({});
  const client = useQueryClient();
  const { modal, message } = App.useApp();
  const query = useQuery({ queryKey: ["admin", "sensor-templates", "duplicates"], queryFn: api.admin.duplicateSensorTemplates, enabled: open });
  const merge = useMutation({
    mutationFn: ({id, group}: {id: number; group: SensorTemplateCandidate[]}) => api.admin.mergeSensorTemplates(id, group),
    onSuccess: () => {
      void client.invalidateQueries({ predicate: q => q.queryKey.some(k => typeof k === "string" && k.includes("sensor-templates")) });
      setKeep({});
      message.success("已合并模板");
    },
    onError: error => { message.error(formatApiError(error).message); void query.refetch(); },
  });
  return <>
    <Button onClick={() => { setKeep({}); setOpen(true); }}>检查重复模板</Button>
    <Modal open={open} title="合并 Modbus 模板" footer={null} width={760} onCancel={() => setOpen(false)}>
      <Alert type="info" message="选择每组中要保留的模板。其余仅停用，可重新启用。已有设备配置保持不变。" />
      {query.isFetching ? <p>正在比对协议与指标…</p> : query.error ? <Alert type="error" message={formatApiError(query.error).message} /> :
        query.data?.groups.length ? query.data.groups.map(group => {
          const first = group[0];
          const id = keep[first.id];
          return <div key={first.id} style={{ marginTop: 20 }}>
            <Table<SensorTemplateCandidate> size="small" rowKey="id" dataSource={group} pagination={false} scroll={{ x: 620, y: 260 }}
              rowSelection={{ type: "radio", selectedRowKeys: id ? [id] : [], onChange: keys => setKeep({ ...keep, [first.id]: Number(keys[0]) }) }}
              columns={[{ title: "模板", render: (_, x) => x.sensor_type + " #" + x.id }, { title: "说明", dataIndex: "description" },
                { title: "地址", dataIndex: "address", width: 70 }, { title: "请求命令", dataIndex: "command" }]} />
            <Button style={{ marginTop: 8 }} disabled={!id || merge.isPending} onClick={() => modal.confirm({
              title: "保留模板 #" + id + "，停用同组其余 " + (group.length-1) + " 个模板？",
              okText: "确认合并", onOk: () => merge.mutateAsync({ id, group }),
            })}>保留选中模板并合并</Button>
          </div>;
        }) : <p>未找到可安全合并的模板。</p>}
    </Modal>
  </>;
}
