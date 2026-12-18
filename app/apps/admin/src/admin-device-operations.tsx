import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, App, Button, Empty, Form, Input, Modal, Pagination, Spin, Tabs, Timeline, Typography } from "antd";
import { api, formatApiErrorText } from "@thcpn/api";
import { AdminDeviceMaintenance } from "./admin-device-maintenance";
import { InspectionEvents } from "./admin-inspection";
import { opsTime } from "./admin-device-ops-model";

export function DeviceOperations({ deviceId }: { deviceId: string }) {
  const [params, setParams] = useSearchParams();
  const items = [
    { key: "inspection", label: "巡检异常", children: <div className="admin-device-subtab-body"><InspectionEvents deviceId={deviceId} /></div> },
    { key: "visits", label: "维护记录", children: <AdminDeviceMaintenance deviceId={deviceId} /> },
    { key: "history", label: "设备履历", children: <div className="admin-device-subtab-body"><DeviceHistory deviceId={deviceId} /></div> },
  ];
  return <Tabs className="admin-device-subtabs" items={items} destroyOnHidden activeKey={items.find(item => item.key === params.get("ops"))?.key ?? "inspection"}
    onChange={key => setParams(prev => { const next = new URLSearchParams(prev); next.set("ops", key); return next; }, { replace: true })} />;
}

function DeviceHistory({ deviceId }: { deviceId: string }) {
  const [page, setPage] = useState(1);
  const history = useQuery({ queryKey: ["admin", "device", deviceId, "history", page], queryFn: () => api.admin.deviceHistory(deviceId, page) });
  if (history.isError) return <Alert type="error" title={formatApiErrorText(history.error)} action={<Button onClick={() => history.refetch()}>重试</Button>} />;
  if (!history.data) return <Spin />;
  if (!history.data.items.length) return <Empty description="暂无履历" />;
  return <>
    <Timeline items={history.data.items.map(item => ({
      content: <div style={{ overflowWrap: "anywhere" }}><strong>{item.title}</strong> · {opsTime(item.at)} {item.actor}
        {item.detail && <div style={{ whiteSpace: "pre-wrap" }}><Typography.Text type="secondary">{item.detail}</Typography.Text></div>}
      </div>,
    }))} />
    <Pagination current={page} onChange={setPage} pageSize={50} total={history.data.total} hideOnSinglePage showSizeChanger={false} />
  </>;
}

export function ReturnToStock({ deviceId, name }: { deviceId: string; name: string }) {
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const { message } = App.useApp();
  const save = useMutation({
    mutationFn: (note: string) => api.admin.updateLifecycle(deviceId, { lifecycle_status: "inbound", return_to_stock: true, note }),
    onSuccess: () => {
      void message.success("设备已回收入库");
      setOpen(false);
      for (const queryKey of [["admin", "devices"], ["admin", "device", deviceId], ["admin", "device-inspection"], ["admin", "device-map"]]) {
        void client.invalidateQueries({queryKey});
      }
    },
    onError: error => void message.error(formatApiErrorText(error)),
  });
  return <>
    <Button onClick={() => setOpen(true)}>回收入库</Button>
    <Modal title={"回收入库 · " + name} open={open} destroyOnHidden onCancel={() => !save.isPending && setOpen(false)}
      okText="确认回收" confirmLoading={save.isPending} okButtonProps={{ danger: true, htmlType: "submit", form: "return-device" }}>
      <Alert type="warning" showIcon title="设备将转为待安装，解除当前组织分配并退出巡检。" description="交付档案将归档，保留历史数据和正式观测时间。为保护已有数据，不能直接转给其他组织。" />
      <Form id="return-device" layout="vertical" style={{marginTop:16}} disabled={save.isPending} onFinish={({ note }) => save.mutate(note)}>
        <Form.Item name="note" label="回收原因" rules={[{required:true, whitespace:true, message:"请填写回收原因"}]}><Input.TextArea maxLength={450} rows={3} /></Form.Item>
      </Form>
    </Modal>
  </>;
}
