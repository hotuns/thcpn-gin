import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert, App, Button, Card, DatePicker, Empty, Flex, Form, Image, Input, Modal, Pagination,
  Select, Space, Spin, Tag, Timeline, Typography, Upload, type UploadFile,
} from "antd";
import dayjs, { type Dayjs } from "dayjs";
import { api, formatApiErrorText, type DeviceMaintenanceRecord } from "@thcpn/api";
import { opsTime } from "./admin-device-ops-model";

const visitKinds:Record<string,string>={routine:"例行维护",repair:"故障维修",parts:"更换配件",calibration:"传感器校准",relocation:"设备迁移",software:"软件及配置调整",other:"其他"};
const outcomes:Record<string,string>={handled:"已处理",partial:"部分处理",unresolved:"未解决"};
const options=(values:Record<string,string>)=>Object.entries(values).map(([value,label])=>({value,label}));
const pageSize = 10;
const imageTypes = ["image/jpeg", "image/png", "image/webp"];
const mib = 1024 * 1024;
const recordsKey = (deviceId: string) => ["admin", "device", deviceId, "maintenance-records"];

// DatePicker edits a wall clock. Keep both the default and the submitted offset in Beijing time.
const beijingNow = () => dayjs(new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 19));
const asBeijingTime = (time: Dayjs) => time.format("YYYY-MM-DDTHH:mm:ss") + "+08:00";

export function AdminDeviceMaintenance({ deviceId }: { deviceId: string }) {
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [viewing, setViewing] = useState<DeviceMaintenanceRecord>();
  const records = useQuery({
    queryKey: [...recordsKey(deviceId), page],
    queryFn: () => api.admin.deviceMaintenanceRecords(deviceId, page, pageSize),
  });

  return <Card title="现场维护" extra={<Button type="primary" onClick={() => setCreating(true)}>新增维护记录</Button>}>
    {records.isLoading ? <Spin /> : records.error ? (
      <Alert type="error" title="维护记录读取失败" description={formatApiErrorText(records.error)}
        action={<Button onClick={() => void records.refetch()}>重试</Button>} />
    ) : !records.data?.items.length ? <Empty description="暂无维护记录" /> : <>
      <Timeline items={records.data.items.map(record => ({
        key: record.id,
        content: <Flex vertical gap="small">
          <Space wrap>
            <Typography.Text strong>{opsTime(record.maintained_at)}</Typography.Text>
            <Tag>{visitKinds[record.kind??"other"]}</Tag>
            {record.outcome&&<Tag color={record.outcome==="handled"?"green":"orange"}>{outcomes[record.outcome]}</Tag>}
            {record.engineer_name&&<span>维护人：{record.engineer_name}</span>}
            {!!record.event_ids?.length&&<span>关联 {record.event_ids.length} 条异常</span>}
            {record.image_count > 0 && <Button size="small" onClick={() => setViewing(record)}>
              查看照片（{record.image_count} 张）
            </Button>}
          </Space>
          <Typography.Text style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{record.content}</Typography.Text>
          <Typography.Text type="secondary">{record.recorder_name} · {opsTime(record.created_at)} 录入</Typography.Text>
        </Flex>,
      }))} />
      <Pagination current={page} pageSize={pageSize} total={records.data.total} showSizeChanger={false}
        showTotal={total => "共 " + total + " 条"} onChange={setPage} align="end" responsive />
    </>}
    {creating && <NewRecord deviceId={deviceId} onClose={() => setCreating(false)} onSaved={() => setPage(1)} />}
    {viewing && <RecordPhotos record={viewing} onClose={() => setViewing(undefined)} />}
  </Card>;
}

type RecordForm = {kind:string;outcome:string;engineer_id?:string;event_ids?:string[]; maintained_at: Dayjs; content: string; images?: UploadFile[] };

export function NewRecord({ deviceId, onSaved, onClose,initialEvents=[],deviceName }: { initialEvents?:string[];deviceName?:string;deviceId: string; onSaved: () => void; onClose: () => void }) {
  const { message } = App.useApp();
  const client = useQueryClient();
  const [form] = Form.useForm<RecordForm>();
  const submitting = useRef(false);
  const engineers=useQuery({queryKey:["admin","engineers"],queryFn:api.admin.inspectionEngineers});
  const incidents=useQuery({queryKey:["admin","device-inspection","link",deviceId],queryFn:()=>api.admin.inspectionEvents({status:"active",device_id:deviceId,page:1})});
  const save = useMutation({
    gcTime: 0,
    mutationFn: (values: RecordForm) => api.admin.createDeviceMaintenanceRecord(deviceId, {
      maintained_at: asBeijingTime(values.maintained_at),
      kind:values.kind,outcome:values.outcome,engineer_id:values.engineer_id,event_ids:values.event_ids,
      content: values.content.trim(),
      images: (values.images ?? []).map(file => file.originFileObj!),
    }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: recordsKey(deviceId) });
      void client.invalidateQueries({queryKey:["admin","device-inspection"]});
      void client.invalidateQueries({queryKey:["admin","device",deviceId,"history"]});
      void message.success("维护记录已保存");
      onSaved();
      onClose();
    },
    onError: () => { submitting.current = false; },
  });

  return <Modal title={deviceName?"新增维护记录 · "+deviceName:"新增维护记录"} open width={620} onCancel={() => { if (!submitting.current) onClose(); }}
    mask={{ closable: false }} keyboard={!save.isPending} closable={!save.isPending}
    okButtonProps={{ htmlType: "submit", form: "new-maintenance-record" }} okText="保存记录"
    cancelButtonProps={{ disabled: save.isPending }} cancelText="取消" confirmLoading={save.isPending}>
    <Form<RecordForm> form={form} id="new-maintenance-record" layout="vertical" disabled={save.isPending}
      initialValues={{ maintained_at: beijingNow(),event_ids:initialEvents }} onFinish={values => {
        if (submitting.current) return;
        submitting.current = true;
        save.mutate(values);
      }}>
      <Form.Item name="maintained_at" label="维护时间（北京时间）" rules={[
        { required: true, message: "请选择维护时间" },
        { validator: async (_, time?: Dayjs) => {
          if (time && Date.parse(asBeijingTime(time)) > Date.now()) throw new Error("维护时间不能晚于当前时间");
        } },
      ]}>
        <DatePicker showTime showNow={false} format="YYYY-MM-DD HH:mm:ss" style={{ width: "100%" }}
          disabledDate={date => date.isAfter(beijingNow(), "day")} />
      </Form.Item>
      <Flex gap="middle" wrap>
        <Form.Item style={{flex:"1 1 150px"}} name="kind" label="维护类型" rules={[{required:true,message:"请选择维护类型"}]}><Select options={options(visitKinds)}/></Form.Item>
        <Form.Item style={{flex:"1 1 150px"}} name="outcome" label="维护结果" rules={[{required:true,message:"请选择维护结果"}]}><Select options={options(outcomes)}/></Form.Item>
        <Form.Item style={{flex:"1 1 150px"}} name="engineer_id" label="维护人"><Select allowClear showSearch optionFilterProp="label" loading={engineers.isLoading} placeholder="当前管理员" options={engineers.data?.items.map(x=>({label:x.name,value:x.id}))}/></Form.Item>
      </Flex>
      {(engineers.error||incidents.error)&&<Alert type="error" title={formatApiErrorText(engineers.error||incidents.error)}/>}
      <Form.Item name="event_ids" label="关联巡检异常"><Select mode="multiple" allowClear optionFilterProp="label" loading={incidents.isFetching} placeholder="可选，已处理的异常将等待数据验证" options={incidents.data?.items.filter(x=>x.device_id===deviceId).map(x=>({value:x.id,label:[x.node_index?"节点 "+x.node_index:"",x.metric,x.detail].filter(Boolean).join(" · ")}))}/></Form.Item>
      <Form.Item name="content" label="维护内容" rules={[{ required: true, whitespace: true, message: "请填写维护内容" }]}>
        <Input.TextArea placeholder="现场情况、处理措施和维护结果" autoSize={{ minRows: 5, maxRows: 10 }} maxLength={4000} showCount />
      </Form.Item>
      <Form.Item name="images" label="现场照片" valuePropName="fileList" getValueFromEvent={event => event.fileList}
        extra="JPEG、PNG 或 WebP，最多 9 张，每张不超过 10 MB，合计不超过 50 MB。"
        rules={[{ validator: async (_, files: UploadFile[] = []) => {
          if (files.reduce((sum, file) => sum + (file.size ?? 0), 0) > 50 * mib) throw new Error("照片合计不能超过 50 MB");
        } }]}>
        <Upload multiple listType="picture" accept={imageTypes.join(",")} beforeUpload={(file, batch) => {
          const selected = form.getFieldValue("images")?.length ?? 0;
          if (selected + batch.length > 9) {
            if (file === batch[0]) void message.error("最多上传 9 张照片，本次选图未添加");
            return Upload.LIST_IGNORE;
          }
          if (!file.size || file.size > 10 * mib || !imageTypes.includes(file.type)) {
            void message.error(file.name + " 未添加，请选择非空且不超过 10 MB 的 JPEG、PNG 或 WebP 照片");
            return Upload.LIST_IGNORE;
          }
          return false;
        }}>
          <Button>选择照片</Button>
        </Upload>
      </Form.Item>
      {save.error && <Alert type="error" title="维护记录保存失败" description={formatApiErrorText(save.error)} />}
    </Form>
  </Modal>;
}

function RecordPhotos({ record, onClose }: { record: DeviceMaintenanceRecord; onClose: () => void }) {
  const [number, setNumber] = useState(1);
  return <Modal title={"现场照片 · " + opsTime(record.maintained_at)} open onCancel={onClose} width={760} footer={null}>
    <Flex vertical align="center" gap="middle">
      <RecordPhoto key={number} record={record} number={number} />
      <Pagination current={number} pageSize={1} total={record.image_count} hideOnSinglePage showSizeChanger={false}
        onChange={setNumber} size="small" responsive />
    </Flex>
  </Modal>;
}

function RecordPhoto({ record, number }: { record: DeviceMaintenanceRecord; number: number }) {
  const [src, setSrc] = useState<string>();
  const image = useQuery({
    queryKey: ["admin", "device", record.device_id, "maintenance-image", record.id, number],
    queryFn: ({ signal }) => api.admin.deviceMaintenanceImage(record.device_id, record.id, number, signal),
    gcTime: 0,
    staleTime: Infinity,
  });
  useEffect(() => {
    if (!image.data) return;
    const url = URL.createObjectURL(image.data);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [image.data]);

  if (image.error) return <Alert type="error" title="照片读取失败" description={formatApiErrorText(image.error)}
    action={<Button onClick={() => void image.refetch()}>重试</Button>} />;
  return src ? <Image src={src} alt={"现场照片 " + number} style={{ maxHeight: "60dvh", objectFit: "contain" }} /> : <Spin />;
}
