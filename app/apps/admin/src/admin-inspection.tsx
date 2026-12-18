import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, App, Button, Card, Col, DatePicker, Form, Input, InputNumber, Modal, Row, Select, Space, Statistic, Switch, Table, Tabs, Tag, Typography } from "antd";
import dayjs from "dayjs";
import { Link } from "react-router-dom";
import { api, formatApiError, type InspectionEvent, type InspectionKind, type InspectionTemplate } from "@thcpn/api";
import { NewRecord } from "./admin-device-maintenance";
import { sourceDateValue } from "./source-date";

const queryKey = ["admin", "device-inspection"];
const formatter = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "short" });
const formatTime = (value?: string | null) => value ? formatter.format(new Date(value)) : "—";
const kinds: Record<InspectionKind, string> = { late: "停报", missing: "指标缺值", range: "超出量程", invalid: "协议无效值", zero: "疑似卡零" };
const families: Record<string,string> = { thcpn: "标准站 / THCPN 组网", carbon: "碳汇" };
const deviceTypes: Record<string,string> = {all:"全部类型",standalone:"标准站",gateway:"组网网关",gateway_node:"组网节点"};
const eventPath = (item: InspectionEvent, tab: string) => {
  const at = new Date(item.started_at).getTime();
  const end = Math.min(Date.now(), at + 3_600_000);
  const params = new URLSearchParams({ tab, start: new Date(at - 3 * 3_600_000).toISOString(), end: new Date(end).toISOString() });
  if (item.data_stream_id) params.set("stream",item.data_stream_id);
  if (item.node_index) params.set("node_id", String(item.node_index));
  const field = item.family === "carbon" ? item.metric.match(/^(.+) 地块 · /)?.[1] : undefined;
  if (field) params.set("field", field);
  return `/admin/devices/${item.device_id}?${params}`;
};
const renderError = (error: unknown) => error ? <Alert type="error" showIcon title={formatApiError(error).message} /> : null;

function InspectionEventTag({ event }: { event: InspectionEvent }) {
  if (event.kind === "late") {
    if (event.severity === "critical") return <Tag color="red">停报报警</Tag>;
    if (event.severity === "warning") return <Tag color="gold">停报提醒</Tag>;
  }
  return <Tag color={event.kind === "zero" ? "gold" : "orange"}>{kinds[event.kind]}</Tag>;
}

export function AdminInspectionPage() {
  const cache = useQueryClient();
  const [tab, setTab] = useState("events");
  const [date, setDate] = useState(() => sourceDateValue(new Date()));
  const overview = useQuery({ queryKey: [...queryKey,"overview",date], queryFn: () => api.admin.inspectionOverview(date) });
  const counts = overview.data?.counts;
  return <Space orientation="vertical" size="middle" style={{ width:"100%" }}>
    <Row justify="space-between" align="middle">
      <Typography.Title level={3} style={{ margin:0 }}>设备巡检</Typography.Title>
      <Button loading={overview.isFetching} onClick={() => void cache.invalidateQueries({ queryKey })}>刷新结果</Button>
    </Row>
    {renderError(overview.error)}
    <Row gutter={[12,12]}>
      {[
        ["纳入巡检",counts?.eligible],["提醒",counts?.warning],["严重异常",counts?.critical],["跟进中",counts?.working],
        ["检查有误",counts?.failed],["检查积压",counts?.overdue],["待跟进",counts?.unacknowledged],
      ].map(([label,value]) => <Col key={label} xs={12} sm={8} xl={{ flex: 1 }}><Card size="small" loading={overview.isLoading}><Statistic title={label} value={value ?? "—"}/></Card></Col>)}
    </Row>
    <Card size="small" title="每日汇总（北京时间）" extra={<DatePicker value={dayjs(date)} allowClear={false} onChange={(value) => { if (value) setDate(value.format("YYYY-MM-DD")); }}/>}>
      <Space size="large"><Statistic title="新增异常" value={counts?.new_events ?? "—"}/><Statistic title="已恢复" value={counts?.resolved_events ?? "—"}/></Space>
    </Card>
    <Card size="small"><Tabs activeKey={tab} onChange={setTab} items={[
      {key:"events", label:"巡检工作台", children:<InspectionEvents />},
      {key:"devices", label:"覆盖状态", children:tab==="devices"?<InspectionDevices/>:null},
      {key:"templates", label:"巡检模板", children:tab==="templates"?<InspectionTemplates/>:null},
    ]}/></Card>
  </Space>;
}

const phases={pending:"待跟进",working:"跟进中",deferred:"暂缓",verifying:"待验证",resolved:"已恢复",inactive:"已退出巡检"};
const actions={claim:"认领",assign:"分派",defer:"暂缓",note:"备注"};
type Operation=keyof typeof actions;
type Group={id:string;events:InspectionEvent[]};
export function InspectionEvents({deviceId}:{deviceId?:string}) {
  const cache = useQueryClient();
  const {message}=App.useApp();
  const [status,setStatus]=useState(deviceId?"active":"pending");
  const [q,setQ]=useState("");
  const [page,setPage]=useState(1);
  const [owner,setOwner]=useState<string>();
  const [kind,setKind]=useState<string>();
  const [selected,select]=useState<InspectionEvent[]>([]);
  const [dialog,setDialog]=useState<{action:Operation;events:InspectionEvent[]}>();
  const [visit,setVisit]=useState<InspectionEvent>();
  const [form]=Form.useForm<{owner_id?:string;due_at?:dayjs.Dayjs;note?:string}>();
  const reset=()=>{setPage(1);select([])};
  const engineers=useQuery({queryKey:["admin","engineers"],queryFn:api.admin.inspectionEngineers});
  const options=engineers.data?.items.map(x=>({value:x.id,label:x.name}));
  const params={status,page,q,device_id:deviceId,owner_id:owner,kind};
  const query=useQuery({queryKey:[...queryKey,"events",params],queryFn:()=>api.admin.inspectionEvents(params)});
  const groups=new Map<string,Group>();
  for(const event of query.data?.items??[]){
    const id=event.group_id;
    if(!groups.has(id))groups.set(id,{id,events:[]});
    groups.get(id)!.events.push(event);
  }
  const history=["resolved","all","inactive"].includes(status);
  const save=useMutation({mutationFn:api.admin.followInspection,onSuccess:result=>{
    if(result.skipped)void message.warning("已处理 "+result.updated+" 条，另有 "+result.skipped+" 条已变更或已被认领，已跳过");
    else void message.success("已更新 "+result.updated+" 条异常");
    setDialog(undefined);reset();void cache.invalidateQueries({queryKey});void cache.invalidateQueries({queryKey:["admin","device"],predicate:item=>item.queryKey.includes("history")});
  }});
  function show(action:Operation,events:InspectionEvent[]){save.reset();setDialog({action,events})}
  const tools=(events:InspectionEvent[])=><Space wrap size="small">{Object.entries(actions).map(([key,label])=><Button key={key} size="small" type={key==="claim"?"primary":"default"} onClick={()=>show(key as Operation,events)}>{label}</Button>)}</Space>;
  return <Space orientation="vertical" style={{width:"100%"}}>
    <Tabs size="small" activeKey={status} onChange={v=>{setStatus(v);reset()}} items={Object.entries({...phases,active:"全部异常",all:"历史记录"}).map(([key,label])=>({key,label}))}/>
    <Space wrap>
      <Input.Search allowClear placeholder="设备、资产编号或指标" onSearch={v=>{setQ(v.trim());reset()}}/>
      <Select allowClear placeholder="异常类型" style={{width:140}} options={Object.entries(kinds).map(([value,label])=>({value,label}))} onChange={v=>{setKind(v);reset()}}/>
      <Select allowClear showSearch optionFilterProp="label" placeholder="负责人" style={{width:150}} options={options} onChange={v=>{setOwner(v);reset()}}/>
      {selected.length>0&&<><Tag color="blue">已选 {selected.length} 条异常</Tag>{tools(selected)}<Button type="link" onClick={()=>select([])}>清空选择</Button></>}
    </Space>
    {renderError(query.error)}{renderError(engineers.error)}
    <Table<Group> rowKey="id" size="small" dataSource={[...groups.values()]} loading={query.isFetching} scroll={{x:820}}
      rowSelection={history?undefined:{selectedRowKeys:[...new Set(selected.map(x=>x.group_id))],onChange:(_,rows)=>select(rows.flatMap(row=>row.events))}}
      pagination={{current:page,pageSize:50,total:query.data?.total??0,showSizeChanger:false,onChange:v=>{setPage(v);select([])}}}
      columns={[
        {title:"设备",render:(_,row)=>{const e=row.events[0];const parent=!history&&!deviceId;return <Link to={"/admin/devices/"+(parent?row.id:e.device_id)}>{parent?e.gateway_name:e.device_name}<br/>{parent?e.gateway_asset_no:e.asset_no}</Link>}},
        {title:"异常",render:(_,row)=><Space wrap><InspectionEventTag event={row.events.find(x=>x.severity==="critical")??row.events[0]}/>{row.events.length===1?row.events[0].metric:row.events.length+" 条异常"}</Space>},
        {title:"首次异常",render:(_,row)=>formatTime(row.events.map(x=>x.started_at).sort()[0])},
        {title:"跟进状态",render:(_,row)=>[...new Set(row.events.map(x=>phases[x.phase]))].join("、")},
        {title:"负责人",render:(_,row)=>[...new Set(row.events.map(x=>x.owner||"未分配"))].join("、")},
        {title:history?"恢复时间":"下次跟进",render:(_,row)=>formatTime(row.events.map(x=>history?x.resolved_at:x.due_at).filter(Boolean).sort()[0])},
        ...history?[]:[{title:"操作",render:(_:unknown,row:Group)=>tools(row.events)}]
      ]}
      expandable={{expandedRowRender:row=><Space orientation="vertical" style={{width:"100%"}}>{row.events.map(e=><Card key={e.id} size="small" title={e.device_name+(e.node_index?" · 节点 "+e.node_index:"")+" · "+e.metric}>
        <Space wrap><InspectionEventTag event={e}/>{e.detail}<Tag>{phases[e.phase]}</Tag>{e.owner}{e.due_at&&formatTime(e.due_at)}</Space>
        <div>{e.note&&"历史确认："+e.note}</div>
        <Space wrap><Link to={eventPath(e,"data")}>查看数据</Link>{e.family==="thcpn"&&<Link to={eventPath(e,"logs")}>设备日志</Link>}
        <Link to={"/admin/devices/"+e.device_id+"?tab=maintenance&ops=history"}>设备履历</Link>
        {!history&&<>{tools([e])}<Button size="small" onClick={()=>setVisit(e)}>新增维护记录</Button></>}</Space>
      </Card>)}</Space>}}/>
    {visit&&<NewRecord deviceId={visit.device_id} deviceName={visit.device_name} initialEvents={[visit.id]} onSaved={reset} onClose={()=>setVisit(undefined)}/>}
    {dialog&&<Modal open title={actions[dialog.action]+" · "+new Set(dialog.events.map(x=>x.device_id)).size+" 台设备 / "+dialog.events.length+" 条异常"} onCancel={()=>setDialog(undefined)} okText={"确认"+actions[dialog.action]} onOk={()=>form.submit()} confirmLoading={save.isPending}>
      <Form layout="vertical" form={form} preserve={false} onFinish={values=>save.mutate({action:dialog.action,targets:dialog.events.map(({id,revision})=>({id,revision})),owner_id:values.owner_id,due_at:values.due_at?.toISOString(),note:values.note})}>
        {dialog.action==="assign"&&<Form.Item name="owner_id" label="负责人" rules={[{required:true,message:"请选择负责人"}]}><Select showSearch optionFilterProp="label" options={options}/></Form.Item>}
        {dialog.action!=="note"&&<Form.Item name="due_at" label="下次跟进时间" rules={[{required:dialog.action==="defer",message:"请选择暂缓截止时间"}]}><DatePicker showTime style={{width:"100%"}} presets={[1,3,7,30].map(n=>({label:n+" 天后",value:()=>dayjs().add(n,"day")}))}/></Form.Item>}
        <Form.Item name="note" label={dialog.action==="defer"?"暂缓原因":"处理备注"} rules={[{required:["note","defer"].includes(dialog.action),whitespace:true,message:"请填写原因或备注"}]}><Input.TextArea maxLength={500} rows={3}/></Form.Item>
        {renderError(save.error)}
      </Form>
    </Modal>}
  </Space>;
}

function InspectionDevices() {
  const [state,setState]=useState("attention");
  const [q,setSearch]=useState("");
  const [page,setPage]=useState(1);
  const query=useQuery({queryKey:[...queryKey,"devices",state,q,page],queryFn:()=>api.admin.inspectionDevices({state,q,page})});
  return <Space orientation="vertical" style={{width:"100%"}}>
    <Space wrap><Select aria-label="巡检覆盖状态" value={state} onChange={(v)=>{setState(v);setPage(1);}} options={[
      {value:"attention",label:"待关注"},{value:"all",label:"全部设备"},{value:"pending",label:"等待首次检查"},{value:"error",label:"检查有误"},{value:"overdue",label:"检查积压"},
    ]}/><Input.Search aria-label="搜索设备" placeholder="设备名称或资产编号" allowClear onSearch={(v)=>{setSearch(v.trim());setPage(1);}}/></Space>
    {renderError(query.error)}
    <Table size="small" rowKey="device_id" dataSource={query.data?.items??[]} loading={query.isFetching} scroll={{x:730}}
      pagination={{current:page,total:query.data?.total??0,pageSize:50,showSizeChanger:false,showTotal:(total)=>`共 ${total} 台设备`,onChange:setPage}}
      columns={[
        {title:"设备",render:(_,d)=><Link to={`/admin/devices/${d.device_id}`}>{d.name} · {d.asset_no}</Link>},
        {title:"设备体系",render:(_,d)=>families[d.family]??d.family},
        {title:"状态",render:(_,d)=>!d.checked_at?<Tag>等待首次检查</Tag>:d.error?<><Tag color="red">检查有误</Tag>{d.error}</>:d.overdue?<Tag color="gold">检查积压</Tag>:<Tag color="green">已检查</Tag>},
        {title:"最近采样",dataIndex:"latest_sample_at",render:formatTime},
        {title:"检查时间",dataIndex:"checked_at",render:formatTime},
      ]}/>
  </Space>;
}

type TemplateForm = Omit<InspectionTemplate, "family"|"metric_code"|"unit"> & { metric: string };
const metricKey = (item: {family:string; metric_code:string; unit:string}) => JSON.stringify([item.family,item.metric_code,item.unit]);

function InspectionTemplates() {
  const cache=useQueryClient();
  const {message}=App.useApp();
  const [active,setActive]=useState<InspectionTemplate|null|undefined>();
  const [form]=Form.useForm<TemplateForm>();
  const kind=Form.useWatch("kind",form);
  const selectedMetric=Form.useWatch("metric",form);
  const items=useQuery({queryKey:[...queryKey,"templates"],queryFn:api.admin.inspectionTemplates});
  const catalog=useQuery({queryKey:[...queryKey,"metrics"],queryFn:api.admin.inspectionMetrics});
  const metrics=new Map((catalog.data?.items??[]).map((m)=>[metricKey(m),m]));
  const save=useMutation({mutationFn:api.admin.saveInspectionTemplate,onSuccess:()=>{
    void message.success("巡检模板已保存");setActive(undefined);void cache.invalidateQueries({queryKey});
  }});
  const edit=(item:InspectionTemplate|null)=>{
    save.reset();form.resetFields();
    form.setFieldsValue(item?{...item,metric:metricKey(item)}:{consecutive:3,enabled:true,kind:"range",device_type:"all"});
    setActive(item);
  };
  return <Space orientation="vertical" style={{width:"100%"}}>
    <Button type="primary" onClick={()=>edit(null)}>新建巡检模板</Button>
    {renderError(items.error)}
    <Table size="small" rowKey={(item)=>item.id??metricKey(item)} dataSource={items.data?.items??[]} loading={items.isFetching} scroll={{x:700}}
      columns={[
        {title:"适用设备",render:(_,item)=>`${families[item.family]}${item.device_type==="all"?"":` · ${deviceTypes[item.device_type]}`}`},
        {title:"指标",render:(_,item)=><>{metrics.get(metricKey(item))?.name??item.metric_code} · {item.unit||"无单位"}</>},
        {title:"判定",render:(_,item)=>`${kinds[item.kind]}${item.kind==="range"?` · ${item.lower_value??"不限"} 至 ${item.upper_value??"不限"}`:item.kind==="invalid"?` · ${item.invalid_value}`:""} · 连续 ${item.consecutive} 条`},
        {title:"状态",render:(_,item)=><Tag color={item.enabled?"green":undefined}>{item.enabled?"启用":"停用"}</Tag>},
        {title:"操作",render:(_,item)=><Button type="link" onClick={()=>edit(item)}>编辑</Button>},
      ]}/>
    <Modal title={active?"编辑巡检模板":"新建巡检模板"} open={active!==undefined} okText="保存" cancelText="取消"
      onCancel={()=>setActive(undefined)} onOk={()=>form.submit()} confirmLoading={save.isPending}>
      {renderError(catalog.error)}
      {renderError(save.error)}
      <Form form={form} layout="vertical" onFinish={(values)=>{
        const metric=active??metrics.get(values.metric);
        if(!metric)return;
        save.mutate({id:active?.id,family:metric.family,metric_code:metric.metric_code,unit:metric.unit,device_type:metric.family==="carbon"?"all":values.device_type,kind:values.kind,consecutive:values.consecutive,enabled:values.enabled,
          lower_value:values.kind==="range"?values.lower_value:null,upper_value:values.kind==="range"?values.upper_value:null,invalid_value:values.kind==="invalid"?values.invalid_value:null});
      }}>
        <Form.Item label="指标类型" name="metric" rules={[{required:true,message:"请选择指标"}]}>
          <Select showSearch optionFilterProp="label" disabled={!!active} loading={catalog.isLoading}
            options={active?[{value:metricKey(active),label:`${families[active.family]} · ${metrics.get(metricKey(active))?.name??active.metric_code} · ${active.unit||"无单位"}`}]:[...metrics].map(([value,m])=>({value,label:`${families[m.family]} · ${m.name} (${m.metric_code}${m.unit?` · ${m.unit}`:""})`}))}/>
        </Form.Item>
        {(active?.family ?? metrics.get(selectedMetric)?.family)==="thcpn"&&<Form.Item label="适用设备类型" name="device_type">
          <Select disabled={!!active} options={Object.entries(deviceTypes).map(([value,label])=>({value,label}))}/>
        </Form.Item>}
        <Form.Item label="判定方式" name="kind"><Select disabled={!!active} options={(["range","invalid","zero"] as const).map((value)=>({value,label:kinds[value]}))}/></Form.Item>
        {kind==="range"&&<Row gutter={12}><Col span={12}><Form.Item name="lower_value" label="下限"><InputNumber style={{width:"100%"}}/></Form.Item></Col><Col span={12}><Form.Item name="upper_value" label="上限"><InputNumber style={{width:"100%"}}/></Form.Item></Col></Row>}
        {kind==="invalid"&&<Form.Item name="invalid_value" label="无效值" rules={[{required:true,message:"请输入协议规定的无效值"}]}><InputNumber style={{width:"100%"}}/></Form.Item>}
        {kind==="zero"&&<Alert type="info" title="曾有非零读数，之后连续收到零值时标记为待核查。"/>}
        <Form.Item name="consecutive" label="连续有效采样数" rules={[{required:true}]}><InputNumber min={2} max={100} precision={0}/></Form.Item>
        <Form.Item name="enabled" label="启用模板" valuePropName="checked"><Switch/></Form.Item>
      </Form>
    </Modal>
  </Space>;
}
