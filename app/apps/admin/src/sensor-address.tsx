import { useState } from "react";
import { Alert, App, Button, Modal, Space, Table } from "@thcpn/admin-ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, formatApiError, type SensorTemplateCandidate } from "@thcpn/api";

export function MergeTemplates() {
  const [open, setOpen] = useState(false);
  const [keep, setKeep] = useState<Record<number, number>>({});
  const client = useQueryClient();
  const { modal, message } = App.useApp();
  const query = useQuery({ queryKey: ["admin", "sensor-templates", "duplicates"], queryFn: api.admin.duplicateSensorTemplates, enabled: open });
  const merge = useMutation({
    mutationFn: ({id, group}: {id: number; group: SensorTemplateCandidate[]}) => api.admin.mergeSensorTemplates(id, group),
    onSuccess: () => {
      void client.invalidateQueries({ predicate: q => q.queryKey.some(k => typeof k === "string" && k.includes("sensor-templates")) });
      setKeep({});
      message.success("已合并模板");
    },
    onError: error => { message.error(formatApiError(error).message); void query.refetch(); },
  });
  return <>
    <Button onClick={() => { setKeep({}); setOpen(true); }}>检查重复模板</Button>
    <Modal open={open} title="合并 Modbus 模板" footer={null} width={760} onCancel={() => setOpen(false)}>
      <Alert type="info" message="选择每组中要保留的模板。其余仅停用，可重新启用。已有设备配置保持不变。" />
      {query.isFetching ? <p>正在比对协议与指标…</p> : query.error ? <Alert type="error" message={formatApiError(query.error).message} /> :
        query.data?.groups.length ? query.data.groups.map(group => {
          const first = group[0];
          const id = keep[first.id];
          return <div key={first.id} style={{ marginTop: 20 }}>
            <Table<SensorTemplateCandidate> size="small" rowKey="id" dataSource={group} pagination={false} scroll={{ x: 620, y: 260 }}
              rowSelection={{ type: "radio", selectedRowKeys: id ? [id] : [], onChange: keys => setKeep({ ...keep, [first.id]: Number(keys[0]) }) }}
              columns={[{ title: "模板", render: (_, x) => x.sensor_type + " #" + x.id }, { title: "说明", dataIndex: "description" },
                { title: "地址", dataIndex: "address", width: 70 }, { title: "请求命令", dataIndex: "command" }]} />
            <Button style={{ marginTop: 8 }} disabled={!id || merge.isPending} onClick={() => modal.confirm({
              title: "保留模板 #" + id + "，停用同组其余 " + (group.length-1) + " 个模板？",
              okText: "确认合并", onOk: () => merge.mutateAsync({ id, group }),
            })}>保留选中模板并合并</Button>
          </div>;
        }) : <p>未找到可安全合并的模板。</p>}
    </Modal>
  </>;
}
