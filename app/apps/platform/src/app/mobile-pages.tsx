import { useContext, useState, type ComponentType } from "react";
import { Sparkles } from "lucide-react";
import { AssistantContext } from "../features/assistant/context";
import { Link, useOutletContext } from "react-router-dom";
import { useAuth } from "@thcpn/auth";
import { LanguageSwitcher, useLocale, useTheme } from "@thcpn/i18n";
import { useWorkspace } from "@thcpn/workspace";
import { BarChart3, Building2, ChevronRight, CreditCard, Download, Globe2, HelpCircle, KeyRound, Leaf, LogOut, MapPinned, Settings, ShieldCheck, Table2, Workflow } from "lucide-react";
import { useSystemPolicy } from "../shared/config/system-policy";
import { Button, PageHeader, SelectInput } from "../shared/ui";
import { platformEdition } from "./edition";

type Entry = { to: string; title: string; description: string; icon: ComponentType<{ size?: number }>; routeKey?: string };
const dataEntries: Entry[] = [
  { to: "/datasets", routeKey: "datasets", title: "platform:navigation.datasets", description: "mobile.datasetsDescription", icon: Table2 },
  { to: "/data-compare", routeKey: "compare", title: "platform:navigation.compare", description: "mobile.compareDescription", icon: BarChart3 },
  { to: "/processing", routeKey: "processing", title: "platform:navigation.processing", description: "mobile.processingDescription", icon: Workflow },
  { to: "/exports", routeKey: "exports", title: "platform:navigation.exports", description: "mobile.exportsDescription", icon: Download },
];
function Entries({ items }: { items: Entry[] }) {
  const { t } = useLocale();
  return <div className="mobile-hub-entries">{items.map(({ to, title, description, icon: Icon }) => <Link to={to} key={to} className="mobile-hub-entry"><span className="mobile-hub-icon"><Icon size={23} /></span><span className="mobile-hub-copy"><strong>{title.includes(":") || title.includes(".") ? t(title) : title}</strong><small>{t(description)}</small></span><ChevronRight size={18} aria-hidden="true" /></Link>)}</div>;
}
export function DataHubPage() {
  const { t } = useLocale();
  const visibleEntries = dataEntries.filter((item) => !item.routeKey || platformEdition.allowedRouteKeys.has(item.routeKey));
  const assistant = useContext(AssistantContext);
  if (assistant) visibleEntries.unshift({to:"/assistant", title:"platform:navigation.assistant", description:"platform:navigation.assistantDescription", icon:Sparkles});
  return <section className="mobile-hub-page"><PageHeader title={t("mobile.dataTitle")} description={t("mobile.dataDescription")} /><Entries items={visibleEntries} /></section>;
}
export function MorePage() {
  const { t } = useLocale();
  const { theme, setTheme } = useTheme();
  const { user, signOut } = useAuth();
  const { current } = useWorkspace();
  const policy = useSystemPolicy();
  const { openGuide } = useOutletContext<{ openGuide: () => void }>();
  const [busy, setBusy] = useState(false);
  const workspaceEntries: Entry[] = platformEdition.lite
    ? [
        { to: "/exports", title: "platform:navigation.exports", description: "mobile.exportsDescription", icon: Download },
        { to: "/settings", title: "项目与样地", description: "mobile.settingsDescription", icon: Settings },
      ]
    : [
        { to: "/workspaces", title: "platform:navigation.workspaces", description: "mobile.workspacesDescription", icon: Building2 },
        { to: "/open-api", title: "platform:navigation.openApi", description: "mobile.openApiDescription", icon: KeyRound },
        { to: "/settings", title: "platform:navigation.settings", description: "mobile.settingsDescription", icon: Settings },
      ];
  if (!platformEdition.lite && policy.data?.billing_enabled) workspaceEntries.push({ to: "/subscription", title: "platform:navigation.subscription", description: "mobile.subscriptionDescription", icon: CreditCard });
  const exploreEntries: Entry[] = [
    { to: "/device-map", title: "platform:navigation.deviceMap", description: "mobile.mapDescription", icon: MapPinned },
    { to: "/atlas", title: "platform:navigation.wallboards", description: "mobile.atlasDescription", icon: Globe2 },
    ...(platformEdition.showDigitalPlot ? [{ to: "/atlas/topics/digital-plot", title: "mobile.digitalPlot", description: "mobile.plotDescription", icon: Leaf }] : []),
  ];
  return <section className="mobile-hub-page mobile-more-page">
    <PageHeader title={t("mobile.more")} description={t("mobile.moreDescription")} />
    <Link className="mobile-profile-link" to="/account"><span className="avatar">{(user?.name ?? "U").slice(0, 1)}</span><span><strong>{user?.name}</strong><small>{current?.name}</small></span><ChevronRight size={20} /></Link>
    <section className="mobile-hub-section"><h2>{platformEdition.lite ? "管理与导出" : t("mobile.workspaceSection")}</h2><Entries items={workspaceEntries} /></section>
    <section className="mobile-hub-section"><h2>{t("mobile.exploreSection")}</h2><Entries items={exploreEntries} /></section>
    <section className="mobile-hub-section"><h2>{t("mobile.preferencesSection")}</h2><Entries items={[{ to: "/account", title: "platform:navigation.account", description: "mobile.accountDescription", icon: ShieldCheck }]} />
      <div className="mobile-preference-row"><span>{t("language")}</span><LanguageSwitcher compact /></div>
      <label className="mobile-preference-row"><span>{t("mobile.theme")}</span><SelectInput aria-label={t("mobile.theme")} value={theme} onValueChange={value => setTheme(value as "system" | "light" | "dark")}><option value="system">{t("themeSystem")}</option><option value="light">{t("themeLight")}</option><option value="dark">{t("themeDark")}</option></SelectInput></label>
      {platformEdition.showOnboarding && <button type="button" className="mobile-help-action" onClick={openGuide}><HelpCircle size={20} /><span>{t("mobile.openGuide")}</span><ChevronRight size={18} /></button>}
    </section>
    <Button className="mobile-sign-out" variant="secondary" disabled={busy} onClick={async () => { setBusy(true); try { await signOut(); } finally { setBusy(false); } }}><LogOut size={18} />{t(busy ? "mobile.signingOut" : "mobile.signOut")}</Button>
  </section>;
}
