import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ComponentRef, type FormEvent } from "react";
import { AdminNavigation } from "./admin-navigation";
import { AdminDeviceListLayout } from "./admin-device-list-state";
import { usePlatformBaseUrl } from "./deployment-address";
import { useQuery } from "@tanstack/react-query";
import {
  Link,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  Boxes,
  Camera,
  CircleCheck,
  Cpu,
  CreditCard,
  ChevronDown,
  ChevronRight,
  Database,
  ExternalLink,
  FileText,
  HardDriveUpload,
  Home,
  KeyRound,
  MapPinned,
  MonitorUp,
  Megaphone,
  Languages,
  Network,
  RefreshCw,
  Server,
  Settings,
  LogOut,
  Menu as MenuIcon,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Sun,
  TableProperties,
  UserRound,
	Workflow,
	UsersRound,
} from "lucide-react";
import { Alert, Avatar, Breadcrumb, Dropdown, FloatButton, Input, Menu, Modal, Select, Space, Tooltip, type MenuProps } from "antd";
import { Button, IconButton } from "@thcpn/admin-ui";
import { api, formatApiError, formatApiErrorText } from "@thcpn/api";
import { billingEnabled } from "./features";
import { adminEdition } from "./edition";
import { useAdminAuth } from "@thcpn/auth";
import {
  Badge,
  Brand,
  BrandLogo,
  PageHeader,
  Panel,
  StateView,
} from "@thcpn/ui";
import { LanguageSwitcher, useLocale, useTheme } from "@thcpn/i18n";
import { formatOverviewTime } from "./admin-overview-model";
const AdminAtlasPage = lazy(() => import("./admin-atlas"));
const AdminProductsPage = lazy(() => import("./admin-products"));
const AdminMetadataPage = lazy(() =>
  import("./admin-metadata").then((module) => ({
    default: module.AdminMetadataPage,
  })),
);
const AdminSourcesPage = lazy(() =>
  import("./admin-sources").then((module) => ({
    default: module.AdminSourcesPage,
  })),
);
const AdminStandards = lazy(() => import("./admin-standards"));
const AdminSensorsPage = lazy(() =>
  import("./admin-sensors").then((module) => ({
    default: module.AdminSensorsPage,
  })),
);
const AdminInspectionPage = lazy(() => import("./admin-inspection").then(module => ({ default: module.AdminInspectionPage })));
const AdminDevicesPage = lazy(() =>
  import("./admin-devices").then((module) => ({
    default: module.AdminDevicesPage,
  })),
);
const AdminFirmwarePage = lazy(() => import("./admin-firmware").then((module) => ({ default: module.AdminFirmwarePage })));
const AdminExportsPage = lazy(() => import("./admin-exports").then(module=>({default:module.AdminExportsPage})));
const AdminLogsPage = lazy(() =>
  import("./admin-logs").then((module) => ({
    default: module.AdminLogsPage,
  })),
);
const AdminGatewayNodesPage = lazy(() => import("./admin-gateway-nodes").then(module => ({default:module.AdminGatewayNodesPage})));
const AdminDeviceInsightsPage = lazy(() => import("./admin-device-insights").then((module) => ({ default: module.AdminDeviceInsightsPage })));
const AdminWorkspacesPage = lazy(() =>
  import("./admin-control").then((module) => ({
    default: module.AdminWorkspacesPage,
  })),
);
const AdminChannelsPage = lazy(() => import("./admin-image-channels"));
const AdminQueuesPage = lazy(() => import("./admin-queues"));
const AdminTrafficPage = lazy(() => import("./admin-traffic"));
const AdminBillingPage = lazy(() =>
  import("./admin-control").then((module) => ({
    default: module.AdminBillingPage,
  })),
);
const AdminAnnouncementsPage = lazy(() =>
  import("./admin-announcements").then((module) => ({ default: module.AdminAnnouncementsPage })),
);
const AdminWorkspaceDetailPage = lazy(() =>
  import("./admin-control").then((module) => ({
    default: module.AdminWorkspaceDetailPage,
  })),
);
const AdminUsersPage = lazy(() =>
  import("./admin-users").then((module) => ({
    default: module.AdminUsersPage,
  })),
);
const AdminUserDetailPage = lazy(() =>
  import("./admin-users").then((module) => ({
    default: module.AdminUserDetailPage,
  })),
);
const AdminDemoAccountsPage = lazy(() => import("./admin-demo-accounts").then((module) => ({ default: module.AdminDemoAccountsPage })));
const AdminSettingsPage = lazy(() =>
  import("./admin-control").then((module) => ({
    default: module.AdminSettingsPage,
  })),
);
const AdminProcessingPlansPage = lazy(() => import("./admin-processing-plans").then((module) => ({ default: module.AdminProcessingPlansPage })));
const SystemAdminsPage = lazy(() => import("./system-admins").then((module) => ({ default: module.SystemAdminsPage })));

const adminNavGroups = [
  { key: "operations", icon: Boxes },
  { key: "configuration", icon: Database },
  { key: "accounts", icon: UsersRound },
  { key: "system", icon: Settings },
] as const;
const allAdminNav = [
  { to: "/admin", key: "overview", icon: Home, group: "overview" },
  { to: "/admin/devices", key: "devices", icon: Boxes, group: "operations" },
  { to: "/admin/image-channels", key: "imageChannels", icon: Camera, group: "operations" },
  { to: "/admin/device-inspection", key: "deviceInspection", icon: Activity, group: "operations" },
  { to: "/admin/atlas", key: "atlas", icon: MonitorUp, group: "operations" },
  { to: "/admin/device-map", key: "deviceMap", icon: MapPinned, group: "operations" },
  { to: "/admin/exports", key: "exports", icon: FileText, group: "operations" },
  { to: "/admin/firmware", key: "firmware", icon: HardDriveUpload, group: "operations" },
  { to: "/admin/sources", key: "sources", icon: Database, group: "configuration" },
  { to: "/admin/standard-metrics", key: "standardMetrics", icon: TableProperties, group: "configuration" },
  { to: "/admin/sensors", key: "sensors", icon: Cpu, group: "configuration" },
  { to: "/admin/sensors-v2", key: "sensorsV2", icon: Cpu, group: "configuration" },
  { to: "/admin/products", key: "products", icon: Boxes, group: "configuration" },
  { to: "/admin/metadata", key: "metadata", icon: TableProperties, group: "configuration" },
  { to: "/admin/processing-plans", key: "processingPlans", icon: Workflow, group: "configuration" },
  { to: "/admin/users", key: "users", icon: UserRound, group: "accounts" },
  { to: "/admin/traffic", key: "traffic", icon: Activity, group: "accounts" },
  { to: "/admin/workspaces", key: "workspaces", icon: Network, group: "accounts" },
  { to: "/admin/demo-accounts", key: "demoAccounts", icon: MonitorUp, group: "accounts" },
  { to: "/admin/announcements", key: "announcements", icon: Megaphone, group: "accounts" },
  ...(!adminEdition.lite && billingEnabled
    ? [{ to: "/admin/billing", key: "billing", icon: CreditCard, group: "accounts" } as const]
    : []),
  { to: "/admin/queues", key: "queues", icon: Activity, group: "system" },
  { to: "/admin/logs", key: "logs", icon: FileText, group: "system" },
  { to: "/admin/administrators", key: "administrators", icon: UsersRound, group: "system" },
  { to: "/admin/settings", key: "settings", icon: Settings, group: "system" },
] as const;
const adminNav = allAdminNav.filter((item) => adminEdition.allowedNavKeys.has(item.key));
function AdminShell() {
  const platformUrl = usePlatformBaseUrl();
  const { locale, setLocale, t } = useLocale();
  const { resolvedTheme, setTheme } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const closeNavigation = useCallback(() => setMobileOpen(false), []);
  const navigationTrigger = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const pendingPassword = useRef(false);
  const afterNavigationClosed = useCallback(() => {
    if (pendingPassword.current) {
      pendingPassword.current = false;
      setPasswordOpen(true);
    }
  }, []);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState("");
  const closePassword = () => {
    setPasswordOpen(false);
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setPasswordError("");
  };
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => localStorage.getItem("thcpn:sidebar-collapsed") === "true",
  );
  const { admin: user, signOut } = useAdminAuth();
  const selectedNav = adminNav.find((item) =>
    item.to === "/admin"
      ? location.pathname === "/admin"
      : location.pathname === item.to || location.pathname.startsWith(`${item.to}/`),
  );
  const selectedKey = selectedNav?.to ?? "";
  const selectedGroup = selectedNav?.group;
  const [openGroups, setOpenGroups] = useState<string[]>(() => [selectedGroup && selectedGroup !== "overview" ? selectedGroup : "operations"]);
  const quickJumpRef = useRef<ComponentRef<typeof Select> | null>(null);
  useEffect(() => {
    if (selectedGroup && selectedGroup !== "overview") {
      setOpenGroups(prev => (prev.includes(selectedGroup) ? prev : [...prev, selectedGroup]));
    }
  }, [selectedGroup]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        quickJumpRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  const quickJumpOptions = adminNav.map(item => {
    const label = t(`admin:navigation.${item.key}`);
    const groupLabel = item.group === "overview" ? t("admin:title") : t(`admin:navigationGroups.${item.group}`);
    return {
      value: item.to,
      label: `${label} · ${groupLabel}`,
      searchText: `${label} ${groupLabel} ${item.key} ${item.to}`.toLowerCase(),
    };
  });
  const isDetailRoute = Boolean(selectedNav && selectedNav.to !== "/admin" && location.pathname !== selectedNav.to);
  const navigationItem = (item: typeof adminNav[number]) => ({ key: item.to, icon: <item.icon size={16} />, label: t(`admin:navigation.${item.key}`) });
  const groupedItems: MenuProps["items"] = [
    ...adminNav.filter(item => item.group === "overview").map(navigationItem),
    { type: "divider" },
    ...adminNavGroups
      .map(group => ({
        key: group.key,
        icon: <group.icon size={17} />,
        label: t(`admin:navigationGroups.${group.key}`),
        children: adminNav.filter(item => item.group === group.key).map(navigationItem),
      }))
      .filter(group => group.children.length > 0),
  ];
  const accountItems: MenuProps["items"] = [
    { key: "identity", label: <div className="admin-account-identity"><strong>{user?.name ?? t("admin:administrator")}</strong><span>{user?.email ?? t("admin:administrator")}</span></div>, disabled: true },
    { type: "divider" },
    { key: "zh-CN", icon: <Languages size={15} />, label: t("chinese"), extra: locale === "zh-CN" ? "✓" : undefined },
    { key: "en-US", icon: <Languages size={15} />, label: "English", extra: locale === "en-US" ? "✓" : undefined },
    { type: "divider" },
    { key: "change-password", icon: <KeyRound size={15} />, label: "修改密码" },
    { key: "platform", icon: <ExternalLink size={15} />, label: t("admin:navigation.backPlatform") },
    { key: "logout", danger: true, icon: <LogOut size={15} />, label: t("platform:navigation.logout") },
  ];
  const handleAccountAction: MenuProps["onClick"] = ({ key }) => {
    if (key === "zh-CN" || key === "en-US") void setLocale(key);
    if (key === "change-password") {
      if (mobileOpen) {
        pendingPassword.current = true;
        closeNavigation();
      } else setPasswordOpen(true);
    }
    if (key === "platform") window.location.assign(`${platformUrl}${adminEdition.platformHomePath}`);
    if (key === "logout") void signOut();
  };
  const changePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (newPassword !== confirmPassword) {
      setPasswordError("两次输入的新密码不一致");
      return;
    }
    setPasswordBusy(true);
    setPasswordError("");
    try {
      await api.adminAuth.changePassword({ current_password: currentPassword, new_password: newPassword });
      await signOut();
      window.location.assign("/admin/login");
    } catch (error) {
      setPasswordError(formatApiErrorText(error));
    } finally {
      setPasswordBusy(false);
    }
  };
  useEffect(() => {
    localStorage.setItem(
      "thcpn:sidebar-collapsed",
      String(sidebarCollapsed),
    );
  }, [sidebarCollapsed]);
  return (
    <div className={`app-shell admin-shell ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
      <AdminNavigation open={mobileOpen} onClose={closeNavigation} onClosed={afterNavigationClosed} routeKey={location.key} triggerRef={navigationTrigger} mainRef={mainRef}>
        <div className="sidebar-brand-row">
          <Brand admin />
          <div className="desktop-sidebar-toggle">
            <IconButton
              label="收起侧栏"
              onClick={() => setSidebarCollapsed(true)}
            >
              <PanelLeftClose size={18} />
            </IconButton>
          </div>
        </div>
        <Menu
          className="admin-navigation"
          theme="dark"
          mode="inline"
          items={groupedItems}
          selectedKeys={selectedKey ? [selectedKey] : []}
          openKeys={openGroups}
          onOpenChange={keys => setOpenGroups(keys)}
          onClick={({ key }) => {
            navigate(key);
            setMobileOpen(false);
          }}
        />
        <div className="sidebar-footer">
          <Dropdown menu={{ items: accountItems, onClick: handleAccountAction }} trigger={["click"]} placement="topLeft">
            <button type="button" className="admin-account-trigger" aria-label={t("admin:accountMenu")}>
              <Avatar size={32}>{(user?.name ?? "A").slice(0, 1).toUpperCase()}</Avatar>
              <span><strong>{user?.name ?? t("admin:administrator")}</strong><small>{t("admin:administrator")}</small></span>
              <ChevronDown size={15} />
            </button>
          </Dropdown>
        </div>
      </AdminNavigation>
      <div className="main-area">
        <header className="topbar admin-topbar">
          <div className="topbar-left">
            <div className="desktop-sidebar-open">
              <IconButton
                label="展开侧栏"
                onClick={() => setSidebarCollapsed(false)}
              >
                <PanelLeftOpen size={18} />
              </IconButton>
            </div>
            <div className="admin-mobile-trigger" ref={navigationTrigger}>
              <IconButton
                label={t("openNavigation")}
                className="mobile-menu"
                aria-expanded={mobileOpen}
                aria-controls="admin-mobile-navigation"
                onClick={() => setMobileOpen(true)}
              >
                <MenuIcon size={18} />
              </IconButton>
            </div>
            <Breadcrumb
              className="topbar-context"
              items={[
                { title: <Link to="/admin">{t("admin:title")}</Link> },
                ...(selectedNav && selectedNav.to !== "/admin"
                  ? isDetailRoute
                    ? [
                        { title: <Link to={selectedNav.to}>{t(`admin:navigation.${selectedNav.key}`)}</Link> },
                        { title: "详情" },
                      ]
                    : [{ title: t(`admin:navigation.${selectedNav.key}`) }]
                  : [{ title: t("admin:navigation.overview") }]),
              ]}
            />
          </div>
          <Space>
            <Select
              ref={quickJumpRef}
              showSearch
              value={null}
              placeholder="快速跳转页面 (⌘K)"
              aria-label="快速跳转后台页面"
              style={{ width: 210 }}
              options={quickJumpOptions}
              filterOption={(input, option) =>
                String(option?.searchText ?? "").includes(input.trim().toLowerCase())
              }
              onSelect={(to) => {
                if (typeof to === "string" && to) void navigate(to);
              }}
            />
            <Tooltip title={resolvedTheme === "dark" ? t("themeLight") : t("themeDark")}>
              <IconButton
                label={resolvedTheme === "dark" ? t("themeLight") : t("themeDark")}
                onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
              >
                {resolvedTheme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
              </IconButton>
            </Tooltip>
            <Tooltip title={t("admin:navigation.backPlatform")}>
              <IconButton label={t("admin:navigation.backPlatform")} onClick={() => window.location.assign(`${platformUrl}${adminEdition.platformHomePath}`)}>
                <ExternalLink size={17} />
              </IconButton>
            </Tooltip>
          </Space>
        </header>
        <main className="page" ref={mainRef} tabIndex={-1}>
          <Suspense
            fallback={
              <div className="route-placeholder">
                <div className="app-loading">正在加载后台页面…</div>
              </div>
            }
          >
            <Outlet />
          </Suspense>
        </main>
      </div>
      <Modal title="修改密码" open={passwordOpen} footer={null} onCancel={closePassword} destroyOnHidden>
        <form className="admin-password-form" onSubmit={changePassword}>
          <label>当前密码<Input.Password required autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} /></label>
          <label>新密码<Input.Password required minLength={8} maxLength={128} autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /></label>
          <label>确认新密码<Input.Password required autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} /></label>
          {passwordError && <Alert type="error" showIcon message={passwordError} />}
          <div className="admin-password-actions"><Button htmlType="button" onClick={closePassword}>取消</Button><Button type="primary" htmlType="submit" loading={passwordBusy} disabled={passwordBusy || !currentPassword || !newPassword || !confirmPassword}>{passwordBusy ? "保存中…" : "确认修改"}</Button></div>
        </form>
      </Modal>
      <FloatButton.BackTop tooltip="返回顶部" />
    </div>
  );
}

function Forbidden() {
  const platformUrl = usePlatformBaseUrl();
  return (
    <Panel className="forbidden">
      <StateView
        type="error"
        title="403 · 无权访问系统后台"
        description="系统后台使用独立的管理员账号登录。组织负责人或普通成员权限不能替代系统管理员身份。"
        action={
          <a href={`${platformUrl}${adminEdition.platformHomePath}`}>
            <Button type="primary">
              <Home size={15} />
              返回用户平台
            </Button>
          </a>
        }
      />
    </Panel>
  );
}

function RedirectToAdminLogin() {
  useEffect(() => {
    window.location.assign("/admin/login");
  }, []);
  return <div className="app-loading">正在进入管理员登录…</div>;
}
function AdminGuard() {
  const { admin: user, loading } = useAdminAuth();
  if (loading) return <div className="app-loading">正在检查系统权限…</div>;
  if (!user) return <RedirectToAdminLogin />;
  return <AdminShell />;
}

function AdminLoginPage() {
  const platformUrl = usePlatformBaseUrl();
  const { t } = useLocale();
  const { resolvedTheme, setTheme } = useTheme();
  const { admin, loading, signIn } = useAdminAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (loading) return <div className="app-loading">{t("admin:auth.checking")}</div>;
  if (admin) { window.location.assign("/admin"); return <div className="app-loading">{t("admin:auth.entering")}</div>; }
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setBusy(true); setError("");
    try { signIn(await api.adminAuth.login({ email, password })); window.location.assign("/admin"); }
    catch (reason) { setError(formatApiErrorText(reason)); }
    finally { setBusy(false); }
  };
  return <main className="admin-auth-page"><div className="admin-auth-actions"><LanguageSwitcher compact /><Tooltip title={resolvedTheme === "dark" ? t("themeLight") : t("themeDark")}><IconButton label={resolvedTheme === "dark" ? t("themeLight") : t("themeDark")} onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>{resolvedTheme === "dark" ? <Sun size={17} /> : <Moon size={17} />}</IconButton></Tooltip></div><section className="admin-auth-panel"><div className="brand-mark"><BrandLogo /></div><div className="eyebrow">IES Watch / SYSTEM CONTROL</div><h1>{t("admin:auth.title")}</h1><p>{t("admin:auth.copy")}</p><form onSubmit={submit}><label>{t("admin:auth.email")}<Input type="email" size="large" allowClear value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="username" required /></label><label>{t("admin:auth.password")}<Input.Password size="large" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required /></label>{error && <Alert type="error" showIcon message={error} />}<Button type="primary" htmlType="submit" size="large" block loading={busy} disabled={busy}>{busy ? t("admin:auth.signingIn") : t("admin:auth.submit")}</Button></form><a href={`${platformUrl}/login`}>{t("admin:auth.back")}</a></section></main>;
}

const overviewText = (input: unknown, fallback = "—") =>
  input === undefined || input === null || input === "" ? fallback : String(input);
const overviewCount = (query: { isError: boolean; data?: { items: unknown[]; total?: number } }) =>
  query.isError ? undefined : (query.data?.total ?? query.data?.items.length ?? 0);
function AdminOverview() {
  const health = useQuery({
    queryKey: ["system", "health"],
    queryFn: api.health,
    retry: false,
    refetchInterval: 60_000,
  });
  const sources = useQuery({
    queryKey: ["admin", "overview", "sources"],
    queryFn: api.admin.sources,
  });
  const devices = useQuery({
    queryKey: ["admin", "overview", "devices"],
    queryFn: api.admin.devices,
  });
  const workspaces = useQuery({
    queryKey: ["admin", "overview", "workspaces"],
    queryFn: () => api.admin.workspaces.list({ page: 1, page_size: 100 }),
    enabled: adminEdition.showCommercialOverview,
  });
  const users = useQuery({
    queryKey: ["admin", "overview", "users"],
    queryFn: () => api.admin.users.list({ page: 1, page_size: 100 }),
  });
  const errorLogs = useQuery({
    queryKey: ["admin", "overview", "logs", "ERROR"],
    queryFn: () => api.admin.platformLogs({
      start: new Date(Date.now() - 86_400_000).toISOString(),
      end: new Date().toISOString(),
      level: "ERROR",
      page: 1,
      page_size: 6,
    }),
  });
  const warningLogs = useQuery({
    queryKey: ["admin", "overview", "logs", "WARN"],
    queryFn: () => api.admin.platformLogs({
      start: new Date(Date.now() - 86_400_000).toISOString(),
      end: new Date().toISOString(),
      level: "WARN",
      page: 1,
      page_size: 6,
    }),
  });
  const queries = adminEdition.showCommercialOverview
    ? [health, sources, devices, workspaces, users, errorLogs, warningLogs]
    : [health, sources, devices, users, errorLogs, warningLogs];
  const refreshAll = () => queries.forEach((query) => void query.refetch());
  const refreshing = queries.some((query) => query.isFetching);
  const refreshedAt = Math.max(...queries.map((query) => query.dataUpdatedAt || 0));
  const deviceItems = devices.data?.items ?? [];
  const sourceItems = sources.data?.items ?? [];
  const workspaceItems = workspaces.data?.items ?? [];
  const userItems = users.data?.items ?? [];
  const category = (item: Record<string, unknown>) =>
    overviewText(item.topology_role || item.device_type, "standalone");
  const deviceGroups = {
    gateway: deviceItems.filter((item) => category(item) === "gateway").length,
    gateway_node: deviceItems.filter((item) => category(item) === "gateway_node").length,
    standalone: deviceItems.filter((item) => category(item) === "standalone").length,
    camera: deviceItems.filter((item) => category(item) === "camera").length,
  };
  const unassignedDevices = deviceItems.filter((item) => !item.workspace_id).length;
  const pendingDevices = deviceItems.filter((item) => item.lifecycle_status === "inbound").length;
  const inactiveSources = sourceItems.filter((item) => item.status !== "active").length;
  const restrictedUsers = userItems.filter((item) => item.locked || item.status === "disabled").length;
  const disabledWorkspaces = workspaceItems.filter((item) => item.status === "disabled").length;
  const recentLogs = [...(errorLogs.data?.items ?? []), ...(warningLogs.data?.items ?? [])]
    .sort((a, b) => new Date(String(b.timestamp ?? b.time ?? 0)).getTime() - new Date(String(a.timestamp ?? a.time ?? 0)).getTime())
    .slice(0, 6);
  const attentionItems = [
    ...(adminEdition.showCommercialOverview
      ? [{ label: "未分配设备", count: unassignedDevices, detail: "尚未进入任何组织", to: "/admin/devices", tone: unassignedDevices ? "warning" : "success" } as const]
      : []),
    { label: "待安装设备", count: pendingDevices, detail: "生命周期仍处于待安装", to: "/admin/devices", tone: pendingDevices ? "warning" : "success" },
    { label: "异常数据源", count: inactiveSources, detail: "已停用或状态异常", to: "/admin/sources", tone: inactiveSources ? "danger" : "success" },
    { label: "受限用户", count: restrictedUsers, detail: "账号停用或已锁定", to: "/admin/users", tone: restrictedUsers ? "danger" : "success" },
    ...(adminEdition.showCommercialOverview
      ? [{ label: "停用组织", count: disabledWorkspaces, detail: "当前不可正常使用", to: "/admin/workspaces?status=disabled", tone: disabledWorkspaces ? "warning" : "success" } as const]
      : []),
  ] as const;
  const metrics = [
    {
      label: "设备列表",
      value: overviewCount(devices),
      suffix: "台",
      issue: adminEdition.showCommercialOverview ? unassignedDevices : pendingDevices,
      issueLabel: adminEdition.showCommercialOverview ? "未分配" : "待安装",
      icon: Boxes,
      to: "/admin/devices",
    },
    { label: "数据源", value: overviewCount(sources), suffix: "个", issue: inactiveSources, issueLabel: "异常", icon: Database, to: "/admin/sources" },
    { label: "平台用户", value: overviewCount(users), suffix: "人", issue: restrictedUsers, issueLabel: "受限", icon: UserRound, to: "/admin/users" },
    ...(adminEdition.showCommercialOverview
      ? [{ label: "组织", value: overviewCount(workspaces), suffix: "个", issue: disabledWorkspaces, issueLabel: "停用", icon: Network, to: "/admin/workspaces" }]
      : []),
  ];
  return (
    <>
      <PageHeader
        eyebrow="System / overview"
        title="后台总览"
        description="查看平台运行状态、资产规模、异常事项与近期系统事件。"
        actions={
          <Space>
            <Badge tone={health.isSuccess ? "success" : health.isLoading ? "neutral" : "danger"}>
              {health.isSuccess ? <CircleCheck size={13} /> : <AlertTriangle size={13} />}
              API {health.isSuccess ? "运行正常" : health.isLoading ? "检查中" : "不可用"}
            </Badge>
            <Button  onClick={refreshAll} disabled={refreshing}>
              <RefreshCw size={14} className={refreshing ? "admin-spin" : ""} />
              刷新
            </Button>
          </Space>
        }
      />
      <div className="admin-overview-status">
        <div><Server size={16} /><span>API 服务</span><strong>{health.isSuccess ? overviewText(health.data.status, "正常") : health.isLoading ? "检查中" : "连接失败"}</strong></div>
        <div><Activity size={16} /><span>24 小时事件</span><strong>{(errorLogs.data?.total ?? errorLogs.data?.items.length ?? 0)} 错误 / {(warningLogs.data?.total ?? warningLogs.data?.items.length ?? 0)} 警告</strong></div>
        <div className="admin-overview-refreshed"><span>数据更新时间</span><strong>{refreshedAt ? formatOverviewTime(refreshedAt, document.documentElement.lang || "zh-CN") : "正在加载"}</strong></div>
      </div>
      <div className="admin-overview-metrics section-gap">
        {metrics.map((metric) => <Link key={metric.label} to={metric.to} className={metric.value === undefined ? "metric-error" : ""}>
          <metric.icon size={18} />
          <span>{metric.label}</span>
          <strong>{metric.value ?? "—"}<small>{metric.value === undefined ? "不可用" : metric.suffix}</small></strong>
          <em className={metric.issue ? "has-issue" : ""}>{metric.value === undefined ? "加载失败" : metric.issue ? `${metric.issue} ${metric.issueLabel}` : "状态正常"}</em>
        </Link>)}
      </div>
      <div className="admin-overview-main section-gap">
        <Panel className="admin-overview-panel">
          <div className="admin-overview-panel-head"><div><h2>待处理事项</h2><span>需要系统管理员关注的资产与账号状态</span></div><Badge tone={attentionItems.some((item) => item.count) ? "warning" : "success"}>{attentionItems.reduce((sum, item) => sum + item.count, 0)} 项</Badge></div>
          <div className="admin-attention-list">
            {attentionItems.map((item) => <Link key={item.label} to={item.to}>
              <span className={`admin-attention-dot ${item.tone}`} />
              <span><strong>{item.label}</strong><small>{item.detail}</small></span>
              <b>{item.count}</b><ChevronRight size={14} />
            </Link>)}
          </div>
        </Panel>
        <Panel className="admin-overview-panel admin-recent-events">
          <div className="admin-overview-panel-head"><div><h2>近期系统事件</h2><span>过去 24 小时最新错误与警告</span></div><Link to="/admin/logs">查看全部 <ChevronRight size={13} /></Link></div>
          {errorLogs.isError && warningLogs.isError ? <div className="admin-overview-empty">日志服务暂时不可用</div> : recentLogs.length ? <div className="admin-event-list">
            {recentLogs.map((item, index) => <Link to="/admin/logs" key={overviewText(item.id, `${item.timestamp}-${index}`)}>
              <Badge tone={String(item.level).toUpperCase() === "ERROR" ? "danger" : "warning"}>{overviewText(item.level)}</Badge>
              <span><strong>{overviewText(item.message)}</strong><small>{overviewText(item.service, "SYSTEM").toUpperCase()} · {overviewText(item.path, overviewText(item.request_id, "系统事件"))}</small></span>
              <time>{formatOverviewTime(item.timestamp ?? item.time, document.documentElement.lang || "zh-CN")}</time>
            </Link>)}
          </div> : <div className="admin-overview-empty"><CircleCheck size={18} />过去 24 小时没有错误或警告</div>}
        </Panel>
      </div>
      <div className="admin-overview-bottom section-gap">
        <Panel className="admin-overview-panel">
          <div className="admin-overview-panel-head"><div><h2>设备资产结构</h2><span>当前系统登记的设备类型</span></div><Link to="/admin/devices">设备管理 <ChevronRight size={13} /></Link></div>
          <div className="admin-device-estate">
            <div><Network size={17} /><span>网关</span><strong>{devices.isError ? "—" : deviceGroups.gateway}</strong></div>
            <div><Cpu size={17} /><span>节点</span><strong>{devices.isError ? "—" : deviceGroups.gateway_node}</strong></div>
            <div><Server size={17} /><span>标准站</span><strong>{devices.isError ? "—" : deviceGroups.standalone}</strong></div>
            <div><Camera size={17} /><span>监控站</span><strong>{devices.isError ? "—" : deviceGroups.camera}</strong></div>
          </div>
        </Panel>
        <Panel className="admin-overview-panel">
          <div className="admin-overview-panel-head"><div><h2>常用操作</h2><span>系统资产与运行维护入口</span></div></div>
          <div className="admin-overview-shortcuts">
            <Link to="/admin/sources"><Database size={16} /><span><strong>数据源与同步</strong><small>连接配置、单设备与全量同步</small></span><ChevronRight size={14} /></Link>
            <Link to="/admin/devices"><Boxes size={16} /><span><strong>设备管理</strong><small>拓扑、分配和生命周期</small></span><ChevronRight size={14} /></Link>
            <Link to="/admin/sensors"><Cpu size={16} /><span><strong>传感器模板 V1</strong><small>旧版协议参数与数据指标</small></span><ChevronRight size={14} /></Link>
            <Link to="/admin/sensors-v2"><Cpu size={16} /><span><strong>传感器模板 V2</strong><small>LoRaWAN V2 协议与数据指标</small></span><ChevronRight size={14} /></Link>
            <Link to="/admin/logs"><Activity size={16} /><span><strong>平台日志</strong><small>错误诊断与请求检索</small></span><ChevronRight size={14} /></Link>
          </div>
        </Panel>
      </div>
    </>
  );
}

function AdminRoot() {
  return (
    <Routes>
      <Route path="/admin/login" element={<AdminLoginPage />} />
      <Route path="/admin" element={<AdminGuard />}>
        <Route index element={<AdminOverview />} />
        <Route path="sources" element={<AdminSourcesPage />} />
        <Route path="devices" element={<AdminDeviceListLayout />}>
          <Route index element={<AdminDevicesPage />} />
          <Route path=":deviceId" element={<AdminDevicesPage />} />
          <Route path=":deviceId/nodes" element={<AdminGatewayNodesPage />} />
        </Route>
        <Route path="firmware" element={<AdminFirmwarePage />} />
        <Route path="exports" element={<AdminExportsPage />} />
        <Route path="standard-metrics" element={<AdminStandards />} />
        <Route path="sensors" element={<AdminSensorsPage key="v1" version="v1" />} />
        <Route path="sensors-v2" element={<AdminSensorsPage key="v2" version="v2" />} />
        <Route path="image-channels" element={<AdminChannelsPage />} />
        <Route path="device-inspection" element={<AdminInspectionPage />} />
        <Route path="atlas/:id?" element={<AdminAtlasPage />} />
        <Route path="products" element={<AdminProductsPage />} />
        <Route path="device-map" element={<AdminDeviceInsightsPage />} />
        <Route path="queues" element={<AdminQueuesPage />} />
        <Route path="logs" element={<AdminLogsPage />} />
        {!adminEdition.lite && (
          <>
            <Route path="traffic" element={<AdminTrafficPage />} />
            <Route path="workspaces" element={<AdminWorkspacesPage />} />
            <Route path="workspaces/:workspaceId" element={<AdminWorkspaceDetailPage />} />
            {billingEnabled ? <Route path="billing" element={<AdminBillingPage />} /> : null}
            <Route path="announcements" element={<AdminAnnouncementsPage />} />
            <Route path="demo-accounts" element={<AdminDemoAccountsPage />} />
            <Route path="metadata" element={<AdminMetadataPage />} />
            <Route path="processing-plans" element={<AdminProcessingPlansPage />} />
          </>
        )}
        <Route path="users" element={<AdminUsersPage />} />
        <Route path="users/:userId" element={<AdminUserDetailPage />} />
		<Route path="administrators" element={<SystemAdminsPage />} />
        <Route path="settings" element={<AdminSettingsPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/admin" replace />} />
    </Routes>
  );
}
export function AdminApp() {
  return <AdminRoot />;
}
