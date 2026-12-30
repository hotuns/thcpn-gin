import "./subscription-mobile.css";
import { useQuery } from "@tanstack/react-query";
import { Check, Sparkles } from "lucide-react";
import { api, formatApiError } from "@thcpn/api";
import { useWorkspace, workspaceQueryKey } from "@thcpn/workspace";
import { Badge, PageHeader, Panel, StateView } from "../../shared/ui";

const GB = 1024 ** 3;
const bytes = (value: unknown) => `${(Number(value ?? 0) / GB).toFixed(1)} GB`;
const date = (value: unknown) => value ? new Date(String(value)).toLocaleDateString("zh-CN") : "—";

export function SubscriptionPage() {
  const { currentId, current } = useWorkspace();
  const billing = useQuery({ queryKey: workspaceQueryKey(currentId, "billing"), queryFn: () => api.workspaces.billing(currentId!), enabled: Boolean(currentId) });
  if (!currentId) return <Panel><StateView type="empty" title="请选择组织" description="订阅权益归属于组织，请先选择一个组织。" /></Panel>;
  if (billing.isLoading) return <Panel><StateView type="loading" title="正在加载订阅" description="正在汇总套餐、权益和本月用量。" /></Panel>;
  if (billing.error || !billing.data) { const error = formatApiError(billing.error); return <Panel><StateView type="error" title="订阅信息加载失败" description={error.message} requestId={error.requestId} /></Panel>; }
  const value = billing.data;
  const professional = value.subscribed_plan === "professional";
  const rights = value.entitlements;
  const features = { original: "原图下载", batch_export: "批量及数据集导出", processing: "数据处理", advanced_alerts: "高级预警", api_read: "开放 API" };
  const benefits = (plan: Record<string, number>) => Object.entries(features).filter(([key]) => plan[key] === 1).map(([key, label]) => <li key={key}><Check size={16} /><span>{label}</span></li>);
  const windowText = (days: number) => days ? `最近 ${days} 天` : "全部保留期";
  const used = Number(value.monthly_download_used_bytes ?? 0);
  const limit = Number(value.monthly_download_limit_bytes ?? 0);
  const packOnly = value.gift_only && !value.unlimited && !limit;
  const percent = limit > 0 ? Math.min(100, used * 100 / limit) : 0;
  const price = `¥${(Number(value.professional_annual_price_cents ?? 0) / 100).toLocaleString("zh-CN")}`;
  return <>
    <PageHeader eyebrow="组织 / 订阅" title="订阅与用量" description={`${current?.name ?? "当前组织"}的套餐权益与下载用量。`} />
    <div className="subscription-page">
      {(value.notices ?? []).map((notice) => <div key={notice.code} className={`notice ${notice.level}`}>{notice.message}{notice.code === "professional_expiring" ? `，剩余 ${value.days_until_expiry} 天` : ""}</div>)}
      <section className={`subscription-hero ${professional ? "is-pro" : ""}`}>
        <div className="subscription-plan-mark"><Sparkles size={22} /></div>
        <div className="subscription-plan-copy"><span>当前套餐</span><h2>{professional ? "专业版" : "基础版"}</h2><p>{professional ? `服务有效至 ${date(value.professional_expires_at)}，组织全部成员共享权益。${!value.gift_only && value.paid_expires_at && value.gift_expires_at && Date.parse(value.gift_expires_at) > Date.parse(value.paid_expires_at) ? "付费期至 " + date(value.paid_expires_at) + "，之后转入采购赠送期。" : ""}` : "永久免费，设备接入、采集和基础查看不受设备数量限制。"}</p></div>
        <div className="subscription-plan-side"><Badge tone={professional ? "success" : "neutral"}>{professional ? "服务中" : "永久免费"}</Badge><strong>{value.gift_only ? "采购赠送" : professional ? price : "¥0"}</strong><span>{value.gift_only ? "组织共享" : professional ? "/ 组织 / 年" : "无需续费"}</span></div>
      </section>
      <div className="subscription-metrics">
        <Panel><span>月度下载额度</span><strong>{value.unlimited ? "不限" : bytes(limit)}</strong><small>{packOnly ? "采购赠送不含月度额度" : limit ? "自然月重置" : "不扣月度额度"}</small></Panel>
        <Panel><span>本月额度已用</span><strong>{bytes(used)}</strong><small>{limit ? `剩余 ${bytes(value.monthly_download_remaining_bytes)}` : "仅统计月度额度扣减"}</small></Panel>
        <Panel><span>流量包余额</span><strong>{bytes(value.traffic_pack_balance_bytes)}</strong><small>{value.unlimited ? "暂停扣减" : packOnly ? "下载从余额扣减" : "月度额度用尽后使用"}</small></Panel>
        <Panel><span>专业版有效期</span><strong>{professional ? `${value.days_until_expiry ?? 0} 天` : "未开通"}</strong><small>{professional ? date(value.professional_expires_at) : "线下合同开通"}</small></Panel>
      </div>
      {limit > 0 && <Panel className="subscription-usage"><div className="panel-header"><div><h2 className="panel-title">下载流量</h2></div><strong>{percent.toFixed(1)}%</strong></div><div className="billing-usage-track"><span style={{ width: `${percent}%` }} /></div><div className="billing-usage-meta"><span>{bytes(used)} 已使用</span><span>{bytes(limit)} 月度额度</span></div></Panel>}
      <Panel>
        <div className="panel-header"><h2 className="panel-title">组织当前权益</h2></div>
        <div className="subscription-rights-list">
          <div><strong>历史查询</strong><span>{windowText(rights.history_days)}</span></div>
          <div><strong>数据导出</strong><span>{windowText(rights.export_days)}</span></div>
          {Object.entries(features).map(([key, label]) => <div key={key}><strong>{label}</strong><Badge tone={rights[key] ? "success" : "neutral"}>{rights[key] ? "已开通" : "未开通"}</Badge></div>)}
          {rights.push === 1 && !value.unlimited && <div><strong>数据推送</strong><span>已登记合同，待接入</span></div>}
        </div>
      </Panel>
      <section className="pricing-section">
        <div className="pricing-heading"><span>套餐权益</span><h2>基础能力永久免费，按需开通专业数据服务</h2><p>套餐归属于组织，全部成员共享权益，不按设备数量收费。</p></div>
        <div className="pricing-grid">
          <article className={`pricing-card ${!professional ? "is-current" : ""}`}>
            <div className="pricing-card-top"><div><span className="pricing-name">基础版</span><p>适合设备日常接入、查看与短周期数据使用</p></div>{!professional && <Badge tone="success">当前套餐</Badge>}</div>
            <div className="pricing-price"><strong>¥0</strong><span>永久免费</span></div>
            <div className="pricing-divider" />
            <ul>
              <li><Check size={16} /><span>设备接入、采集和基础管理</span></li>
              <li><Check size={16} /><span>查看最近 {value.base_history_days} 天设备数据</span></li>
              <li><Check size={16} /><span>查看压缩图片预览</span></li>
              <li><Check size={16} /><span>单设备最近 {value.base_export_days} 天手动导出</span></li>
              {benefits(value.base_rights)}
            </ul>
            <div className="pricing-card-action">{!professional ? "正在使用" : "专业版到期后自动恢复"}</div>
          </article>
          <article className={`pricing-card pricing-card-pro ${professional ? "is-current" : ""}`}>
            <div className="pricing-recommended">推荐</div>
            <div className="pricing-card-top"><div><span className="pricing-name">专业版</span><p>适合长期观测和科研数据管理</p></div>{professional && <Badge tone="success">当前套餐</Badge>}</div>
            <div className="pricing-price"><strong>{price}</strong><span>/ 组织 / 年</span></div>
            <div className="pricing-divider" />
            <ul>
              <li><Check size={16} /><span>平台保留的完整历史数据</span></li>
              {benefits(value.professional_rights)}
              <li><Check size={16} /><span>付费期每月 {value.professional_rights.monthly_download_gb} GB 下载额度</span></li>
            </ul>
            <div className="pricing-card-action pricing-card-action-primary">{value.gift_only ? "采购赠送中，可通过服务合同开通月度额度" : professional ? `已开通 · ${date(value.professional_expires_at)} 到期` : "通过设备订单或服务合同线下开通"}</div>
          </article>
        </div>
        <div className="pricing-footnote"><strong>开放 API 等增值服务可独立开通</strong><span>联系服务人员按组织签约，私有化部署和定制服务单独报价。</span></div>
      </section>
    </div>
  </>;
}
