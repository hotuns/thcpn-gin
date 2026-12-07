import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, DatePicker, Descriptions, Drawer, Empty, Space, Spin, Statistic, Table, Tabs, Typography } from "antd";
import dayjs from "dayjs";
import { api, ApiError, formatApiError } from "@thcpn/api";

type View = "overview" | "history" | "day";
const bjToday = () => dayjs(new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(new Date()));
const flow = (v?: string) => !v ? "—" : /^\d+(\.\d+)?$/.test(v) ? v + " MB" : v;
const label = (v: string | undefined, labels: Record<string,string>) => v ? labels[v] ?? "未知" : "—";
function failure(error: unknown) {
  const body = error instanceof ApiError ? error.details as { error?: { details?: { sim_message?: string } } } : undefined;
  return body?.error?.details?.sim_message || formatApiError(error).message;
}

export function AdminSIMUsage({ deviceId, iccid }: { deviceId: string; iccid: string }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>("overview");
  const [date, setDate] = useState(() => bjToday().subtract(1, "day"));
  const day = view === "day" ? date.format("YYYY-MM-DD") : undefined;
  const query = useQuery({
    queryKey: ["admin", "sim-usage", deviceId, iccid, view, day],
    queryFn: () => api.admin.simUsage(deviceId, view, day),
    enabled: open, retry: false, staleTime: 60000, refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const result = query.data;
  const usage = result?.usage;
  const card = usage?.card;
  return <>
    <Button size="small" onClick={() => setOpen(true)}>查流量</Button>
    <Drawer title="物联卡流量" open={open} onClose={() => setOpen(false)} width={540}
      extra={<Button loading={query.isFetching} onClick={() => void query.refetch()}>刷新</Button>}>
      <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
        <Space wrap><Typography.Text copyable>{result?.iccid ?? iccid}</Typography.Text>
          {result && <Typography.Text type="secondary">{result.source === "reported" ? "网关上报" : "人工登记"}</Typography.Text>}
        </Space>
        <Tabs activeKey={view} onChange={key => setView(key as View)} items={[
          { key: "overview", label: "本月与套餐" }, { key: "history", label: "历史月用量" }, { key: "day", label: "单日用量" },
        ]} />
        {view === "day" && <DatePicker value={date} format="YYYY-MM-DD" allowClear={false}
          disabledDate={d => !d.isBefore(bjToday(), "day") || d.isBefore(bjToday().subtract(30, "day"), "day")}
          onChange={d => d && setDate(d)} />}
        {query.isError ? <Alert type="error" showIcon title={failure(query.error)}
          action={<Button size="small" onClick={() => void query.refetch()}>重试</Button>} /> :
          query.isLoading ? <Spin /> : <>
          {usage?.warning && <Alert type="warning" showIcon title={usage.warning} />}
          {view === "overview" && card && <>
            <Statistic title="本月实时用量" value={flow(usage?.current)} />
            <Descriptions size="small" bordered column={1} items={[
              { key: "state", label: "卡状态", children: label(card.cardStatus, {1:"正常",2:"停机",3:"沉默期",5:"测试期",6:"停机保号"}) },
              { key: "carrier", label: "运营商", children: label(card.operator, {1:"中国移动",2:"中国联通",3:"中国电信"}) },
              { key: "type", label: "卡类型", children: label(card.cardType, {1:"单卡",2:"流量池卡"}) },
              { key: "package", label: "套餐", children: card.packageName || "—" },
              { key: "quota", label: "总流量", children: flow(card.totalFlow) },
              { key: "used", label: "已用流量", children: flow(card.cardFlow) },
              { key: "expiry", label: "到期日期", children: card.packageTime || "—" },
            ]} />
          </>}
          {view === "history" && <Table size="small" pagination={false} rowKey="years" dataSource={usage?.history ?? []}
            locale={{emptyText:"前 3 个完整月份暂无用量记录"}} columns={[
              {title:"月份",dataIndex:"years"}, {title:"已用流量",dataIndex:"cardFlow",render:flow},
              {title:"同步时间",dataIndex:"syncTime",render:v => v || "—"},
            ]} />}
          {view === "day" && (usage?.day?.cardFlow && usage.day.syncStatus !== 1 ?
            <Statistic title={day + " 已用流量"} value={flow(usage.day.cardFlow)} /> :
            <Empty description="该日流量尚未结算或同步" />)}
          {result && <Typography.Text type="secondary">查询时间（北京时间） {new Date(result.queried_at).toLocaleString("zh-CN",{timeZone:"Asia/Shanghai"})}</Typography.Text>}
        </>}
      </Space>
    </Drawer>
  </>;
}
