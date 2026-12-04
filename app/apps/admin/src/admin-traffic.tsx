import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Card, Col, DatePicker, Input, Row, Space, Statistic, Table, Tag, Tooltip, Typography } from "antd";
import type { ColumnsType } from "antd/es/table";
import dayjs, { type Dayjs } from "dayjs";
import { api, formatApiErrorText, type WorkspaceTrafficRow } from "@thcpn/api";
import { PageHeader } from "@thcpn/ui";

const bytes = (n: number) => {
  const i = n > 0 ? Math.min(4, Math.floor(Math.log(n) / Math.log(1024))) : 0;
  return (n / 1024 ** i).toLocaleString("zh-CN", { maximumFractionDigits: 2 }) + " " + ["B", "KB", "MB", "GB", "TB"][i];
};
const today = () => dayjs(new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(new Date()));
const date = (d: Dayjs) => d.format("YYYY-MM-DD");
const empty = () => ({
  total: 0, imageBytes: 0, downloadBytes: 0, thumbnail: 0, preview: 0, media: 0, export: 0, processing: 0, api_file: 0,
  estimated: 0, estimatedCount: 0, loads: 0, downloads: 0,
});
type Stats = ReturnType<typeof empty>;
type Org = Stats & { id: string; name: string; demo: boolean; days: Map<string, Stats> };
function add(stats: Stats, item: WorkspaceTrafficRow) {
  if (!item.kind) return;
  stats[item.kind] += item.bytes;
  stats.total += item.bytes;
  stats.estimated += item.estimated_bytes;
  stats.estimatedCount += item.estimated_count;
  if (item.kind === "thumbnail" || item.kind === "preview") {
    stats.imageBytes += item.bytes;
    stats.loads += item.count;
  } else {
    stats.downloadBytes += item.bytes;
    stats.downloads += item.count;
  }
}
function summarize(rows: WorkspaceTrafficRow[]) {
  const orgs = new Map<string, Org>();
  for (const row of rows) {
    let org = orgs.get(row.workspace_id);
    if (!org) {
      org = { ...empty(), id: row.workspace_id, name: row.workspace_name, demo: row.demo, days: new Map() };
      orgs.set(org.id, org);
    }
    if (!row.day) continue;
    const day = org.days.get(row.day) ?? empty();
    add(day, row);
    add(org, row);
    org.days.set(row.day, day);
  }
  return [...orgs.values()].sort((a, b) => b.total - a.total);
}
const fields = [
  ["total", "总用量"], ["thumbnail", "缩略图"], ["preview", "大图预览"], ["media", "原图下载"],
  ["export", "导出下载"], ["processing", "处理结果"], ["api_file", "API 导出"],
  ["estimated", "其中估算"], ["loads", "图片加载次数"], ["downloads", "下载次数"],
] as const;
const overview = [
  ["total", "总用量"], ["imageBytes", "图片加载"], ["downloadBytes", "文件下载"],
  ["estimated", "其中估算"], ["loads", "图片加载次数"], ["downloads", "下载次数"],
] as const;
function metrics<T extends Stats>(detail = false): ColumnsType<T> {
  const columns: ReadonlyArray<readonly [keyof Stats, string]> = detail ? fields : overview;
  return columns.map(([key, title]) => ({
    title, dataIndex: key, key, align: "right", width: 135,
    sorter: (a, b) => a[key] - b[key],
    render: (n: number, row: T) => {
      if (key === "loads" || key === "downloads") return n.toLocaleString();
      if (key === "estimated" && n) return <Tooltip title={`${row.estimatedCount} 次图片加载大小不可见`}>{bytes(n)}</Tooltip>;
      return key === "total" ? <strong>{bytes(n)}</strong> : bytes(n);
    },
  }));
}
function Daily({ org }: { org: Org }) {
  const rows = Array.from(org.days, ([day, values]) => ({ day, ...values })).reverse();
  return <Table size="small" rowKey="day" dataSource={rows} scroll={{ x: 1500 }} pagination={{ pageSize: 7, hideOnSinglePage: true }}
    columns={[{ title: "日期（北京）", dataIndex: "day", fixed: "left", width: 150 }, ...metrics<Stats & {day: string}>(true)]} />;
}

export default function AdminTrafficPage() {
  const now = today();
  const [range, setRange] = useState<[Dayjs, Dayjs]>(() => [now.startOf("month"), now]);
  const [search, setSearch] = useState("");
  const [start, end] = range.map(date);
  const query = useQuery({
    queryKey: ["admin", "org-traffic", start, end],
    queryFn: () => api.admin.traffic(start, end),
  });
  const all = useMemo(() => summarize(query.data?.items ?? []), [query.data]);
  const rows = all.filter(o => o.name.toLowerCase().includes(search.trim().toLowerCase()));
  const sum = (key: keyof Stats) => rows.reduce((n, o) => n + o[key], 0);
  const images = sum("imageBytes");
  return <>
    <PageHeader title="组织流量" actions={<Button loading={query.isFetching} onClick={() => void query.refetch()}>刷新</Button>} />
    <Space direction="vertical" size={16} style={{ width: "100%", display: "flex" }}>
      <Space wrap>
        <DatePicker.RangePicker allowClear={false} value={range} format="YYYY-MM-DD"
          presets={[
            { label: "今天", value: [now, now] },
            { label: "最近 7 天", value: [now.subtract(6, "day"), now] },
            { label: "本月", value: [now.startOf("month"), now] },
            { label: "上月", value: [now.subtract(1, "month").startOf("month"), now.startOf("month").subtract(1, "day")] },
          ]}
          disabledDate={(d, info) => d.isAfter(now, "day") || (!!info.from && Math.abs(d.diff(info.from, "day")) >= 366)}
          onChange={v => { if (v?.[0] && v[1]) setRange([v[0], v[1]]); }} />
        <Input placeholder="搜索组织名称" allowClear value={search} onChange={e => setSearch(e.target.value)} style={{ width: 220 }} />
        <Typography.Text type="secondary">北京时间 · {rows.length} 个组织</Typography.Text>
      </Space>
      {query.error ? <Alert type="error" message={formatApiErrorText(query.error)} /> : <>
        <Row gutter={[12, 12]}>
          {[["总用量", sum("total")], ["图片加载", images], ["文件下载", sum("downloadBytes")], ["其中估算", sum("estimated")]].map(([label, n]) =>
            <Col key={label} xs={12} xl={6}><Card size="small"><Statistic loading={query.isLoading} title={label} value={bytes(Number(n))} /></Card></Col>)}
        </Row>
        <Card size="small" title="组织用量排行" extra={<Tooltip title="图片按用户端成功加载统计，无法读取大小的图片按像素估算。下载按签发链接的文件大小统计。总量已含估算值，与实际公网账单可能不同。预览不扣下载额度。"><Button type="link">统计口径</Button></Tooltip>}>
          <Table<Org> rowKey="id" size="middle" loading={query.isLoading} dataSource={rows} scroll={{ x: 1090 }}
            pagination={{ defaultPageSize: 20, hideOnSinglePage: true }}
            expandable={{ rowExpandable: o => o.days.size > 0, expandedRowRender: o => <Daily org={o} /> }}
            columns={[{ title: "组织", width: 230, fixed: "left", ellipsis: true,
              render: (_, org) => <>{org.name} {org.demo && <Tag>演示</Tag>}</> }, ...metrics<Org>()]} />
        </Card>
      </>}
    </Space>
  </>;
}
