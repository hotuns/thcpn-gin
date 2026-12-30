import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Collapse, Descriptions, Drawer, Empty, Space, Table, Tabs, Tag, Typography } from "antd";
import { api, formatApiError, type JsonRecord } from "@thcpn/api";
import { opsTime } from "./admin-device-ops-model";
import { AdminSamplingEditor } from "./admin-sampling-editor";
import { carbonControlFields, isCarbonObject } from "./carbon-config-model";
import { sensorMetrics } from "./thcpn-config-model";

export function ConfigActions({onEdit,disabled,history,children,title="配置历史"}:{
  onEdit:()=>void;disabled?:boolean;history:ReactNode;children?:ReactNode;title?:string
}){
  const [open,setOpen]=useState(false);
  return <div className="admin-detail-section-head">
    <div><h2>当前配置</h2></div>
    <Space wrap>
      <Button onClick={()=>setOpen(true)}>配置历史</Button>
      {children}
      <Button type="primary" disabled={disabled} onClick={onEdit}>编辑配置</Button>
    </Space>
    <Drawer title={title} open={open} size={920} destroyOnHidden onClose={()=>setOpen(false)}>
      {history}
    </Drawer>
  </div>;
}

export function ConfigJSON({data}:{data:unknown}){
  const content=typeof data==="string"?data:JSON.stringify(data,null,2);
  return <Typography.Paragraph copyable={{text:content}}>
    <pre style={{maxHeight:420,overflow:"auto",whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{content}</pre>
  </Typography.Paragraph>;
}

function StationHistory({id,current}:{id:string;current:number}){
  const [pages,setPages]=useState([0]);
  const before=pages[pages.length-1];
  const query=useQuery({queryKey:["admin","device",id,"config-history",before],queryFn:()=>api.admin.deviceConfigHistory(id,before)});
  const rows=query.data?.items??[];
  if(query.error)return <Alert type="error" title={formatApiError(query.error).message} action={<Button onClick={()=>void query.refetch()}>重试</Button>}/>;
  return <Space orientation="vertical" style={{width:"100%"}} size="middle">
    <Table size="small" rowKey="id" loading={query.isFetching} dataSource={rows} pagination={false}
      expandable={{expandedRowRender:item=><ConfigJSON data={{data:item.data_json,image:item.image_json,control:item.control_json}}/>}}
      columns={[
        {title:"配置 ID",render:(_,item)=><Space>{item.id}{item.id===current&&<Tag color="green">当前</Tag>}</Space>},
        {title:"创建时间（北京时间）",render:(_,item)=>opsTime(item.created_at)},
        {title:"采集项",render:(_,item)=>Array.isArray(item.data_json)?item.data_json.length:"—"},
        {title:"图片通道",render:(_,item)=>Array.isArray(item.image_json)?item.image_json.length:"—"}
      ]}/>
    <Space>
      <Button disabled={pages.length===1||query.isFetching} onClick={()=>setPages(pages.slice(0,-1))}>上一页</Button>
      第 {pages.length} 页
      <Button disabled={!query.data?.has_more||query.isFetching} onClick={()=>setPages([...pages,rows[rows.length-1].id])}>下一页</Button>
    </Space>
  </Space>;
}

const label=(...parts:unknown[])=>parts.filter(x=>typeof x==="number"||typeof x==="string"&&x.trim()).join(" · ")||"—";
const list=(v:unknown)=>Array.isArray(v)?v.filter(isCarbonObject):[];

export function StationSections({id,carbon,detail,onEdit}:{id:string;carbon:boolean;detail:JsonRecord;onEdit:(part:string)=>void}){
  const [part,setPart]=useState("sensors");
  const [sampling,setSampling]=useState(false);
  const current=(detail.latest_config??{}) as JsonRecord;
  const sensors=list(detail.editable_data_json??current.data_json);
  const cameras=list(detail.editable_image_json??current.image_json);
  const control=(current.control_json??{}) as JsonRecord;
  const items=part==="images"?cameras:sensors;
  const raw=part==="images"?current.image_json:part==="control"?control:current.data_json;
  const fields=carbonControlFields.map(({key,label})=>({key,label,children:String(control[key]??control[key.replace("image_","img_")]??"—")||"—"}));
  return <>
    <Tabs activeKey={part} onChange={setPart} items={[
      {key:"sensors",label:`传感器配置（${sensors.length}）`},
      {key:"images",label:`图片配置（${cameras.length}）`},
      {key:"control",label:"采集与上传计划"}
    ]}/>
    <ConfigActions disabled={!current.id} onEdit={()=>part==="control"?setSampling(true):onEdit(part)}
      title="配置历史 · 设备完整配置" history={<StationHistory id={id} current={Number(current.id)}/>}>
      {part==="control"&&<Button onClick={()=>onEdit("control")}>高级控制</Button>}
    </ConfigActions>
    {part==="control"?<Descriptions bordered size="small" column={{xs:1,md:2}} items={fields}/>:
      !items.length?<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无配置"/>:
      <Table size="small" pagination={false} scroll={{x:560}} rowKey="index"
        dataSource={items.map((item,index)=>({index:index+1,item}))} columns={[
          {title:"序号",dataIndex:"index",width:60},
          {title:part==="images"?"图片通道":"传感器",render:(_,{item})=>label(item.name??item.description,item.model??item.sensor??item.sensor_id??item.key)},
          {title:"接口 / 通道",render:(_,{item})=>label(item.port??item.hardware_interface_type,item.port_num??item.hardware_interface_channel)},
          {title:part==="images"?"Key":carbon?"协议":"采集指标",render:(_,{item})=>part==="images"?label(item.key):carbon?label(item.software_interface_type):
            <Space wrap size={4}>{sensorMetrics(item).filter(isCarbonObject).map((m,i)=><Tag key={i}>{label(m.name??(m.info as JsonRecord)?.name,m.key,m.unit)}</Tag>)}</Space>}
        ]}/>}
    <Collapse key={part} ghost items={[{key:"raw",label:"查看源端原始配置",children:<ConfigJSON data={raw}/>}]}/>
    <Drawer title="编辑采集与上传计划" size={960} open={sampling} destroyOnHidden onClose={()=>setSampling(false)}>
      <AdminSamplingEditor deviceId={id} carbon={carbon} onSaved={()=>setSampling(false)}/>
    </Drawer>
  </>;
}
