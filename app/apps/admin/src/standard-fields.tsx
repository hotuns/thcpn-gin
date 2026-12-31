import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { api, formatApiError, type StandardMetric } from "@thcpn/api";
import { Alert, App, Button, Checkbox, Form, Input, InputNumber, Modal, Select, Space } from "@thcpn/admin-ui";

export const standardKey = ["admin", "standard-metrics"] as const;
export function useStandards() {
  return useQuery({ queryKey: standardKey, queryFn: api.admin.standardMetrics, staleTime: 60000 });
}

export function StandardMetricEditor({ initial, onClose, onCreated }: {
  initial: StandardMetric;
  onClose: () => void;
  onCreated?: (metric: StandardMetric) => void;
}) {
  const [form] = Form.useForm<StandardMetric>();
  const client = useQueryClient();
  const { message } = App.useApp();
  const save = useMutation({
    mutationFn: api.admin.saveStandardMetric,
    onSuccess: item => {
      client.setQueryData<{ items: StandardMetric[] }>(standardKey, old => old && ({
        items: [...old.items.filter(x => x.code !== item.code), item],
      }));
      void client.invalidateQueries({ queryKey: standardKey });
      void client.invalidateQueries({ queryKey: ["admin", "stream-observations"] });
      onCreated?.(item);
      onClose();
      message.success(onCreated ? "已新建并选用标准指标" : "已保存标准指标");
    },
  });
  return <Modal open title={initial.revision ? "编辑标准指标" : onCreated ? "新建并加入标准指标库" : "新增标准观测指标"}
    onCancel={() => { if (!save.isPending) onClose(); }} cancelButtonProps={{ disabled: save.isPending }}
    okText={onCreated ? "创建并选用" : "保存"} confirmLoading={save.isPending} onOk={() => form.submit()}>
    <Form form={form} layout="vertical" initialValues={initial}
      onFinish={v => save.mutate({ ...initial, ...v })}>
      <Form.Item name="name" label="指标名称" rules={[{ required: true, whitespace: true }]}><Input autoFocus maxLength={100} placeholder="如土壤温度" /></Form.Item>
      <Form.Item name="code" label="标准编码" rules={[{ required: true, pattern: /^[a-z][a-z0-9_]{0,63}$/, message: "请用小写字母开头，可含数字及下划线" }]}><Input disabled={!!initial.revision} maxLength={64} placeholder="soil_temp" /></Form.Item>
      <Form.Item name="unit" label="参考单位" rules={[{ required: true, whitespace: true }]}><Input disabled={!!initial.revision} maxLength={40} placeholder="如 °C" /></Form.Item>
      <Form.Item name="short_key" label="推荐短 Key" rules={[{ required: true, pattern: /^[a-z][a-z0-9]{0,7}$/, message: "以小写字母开头，最多 8 位小写字母或数字" }]}><Input maxLength={8} placeholder="如 st" /></Form.Item>
      {!onCreated && <Form.Item name="enabled" valuePropName="checked"><Checkbox>启用</Checkbox></Form.Item>}
    </Form>
    {save.error && <Alert type="error" showIcon title={formatApiError(save.error).message} />}
  </Modal>;
}

export function StandardSelect({ value, onChange, onPick, placeholder = "选择标准指标", quickCreate, allowClear = true, id, reportedUnit }: {
  value?: string; onChange?: (code?: string) => void; id?: string;
  onPick?: (metric: StandardMetric, previous?: StandardMetric) => void; placeholder?: string;
  quickCreate?: boolean; allowClear?: boolean; reportedUnit?: string;
}) {
  const [creating, setCreating] = useState<StandardMetric>();
  const [search, setSearch] = useState("");
  const query = useStandards();
  const choices = query.data?.items ?? [];
  const selected = reportedUnit ? choices.find(x => x.code === value) : undefined;
  const term = search.trim();
  const keyword = term.toLowerCase();
  const matches = choices.filter(x =>
    (x.enabled || x.code === value || (quickCreate && keyword)) &&
    (!keyword || [x.name, x.code, x.short_key, x.unit].some(part => part.toLowerCase().includes(keyword))));
  const canCreate = quickCreate && query.isSuccess && !query.isFetching && !matches.length && (!!term || !choices.length);
  const pick = (item: StandardMetric) => {
    onPick?.(item, choices.find(x => x.code === value));
    onChange?.(item.code);
    setSearch("");
  };
  const select = <Select<string> id={id} showSearch={{ filterOption: false, searchValue: search, onSearch: setSearch }}
    onOpenChange={open => { if (!open) setSearch(""); }}
    allowClear={allowClear} value={value || undefined}
    loading={query.isLoading} status={query.isError ? "error" : undefined}
    placeholder={query.isError ? "指标加载失败" : placeholder} style={{ width: "100%", minWidth: 0 }}
    popupMatchSelectWidth={quickCreate ? true : 340}
    notFoundContent={query.isError ? "指标加载失败" : query.isFetching ? "正在加载指标…" : "没有匹配的标准指标"}
    options={canCreate ? [{
      value: "__create__", label: <span className="standard-create-option"><Plus size={15} />
        {term ? `新建标准指标「${term}」` : "新建标准指标"}</span>,
    }] : matches.map(x => ({
      value: x.code, label: x.name + " · " + x.unit + (quickCreate ? "" : " · " + x.code) + (x.enabled ? "" : "（停用）"), disabled: !x.enabled,
    }))}
    onChange={(code?: string) => {
      if (code === "__create__" && canCreate) {
        setCreating({ code: "", name: term, unit: "", short_key: "", enabled: true, revision: 0 });
        setSearch("");
        return;
      }
      const item = choices.find(x => x.code === code);
      if (item) pick(item);
      else onChange?.(undefined);
    }} />;
  if (!quickCreate) return select;
  return <>
    {select}
    {reportedUnit && selected && selected.unit.trim() !== reportedUnit.trim() &&
      <div className="sensor-unit-warning">上报单位为 {reportedUnit}，关联后不换算数值</div>}
    {query.isError && <Button type="link" size="small" onClick={() => void query.refetch()} loading={query.isFetching}>重新加载指标</Button>}
    {creating && <StandardMetricEditor initial={creating} onClose={() => setCreating(undefined)} onCreated={pick} />}
  </>;
}

export function PositionFields({ prefix = [] }: { prefix?: (string | number)[] }) {
  return <Space wrap>
    <Form.Item label="观测位置" name={[...prefix, "position"]}><Input placeholder="如板后" maxLength={100} /></Form.Item>
    <Form.Item label="深度 (cm)" name={[...prefix, "depth_cm"]}><InputNumber min={0} max={1000000} /></Form.Item>
    <Form.Item label="高度 (cm)" name={[...prefix, "height_cm"]}><InputNumber min={0} max={1000000} /></Form.Item>
  </Space>;
}
