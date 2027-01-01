import { useState } from "react";
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { App, Alert, Button, Drawer, Form, Input, Modal, Segmented, Space, Table, Tabs, Tag } from "@thcpn/admin-ui";
import { api, deviceTopologyRoleLabel, formatApiErrorText, type DemoAccount, type DemoAccountDevice, type DemoPoolDevice } from "@thcpn/api";
import { PageHeader, Panel } from "@thcpn/ui";
import { KeyRound, ListChecks, Plus, Settings2 } from "lucide-react";

const accountsKey = ["admin", "demo-accounts"];
const poolKey = ["admin", "demo-pool"];
const pageSize = 20;

export function AdminDemoAccountsPage() {
  const { message } = App.useApp();
  const client = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<DemoAccount>();
  const [resetFor, setResetFor] = useState<DemoAccount>();
  const [createForm] = Form.useForm();
  const [resetForm] = Form.useForm();
  const accounts = useQuery({ queryKey: accountsKey, queryFn: api.admin.demoAccounts.list });
  const reload = () => client.invalidateQueries({ queryKey: accountsKey });
  const onError = (error: unknown) => { message.error(formatApiErrorText(error)); };
  const create = useMutation({
    mutationFn: api.admin.demoAccounts.create,
    onSuccess: () => {
      setCreating(false);
      createForm.resetFields();
      message.success("演示账号已创建");
      return reload();
    },
    onError,
  });
  const reset = useMutation({
    mutationFn: ({ userId, password }: {userId: string; password: string}) => api.admin.demoAccounts.resetPassword(userId, password),
    onSuccess: () => {
      setResetFor(undefined);
      resetForm.resetFields();
      message.success("密码已重置，旧会话已失效");
    },
    onError,
  });
  const status = useMutation({
    mutationFn: (row: DemoAccount) => api.admin.demoAccounts.update(row.user_id, {status: row.status === "active" ? "disabled" : "active"}),
    onSuccess: reload, onError,
  });
  const accountTable = accounts.isError
    ? <Alert type="error" showIcon message={formatApiErrorText(accounts.error)} action={<Button onClick={() => accounts.refetch()}>重试</Button>} />
    : <Table<DemoAccount> rowKey="user_id" loading={accounts.isLoading} dataSource={accounts.data?.items ?? []}
        pagination={false} scroll={{ x: 780 }} columns={[
          {title: "账号", render: (_, r) => <><strong>{r.name}</strong><div className="cell-sub mono">{r.username}</div></>},
          {title: "演示空间", dataIndex: "workspace_name"},
          {title: "已选设备", render: (_, r) => r.device_count + " 台"},
          {title: "状态", render: (_, r) => <Tag color={r.status === "active" ? "green" : "default"}>{r.status === "active" ? "启用" : "停用"}</Tag>},
          {title: "操作", width: 320, render: (_, r) => <Space>
            <Button icon={<Settings2 size={14}/>} onClick={() => setSelected(r)}>设备清单</Button>
            <Button disabled={status.isPending} onClick={() => status.mutate(r)}>{r.status === "active" ? "停用" : "启用"}</Button>
            <Button icon={<KeyRound size={14}/>} onClick={() => setResetFor(r)}>重置密码</Button>
          </Space>},
        ]}/>;
  return <>
    <PageHeader title="演示账号" description="销售人员各自选择演示设备和设置演示名称，真实设备只读。"
      actions={<Button type="primary" icon={<Plus size={15}/>} onClick={() => setCreating(true)}>创建演示账号</Button>}/>
    <Panel className="demo-accounts-panel">
      <Tabs items={[
        {key: "accounts", label: "演示账号", children: accountTable},
        {key: "pool", label: "公共设备池", children: <DeviceCatalog/>},
      ]}/>
    </Panel>
    <Modal title="创建演示账号" open={creating} confirmLoading={create.isPending} onCancel={() => { setCreating(false); createForm.resetFields(); }} onOk={() => createForm.submit()}>
      <Form form={createForm} layout="vertical" onFinish={v => create.mutate(v)}>
        <Form.Item name="username" label="登录用户名" rules={[{required: true, min: 3}]}><Input autoComplete="off"/></Form.Item>
        <Form.Item name="name" label="显示名称" rules={[{required: true, whitespace: true}]}><Input/></Form.Item>
        <Form.Item name="password" label="密码" rules={[{required: true, min: 8}]}><Input.Password autoComplete="new-password"/></Form.Item>
      </Form>
    </Modal>
    <Modal title={`重置 ${resetFor?.username ?? ""} 的密码`} open={!!resetFor} confirmLoading={reset.isPending}
      onCancel={() => { setResetFor(undefined); resetForm.resetFields(); }} onOk={() => resetForm.submit()}>
      <Alert type="warning" showIcon message="保存后该账号的所有旧会话立即失效。"/>
      <Form form={resetForm} layout="vertical" style={{marginTop: 16}} onFinish={v => resetFor && reset.mutate({userId: resetFor.user_id, password: v.password})}>
        <Form.Item name="password" label="新密码" rules={[{required: true, min: 8}]}><Input.Password autoComplete="new-password"/></Form.Item>
      </Form>
    </Modal>
    <Drawer size="large" title={`${selected?.name ?? ""} · 设备清单`} open={!!selected} onClose={() => setSelected(undefined)} destroyOnHidden>
      {selected && <DeviceCatalog key={selected.user_id} account={selected}/>}
    </Drawer>
  </>;
}

type Row = DemoAccountDevice | DemoPoolDevice;

function DeviceCatalog({ account }: {account?: DemoAccount}) {
  const { message, modal } = App.useApp();
  const client = useQueryClient();
  const [q, setQ] = useState("");
  const [scope, setScope] = useState<"all" | "pool">("all");
  const [page, setPage] = useState(1);
  const offset = (page - 1) * pageSize;
  const data = useQuery<{items: Row[]; total?: number}>({
    queryKey: account ? [...accountsKey, account.user_id, "devices", q, page] : [...poolKey, scope, q, page],
    queryFn: () => account
      ? api.admin.demoAccounts.devices(account.user_id, q, pageSize, offset)
      : api.admin.demoPool.list(scope, q, pageSize, offset),
  });
  const summary = useQuery({
    queryKey: [...accountsKey, account?.user_id, "pool-selection"],
    queryFn: account ? () => api.admin.demoAccounts.poolSummary(account.user_id) : skipToken,
  });
  const refreshCatalogs = () => Promise.all([
    client.invalidateQueries({queryKey: accountsKey}),
    client.invalidateQueries({queryKey: poolKey}),
  ]);
  const selectPool = useMutation({
    mutationFn: api.admin.demoAccounts.selectPool,
    onSuccess: ({ total, added }) => {
      message.success(`公共池共 ${total} 台，新增 ${added} 台，跳过已选 ${total - added} 台`);
    },
    onError: error => { message.error(formatApiErrorText(error)); },
    onSettled: refreshCatalogs,
  });
  const change = useMutation({
    mutationFn: async (row: Row) => {
      if (account) {
        const action = row.selected ? api.admin.demoAccounts.removeDevice : api.admin.demoAccounts.addDevice;
        return action(account.user_id, row.id);
      }
      if ("in_pool" in row) return row.in_pool ? api.admin.demoPool.withdraw(row.id) : api.admin.demoPool.add(row.id);
    },
    onSuccess: () => {
      message.success(account ? "账号设备清单已更新" : "公共设备池已更新");
      if (!account && scope === "pool" && page > 1 && data.data?.items.length === 1) setPage(page - 1);
    },
    onError: error => { message.error(formatApiErrorText(error)); },
    onSettled: refreshCatalogs,
  });
  const busy = change.isPending || selectPool.isPending;
  function confirmSelectPool() {
    if (!account || !summary.data || busy) return;
    const { total, selected } = summary.data;
    modal.confirm({
      title: "全选公共设备池",
      content: <>
        <p>为「{account.name}（{account.username}）」选择公共池内全部设备，不受当前搜索和分页影响。</p>
        <p>池内共 {total} 台，已选 {selected} 台，预计新增 <strong>{total - selected} 台</strong>。</p>
        <div>保留已有分配和演示名称。本次新增的设备移出公共池后会自动撤回，以后入池的设备需另行选择。</div>
      </>,
      okText: "确认全选",
      cancelText: "取消",
      onOk: () => selectPool.mutateAsync(account.user_id),
    });
  }
  function action(row: Row) {
    const inPool = "in_pool" in row && row.in_pool;
    const removing = account ? row.selected : inPool;
    const label = account ? (removing ? "移出" : "单独分配") : (removing ? "移出设备池" : "加入设备池");
    const count = "selection_count" in row ? row.selection_count ?? 0 : 0;
    const content = account
      ? removing ? `仅移出“${account.name}”的演示引用和名称。若设备仍在公共池，该账号可再次选择。`
        : `仅分配给“${account.name}”。这项分配独立于公共池，移出公共池后仍会保留。`
      : removing ? `当前有 ${count} 个账号从公共池选择了这台设备。移出后将撤回所有来自公共池的引用及其演示名称，保留管理员单独分配的记录。`
        : "所有销售演示账号都可选择并查看该设备的数据、图片和当前网关节点。请确认这些内容可用于演示。";
    return <Button danger={removing} type={removing ? "default" : "primary"} disabled={busy}
      onClick={() => modal.confirm({title: `${label} · ${row.name}`, content, okText: label, okButtonProps: {danger: removing},
        onOk: () => change.mutateAsync(row),
      })}>{label}</Button>;
  }
  return <>
    <div style={{padding: account ? "0 0 16px" : 16}}>
      <Alert showIcon type="info" message={account
        ? "单独分配只对该账号生效。移出不会解绑真实设备。"
        : "加入公共池后，销售人员可自行选择。已单独分配的设备不会自动公开。"} />
      <div style={{display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12, marginTop: 12}}>
        {!account && <Segmented value={scope} options={[{label:"全部设备", value:"all"}, {label:"池内设备",value:"pool"}]}
          onChange={value => { setScope(value === "pool" ? "pool" : "all"); setPage(1); }}/>}
        <Input.Search allowClear placeholder="搜索设备名称或资产编号" style={{width:"min(320px, 72vw)"}}
          onSearch={v => { setQ(v.trim()); setPage(1); }}/>
        {account && <Space wrap style={{marginInlineStart: "auto"}}>
          {summary.isError
            ? <Button type="link" onClick={() => summary.refetch()}>公共池加载失败，重试</Button>
            : summary.data && <span className="cell-sub">{summary.data.total
              ? `池内已选 ${summary.data.selected} / ${summary.data.total} 台`
              : "公共设备池为空"}</span>}
          <Button type="primary" icon={<ListChecks size={15}/>} loading={summary.isLoading || selectPool.isPending}
            disabled={busy || summary.isFetching || summary.isError || !summary.data || summary.data.selected >= summary.data.total}
            onClick={confirmSelectPool}>全选公共设备池</Button>
        </Space>}
      </div>
    </div>
    {data.isError ? <Alert type="error" showIcon message={formatApiErrorText(data.error)} action={<Button onClick={() => data.refetch()}>重试</Button>}/>
      : <Table<Row> rowKey="id" loading={data.isFetching} dataSource={data.data?.items ?? []} scroll={{x: 710}}
        columns={[
          {title:"设备", render: (_,r) => <><strong>{r.name}</strong><div className="cell-sub mono">{r.asset_no || "—"}</div>{r.demo_name && <div className="cell-sub">演示名称 · {r.demo_name}</div>}</>},
          {title:"类型", render: (_,r) => deviceTopologyRoleLabel(r.device_type)},
          {title:"所属组织", render: (_,r) => r.source_workspace_name || "未分配"},
          {title:account ? "分配方式" : "池内状态", render: (_,r) => account
            ? r.selected ? <Tag color={r.from_pool ? "blue" : "green"}>{r.from_pool ? "公共设备池" : "单独分配"}</Tag> : "—"
            : "in_pool" in r && r.in_pool ? <Tag color="blue">已加入 · {r.selection_count ?? 0} 人已选</Tag> : "未加入"},
          {title:"操作",width:126,fixed:"right",render:(_,r) => action(r)},
        ]}
        pagination={{current:page, pageSize, total:data.data?.total ?? 0, onChange:setPage, showSizeChanger:false, showTotal:n => `共 ${n} 台`}}/>}
  </>;
}
