import { useQuery } from "@tanstack/react-query";
import { api, type StandardMetric } from "@thcpn/api";
import { Form, Input, InputNumber, Select, Space } from "@thcpn/admin-ui";

export const standardKey = ["admin", "standard-metrics"] as const;
export function useStandards() {
  return useQuery({ queryKey: standardKey, queryFn: api.admin.standardMetrics, staleTime: 60000 });
}

export function StandardSelect({ value, onChange, onPick, placeholder = "选择标准指标" }: {
  value?: string; onChange?: (code?: string) => void;
  onPick?: (metric: StandardMetric) => void; placeholder?: string;
}) {
  const query = useStandards();
  const choices = query.data?.items ?? [];
  return <Select showSearch allowClear value={value || undefined} optionFilterProp="label"
    loading={query.isLoading} status={query.isError ? "error" : undefined}
    placeholder={query.isError ? "指标加载失败" : placeholder} style={{ width: "100%", minWidth: 190 }}
    popupMatchSelectWidth={320}
    options={choices.filter(x => x.enabled || x.code === value).map(x => ({
      value: x.code, label: x.name + " · " + x.unit + " · " + x.code + (x.enabled ? "" : "（停用）"), disabled: !x.enabled,
    }))}
    onChange={(code?: string) => {
      onChange?.(code);
      const item = choices.find(x => x.code === code);
      if (item) onPick?.(item);
    }} />;
}

export function PositionFields({ prefix = [] }: { prefix?: (string | number)[] }) {
  return <Space wrap>
    <Form.Item label="观测位置" name={[...prefix, "position"]}><Input placeholder="如板后" maxLength={100} /></Form.Item>
    <Form.Item label="深度 (cm)" name={[...prefix, "depth_cm"]}><InputNumber min={0} max={1000000} /></Form.Item>
    <Form.Item label="高度 (cm)" name={[...prefix, "height_cm"]}><InputNumber min={0} max={1000000} /></Form.Item>
  </Space>;
}
