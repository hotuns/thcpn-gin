import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Button, Input, InputNumber, Modal, Space, Typography } from "antd";
import { api, type DataStream, type ObservationDetails, type ObservationFieldChange } from "@thcpn/api";

type Position = Omit<ObservationDetails, "standard_code">;
type Metric = { key: string; name: string };
type Row = Metric & { value: Position; stream?: DataStream };
// Standard and location share a single optimistic revision. An empty standardCode
// explicitly unlinks a stream, while an omitted one preserves its association.
export type PositionDraft = { key: string; value: Position; standardCode?: string; base?: { id: string; revision: number } };

const fields = ["position", "depth_cm", "height_cm"] as const;
const labels = { position: "观测位置", depth_cm: "深度 (cm)", height_cm: "高度 (cm)" };
const empty = (v: unknown) => v == null || v === "";
const hasPosition = (v: Position) => fields.some(k => !empty(v[k]));
export const isMeasurement = (s: DataStream) => s.type === "telemetry" && s.status === "active" && (!s.purpose || s.purpose === "measurement") && !s.computed;
const pick = (v?: Position): Position => ({ position: v?.position || undefined, depth_cm: v?.depth_cm, height_cm: v?.height_cm });

function PositionInputs({ name, value, update, mixed = [] }: {
  name: string; value: Position; update: (change: Position) => void; mixed?: (keyof Position)[];
}) {
  const placeholder = (field: keyof Position) => mixed.includes(field) ? "多种取值" : field === "position" ? "如板后" : "未设置";
  return <>
    <Input aria-label={name + " 观测位置"} value={value.position ?? ""} maxLength={100} allowClear placeholder={placeholder("position")}
      onChange={e => update({position: e.target.value || undefined})} />
    {(["depth_cm", "height_cm"] as const).map(field => <InputNumber key={field} aria-label={name + " " + labels[field]}
      value={value[field] ?? null} min={0} max={1000000} placeholder={placeholder(field)}
      onChange={n => update({[field]: n ?? undefined})} />)}
  </>;
}

// Positions live outside the native form, including during protocol serialization and template copying.
export type PositionEditorProps = { streams: DataStream[]; drafts: PositionDraft[]; onChange: (next: PositionDraft[]) => void };

function updateObservation(next: PositionDraft[], key: string, stream: DataStream | undefined, value: Position, code?: string) {
  const previous = next.find(d => d.key === key);
  const original = pick(stream?.observation);
  const standardCode = code === (stream?.observation?.standard_code ?? "") ? undefined : code;
  const remaining = next.filter(d => d.key !== key);
  if (standardCode === undefined && fields.every(k => original[k] === value[k])) return remaining;
  const base = previous ? previous.base : stream ? { id: stream.id, revision: stream.observation?.revision ?? 0 } : undefined;
  return [...remaining, { key, value, base, standardCode }];
}

export function linkStandard(editor: PositionEditorProps, stream: DataStream, code?: string) {
  const previous = editor.drafts.find(d => d.key === stream.code);
  editor.onChange(updateObservation(editor.drafts, stream.code, stream, previous?.value ?? pick(stream.observation), code ?? ""));
}

export function observationSummary(drafts: PositionDraft[]) {
  const links = drafts.filter(d => d.standardCode);
  const clears = drafts.filter(d => d.standardCode === "");
  return [`更新 ${drafts.length} 项观测资料`, links.length && `关联标准指标 ${links.length} 项`,
    clears.length && `取消关联 ${clears.length} 项（${clears.map(d => d.key).join("、")}）`].filter(Boolean).join("，");
}

export function SensorPositions({ metrics, streams, drafts, onChange }: PositionEditorProps & {metrics: Metric[]}) {
  const [bulk, setBulk] = useState<Position | null>(null);
  const [expanded, setExpanded] = useState(false);
  const rows: Row[] = [];
  for (const m of metrics) {
    if (!m.key || metrics.filter(x => x.key === m.key).length !== 1) continue;
    const stream = streams.find(x => x.code === m.key);
    if (stream && !isMeasurement(stream)) continue;
    const draft = drafts.find(x => x.key === m.key);
    rows.push({ ...m, stream, value: draft?.value ?? pick(stream?.observation) });
  }
  if (!rows.length) return null;
  const located = rows.filter(r => hasPosition(r.value)).length;

  const edit = (updates: Row[]) => {
    let next = drafts;
    for (const {key, stream, value} of updates) {
      next = updateObservation(next, key, stream, value, drafts.find(d => d.key === key)?.standardCode);
    }
    onChange(next);
  };
  const mixed = fields.filter(k => rows.some(x => x.value[k] !== rows[0].value[k]));
  const shared = Object.fromEntries(fields.filter(k => !mixed.includes(k)).map(k => [k, rows[0].value[k]]));
  // Only touch explicitly edited columns. A zero depth/height is a real measurement.
  const changed = fields.filter(k => bulk && Object.hasOwn(bulk, k) && (mixed.includes(k) || bulk[k] !== shared[k]));
  const affected = rows.filter(r => changed.some(k => !empty(r.value[k]) && r.value[k] !== bulk?.[k]));
  const canFill = rows.some(r => changed.some(k => empty(r.value[k]) && !empty(bulk?.[k])));
  const apply = (onlyMissing: boolean) => {
    edit(rows.map(row => {
      const entries = changed.filter(k => !onlyMissing || empty(row.value[k])).map(k => [k, bulk?.[k]]);
      return {...row, value: {...row.value, ...Object.fromEntries(entries)}};
    }));
    setExpanded(true);
    setBulk(null);
  };
  return <section className="sensor-positions">
    <div className="sensor-positions-title">
      <Button type="text" size="small" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}
        icon={expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}>
        观测位置{located ? `（已设置 ${located}/${rows.length}）` : ""}
      </Button>
      {rows.length > 1 && <Button size="small" onClick={() => setBulk({})}>统一填写</Button>}
    </div>
    <div className="sensor-positions-scroll" hidden={!expanded}>
      <div className="sensor-positions-grid">
        <span>采集指标</span>{fields.map(k => <span key={k}>{labels[k]}</span>)}
        {rows.map(row => <div key={row.key} className="sensor-positions-row">
          <span>{row.name && row.name !== row.key ? row.name + " · " : ""}{row.key}</span>
          <PositionInputs name={row.key} value={row.value} update={patch => edit([{...row, value: {...row.value, ...patch}}])} />
        </div>)}
      </div>
    </div>
    <Modal title="统一填写观测位置" open={bulk !== null} onCancel={() => setBulk(null)} destroyOnHidden width={560}
      footer={<Space wrap>
        <Button onClick={() => setBulk(null)}>取消</Button>
        {affected.length > 0 && <Button disabled={!canFill} onClick={() => apply(true)}>仅填空缺</Button>}
        <Button type="primary" disabled={!changed.length} onClick={() => apply(false)}>
          {affected.length ? "确认覆盖并应用" : "应用到全部指标"}
        </Button>
      </Space>}>
      <div className="sensor-positions-grid sensor-positions-bulk">
        {fields.map(k => <span key={k}>{labels[k]}</span>)}
        <PositionInputs name="统一填写" value={{...shared, ...bulk}} mixed={mixed} update={patch => setBulk({...bulk, ...patch})} />
      </div>
      {affected.length > 0 && <Typography.Text type="warning">
        将覆盖 {affected.length} 项指标已有的{changed.map(k => labels[k]).join("、")}。未编辑的字段保持原值。
      </Typography.Text>}
    </Modal>
  </section>;
}

export function checkPositionKeys(drafts: PositionDraft[], keys: string[]) {
  if (drafts.length > 100) throw new Error("每次最多更改 100 条观测资料，请分批保存");
  if (drafts.some(d => keys.filter(k => k === d.key).length !== 1)) {
    throw new Error("观测资料对应的指标已移除、改名或重复，请重新核对 Key");
  }
}

// Node stream codes are wire keys. Resolve the platform code by ID, never by reconstructing a prefix.
export async function savePositions(deviceId: string, drafts: PositionDraft[], nodeStreams?: DataStream[]) {
  if (!drafts.length) return;
  const {items} = await api.admin.deviceDataStreams(deviceId);
  const changes = drafts.map(({key, value, base, standardCode}): ObservationFieldChange => {
    const matches = (nodeStreams ?? items).filter(s => isMeasurement(s) && s.code === key);
    const stream = matches.length === 1 && items.find(s => s.id === matches[0].id && isMeasurement(s));
    if (!stream || stream.device_id !== deviceId || (base && base.id !== stream.id)) {
      throw new Error("未找到对应的采集指标 " + key + "，请刷新并核对平台是否已同步配置");
    }
    const current = stream.observation;
    const revision = current?.revision ?? 0;
    // A combined save can inherit the first standard before applying its position.
    // An existing manual observation (even an explicit clear) must still win.
    const inherited = current?.origin === "template" && revision === 1 && !hasPosition(current);
    const expected = base?.revision ?? 0;
    if (revision !== expected && !(expected === 0 && inherited && standardCode === undefined)) {
      throw new Error("指标 " + key + " 的观测资料已有变化，请刷新后确认");
    }
    return {stream_id: stream.id, revision, code: stream.code, name: stream.name, unit: stream.unit ?? "",
      standard_code: standardCode ?? current?.standard_code, ...value, position: value.position?.trim()};
  });
  await api.admin.setStreamObservations(changes);
}
