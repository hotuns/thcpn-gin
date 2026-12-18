import { Link } from "react-router-dom";
import { Space, Tag, Typography, type TableColumnsType } from "antd";
import { deviceLifecycleLabel, deviceStatusLabel, deviceTopologyRoleLabel, type JsonRecord } from "@thcpn/api";
import { adminEdition } from "./edition";
import type { InventoryColumn } from "./device-column-settings";
import { collectionId } from "./device-inventory-search";
import { opsTime } from "./admin-device-ops-model";

export const inspectionStates: Record<string, [string, string]> = {
  critical: ["严重异常", "red"], warning: ["异常提醒", "orange"], pending: ["待巡检", "default"],
  error: ["检查失败", "gold"], normal: ["正常", "green"], excluded: ["未纳入", "default"],
};

type Inspection = {state: string; latest: string | null};
const detailsPath = (row: JsonRecord) => "/admin/devices/" + encodeURIComponent(String(row.id));
const text = (value: unknown) => value == null || value === "" ? "—" : String(value);
const identifier = (value: unknown) => value ? <Typography.Text className="mono" copyable>{String(value)}</Typography.Text> : "—";
const date = (value: unknown) => typeof value === "string" ? opsTime(value) : "—";

export function deviceModelLabel(row: JsonRecord) {
  if (row.device_type === "gateway") return row.source_family === "lorawan_v2" ? "LoRa V2 网关" : "THCPN 组网站网关";
  return deviceTopologyRoleLabel(String(row.device_type ?? ""));
}

export function inventoryFields(category: string, states: Map<string, Inspection>, missing: string) {
  const gateway = category === "gateway" || category === "lorawan_v2";
  const fields: InventoryColumn<JsonRecord>[] = [
    { key: "product_name", title: "产品型号", width: 150, dataIndex: "product_name", render: text },
    { key: "device_type", title: "设备类型 / 接入", width: 152, render: (_, row) => <>
      <div>{deviceModelLabel(row)}</div>
      {gateway && <div className="cell-sub">{Number(row.child_count ?? 0)} 个节点</div>}
    </> },
    { key: "lifecycle_status", title: "生命周期", width: 102, dataIndex: "lifecycle_status", render: status =>
      <Tag color={status === "online" ? "green" : status === "retired" ? "default" : "blue"}>{deviceLifecycleLabel(status)}</Tag> },
  ];
  if (adminEdition.showWorkspaceAssignment) fields.push({
    key: "workspace_name", title: "组织", width: 168, render: (_, row) => row.workspace_id
      ? text(row.workspace_name || "已分配") : <Typography.Text type="secondary">未分配</Typography.Text>,
  });
  fields.push({ key: "inspection", title: "巡检状态", width: 166, render: (_, row) => {
    const state = states.get(String(row.id));
    if (!state) return <Typography.Text type="secondary">{missing}</Typography.Text>;
    const [label, color] = inspectionStates[state.state] ?? ["未知", "default"];
    return <div><Link to={detailsPath(row) + "?tab=maintenance&ops=inspection"}><Tag color={color}>{label}</Tag></Link>
      {state.latest && <div className="cell-sub">最近采样 {opsTime(state.latest).slice(5, 16)}</div>}
    </div>;
  } });
  const optional = (key: string, title: string, width: number, render: InventoryColumn<JsonRecord>["render"] = text) =>
    fields.push({ key, title, width, dataIndex: key, render, optional: true });
  optional("collection_id", "采集服务 ID", category === "lorawan_v2" ? 238 : 146, (_, row) => identifier(collectionId(row)));
  optional("iccid", "物联卡 ICCID", 238, identifier);
  optional("hardware_sn", "硬件 SN", 208, identifier);
  optional("asset_no", "资产编号", 158, identifier);
  optional("product_series_name", "产品系列", 195);
  optional("status", "平台状态", 104, status => <Tag color={status === "active" ? "green" : "default"}>{deviceStatusLabel(status)}</Tag>);
  if (gateway) optional("child_count", "节点数量", 100);
  optional("project_name", "所属项目", 180);
  optional("site_name", "所属样地", 168);
  if (adminEdition.showVendorDossier) optional("ops_tags", "运维标签", 188, tags => Array.isArray(tags) && tags.length
    ? <Space wrap size={[0, 4]}>{tags.map(tag => <Tag key={tag}>{tag}</Tag>)}</Space> : "—");
  if (adminEdition.showWorkspaceAssignment) {
    optional("assigned_by_name", "分配人", 128);
    optional("assigned_at", "分配时间", 184, date);
  }
  optional("created_at", "创建时间", 184, date);
  optional("updated_at", "更新时间", 184, date);
  optional("activated_at", "激活时间", 184, date);
  optional("lifecycle_updated_at", "生命周期变更时间", 184, date);
  return fields;
}

export function inventoryColumns(visible: InventoryColumn<JsonRecord>[]): TableColumnsType<JsonRecord> {
  const has = (key: string) => visible.some(column => column.key === key);
  return [
    { key: "name", title: "设备", fixed: "left", width: 248, render: (_, row) => <div>
      <div className="cell-title"><Link to={detailsPath(row)}>{text(row.name || "未命名设备")}</Link> {row.status === "disabled" && <Tag>停用</Tag>}</div>
      {!has("asset_no") && <div className="cell-sub mono">{text(row.asset_no)}</div>}
    </div> },
    ...visible,
    { key: "actions", title: "操作", width: 82, fixed: "right", render: (_, row) => <Link to={detailsPath(row)}>详情</Link> },
  ];
}
