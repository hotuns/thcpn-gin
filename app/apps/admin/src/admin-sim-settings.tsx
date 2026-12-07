import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, App, Button, Card, Form, Input, Popconfirm, Space, Tag } from "antd";
import { api, formatApiErrorText } from "@thcpn/api";

const key = ["admin", "settings", "tibiot"];
export function AdminSIMSettings() {
  const client = useQueryClient();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const query = useQuery({ queryKey: key, queryFn: api.admin.settings.sim, refetchOnWindowFocus: false });
  const save = async (input?: {username: string; password: string}) => {
    setSaving(true);
    try {
      const updated = input ? await api.admin.settings.saveSIM(input) : await api.admin.settings.clearSIM();
      client.setQueryData(key, updated);
      form.setFieldsValue({username: updated.username, password: ""});
      await client.invalidateQueries({queryKey: ["admin", "sim-usage"]});
      void message.success(input ? "物联卡接口配置已保存" : "已清除物联卡接口配置");
    } catch (error) {
      void message.error(formatApiErrorText(error));
    } finally {
      setSaving(false);
    }
  };
  const configured = query.data?.configured;
  return <Card title="TiBiot 物联卡接口" loading={query.isLoading}
    extra={query.data && <Tag color={configured ? "green" : "default"}>{configured ? "已配置" : "未配置"}</Tag>}>
    {query.error ? <Alert type="error" title={formatApiErrorText(query.error)}
      action={<Button onClick={() => void query.refetch()}>重试</Button>} /> :
    <Form form={form} layout="vertical" style={{maxWidth: 480}} disabled={saving}
      initialValues={{username: query.data?.username}} onFinish={save} autoComplete="off">
      <Form.Item name="username" label="接口账号" rules={[{required: true, whitespace: true, message: "请输入接口账号"}]}>
        <Input maxLength={128} autoComplete="off" />
      </Form.Item>
      <Form.Item name="password" label="接口密码" rules={[{required: true, whitespace: true, message:"请输入接口密码"}]}>
        <Input.Password maxLength={512} autoComplete="new-password" placeholder={configured ? "已保存，更新时请重新输入密码" : "请输入 TiBiot 接口密码"} />
      </Form.Item>
      <Space>
        <Button htmlType="submit" type="primary" loading={saving}>保存配置</Button>
        {configured && <Popconfirm title="清除物联卡接口配置？" description="清除后所有设备将无法查询物联卡流量，设备采集不受影响。"
          okText="确认清除" cancelText="取消" onConfirm={() => save()}>
          <Button danger>清除配置</Button>
        </Popconfirm>}
      </Space>
    </Form>}
  </Card>;
}
