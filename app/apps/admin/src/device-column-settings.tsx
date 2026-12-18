import { useMemo, useState } from "react";
import { Button, Checkbox, Drawer, Flex, Segmented, Space, Typography, type TableColumnType } from "antd";
import { ArrowDownOutlined, ArrowUpOutlined } from "@ant-design/icons";
import { useAuthenticatedActorId } from "@thcpn/auth";

export type InventoryColumn<Row> = TableColumnType<Row> & {
  key: string;
  title: string;
  width: number;
  optional?: boolean;
};

type Layout = { keys: string[]; size: "small" | "medium" | "large" };

function readLayout(storageKey: string): Layout | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (Array.isArray(saved?.keys) && saved.keys.every((key: unknown) => typeof key === "string") &&
        ["small", "medium", "large"].includes(saved.size)) {
      return { keys: [...new Set<string>(saved.keys)], size: saved.size };
    }
  } catch { /* Storage may be unavailable in a private window. */ }
}

// Identity and actions stay at the edges. Store field keys only, never device data.
export function useInventoryColumns<Row>(category: string, fields: InventoryColumn<Row>[]) {
  const actorId = useAuthenticatedActorId();
  const storageKey = ["ieswatch:admin:inventory:v1", actorId, category].join(":");
  const defaults: Layout = { keys: fields.filter(field => !field.optional).map(field => field.key), size: "medium" };
  const [edits, setEdits] = useState<Record<string, Layout>>({});
  const saved = useMemo(() => actorId ? readLayout(storageKey) : undefined, [actorId, storageKey]);
  const layout = edits[storageKey] ?? saved ?? defaults;
  const byKey = new Map(fields.map(field => [field.key, field]));
  const visible = layout.keys.flatMap(key => byKey.get(key) ?? []);
  const keys = visible.map(field => field.key);
  const hidden = fields.filter(field => !keys.includes(field.key));
  const [open, setOpen] = useState(false);

  function change(next: Layout) {
    setEdits(current => ({ ...current, [storageKey]: next }));
    if (!actorId) return;
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Keep session preferences. */ }
  }
  function move(index: number, delta: number) {
    const next = [...keys];
    next.splice(index + delta, 0, ...next.splice(index, 1));
    change({ ...layout, keys: next });
  }

  const settings = <>
    <Button onClick={() => setOpen(true)}>列设置</Button>
    <Drawer title="列设置" open={open} size={380} onClose={() => setOpen(false)}
      extra={<Button type="link" onClick={() => change(defaults)}>恢复默认</Button>}
      footer={<Flex align="center" justify="space-between"><Typography.Text type="secondary">已选 {keys.length} / {fields.length} 个可选列</Typography.Text><Button type="primary" onClick={() => setOpen(false)}>完成</Button></Flex>}>
      <Flex vertical gap={16}>
        <Flex align="center" justify="space-between" wrap gap={8}>
          <Typography.Text strong>行间距</Typography.Text>
          <Segmented<Layout["size"]> value={layout.size} onChange={size => change({keys, size})}
            options={[{label:"紧凑",value:"small"},{label:"标准",value:"medium"},{label:"宽松",value:"large"}]} />
        </Flex>
        <Flex justify="space-between" align="center">
          <Typography.Text strong>显示顺序</Typography.Text>
          <Space size={0}>
            <Button type="link" size="small" disabled={!hidden.length} onClick={() => change({...layout, keys: [...keys, ...hidden.map(field => field.key)]})}>全选</Button>
            <Button type="link" size="small" disabled={!keys.length} onClick={() => change({...layout, keys: []})}>清空</Button>
          </Space>
        </Flex>
        <div>
          {visible.map(({key, title}, index) => <Flex key={key} align="center" justify="space-between" className="inventory-column-option">
            <Checkbox checked onChange={() => change({...layout, keys: keys.filter(k => k !== key)})}>{title}</Checkbox>
            <Space size={0}>
              <Button type="text" size="small" aria-label={"上移"+title} disabled={index === 0} icon={<ArrowUpOutlined />} onClick={() => move(index, -1)} />
              <Button type="text" size="small" aria-label={"下移"+title} disabled={index === keys.length - 1} icon={<ArrowDownOutlined />} onClick={() => move(index, 1)} />
            </Space>
          </Flex>)}
        </div>
        {!!hidden.length && <><Typography.Text strong>可添加列</Typography.Text>
          <div className="inventory-column-picker">
            {hidden.map(({key, title}) => <Checkbox key={key} checked={false} onChange={() => change({...layout, keys: [...keys, key]})}>{title}</Checkbox>)}
          </div></>}
      </Flex>
    </Drawer>
  </>;
  return { visible, keys, size: layout.size, settings, width: visible.reduce((sum, field) => sum + field.width, 0) };
}
