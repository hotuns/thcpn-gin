import { useState } from "react";
import { Alert, App, Button, Card, DatePicker, Form, Input, InputNumber, Modal, Select, Space, Table, Tag } from "antd";
import { api, formatApiErrorText } from "@thcpn/api";

const services: Record<string, string> = {
  api_read: "开放 API", original: "原图下载", batch_export: "批量导出",
  processing: "数据处理", advanced_alerts: "高级预警", push: "数据推送（仅登记合同）",
};
const quotas: Record<string, [string, string, number, number]> = {
  history_days: ["历史查询", "天", 0, 36500],
  export_days: ["导出窗口", "天", 0, 36500],
  monthly_download_gb: ["月下载额度", "GB", 1, 1048576],
  api_per_minute: ["单密钥频率", "次/分钟", 1, 100000],
  api_keys: ["有效密钥数", "个", 0, 10000],
};
const name = (key: string) => services[key] ?? quotas[key]?.[0] ?? key;
const format = (key: string, value: number) => quotas[key]
  ? (value ? value + " " + quotas[key][1] : "不限") : (value ? "开启" : "关闭");
const date = (iso: string) => new Date(iso).toLocaleString("zh-CN", { hour12: false });
const kinds: Record<string, string> = { addon: "增值服务", override: "特殊授权", legacy: "原套餐延续" };
type Grant = {
  id: string; kind: string; feature: string; value: number; amount_cents: number;
  starts_at: string; ends_at?: string; revoked_at?: string; reference_no: string;
  reason: string; revoke_reason?: string;
};
type Props = {
  workspaceId: string; summary: { unlimited: boolean; entitlements: Record<string, number> };
  grants: Grant[]; refresh: () => Promise<void>;
};

export function EntitlementManager({ workspaceId, summary, grants, refresh }: Props) {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [mode, setMode] = useState<"addon" | "override" | Grant>();
  const [saving, setSaving] = useState(false);
  const feature = Form.useWatch("feature", form);
  const quota = quotas[feature];
  const revoke = typeof mode === "object" ? mode : undefined;
  const keys = [...Object.keys(services), ...(mode === "override" ? Object.keys(quotas) : [])];
  function open(next: typeof mode) {
    form.resetFields();
    setMode(next);
  }
  async function save() {
    if (saving) return;
    setSaving(true);
    try {
      const v = await form.validateFields();
      if (revoke) await api.admin.workspaces.revokeEntitlement(workspaceId, revoke.id, v.reason);
      else await api.admin.workspaces.grantEntitlement(workspaceId, v.reason, {
        ...v, kind: mode, value: mode === "addon" ? 1 : v.value,
        starts_at: v.starts_at?.toISOString(), ends_at: v.ends_at?.toISOString(),
      });
      setMode(undefined);
      await refresh();
      void message.success(revoke ? "已撤销授权" : "已登记授权");
    } catch (e) {
      if (!(e && typeof e === "object" && "errorFields" in e)) void message.error(formatApiErrorText(e));
    } finally { setSaving(false); }
  }
  const state = (g: Grant) => g.revoked_at ? "已撤销" : g.ends_at && Date.parse(g.ends_at) <= Date.now() ? "已到期" : Date.parse(g.starts_at) > Date.now() ? "待生效" : "有效期内";
  return <>
    <Card size="small" title="组织权益" extra={<Space wrap>
      <Button onClick={() => open("override")}>特殊授权</Button>
      <Button type="primary" onClick={() => open("addon")}>开通增值服务</Button>
    </Space>}>
      {summary.unlimited && <Alert type="info" message="当前组织免套餐限制。开放 API 仍按组织授权、密钥上限和调用频率执行。" />}
      <Space wrap>{Object.entries(summary.entitlements)
        .filter(([key]) => !summary.unlimited || ["api_read", "api_keys", "api_per_minute"].includes(key))
        .map(([key, value]) => <Tag key={key} color={services[key] && value ? "green" : undefined}>{name(key)} · {format(key, value)}</Tag>)}</Space>
      <Table<Grant> size="small" rowKey="id" dataSource={grants} pagination={{ pageSize: 6, hideOnSinglePage: true }} scroll={{ x: 900 }}
        columns={[
          { title: "类型", render: (_, g) => kinds[g.kind] },
          { title: "权益", render: (_, g) => name(g.feature) + " · " + format(g.feature, g.value) },
          { title: "有效期", render: (_, g) => <>{date(g.starts_at)}<br />{g.ends_at ? date(g.ends_at) : "长期"}</> },
          { title: "合同 / 金额", render: (_, g) => <>{g.reference_no || "—"}<br />¥{(g.amount_cents / 100).toFixed(2)}</> },
          { title: "状态", render: (_, g) => state(g) },
          { title: "原因", render: (_, g) => <>{g.reason}{g.revoke_reason && <div>撤销 · {g.revoke_reason}</div>}</> },
          { title: "操作", render: (_, g) => !g.revoked_at && state(g) !== "已到期" && <Button type="link" danger onClick={() => open(g)}>撤销</Button> },
        ]} />
    </Card>
    <Modal title={revoke ? "撤销授权 · " + name(revoke.feature) : mode === "addon" ? "开通增值服务" : "特殊授权"}
      open={!!mode} confirmLoading={saving} onCancel={() => setMode(undefined)} onOk={save} okText={revoke ? "确认撤销" : "确认授权"}>
      <Form form={form} layout="vertical" initialValues={{ amount_cents: 0 }}>
        {!revoke && <>
          <Form.Item name="feature" label="权益" rules={[{ required: true }]}><Select options={keys.map(value => ({ value, label: name(value) }))} onChange={() => form.setFieldValue("value", undefined)} /></Form.Item>
          {mode === "override" && <Form.Item name="value" label={quota ? quota[1] + (quota[2] === 0 ? "（0 表示不限）" : "") : "覆盖套餐及增值服务"} rules={[{ required: true }]}>
            {quota ? <InputNumber min={quota[2]} max={quota[3]} precision={0} /> : <Select options={[{ value: 1, label: "开启" }, { value: 0, label: "关闭" }]} />}
          </Form.Item>}
          <Space wrap>
            <Form.Item name="starts_at" label="生效时间"><DatePicker showTime placeholder="立即生效" /></Form.Item>
            <Form.Item name="ends_at" label="截止时间"><DatePicker showTime placeholder="长期有效" /></Form.Item>
          </Space>
          <Form.Item name="amount_cents" label="合同金额（分）"><InputNumber min={0} precision={0} /></Form.Item>
          <Form.Item name="reference_no" label="合同 / 订单号" dependencies={["amount_cents"]} rules={[({getFieldValue}) => ({ required: getFieldValue("amount_cents") > 0, whitespace: true })]}><Input maxLength={128} /></Form.Item>
        </>}
        <Form.Item name="reason" label={revoke ? "撤销原因" : "授权原因"} rules={[{ required: true, whitespace: true, min: 5, max: 300 }]}><Input.TextArea rows={3} showCount maxLength={300} /></Form.Item>
      </Form>
    </Modal>
  </>;
}
