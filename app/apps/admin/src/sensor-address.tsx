import { useState } from "react";
import { Alert, App, Button, Input, InputNumber, Modal, Select, Space, Table } from "@thcpn/admin-ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, formatApiError, type SensorTemplateCandidate } from "@thcpn/api";

export type CRCOrder = "low_high" | "high_low";
type RegisterRead = { address: number; function: number; register: number; count: number; crc_order: CRCOrder };

export function templateCRCOrder(variants: unknown): CRCOrder {
  const thcpn = (variants as { thcpn?: { modbus_read?: { crc_order?: unknown } } } | undefined)?.thcpn;
  return thcpn?.modbus_read?.crc_order === "high_low" ? "high_low" : "low_high";
}

function makeRead(read: RegisterRead) {
  const { address, function: fn, register, count } = read;
  if (![address, fn, register, count].every(Number.isInteger) || address < 1 || address > 247 ||
    ![3, 4].includes(fn) || register < 0 || count < 1 || count > 125 || register + count > 65536) return "";
  const bytes = [address, fn, register >> 8, register & 255, count >> 8, count & 255];
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; ++i) crc = (crc >>> 1) ^ (crc & 1 ? 0xa001 : 0);
  }
  const tail = read.crc_order === "high_low" ? [crc >> 8, crc & 255] : [crc & 255, crc >> 8];
  return [...bytes, ...tail].map(b => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

export function parseRead(value: unknown, preferred: CRCOrder = "low_high"): RegisterRead | undefined {
  const raw = String(value ?? "").replace(/\s/g, "").toUpperCase();
  if (!/^[0-9A-F]{16}$/.test(raw)) return;
  const read = { address: parseInt(raw.slice(0,2),16), function: parseInt(raw.slice(2,4),16),
    register: parseInt(raw.slice(4,8),16), count: parseInt(raw.slice(8,12),16) };
  // An explicit preference disambiguates a checksum whose two bytes are identical.
  const first = { ...read, crc_order: preferred };
  if (makeRead(first) === raw) return first;
  const second: RegisterRead = { ...read, crc_order: preferred === "low_high" ? "high_low" : "low_high" };
  if (makeRead(second) === raw) return second;
}

export function CommandEditor({ value, onChange, modbus = true, crcOrder, onOrderChange }: {
  value?: string; onChange?: (v: string) => void; modbus?: boolean;
  crcOrder?: CRCOrder; onOrderChange?: (order: CRCOrder) => void;
}) {
  const [localOrder, setLocalOrder] = useState<CRCOrder>(crcOrder ?? "low_high");
  const preferred = onOrderChange ? crcOrder ?? localOrder : localOrder;
  const read = modbus && parseRead(value, preferred);
  const rememberOrder = onOrderChange ?? setLocalOrder;
  const update = (patch: Partial<RegisterRead>) => {
    if (!read) return;
    const next = { ...read, ...patch };
    const command = makeRead(next);
    if (command) {
      rememberOrder(next.crc_order);
      onChange?.(command);
    }
  };
  const orderSelect = <label>CRC16 字节顺序 <Select<CRCOrder> aria-label="CRC16 字节顺序"
    style={{ width: 155 }} value={read ? read.crc_order : preferred}
    options={[{value: "low_high", label: "低字节在前（默认）"}, {value: "high_low", label: "高字节在前"}]}
    onChange={order => read ? update({ crc_order: order }) : rememberOrder(order)} /></label>;
  return <Space orientation="vertical" style={{ width: "100%" }}>
    {read && <Space wrap>
      <label>通信地址 <InputNumber style={{ width: 76 }} precision={0} min={1} max={247} value={read.address} onChange={n => n != null && update({address: n})} /></label>
      <label>功能码 <Select value={read.function} options={[{value: 3, label: "03"}, {value: 4, label: "04"}]} onChange={fn => update({ function: fn })} /></label>
      <label>起始寄存器 <InputNumber min={0} precision={0} max={65536-read.count} value={read.register} onChange={n => n != null && update({register: n})} /></label>
      <label>读取数量 <InputNumber min={1} precision={0} max={Math.min(125,65536-read.register)} value={read.count} onChange={n => n != null && update({count: n})} /></label>
      {orderSelect}
    </Space>}
    <Input className="code-input" aria-label="原始请求命令" value={value ?? ""} onChange={e => onChange?.(e.target.value)} />
    {modbus && !value && <Space wrap>
      {orderSelect}
      <Button size="small" onClick={() => onChange?.(makeRead({ address: 1, function: 3, register: 0, count: 1, crc_order: preferred }))}>生成 Modbus 读寄存器命令</Button>
    </Space>}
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
