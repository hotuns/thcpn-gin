import { useState } from "react";
import { App, Alert, Button, Modal, Space, Table } from "antd";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, formatApiError, type AutoBindRecovery } from "@thcpn/api";

export function AutoBindRecoveryButton({deviceId}: {deviceId: string}) {
  const {modal} = App.useApp();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<React.Key[]>([]);
  const [result, setResult] = useState("");
  const query = useQuery({
    queryKey: ["admin", "device", deviceId, "auto-bind-recoveries"],
    queryFn: () => api.admin.autoBindRecoveries(deviceId),
    enabled: open, refetchOnWindowFocus: false, retry: false,
  });
  const rows = query.isError ? [] : query.data?.items ?? [];
  const chosen = rows.filter(row => selected.includes(row.candidate.id) && !row.occupied);
  function confirm(items: AutoBindRecovery[]) {
    modal.confirm({
      title: "确认恢复自动绑定？",
      content: <Space orientation="vertical">
        <div style={{maxHeight:160,overflow:"auto"}}>{items.map(({candidate:c}) =>
          <div key={c.id}>序号 {c.node_index} · {c.node_sn}</div>)}</div>
        {items.some(row => row.blocked) && <Alert type="warning" title="解除物理节点的解绑保护会影响所有网关，其他网关也可能先收到上报并绑定。"/>}
        <div>仅清除本网关对应序号和 SN 的忽略记录。等待下一次带 SN 上报时自动绑定，本次不下发配置。</div>
      </Space>,
      okText: "确认恢复", cancelText: "取消",
      async onOk() {
        setBusy(true);
        const errors: string[] = [];
        try {
          for (const {candidate} of items) {
            try {
              const response = await api.admin.restoreAutoBind(deviceId, candidate);
              if (!response.restored) throw new Error("请刷新核对状态");
            } catch (error) {
              errors.push(`序号 ${candidate.node_index} · ${candidate.node_sn}：${formatApiError(error).message}`);
            }
          }
          setSelected([]);
          setResult([`已恢复 ${items.length-errors.length} 项，失败 ${errors.length} 项`, ...errors].join("\n"));
          await client.invalidateQueries({queryKey:["admin","device",deviceId]});
        } finally { setBusy(false); }
      }
    });
  }
  return <>
    <Button onClick={() => {setOpen(true);setSelected([]);setResult("");}}>恢复自动绑定</Button>
    <Modal title="恢复自动绑定" width={780} open={open} closable={!busy} onCancel={() => !busy && setOpen(false)}
      footer={<Space>
        <Button disabled={busy} loading={query.isFetching} onClick={() => {setSelected([]);void query.refetch();}}>刷新</Button>
        <Button type="primary" disabled={!chosen.length || query.isFetching || busy} onClick={() => confirm(chosen)}>恢复所选（{chosen.length}）</Button>
      </Space>}>
      {query.error && <Alert type="error" title={formatApiError(query.error).message}/>}
      {result && <Alert style={{whiteSpace:"pre-line"}} title={result}/>}
      <Table<AutoBindRecovery> size="small" rowKey={row => row.candidate.id} dataSource={rows}
        loading={busy || query.isFetching} locale={{emptyText:"暂无可恢复记录"}} pagination={{pageSize:10,hideOnSinglePage:true}}
        rowSelection={{selectedRowKeys:selected,onChange:keys=>setSelected(keys),getCheckboxProps:row=>({disabled:row.occupied})}}
        columns={[
          {title:"序号",dataIndex:["candidate","node_index"]},
          {title:"节点 SN",dataIndex:["candidate","node_sn"]},
          {title:"原因",render:(_,row)=>[row.blocked && "手动解绑",row.ignored && "已忽略",row.occupied && "序号已占用"].filter(Boolean).join(" · ")},
          {title:"操作",render:(_,row)=><Button size="small" disabled={row.occupied || busy || query.isFetching} onClick={()=>confirm([row])}>恢复</Button>}
        ]}/>
    </Modal>
  </>;
}
