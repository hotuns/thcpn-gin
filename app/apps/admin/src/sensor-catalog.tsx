import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Input, Modal, Select, Table, Tag } from "antd";
import { Plus } from "lucide-react";
import { api, formatApiError, type SensorTemplate } from "@thcpn/api";

type CatalogProps = ({ source: "thcpn"; deviceId: string } | { source: "lorawan_v2" }) & {
  disabled: boolean;
  renderCommand: (item: SensorTemplate) => ReactNode;
  onAdd: (item: SensorTemplate) => void;
};

export function SensorCatalogButton(props: CatalogProps) {
  const [open, setOpen] = useState(false);
  return <>
    <Button className="sensor-list-add" type="dashed" block disabled={props.disabled || undefined}
      icon={<Plus size={14} />} onClick={() => setOpen(true)}>从模板添加传感器</Button>
    {open && <SensorCatalogModal {...props} onClose={() => setOpen(false)} />}
  </>;
}

const pageSize = 12;

function SensorCatalogModal(props: CatalogProps & { onClose: () => void }) {
  const [q, setQ] = useState("");
  const [port, setPort] = useState<string>();
  const [driver, setDriver] = useState<string>();
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");
  const thcpn = props.source === "thcpn";
  const params = { q, status: "active", page, page_size: pageSize };
  const query = useQuery({
    queryKey: thcpn ? ["admin", "device", props.deviceId, "sensor-templates", q, port, driver, page]
      : ["admin", "lorawan-v2", "sensor-templates", q, page],
    queryFn: () => thcpn
      ? api.admin.sensorTemplates(props.deviceId, { ...params, port: port ?? "", driver: driver ?? "" })
      : api.admin.platformSensorTemplates({ ...params, source_family: "lorawan_v2" }),
  });
  const items = query.data?.items ?? [];
  const options = (field: "port" | "driver") => Array.from(new Set(items.map(item => item[field]).filter(Boolean)),
    value => ({ value, label: value }));
  const add = (item: SensorTemplate) => {
    try {
      props.onAdd(item);
      props.onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "添加传感器失败");
    }
  };

  return <Modal title="从平台模板添加传感器" open onCancel={props.onClose} footer={null} width={920}>
    <div className="sensor-catalog-toolbar">
      <Input.Search allowClear placeholder={thcpn ? "搜索型号、说明或驱动" : "搜索型号或说明"} value={q}
        onChange={event => { setQ(event.target.value); setPage(1); }} />
      {thcpn && <>
        <Select allowClear placeholder="全部端口" value={port} options={options("port")}
          onChange={value => { setPort(value); setPage(1); }} />
        <Select allowClear placeholder="全部驱动" value={driver} options={options("driver")}
          onChange={value => { setDriver(value); setPage(1); }} />
      </>}
    </div>
    {error && <Alert type="error" showIcon title={error} closable onClose={() => setError("")} />}
    {query.isError ? <Alert type="error" showIcon title="传感器模板加载失败"
      description={formatApiError(query.error).message}
      action={<Button size="small" onClick={() => void query.refetch()}>重试</Button>} />
      : <Table<SensorTemplate> rowKey="id" size="small" loading={query.isLoading} dataSource={items} scroll={{ x: 760 }}
        locale={{ emptyText: q || port || driver ? "没有匹配的传感器" : thcpn ? "暂无可用模板" : "暂无可用模板，请先在传感器模板 V2 中创建并启用" }}
        pagination={{ current: page, pageSize, total: query.data?.total ?? 0, showSizeChanger: false, onChange: setPage }}
        columns={[
          { title: "型号", render: (_, item) => <div><strong>{item.sensor_type}</strong>
            <div className="cell-sub">{item.description || "无说明"}</div></div> },
          { title: "采集命令", width: 200, className: "admin-break-value", render: (_, item) => props.renderCommand(item) },
          { title: "指标", width: 280, render: (_, item) => {
            const metrics = item.metrics ?? [];
            return <div className="sensor-metric-tags">
              <span>{metrics.length} 项</span>
              {metrics.slice(0, 5).map(metric => <Tag key={metric.key}>{metric.name || metric.key}</Tag>)}
              {metrics.length > 5 && <Tag>其余 {metrics.length - 5} 项</Tag>}
            </div>;
          } },
          { title: "", width: 90, fixed: "right", render: (_, item) =>
            <Button type="primary" disabled={props.disabled || item.valid === false || undefined}
              onClick={() => add(item)}>添加</Button> },
        ]} />}
  </Modal>;
}
