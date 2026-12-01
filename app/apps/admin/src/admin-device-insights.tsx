import { EcosystemOptions } from "./admin-metadata";
import { AdminDeviceBulkEdit } from "./admin-device-bulk-edit";
import { useMemo, useState } from "react";
import type { Key } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Select, TreeSelect, Space, Switch, Table, Tabs, Tag } from "antd";
import { MapPin, RefreshCw, Tags } from "lucide-react";
import { api, deviceProductFilters, matchesDeviceProduct, mapDeviceProduct, formatApiError, type DeviceMapItem, type DeviceTaxonomyTerm } from "@thcpn/api";
import { DeviceMap, iconifyIconUrl, tiandituImageryStyle } from "@thcpn/device-map";
import { PageHeader, Panel, StateView } from "@thcpn/ui";

const name = (term?: DeviceTaxonomyTerm) => term?.name_zh ?? "未分类";

export function AdminDeviceInsightsPage() {
  const [includeChildren, setIncludeChildren] = useState(false);
  const [ecosystem, setEcosystem] = useState<string>();
  const [product, setProduct] = useState<string>();
  const [selected, setSelected] = useState<Key[]>([]);
  const mapQuery = useQuery({ queryKey: ["admin", "device-map", includeChildren], queryFn: () => api.admin.deviceMap(includeChildren) });
  const catalogQuery = useQuery({ queryKey: ["admin", "device-taxonomy"], queryFn: api.admin.deviceTaxonomy });
  const productQuery = useQuery({ queryKey: ["admin", "product-catalog"], queryFn: api.admin.productCatalog });
  const terms = catalogQuery.data?.items ?? [];
  const token = import.meta.env.VITE_TIANDITU_TOKEN?.trim();
  const mapStyle = useMemo(() => token ? tiandituImageryStyle(token) : undefined, [token]);
  const ecosystemOptions = useMemo(
    () => terms.filter((term) => term.kind === "ecosystem" && term.status === "active").map((term) => ({ value: term.id, label: term.name_zh })),
    [terms],
  );
  const productOptions = useMemo(() => deviceProductFilters((mapQuery.data?.items ?? []).map(mapDeviceProduct), productQuery.data, "zh-CN", includeChildren), [mapQuery.data, productQuery.data, includeChildren]);
  const rows = useMemo(
    () => (mapQuery.data?.items ?? []).filter((item) => (!ecosystem || item.environment.ecosystem?.id === ecosystem) && matchesDeviceProduct(mapDeviceProduct(item), product ?? "")),
    [mapQuery.data, ecosystem, product],
  );
  const stats = {
    total: rows.length,
    located: rows.filter((item) => item.latitude !== undefined).length,
    unlocated: rows.filter((item) => item.latitude === undefined).length,
    unclassified: rows.filter((item) => !item.environment.ecosystem).length,
  };
  return <>
    <PageHeader
      eyebrow="Assets / geography"
      title="设备地图与分类"
      description="按生态分类和产品型号统计设备资产，并查看精确空间分布。"
      actions={<Button icon={<RefreshCw size={14} />} onClick={() => void Promise.all([mapQuery.refetch(), catalogQuery.refetch(), productQuery.refetch()])}>刷新</Button>}
    />
    <div className="device-insight-stats">{[["设备", stats.total], ["已定位", stats.located], ["未定位", stats.unlocated], ["未分类", stats.unclassified]].map(([label, value]) => <Panel key={label}><span>{label}</span><strong>{value}</strong></Panel>)}</div>
    <Panel className="device-insight-panel">
      <Tabs items={[
        {
          key: "map",
          label: <span><MapPin size={14} />地图与统计</span>,
          children: <>
            <div className="device-insight-toolbar">
              <Select allowClear showSearch optionFilterProp="label" placeholder="全部生态分类" value={ecosystem} options={ecosystemOptions} onChange={setEcosystem} />
              <TreeSelect className="admin-device-product-filter" allowClear showSearch treeNodeFilterProp="label" fieldNames={{ label: "label", value: "value", children: "children" }} aria-label="产品系列或型号" placeholder="全部产品系列 / 型号" value={product} treeData={[{ value: "unset", label: "未设置产品型号" }, ...productOptions]} onChange={id => { setProduct(id); setSelected([]); }} />
              <label><Switch checked={includeChildren} onChange={setIncludeChildren} /> 显示子节点</label>
              {selected.length ? <AdminDeviceBulkEdit devices={rows.filter(item => selected.includes(item.device_id)).map(item => ({ id: item.device_id, name: item.name }))} disabled={false} onSaved={async failed => { setSelected(failed); await mapQuery.refetch(); }} /> : null}
            </div>
            {mapQuery.isLoading ? <StateView type="loading" title="正在加载设备地图" description="正在计算有效位置和分类。" /> : mapQuery.error ? <StateView type="error" title="设备地图加载失败" description={formatApiError(mapQuery.error).message} /> : <>
              <DeviceMap height={480} styleUrl={token ? undefined : import.meta.env.VITE_MAP_STYLE_URL} mapStyle={mapStyle} points={rows.map(mapPoint)} onSelect={(id) => { const item = rows.find(row => row.device_id === id); window.location.assign(`/admin/devices/${item?.gateway_device_id ?? id}`); }} />
              <Table rowKey="device_id" size="small" rowSelection={{ selectedRowKeys: selected, onChange: setSelected, getCheckboxProps: item => ({ disabled: Boolean(item.gateway_device_id) }) }} dataSource={rows} pagination={{ pageSize: 20, showSizeChanger: true }} columns={[
                { title: "设备", render: (_, item) => <div><strong>{item.name}</strong><div className="cell-sub mono">{item.asset_no}</div></div> },
                { title: "生态分类", width: 140, render: (_, item) => { const term = item.environment.ecosystem; const src = iconifyIconUrl(term?.icon); return <Space>{src ? <img src={src} width={18} height={18} alt="" /> : null}{name(term)}</Space>; } },
                { title: "产品型号", render: (_, item) => item.environment.product ? <div><div>{item.environment.product.name_zh}</div>{item.environment.product_series && <div className="cell-sub">{item.environment.product_series.name_zh}</div>}</div> : "—" },
                { title: "位置", width: 110, render: (_, item) => item.latitude !== undefined ? <Tag color="green">{locationLabel(item.location_source)}</Tag> : <Tag>未定位</Tag> },
                { title: "状态", width: 90, dataIndex: "status" },
              ]} />
            </>}
          </>,
        },
        { key: "catalog", label: <span><Tags size={14} />生态分类</span>, children: <EcosystemOptions /> },
      ]} />
    </Panel>
  </>;
}

function mapPoint(item: DeviceMapItem) { return { device_id: item.device_id, name: item.name, device_type: item.device_type, business_type: item.business_type, status: item.status, latitude: item.latitude, longitude: item.longitude, child_count: item.child_count, ecosystem: item.environment.ecosystem?.name_zh, category_icon: item.environment.ecosystem?.icon, product: item.environment.product?.name_zh }; }
function locationLabel(source: string) { return source === "node" ? "节点定位" : source === "device" ? "设备定位" : source === "site" ? "站点定位" : source === "gateway" ? "网关定位" : source === "source" ? "数据源定位" : "未定位"; }
