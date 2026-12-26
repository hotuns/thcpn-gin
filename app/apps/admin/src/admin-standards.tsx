import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, App, Button, Checkbox, Form, Input, Modal, Select, Space, Table, Tabs, Tag } from "@thcpn/admin-ui";
import { api, formatApiError, type StandardMetric, type ObservationDetails, type ObservationField } from "@thcpn/api";
import { PageHeader, Panel } from "@thcpn/ui";
import { PositionFields, standardKey, StandardSelect, useStandards } from "./standard-fields";

const empty: StandardMetric = { code: "", name: "", unit: "", short_key: "", enabled: true, revision: 0 };

function Catalog({ items }: { items: StandardMetric[] }) {
  const [editor, edit] = useState<StandardMetric>();
  const [query, search] = useState("");
  const client = useQueryClient();
  const { message } = App.useApp();
  const save = useMutation({
    mutationFn: api.admin.saveStandardMetric,
    onSuccess: () => {
      edit(undefined);
      void client.invalidateQueries({ queryKey: standardKey });
      void client.invalidateQueries({ queryKey: ["admin", "stream-observations"] });
      message.success("已保存标准指标");
    },
    onError: error => message.error(formatApiError(error).message),
  });
  return <>
    <div className="admin-list-toolbar">
      <Input allowClear style={{ maxWidth: 340 }} placeholder="搜索名称、标准编码或推荐 Key" onChange={e => search(e.target.value.trim().toLowerCase())} />
      <Button type="primary" onClick={() => edit(empty)}>新增标准指标</Button>
    </div>
    <Table<StandardMetric> rowKey="code" scroll={{ x: 740 }}
      dataSource={items.filter(x => [x.name, x.code, x.short_key].some(v => v.toLowerCase().includes(query)))}
      pagination={{ defaultPageSize: 20, hideOnSinglePage: true }}
      columns={[
        { title: "标准观测指标", dataIndex: "name" }, { title: "标准编码", dataIndex: "code" },
        { title: "参考单位", dataIndex: "unit" }, { title: "推荐 Key", dataIndex: "short_key" },
        { title: "状态", render: (_, x) => <Tag color={x.enabled ? "green" : undefined}>{x.enabled ? "启用" : "停用"}</Tag> },
        { title: "操作", render: (_, x) => <Button size="small" onClick={() => edit(x)}>编辑</Button> },
      ]} />
    {editor && <Modal open title={editor.revision ? "编辑标准指标" : "新增标准指标"}
      onCancel={() => edit(undefined)} okText="保存" confirmLoading={save.isPending}
      okButtonProps={{ form: "standard-editor", htmlType: "submit" }}>
      <Form id="standard-editor" layout="vertical" initialValues={editor} onFinish={v => save.mutate({ ...editor, ...v })}>
        <Form.Item name="name" label="指标名称" rules={[{ required: true, whitespace: true }]}><Input maxLength={100} /></Form.Item>
        <Form.Item name="code" label="标准编码" rules={[{ required: true, pattern: /^[a-z][a-z0-9_]{0,63}$/, message: "请用小写字母开头，可含数字及下划线" }]}><Input disabled={!!editor.revision} maxLength={64} placeholder="soil_temperature" /></Form.Item>
        <Form.Item name="unit" label="参考单位" rules={[{ required: true, whitespace: true }]}><Input disabled={!!editor.revision} maxLength={40} /></Form.Item>
        <Form.Item name="short_key" label="推荐 Key" rules={[{ required: true, pattern: /^[a-z][a-z0-9]{0,7}$/, message: "以小写字母开头，最多 8 位小写字母或数字" }]}><Input maxLength={8} /></Form.Item>
        <Form.Item name="enabled" valuePropName="checked"><Checkbox>启用</Checkbox></Form.Item>
      </Form>
    </Modal>}
  </>;
}

type Edit = { kind: "edit" | "batch" | "suggest"; rows: ObservationField[] };

function describe(o: ObservationDetails, items: StandardMetric[]) {
  const name = items.find(x => x.code === o.standard_code)?.name ?? o.standard_code;
  return [name, o.position, o.depth_cm != null && "深 " + o.depth_cm + " cm", o.height_cm != null && "高 " + o.height_cm + " cm"].filter(Boolean).join(" · ") || "—";
}

function Streams({ items, device, clear }: { items: StandardMetric[]; device: string; clear: () => void }) {
  const client = useQueryClient();
  const { message } = App.useApp();
  const [q, search] = useState("");
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [editing, edit] = useState<Edit>();
  const [selected, select] = useState<ObservationField[]>([]);
  const refresh = (next = 1) => { setPage(next); select([]); };
  const list = useQuery({
    queryKey: ["admin", "stream-observations", q, filter, page, size, device],
    queryFn: () => api.admin.streamObservations({ q, page, page_size: size, standard_code: filter, device_id: device }),
  });
  const save = useMutation({
    mutationFn: api.admin.setStreamObservations,
    onSuccess: () => {
      select([]); edit(undefined);
      void client.invalidateQueries({ predicate: q => q.queryKey[0] === "admin" && q.queryKey.some(k =>
        typeof k === "string" && (k.includes("stream") || k === "nodes")) });
      message.success("已更新数据流关联");
    },
    onError: error => message.error(formatApiError(error).message),
  });
  const suggested = selected.filter(x => x.suggestion);
  const single = editing?.kind === "edit";
  const first = editing?.rows[0];
  function submit(values: ObservationDetails) {
    if (!editing) return;
    save.mutate(editing.rows.map(({ stream_id, name, code, unit, observation, suggestion }) => {
      const d = editing.kind === "suggest" ? suggestion! : single ? values : { ...observation, standard_code: values.standard_code };
      return { stream_id, name, code, unit, revision: observation.revision, standard_code: d.standard_code,
        position: d.position, depth_cm: d.depth_cm ?? undefined, height_cm: d.height_cm ?? undefined };
    }));
  }
  return <>
    <Space wrap style={{ marginBottom: 16 }}>
      {device && <Tag closable onClose={clear}>{list.data?.items.find(x => x.device_id === device)?.asset_no || "当前设备及节点"}</Tag>}
      <Input.Search allowClear placeholder="设备、资产编号、指标、Key 或位置" style={{ width: 300 }} onSearch={v => { search(v.trim()); refresh(); }} />
      <Select showSearch allowClear placeholder="全部标准指标" value={filter || undefined} style={{ width: 210 }} optionFilterProp="label"
        onChange={v => { setFilter(v ?? ""); refresh(); }} options={[{ value: "-", label: "未关联" }, ...items.map(x => ({ value: x.code, label: x.name + " · " + x.unit }))]} />
      <Button disabled={!selected.length} onClick={() => edit({ kind: "batch", rows: selected })}>批量关联 ({selected.length})</Button>
      <Button disabled={!suggested.length} onClick={() => edit({ kind: "suggest", rows: suggested })}>确认建议 ({suggested.length})</Button>
      <Button onClick={() => { select([]); void list.refetch(); }}>刷新</Button>
    </Space>
    {list.error && <Alert type="error" message={formatApiError(list.error).message} />}
    <Table<ObservationField> rowKey="stream_id" scroll={{ x: 960 }} loading={list.isFetching} dataSource={list.data?.items}
      pagination={{ total: list.data?.total, current: page, pageSize: size, showSizeChanger: true,
        onChange: (p, n) => { refresh(size === n ? p : 1); setSize(n); } }}
      rowSelection={{ selectedRowKeys: selected.map(x => x.stream_id), onChange: (_, rows) => select(rows) }}
      columns={[
        { title: "设备", render: (_, x) => <>{x.device_name}<br/>{x.asset_no}</> },
        { title: "数据流", render: (_, x) => <>{x.name} {x.unit && " (" + x.unit + ")"}<br/><code>{x.code}</code></> },
        { title: "标准指标与位置", render: (_, x) => describe(x.observation, items) },
        { title: "来源", render: (_, x) => ({ manual: "人工", template: "模板", "": "—" })[x.observation.origin] },
        { title: "建议关联", render: (_, x) => x.suggestion ? describe(x.suggestion, items) : "—" },
        { title: "操作", width: 90, render: (_, x) => <Button size="small" onClick={() => edit({ kind: "edit", rows: [x] })}>编辑</Button> },
      ]} />
    {editing && first && <Modal open title={single ? first.device_name + " · " + first.name : editing.kind === "batch" ? "批量关联标准指标" : "核对关联建议"}
      confirmLoading={save.isPending} onCancel={() => edit(undefined)} width={620}
      okText={"确认更新 " + editing.rows.length + " 条"} okButtonProps={{ form: "mapping-editor", htmlType: "submit" }}>
      <Form id="mapping-editor" layout="vertical" initialValues={single ? first.observation : {}} onFinish={submit}>
        {!single && <div style={{ maxHeight: 260, overflow: "auto", marginBottom: 16 }}>
          {editing.rows.map(x => <p key={x.stream_id}>{x.asset_no} · {x.name} ({x.unit}) · {x.code} {editing.kind === "suggest" ? "→ " : " · 当前 "}{describe(x.suggestion && editing.kind === "suggest" ? x.suggestion : x.observation, items)}</p>)}
        </div>}
        {editing.kind !== "suggest" && <Form.Item name="standard_code" label="标准观测指标" rules={single ? [] : [{ required: true, message: "请选择标准观测指标" }]}><StandardSelect /></Form.Item>}
        {single && <PositionFields />}
        <Alert type="info" message={(editing.kind === "batch" ? "覆盖所选标准指标，保留各自测量位置。" : "") + "仅更新平台关联，原始 Key、数值和单位保持不变。"} />
      </Form>
    </Modal>}
  </>;
}

export default function AdminStandards() {
  const [params, setParams] = useSearchParams();
  const query = useStandards();
  const items = query.data?.items ?? [];
  const device = params.get("device_id") ?? "";
  return <>
    <PageHeader title="标准观测指标" />
    <Panel className="standard-metrics-panel">
      {query.error && <Alert type="error" message={formatApiError(query.error).message} action={<Button onClick={() => query.refetch()}>重试</Button>} />}
      <Tabs activeKey={params.get("tab") === "streams" ? "streams" : "catalog"} onChange={tab => setParams({ tab })}
        items={[{ key: "catalog", label: "标准指标库", children: <Catalog items={items} /> },
          { key: "streams", label: "数据流关联", children: <Streams key={device} items={items} device={device} clear={() => setParams({ tab: "streams" })} /> }]} />
    </Panel>
  </>;
}
