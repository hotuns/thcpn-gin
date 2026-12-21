import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, App, Button, Card, Col, DatePicker, Form, Input, InputNumber, Popconfirm, Row, Space, Switch, Table, Tag } from "antd";
import dayjs from "dayjs";
import { api, formatApiErrorText, type AssistantConfig, type AssistantUsage } from "@thcpn/api";

const key = ["admin", "settings", "assistant"];
const count = (n: number) => n.toLocaleString("zh-CN");
const beijingMonth = () => dayjs(new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 7) + "-01");

export function AdminAssistantSettings() {
  const { message } = App.useApp();
  const client = useQueryClient();
  const [form] = Form.useForm<AssistantConfig>();
  const [busy, setBusy] = useState(false);
  const config = useQuery({ queryKey: key, queryFn: api.admin.settings.assistant, refetchOnWindowFocus: false });
  const saved = config.data;
  const save = async (input?: AssistantConfig) => {
    setBusy(true);
    try {
      const value = input ? await api.admin.settings.saveAssistant(input) : await api.admin.settings.clearAssistant();
      client.setQueryData(key, value);
      form.setFieldsValue({ ...value, api_key: "" });
      void message.success(input ? "已保存智能观测助手设置" : "已清除配置，历史用量仍可查看");
    } catch (e) {
      void message.error(formatApiErrorText(e));
    } finally { setBusy(false); }
  };
  return <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
    <Card title="模型配置" loading={config.isLoading} extra={saved && <Tag color={saved.enabled ? "green" : "default"}>{saved.enabled ? "已启用" : "未启用"}</Tag>}>
      {config.error ? <Alert type="error" title={formatApiErrorText(config.error)} action={<Button onClick={() => void config.refetch()}>重试</Button>} /> :
        <Form layout="vertical" form={form} initialValues={saved} disabled={busy} onFinish={save} autoComplete="off">
          <Row gutter={16}>
            <Col xs={24} lg={12}>
              <Form.Item label="API 地址" name="endpoint" rules={[{ required: true, pattern: /^https:\/\/[^?#\s]+$/, message: "请输入公网 HTTPS 地址，不含查询参数" }]} extra="兼容 Chat Completions，须支持工具调用。支持基础地址或完整接口地址。">
                <Input placeholder="https://api.example.com/v1" maxLength={500} />
              </Form.Item>
            </Col>
            <Col xs={24} lg={12}>
              <Form.Item label="API Key" name="api_key" dependencies={["endpoint"]} rules={[({getFieldValue}) => ({
                validator: (_, value) => value?.trim() || (saved?.configured && saved.endpoint === getFieldValue("endpoint")?.trim().replace(/\/+$/, "")) ? Promise.resolve() : Promise.reject(new Error("首次配置或变更地址必须填写 API Key")),
              })]}>
                <Input.Password autoComplete="new-password" placeholder={saved?.configured ? "已加密保存，留空不变" : "请输入 API Key"} maxLength={4096} />
              </Form.Item>
            </Col>
            <Col xs={24} lg={12}><Form.Item label="模型名称" name="model" rules={[{required:true,whitespace:true,message:"请输入模型名称"}]}><Input maxLength={160} placeholder="填写供应商提供的模型 ID" /></Form.Item></Col>
            <Col xs={16} lg={8}><Form.Item label="每个组织每月成功提问次数" name="monthly_limit" extra="0 表示不限月次数，失败不扣次数" rules={[{required:true}]}><InputNumber min={0} max={1000000} precision={0} style={{width:"100%"}} /></Form.Item></Col>
            <Col xs={8} lg={4}><Form.Item label="用户端启用" name="enabled" valuePropName="checked"><Switch /></Form.Item></Col>
          </Row>
          <Space wrap><Button htmlType="submit" type="primary" loading={busy}>保存配置</Button>
            {saved?.configured && <Popconfirm title="停用并清除模型配置？" description="将删除 API Key，不影响历史用量统计。" onConfirm={() => save()}><Button danger>清除配置</Button></Popconfirm>}
          </Space>
        </Form>}
    </Card>
    <Usage />
  </Space>;
}

function Usage() {
  const [month, setMonth] = useState(beijingMonth);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const period = month.format("YYYY-MM");
  const report = useQuery({ queryKey: [...key, "usage", period, search, page], queryFn: () => api.admin.settings.assistantUsage(period, search, page) });
  return <Card title="组织用量（北京时间）">
    <Space wrap style={{marginBottom:16}}>
      <DatePicker picker="month" allowClear={false} value={month} format="YYYY-MM" onChange={date => {if(date) setMonth(date);setPage(1);}} />
      <Input.Search placeholder="搜索组织名称" allowClear onSearch={s => {setSearch(s.trim());setPage(1);}} />
      <Button onClick={() => void report.refetch()} loading={report.isFetching}>刷新</Button>
    </Space>
    {report.error ? <Alert type="error" title={formatApiErrorText(report.error)} /> : <Table<AssistantUsage> rowKey="workspace_id" size="small" scroll={{x:1100}} loading={report.isFetching} dataSource={report.data?.items}
      pagination={{current:page,pageSize:20,showSizeChanger:false,total:report.data?.total,onChange:setPage}} columns={[
        {title:"组织",dataIndex:"name",fixed:"left",width:190},
        {title:"提问",dataIndex:"questions",render:count},
        {title:"成功",dataIndex:"succeeded",render:count},
        {title:"失败",render:(_,r)=>count(r.questions-r.succeeded-r.pending)},
        {title:"进行中",dataIndex:"pending",render:count},
        {title:"调用次数",dataIndex:"calls",render:count},
        {title:"输入 Token",dataIndex:"input_tokens",render:count},
        {title:"输出 Token",dataIndex:"output_tokens",render:count},
        {title:"总 Token",render:(_,r)=>count(r.input_tokens+r.output_tokens)},
        {title:"未返回用量",dataIndex:"unmetered",render:count},
        {title:"最近提问",dataIndex:"last_at",render:(time?:string)=>time ? new Date(time).toLocaleString("zh-CN",{timeZone:"Asia/Shanghai",hour12:false}) : "—"},
      ]} />}
  </Card>;
}
