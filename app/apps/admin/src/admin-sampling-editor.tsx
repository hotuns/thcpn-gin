import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, App, Button, Card, Descriptions, Form, InputNumber, Select } from "antd";
import { api, formatApiError, formatApiErrorText } from "@thcpn/api";

export function AdminSamplingEditor({deviceId,carbon=false,onSaved}:{deviceId:string;carbon?:boolean;onSaved?:()=>void}) {
  const {message,modal}=App.useApp();
  const client=useQueryClient();
  const [form]=Form.useForm();
  const [busy,setBusy]=useState(false);
  const query=useQuery({queryKey:["admin","device",deviceId,"sampling-profile"],queryFn:()=>api.admin.samplingProfile(deviceId)});
  const mode=Form.useWatch("mode",form);
  useEffect(()=>{if(query.data)form.setFieldsValue(query.data);},[query.data,form]);
  const options=(max:number)=>Array.from({length:max},(_,value)=>({value,label:String(value)}));
  const save=(values:Record<string,unknown>)=>modal.confirm({title:"保存并提交采集计划？",content:"将修改当前设备的采集与上传时刻。请在保存后核对设备上报时间确认实际执行情况。",onOk:async()=>{
    setBusy(true);
    try{
      const current=query.data!;
      const result=await api.admin.updateSamplingProfile(deviceId,{...current,...values,expected_config_id:current.external_config_id,image_minute:values.image_minute??current.image_minute??0,image_upload_minute:values.image_upload_minute??current.image_upload_minute??0,image_hours:values.image_hours??(current.image_hours.length?current.image_hours:[0]),image_upload_hours:values.image_upload_hours??(current.image_upload_hours.length?current.image_upload_hours:[0])});
      for(const warning of result.warnings??[])void message.warning(warning.message);
      await client.invalidateQueries({predicate:q=>q.queryKey.includes("admin")&&q.queryKey.includes(deviceId)});
      if (result.write_state?.source === "unchanged") void message.info("采集计划无变化，未下发配置");
      else if (result.write_state?.platform !== "failed") void message.success("采集计划已保存，请核对设备后续上报");
      if(result.write_state?.platform!=="failed")onSaved?.();
    }catch(error){void message.error(formatApiErrorText(error));throw error;}finally{setBusy(false);}
  }});
  return <Card variant="borderless" loading={query.isLoading}>
    {query.error?<Alert type="error" title="采集计划读取失败" description={formatApiError(query.error).message}/>:<>
      <Descriptions bordered size="small" column={2} items={[{key:"version",label:"源配置版本",children:query.data?.external_config_id},{key:"summary",label:"当前计划",children:query.data?.summary}]}/>
      {query.data?.advanced&&<Alert type="warning" title="当前为高级计划，保存将使用下方选择的计划替换采集时刻" style={{marginTop:16}}/>}
      <Form form={form} layout="vertical" className="admin-sampling-form" onFinish={save} disabled={busy}>
        <Form.Item name="mode" label="采集模式" rules={[{required:true}]}><Select options={[{value:"standard",label:"标准 · 每小时 0、30 分"},{value:"low_power",label:"低功耗 · 每小时 0 分"},{value:"high_frequency",label:"高频 · 每小时 0、20、40 分"},{value:"custom",label:"自定义时刻"}]}/></Form.Item>
        {mode === "custom" && (carbon ? ["数据"] : ["数据", "图片"]).map(group => (
          <div className="admin-sampling-row" key={group}>
            {["采集", "上传"].map(action => {
              const image = group === "图片";
              const prefix = image ? (action === "采集" ? "image" : "image_upload") : (action === "采集" ? "data" : "upload");
              const label = group + action;
              return <div className="admin-sampling-pair" key={action}>
                <Form.Item name={prefix + (image ? "_minute" : "_minutes")} label={label + "分钟"} rules={[{ required: true }]}>
                  {image ? <InputNumber min={0} max={59} placeholder="0–59" /> :
                    <Select mode="multiple" maxTagCount="responsive" placeholder="选择分钟" options={options(60)} />}
                </Form.Item>
                <Form.Item name={prefix + "_hours"} label={label + "小时"} rules={[{ required: true }]}>
                  <Select mode="multiple" maxTagCount="responsive" placeholder="选择小时" options={options(24)} />
                </Form.Item>
              </div>;
            })}
          </div>
        ))}
        <div className="admin-sampling-actions">
          <Button type="primary" htmlType="submit" loading={busy} disabled={!query.data?.external_config_id}>保存采集计划</Button>
        </div>
      </Form>
    </>}
  </Card>;
}
