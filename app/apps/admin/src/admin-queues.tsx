import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Card, Col, Descriptions, Flex, Row, Select, Skeleton, Space, Statistic, Table, Tag, Tooltip, Typography } from "antd";
import { Link } from "react-router-dom";
import { api, formatApiErrorText, type AdminQueueSnapshot } from "@thcpn/api";
import { PageHeader } from "@thcpn/ui";

type Queue = AdminQueueSnapshot["queues"][number];
type Scan = AdminQueueSnapshot["scans"][number];

const queueNames = {
  exports: "数据导出",
  processing: "数据处理与源端同步",
  alerts: "预警与巡检",
};
const taskNames: Record<string, string> = {
  "export:process": "导出任务",
  "source:sync": "源端同步",
  "processing:scan": "数据处理扫描",
  "alerts:scan": "预警评估",
  "device-inspection:scan": "设备巡检",
  legacy_scan: "旧版重复扫描",
  other: "其他任务",
};
const scanStates = {
  idle: "空闲", pending: "等待中", active: "执行中", scheduled: "已延时",
  retry: "待重试", archived: "已归档", completed: "已完成", aggregating: "聚合中",
};
const beijing = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit",
  minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

function duration(seconds: number) {
  if (seconds < 60) return `${seconds} 秒`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
  return `${Math.floor(seconds / 3600)} 小时 ${Math.floor(seconds % 3600 / 60)} 分`;
}
function waitTime(seconds: number) {
  return seconds === 0 ? "不足 1 秒" : duration(seconds);
}

function queueState(q: Queue) {
  if (q.paused) return <Tag color="warning">已暂停</Tag>;
  if (!q.concurrency) return <Tag color="error">未检测到 Worker</Tag>;
  if (q.pending) return <Tag color="warning">有排队</Tag>;
  if (q.active) return <Tag color="processing">执行中</Tag>;
  if (q.retry) return <Tag color="warning">待重试</Tag>;
  return <Tag color="success">空闲</Tag>;
}

function sample(counts: Record<string, number>, total: number) {
  const size = Object.values(counts).reduce((a, b) => a + b, 0);
  if (!size) return "—";
  return <Space wrap size={4}>
    {Object.entries(counts).map(([type, count]) =>
      <Tag key={type}>{taskNames[type]} × {count}</Tag>)}
    {total > size && <Typography.Text type="secondary">仅展示前 {size} 条</Typography.Text>}
  </Space>;
}

function QueueDetails({ queue }: { queue: Queue }) {
  return <Descriptions size="small" column={{ xs: 1, sm: 2 }}>
    <Descriptions.Item label="等待任务">{sample(queue.pending_sample, queue.pending)}</Descriptions.Item>
    <Descriptions.Item label="执行任务">{sample(queue.active_sample, queue.active)}</Descriptions.Item>
    <Descriptions.Item label="累计执行（含失败）">{queue.processed_total.toLocaleString()} 次</Descriptions.Item>
    <Descriptions.Item label="累计失败">{queue.failed_total.toLocaleString()} 次</Descriptions.Item>
  </Descriptions>;
}

function Monitor({ snapshot }: { snapshot: AdminQueueSnapshot }) {
  const sum = (key: "pending" | "active" | "retry") => snapshot.queues.reduce((n, q) => n + q[key], 0);
  const longest = Math.max(...snapshot.queues.map(q => q.oldest_wait_seconds));
  return <>
    <Row gutter={[16, 12]}>
      {[
        ["等待中", sum("pending")], ["执行中", sum("active")],
        ["待重试", sum("retry")], ["最长等待", sum("pending") ? waitTime(longest) : "—"],
      ].map(([label, value]) => <Col key={label} xs={12} lg={6}>
        <Card size="small"><Statistic title={label} value={value} /></Card>
      </Col>)}
    </Row>
    <Card title="任务队列" extra={<Typography.Text type="secondary">更新于 {beijing.format(new Date(snapshot.observed_at))}</Typography.Text>}>
      <Table<Queue> rowKey="name" size="middle" dataSource={snapshot.queues} pagination={false} scroll={{ x: 860 }}
        expandable={{ expandedRowRender: queue => <QueueDetails queue={queue} />, expandRowByClick: true }}
        columns={[
          { title: "队列", dataIndex: "name", render: (name: Queue["name"]) => <strong>{queueNames[name]}</strong> },
          { title: "状态", render: (_, q) => queueState(q) },
          { title: "等待中", dataIndex: "pending", align: "right" },
          { title: "最长等待", align: "right", render: (_, q) => q.pending ? waitTime(q.oldest_wait_seconds) : "—" },
          { title: <Tooltip title="队列已领取的任务数和最近心跳上报的并发槽位。实际导出并发还受下载任务设置限制。">执行中 / 并发</Tooltip>,
            align: "right", render: (_, q) => `${q.active} / ${q.concurrency}` },
          { title: "待重试", dataIndex: "retry", align: "right" },
          { title: "延时", dataIndex: "scheduled", align: "right" },
          { title: "已归档", dataIndex: "archived", align: "right" },
        ]} />
    </Card>
    <Card title="定时扫描" extra={<Link to="/admin/logs">平台日志</Link>}>
      <Table<Scan> rowKey="type" size="middle" dataSource={snapshot.scans} pagination={false} scroll={{ x: 860 }}
        columns={[
          { title: "扫描任务", render: (_, s) => <strong>{taskNames[s.type]}</strong> },
          { title: "当前状态", render: (_, s) =>
            <Tag color={s.state === "active" ? "processing" : ["archived", "retry"].includes(s.state) ? "warning" : undefined}>{scanStates[s.state]}</Tag> },
          { title: "已运行", align: "right", render: (_, s) => s.started_at
            ? duration(Math.max(0, Math.floor((Date.parse(snapshot.observed_at) - Date.parse(s.started_at)) / 1000))) : "—" },
          { title: "上次结束（北京时间）", render: (_, s) => s.last_run ? beijing.format(new Date(s.last_run.finished_at)) : "暂无记录" },
          { title: "上次结果", render: (_, s) => !s.last_run ? "—" : s.last_run.failed
            ? <Tag color="error">扫描报错</Tag> : <Tag color="success">扫描完成</Tag> },
          { title: "上次处理量", align: "right", render: (_, s) => !s.last_run ? "—" :
            `${s.last_run.processed} ${s.type === "processing:scan" ? "条" : s.type === "device-inspection:scan" ? "台设备" : "条规则"}` },
          { title: "上次耗时", align: "right", render: (_, s) => {
            const ms = s.last_run?.duration_ms;
            if (ms == null) return "—";
            return ms < 1000 ? `${ms} ms` : duration(Math.floor(ms / 1000));
          } },
        ]} />
    </Card>
  </>;
}

export default function AdminQueuesPage() {
  const [interval, setIntervalSeconds] = useState(15);
  const query = useQuery({
    queryKey: ["admin", "queues"], queryFn: api.admin.queues,
    refetchInterval: interval ? interval * 1000 : false, refetchIntervalInBackground: false, retry: false,
  });
  return <>
    <PageHeader title="队列监控" actions={<Space>
      <Select aria-label="刷新频率" value={interval} onChange={setIntervalSeconds} style={{ width: 144 }}
        options={[0, 15, 30, 60].map(value => ({ value, label: value ? `每 ${value} 秒刷新` : "仅手动刷新" }))} />
      <Button loading={query.isFetching} onClick={() => void query.refetch()}>刷新</Button>
    </Space>} />
    <Flex vertical gap={16}>
      {query.isError && <Alert showIcon type="error" title={query.data ? "刷新失败，当前显示上次快照" : "暂时无法读取队列"}
        description={formatApiErrorText(query.error)} />}
      {query.isPending && <Skeleton active />}
      {query.data && <Monitor snapshot={query.data} />}
    </Flex>
  </>;
}
