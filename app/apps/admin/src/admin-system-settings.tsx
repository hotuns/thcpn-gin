import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, App, Button, Card, Col, Form, Input, InputNumber, Modal, Row, Space, Switch, Select, Table, Tag, Typography } from "antd";
import { api, formatApiError, formatApiErrorText, type SystemSettingField, type SystemSettingsChange } from "@thcpn/api";
import { adminEdition } from "./edition";

const diffColumns = [
    { title: "配置项", dataIndex: "label" }, { title: "修改前", dataIndex: "before", render: (value: string | number) => <span style={{ wordBreak: "break-all" }}>{value}</span> }, { title: "修改后", dataIndex: "after", render: (value: string | number) => <span style={{ wordBreak: "break-all" }}>{value}</span> }, { title: "单位", dataIndex: "unit" },
  ];

const key = ["admin", "system-settings"];
export function AdminSystemSettings() {
  const { message } = App.useApp();
  const client = useQueryClient();
  const [form] = Form.useForm<Record<string, number>>();
  const [active, setActive] = useState("查询与展示");
  const [confirmation, setConfirmation] = useState<Record<string, number> | null>(null);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const edited = useRef(new Set<string>());
  const query = useQuery({ queryKey: key, queryFn: api.admin.settings.get });
  useEffect(() => {
    if (query.data) form.setFieldsValue(Object.fromEntries(
      Object.entries(query.data.values).filter(([name]) => !edited.current.has(name)),
    ));
  }, [query.data, form]);
  const fields = (query.data?.fields ?? []).filter(
    field => adminEdition.showBillingSettings || field.group !== "套餐参数",
  );
  const groups = [...new Set(fields.map(field => field.group))];
  const currentGroup = groups.includes(active) ? active : groups[0];
  const currentFields = fields.filter(field => field.group === currentGroup);
  const changes = (values: Record<string, number>) => currentFields.filter(field => values[field.key] !== query.data?.values[field.key]).map(field => ({ ...field, before: query.data?.values[field.key], after: values[field.key] }));
  const submit = async () => {
    try {
      const values = await form.validateFields(currentFields.map(field => field.key));
      const modified = changes(values);
      if (!modified.length) { void message.info("本组配置没有变化"); return; }
      setReason(""); setConfirmation(Object.fromEntries(modified.map(field => [field.key, field.after])));
    } catch { /* Ant Design displays validation errors next to the inputs. */ }
  };
  const save = async () => {
    if (!confirmation) return;
    setSaving(true);
    try {
      const result = await api.admin.settings.update(confirmation, reason.trim());
      for (const field of Object.keys(confirmation)) edited.current.delete(field);
      client.setQueryData(key, result);
      await client.invalidateQueries({ queryKey: [...key, "history"] });
      setConfirmation(null); void message.success("配置已保存，新请求和新导出任务使用新值");
    } catch (error) { void message.error(formatApiErrorText(error)); }
    finally { setSaving(false); }
  };
  const fieldHelp = (field: SystemSettingField) => {
    if (field.key === "billing_enabled") return "关闭后取消套餐门槛和下载额度限制。开放 API 的授权、密钥上限和调用频率，以及查询、上传等系统参数仍生效。";
    if (field.key === "password_max_bytes") return "bcrypt 最大支持 72 字节；英文和数字各占 1 字节，中文通常占 3 字节。";
    if (field.key === "export_points" || field.key === "query_points") return "数值越大，查询耗时和内存占用越高。";
    if (field.key.endsWith("ttl_seconds")) return "只影响新发送的验证码，已发送验证码的过期时间不变。";
    if (field.key === "password_lock_minutes") return "只影响新触发的锁定，不改变已有锁定的解除时间。";
    if (field.key === "export_ttl_hours") return "只影响新建任务，已有文件的过期时间不变。";
    if (field.key === "public_history_hours") return "公开页面只能访问该时间窗口内的数据。";
    return `启动默认值 ${query.data?.defaults[field.key]} ${field.unit}`;
  };
  const changeRows = confirmation ? fields.filter(field => field.key in confirmation).map(field => ({ ...field, before: query.data?.values[field.key], after: confirmation[field.key] })) : [];
  const restoreDefaults = () => {
    if (!query.data) return;
    for (const field of currentFields) edited.current.add(field.key);
    form.setFieldsValue(Object.fromEntries(currentFields.map(field => [field.key, query.data!.defaults[field.key]])));
  };
  return <Card title="业务参数" extra={<Space>{query.data && <Tag>版本 {query.data.version}</Tag>}<Button loading={query.isFetching} onClick={() => void query.refetch()}>刷新配置</Button></Space>} loading={query.isLoading}>
    {query.error ? <Alert type="error" message={formatApiError(query.error).message} action={<Button onClick={() => void query.refetch()}>重试</Button>} /> : <>
      <Space wrap style={{ marginBottom: 20 }}>
        <Typography.Text>参数组</Typography.Text>
        <Select aria-label="参数组" value={currentGroup} onChange={setActive} style={{ minWidth: 180 }}
          options={groups.map(group => ({ value: group, label: group }))} />
      </Space>
      {currentGroup === "套餐参数" && <Alert type="info" message={query.data?.billing_enabled ? "套餐限制已启用。组织特殊授权优先于增值服务和套餐默认值。" : "当前未启用套餐限制。开放 API 的授权和密钥上限仍生效。"} style={{ marginBottom: 16 }} />}
      <Form form={form} layout="vertical" preserve onValuesChange={values => Object.keys(values).forEach(name => edited.current.add(name))}>
        <Row gutter={[24, 0]}>{currentFields.map(field => <Col key={field.key} xs={24} xl={12}><Form.Item name={field.key} label={`${field.label}（${field.unit}）`} extra={fieldHelp(field)} getValueProps={field.kind === "switch" ? (value: number) => ({ checked: value === 1 }) : undefined} getValueFromEvent={field.kind === "switch" ? (checked: boolean) => checked ? 1 : 0 : undefined} rules={[{ required: true, message: "请输入配置值" }, { type: "integer", min: field.min, max: field.max, message: `请输入 ${field.min}–${field.max} 的整数` }]}>
          {field.kind === "switch" ? <Switch checkedChildren="启用" unCheckedChildren="关闭" /> : <InputNumber min={field.min} max={field.max} precision={0} controls style={{ width: "100%" }} />}
        </Form.Item></Col>)}</Row>
        <Space><Button type="primary" disabled={!query.data || saving} onClick={() => void submit()}>保存本组配置</Button><Button disabled={!query.data || saving} onClick={restoreDefaults}>填入本组启动默认值</Button></Space>
      </Form>
    </>}
    <Modal open={!!confirmation} title="确认修改系统配置" width={760} confirmLoading={saving} okText="确认保存" cancelText="取消" okButtonProps={{ disabled: reason.trim().length < 5 }} onCancel={() => !saving && setConfirmation(null)} onOk={() => void save()}>
      <Table size="small" rowKey="key" dataSource={changeRows} columns={diffColumns} pagination={false} />
      <Form layout="vertical" style={{ marginTop: 16 }}><Form.Item required label="修改原因（至少 5 个字符）"><Input.TextArea value={reason} maxLength={500} showCount rows={3} onChange={event => setReason(event.target.value)} /></Form.Item></Form>
    </Modal>
  </Card>;
}

export function SettingsHistory() {
  const query = useQuery({ queryKey: key, queryFn: api.admin.settings.get });
  const history = useQuery({ queryKey: [...key, "history"], queryFn: api.admin.settings.history });
  const fields = (query.data?.fields ?? []).filter(field => adminEdition.showBillingSettings || field.group !== "套餐参数");
  const historyDiff = (item: SystemSettingsChange) => [
    ...fields.filter(field => item.before[field.key] !== item.after[field.key]).map(field => ({ ...field, before: item.before[field.key], after: item.after[field.key] })),
    ...(item.before_public_base_url !== item.after_public_base_url ? [{ key: "public_base_url", label: "用户端访问地址", unit: "—", before: item.before_public_base_url || "使用前端默认地址，未配置时随当前访问地址", after: item.after_public_base_url || "使用前端默认地址，未配置时随当前访问地址" }] : []),
  ];
  return <Card title="最近 50 次配置修改" extra={<Button onClick={() => void Promise.all([history.refetch(), query.refetch()])}>刷新</Button>}>
    {query.isError && <Alert type="error" title={formatApiError(query.error).message} />}
      {history.error ? <Alert type="error" message={formatApiError(history.error).message} /> : <Table rowKey="id" loading={history.isLoading || query.isLoading} dataSource={history.data?.items ?? []} pagination={{ pageSize: 10 }} expandable={{ expandedRowRender: item => <Table size="small" rowKey="key" dataSource={historyDiff(item)} columns={diffColumns} pagination={false} /> }} columns={[
        { title: "时间", dataIndex: "created_at", render: value => new Date(value).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" }) },
        { title: "修改人", dataIndex: "actor_name" }, { title: "原因", dataIndex: "reason" },
      ]} />}
  </Card>;
}
