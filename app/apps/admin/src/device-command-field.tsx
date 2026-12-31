import { useLayoutEffect, useState } from "react";
import { Button, Checkbox, Form, Input, Segmented, Typography } from "antd";
import { addressedCommand, compact, deviceAddressDraft, isWrite, type AddressRule, type CRCOrder, type Draft } from "./modbus-command";
import "./command-editor.css";

type CommandProps = { rule?: AddressRule; crcOrder?: CRCOrder; required?: boolean; modbus?: boolean };
type Edit = {
  original: string;
  wire: string;
  manual: boolean;
  base?: Draft;
  address?: string;
  error?: string;
  confirmed?: boolean;
};

function CommandInput({ id, value, onChange, rule, crcOrder, required, modbus, report }: CommandProps & {
  id?: string; value?: string; onChange?: (wire: string) => void; report: (issue: string) => void;
}) {
  const wire = value ?? "";
  const [edit, setEdit] = useState<Edit>();
  // Form replacement (copying another configuration, JSON editing) starts a new draft.
  const active = edit?.wire === wire ? edit : undefined;
  const original = active?.original ?? wire;
  const parsed = deviceAddressDraft(wire, rule, crcOrder);
  const base = active?.base ?? parsed;
  const manual = active?.manual ?? !base;
  const changed = wire !== original;
  const canRestore = changed || !!active?.error;
  const fn = compact(wire).slice(2, 4);
  const write = (modbus || !!parsed) && isWrite(fn);
  const unverified = !!modbus && !!wire && !parsed;
  const confirm = changed && (write || unverified);
  const issue = active?.error || (required && !wire.trim() ? "请输入完整命令" :
    confirm && !active?.confirmed ? "请先核对命令并确认" : "");
  useLayoutEffect(() => { report(issue); }, [issue, report]);

  const change = (next: Edit) => {
    setEdit(next);
    if (wire !== next.wire) onChange?.(next.wire);
  };
  const updateAddress = (address: string) => {
    if (!base) return;
    const result = addressedCommand(original, base, address);
    change({ original, wire: result.command ?? wire, address, manual: false, base, error: result.error });
  };
  return <div className="device-command">
    <div className="device-command-line">
      {base || (changed && deviceAddressDraft(original, rule, crcOrder)) ? <Segmented aria-label="命令填写方式" value={manual ? "manual" : "address"}
        options={[{label:"通信地址",value:"address",disabled:manual && !parsed}, {label:"完整命令",value:"manual"}]}
        onChange={next => setEdit({ original, wire, manual: next === "manual", base: parsed, confirmed: active?.confirmed })} />
        : <label htmlFor={id}>完整命令</label>}
      {!manual && base ? <>
        <Input id={id} className="device-command-address" aria-label="通信地址" autoComplete="off" placeholder="0–255 或 0xFF"
          value={active?.address ?? base.address} onChange={e => updateAddress(e.target.value)} />
        <Typography.Text className="device-command-preview" code copyable={active?.error ? false : {text:wire}}>
          {active?.error ? "—" : wire}
        </Typography.Text>
      </> : <Input id={id} className="code-input device-command-raw" aria-label="完整命令" autoComplete="off" spellCheck={false}
        placeholder="输入完整采集命令" value={wire}
        onChange={e => change({ original, wire:e.target.value, manual:true })} />}
      {canRestore && <Button type="link" size="small" onClick={() => {
        setEdit(undefined);
        if (changed) onChange?.(original);
      }}>恢复原命令</Button>}
    </div>
    {write && <Typography.Text type="danger">{compact(wire).startsWith("00")
      ? "地址 0 可能广播写入同一总线上的多台设备。" : "写入命令可能在每个采集周期重复执行。"}</Typography.Text>}
    {confirm && <Checkbox checked={!!active?.confirmed} onChange={e => setEdit({...active!, confirmed:e.target.checked})}>
      {write ? "已核对写入对象、数值及重复执行的影响" : "已按厂家协议核对完整命令及校验方式"}
    </Checkbox>}
  </div>;
}

// The form always contains just the native wire value. An unfinished address
// must block submission instead of silently saving the previous valid command.
export function DeviceCommandField({ name, ...props }: CommandProps & { name: (string | number)[] }) {
  const [issue, report] = useState("");
  return <Form.Item name={name} className="device-command-field" validateTrigger={[]}
    validateStatus={issue ? "error" : ""} help={issue || null}
    rules={[{validator: async () => { if (issue) throw new Error(issue); }}]}>
    <CommandInput {...props} report={report} />
  </Form.Item>;
}
