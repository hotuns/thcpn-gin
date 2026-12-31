import { useState } from "react";
import { AutoComplete } from "antd";
import { Alert, Button, Checkbox, Input, Modal, Select, Space, Tabs, Tag, Typography } from "@thcpn/admin-ui";
import { addressRule, blankDraft, compact, deviceAddressDraft, functionCode, functionNames, generate, inspectCommand, isWrite, matchingRule,
  type AddressRule, type Checksum, type CRCOrder, type Draft } from "./modbus-command";
import "./command-editor.css";

const functions = Object.entries(functionNames).sort(([a], [b]) => a.localeCompare(b))
  .map(([value, name]) => ({ value, label: value + " · " + name }));
const checks = [
  { value: "low_high", label: "CRC16 · 低字节在前" }, { value: "high_low", label: "CRC16 · 高字节在前" },
  { value: "sum", label: "SUM8 · 累加取低字节" }, { value: "xor", label: "XOR8 · 逐字节异或" },
  { value: "none", label: "不追加校验码" },
];
const modes = [
  { key: "rtu", label: "Modbus RTU" }, { key: "custom", label: "自定义功能码" },
  { key: "hex", label: "十六进制报文" }, { key: "raw", label: "原始命令" },
];
type Mode = Draft["mode"] | "raw";
type Props = { value?: string; onChange?: (v: string) => void; modbus?: boolean;
  rule?: AddressRule; onRuleChange?: (rule?: AddressRule) => void;
  crcOrder?: CRCOrder; onOrderChange?: (order: CRCOrder) => void };

const addressOptions = Array.from("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz", value => ({ value }));
export function SDIAddress({ value, onChange }: Pick<Props, "value" | "onChange">) {
  return <AutoComplete aria-label="SDI 地址" placeholder="选择或输入地址" value={value ?? ""} onChange={onChange}
    options={addressOptions} allowClear style={{ width: "100%" }} />;
}

function summary(d: Draft) {
  if (d.mode === "custom") return d.fn + " 自定义功能码 · 地址 " + d.address;
  const name = functionNames[d.fn] ?? "自定义功能码";
  const details = ["01","02","03","04"].includes(d.fn) ? "起始 " + d.start + " · 读取 " + d.data :
    d.fn === "06" ? "寄存器 " + d.start + " · 写入 " + d.data : "";
  return [d.fn + " " + name, "地址 " + d.address, details].filter(Boolean).join(" · ");
}

function inspectTemplate(value: unknown, preferred: CRCOrder, rule?: AddressRule) {
  const known = matchingRule(value, rule);
  const order = known?.check === "high_low" || known?.check === "low_high" ? known.check : preferred;
  const parsed = inspectCommand(value, order);
  if (!known || (parsed.crc === "valid" && parsed.draft.check === known.check)) return parsed;
  return { draft: deviceAddressDraft(value, known)!, crc: "valid" as const, reason: undefined };
}

export function CommandEditor({ value, onChange, modbus = true, crcOrder, onOrderChange, rule, onRuleChange }: Props) {
  const [open, setOpen] = useState(false);
  const [localOrder, setLocalOrder] = useState<CRCOrder>(crcOrder ?? "low_high");
  const preferred = onOrderChange ? crcOrder ?? localOrder : localOrder;
  const current = inspectTemplate(value, preferred, rule);
  if (!modbus && !current.draft) return <Input className="code-input" aria-label="原始请求命令"
    value={value ?? ""} onChange={e => onChange?.(e.target.value)} />;
  return <>
    <div className="sensor-command">
      <Button onClick={() => setOpen(true)}>{value ? "分项设置" : "生成命令"}</Button>
      <Typography.Text code copyable={value ? { text: value } : false}>{value || "未设置命令"}</Typography.Text>
      {current.draft && <Typography.Text type="secondary">{summary(current.draft)}</Typography.Text>}
      {current.draft && isWrite(current.draft.fn) && <Tag color="red">写操作</Tag>}
      {current.crc && current.crc !== "valid" && <Tag color="warning">CRC16 {current.crc === "missing" ? "不完整" : "不匹配"}</Tag>}
      {current.reason && <Typography.Text type="secondary">{current.reason}</Typography.Text>}
    </div>
    {open && <CommandBuilder original={value ?? ""} preferred={preferred} rule={rule} close={() => setOpen(false)}
      apply={(command, order, nextRule) => {
        onRuleChange?.(nextRule);
        if (order) (onOrderChange ?? setLocalOrder)(order);
        onChange?.(command);
        setOpen(false);
      }} />}
  </>;
}

function CommandBuilder({ original, preferred, rule, close, apply }: {
  original: string; preferred: CRCOrder; rule?: AddressRule; close: () => void;
  apply: (wire: string, order?: CRCOrder, rule?: AddressRule) => void;
}) {
  const parsed = inspectTemplate(original, preferred, rule);
  const [mode, setMode] = useState<Mode>(parsed.draft?.mode ?? (original ? "raw" : "rtu"));
  const [raw, setRaw] = useState(original);
  const [confirmed, setConfirmed] = useState(false);
  const [drafts, setDrafts] = useState(() => {
    const order = parsed.draft?.check === "high_low" ? "high_low" : parsed.draft ? "low_high" : preferred;
    const base = blankDraft(order);
    const body = parsed.draft ? generate(parsed.draft).body : undefined;
    const input = compact(original);
    return {
      rtu: parsed.draft?.mode === "rtu" ? parsed.draft : { ...base, address: parsed.draft?.address ?? base.address },
      custom: parsed.draft?.mode === "custom" ? parsed.draft : { ...base, mode: "custom" as const, address: parsed.draft?.address ?? base.address,
        fn: parsed.draft?.fn ?? "", data: body?.slice(4) ?? "" },
      hex: { ...base, mode: "hex" as const, data: body ?? input, check: body ? order : "none" as Checksum },
    };
  });
  const d = drafts[mode === "raw" ? "rtu" : mode];
  const patch = (change: Partial<Draft>) => {
    setConfirmed(false);
    setDrafts(prev => ({ ...prev, [d.mode]: { ...d, ...change } }));
  };
  const preview = generate(d);
  const command = mode === "raw" ? raw : preview.command;
  const incoming = inspectCommand(raw, preferred);
  const code = functionCode(d.fn);
  const fn = mode === "raw" || mode === "hex" ? compact(command).slice(2,4) : code;
  const write = isWrite(fn);
  const broad = write && compact(command).startsWith("00");
  const multi = code === "0F" || code === "10";
  const coil = ["01","02","05","0F"].includes(code);
  const replaceUnknown = mode === "rtu" && !!original && !parsed.draft;
  const risk = write || replaceUnknown || mode === "custom" || mode === "hex" || (mode === "raw" && !!raw && incoming.crc !== "valid");
  const same = mode !== "raw" && command === compact(original);
  const wire = same ? original : command;
  const order = mode === "raw" ? incoming.draft?.check : d.check;
  const nextRule = mode === "raw" ? undefined : addressRule(d);
  const changed = wire !== original || (parsed.draft && (order === "low_high" || order === "high_low") && order !== parsed.draft.check)
    || (mode === "custom" && nextRule?.check !== matchingRule(original, rule)?.check);
  const disabled = command === undefined || !changed || (risk && !confirmed);
  function loadRaw() {
    const draft = incoming.draft;
    if (!draft) return;
    setDrafts(prev => ({ ...prev, [draft.mode]: draft }));
    setConfirmed(false);
    setMode(draft.mode);
  }
  return <Modal open width={680} title="采集命令生成器" onCancel={close} maskClosable={false}
    okText={mode === "rtu" && parsed.crc && parsed.crc !== "valid" ? "重算 CRC16 并填入" : "填入配置"} cancelText="取消" okButtonProps={{ disabled }}
    onOk={() => {
      if (!disabled && wire !== undefined) apply(wire, order === "low_high" || order === "high_low" ? order : undefined, nextRule);
    }}>
    <div className="command-builder">
      <Tabs items={modes} activeKey={mode} onChange={key => { setConfirmed(false); setMode(key as Mode); }} />
      {mode === "raw" ? <>
        <label>原始命令<Input.TextArea className="code-input" value={raw} autoSize={{minRows:2,maxRows:5}}
          onChange={e => { setRaw(e.target.value); setConfirmed(false); }} /></label>
        {incoming.reason && <Alert type="info" showIcon title={incoming.reason} />}
        {incoming.draft && <Space wrap>
          <Button onClick={loadRaw}>解析到分项设置</Button>
          <Typography.Text>{summary(incoming.draft)}</Typography.Text>
          {incoming.crc !== "valid" && <Tag color="warning">校验码不完整或不匹配</Tag>}
        </Space>}
      </> : <>
        <div className="command-fields">
          {mode !== "hex" && <>
            <label>通信地址<Input placeholder="0–255 或 0xFF" value={d.address} onChange={e => patch({ address: e.target.value })} /></label>
            {mode === "rtu" ? <label>功能码<Select showSearch optionFilterProp="label" options={functions} value={d.fn}
              onChange={fn => patch({ fn, data: isWrite(fn) ? "" : isWrite(d.fn) ? "1" : d.data })} /></label> :
              <label>功能码（HEX）<AutoComplete options={functions} value={d.fn} placeholder="选择或输入，例如 41"
                onChange={fn => patch({ fn })} /></label>}
          </>}
          {mode === "rtu" && <>
            <label>{coil ? "起始位地址" : "寄存器起始地址"}<Input value={d.start}
              placeholder="十进制或 0x 开头" onChange={e => patch({ start: e.target.value })} /></label>
            {code === "05" ? <label>线圈状态<Select value={d.data || undefined} placeholder="请选择"
              options={[{ value:"1", label:"开 · FF00" }, { value:"0", label:"关 · 0000" }]}
              onChange={data => patch({ data })} /></label> : !multi ?
              <label>{code === "06" ? "写入值" : "读取数量"}<Input value={d.data} placeholder={code === "06" ? "0–65535 或 0x 前缀" : coil ? "1–2000" : "1–125"}
                onChange={e => patch({ data: e.target.value })} /></label> : null}
          </>}
          <label>校验方式<Select value={d.check} options={mode === "rtu" ? checks.slice(0,2) : checks}
            onChange={check => patch({ check })} /></label>
          {(mode !== "rtu" || multi) && <label className="command-wide">
            {mode === "hex" ? "完整报文（HEX，不含要追加的校验码）" : mode === "custom" ? "数据区（HEX，不含地址、功能码及校验码）" :
              code === "10" ? "寄存器值（按地址顺序）" : "线圈状态（按地址顺序）"}
            <Input.TextArea className="code-input" value={d.data} autoSize={{minRows:2,maxRows:5}}
              placeholder={mode !== "rtu" ? "例如 00 01 00 02" : code === "10" ? "例如 100, 0x00FF, 200" : "例如 1 0 1 1 0 0 0 1"}
              onChange={e => patch({ data: e.target.value })} />
          </label>}
        </div>
        {preview.error && <Alert showIcon type="warning" title={preview.error} />}
        {replaceUnknown && <Alert type="warning" showIcon title="当前命令无法拆分，填入后将用新的 Modbus 命令替换原文。" />}
        {parsed.crc && parsed.crc !== "valid" && mode === "rtu" &&
          <Alert type="warning" showIcon title="原命令的 CRC16 不完整或不匹配。填入配置时将使用重新计算的校验码。" />}
      </>}
      <div className="command-preview">
        <Typography.Text type="secondary">当前命令</Typography.Text><code>{original || "—"}</code>
        <Typography.Text strong>待填入命令</Typography.Text><code>{wire || (wire === "" ? "清空" : "—")}</code>
        {mode !== "raw" && preview.command && <Space wrap size="small" className="command-wide">
          <Tag>{preview.command.length/2} 字节</Tag>
          {multi && mode === "rtu" && <Tag>写入 {preview.count} 项</Tag>}
          {preview.trailer && <Tag color="blue">校验 {preview.trailer}</Tag>}
        </Space>}
      </div>
      {write && <Alert type="warning" showIcon title={broad ? "地址 0 可能广播写入，影响同一总线上的多台设备。" : "这是写入命令，可能改变传感器状态或清除数据。"}
        description="用作采集命令时，设备可能在每个采集周期重复执行。填入配置不会立即下发。" />}
      {risk && <Checkbox checked={confirmed} onChange={e => setConfirmed(e.target.checked)}>
        {write ? "已核对写入对象、数值及重复执行的影响" : "已按厂家协议核对报文和校验方式"}
      </Checkbox>}
    </div>
  </Modal>;
}
