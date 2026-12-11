import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Alert, Input, Space, Table } from "@thcpn/admin-ui";
import { api, formatApiErrorText } from "@thcpn/api";

export function BoundDevices({ scope, id }: { scope: "users" | "workspaces"; id: string }) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const query = useQuery({ queryKey: ["admin", scope, id, "bound-devices", page, search],
    queryFn: () => api.admin.boundDevices(scope, id, page, search) });
  return <Space direction="vertical" style={{width:"100%"}}>
    <Input.Search allowClear placeholder="搜索设备名称或资产编号" onSearch={value => {setPage(1);setSearch(value.trim());}} />
    {query.isError ? <Alert type="error" message={formatApiErrorText(query.error)} /> :
    <Table rowKey="id" loading={query.isFetching} dataSource={query.data?.items ?? []}
      pagination={{ current:page, pageSize:20, total:query.data?.total, showSizeChanger:false, onChange:setPage, showTotal:n => `共 ${n} 台` }}
      columns={[
        {title:"设备名称", render:(_,row) => <Link to={`/admin/devices/${row.id}`}>{row.name}</Link>},
        {title:"资产编号",dataIndex:"asset_no"}, {title:"所属组织", render:(_,row) => scope === "users" && row.workspace_id ? <Link to={`/admin/workspaces/${row.workspace_id}?tab=devices`}>{row.workspace}</Link> : row.workspace},
        {title:"绑定时间（北京时间）",dataIndex:"assigned_at",render:(v:string)=>new Date(v).toLocaleString("zh-CN",{timeZone:"Asia/Shanghai",hour12:false})}
      ]} />}
  </Space>;
}
