import {
  Activity, Boxes, Building2, Camera, ChartNoAxesCombined, Cpu,
  CreditCard, Database, Download, FileText, Gauge, HardDriveUpload, Home,
  Layers, ListChecks, Map, MapPinned, Megaphone, MonitorUp, Package, Radio,
  Settings, ShieldCheck, SlidersHorizontal, TableProperties, UserRound,
  UserRoundCog, UsersRound, Workflow, type LucideIcon,
} from "lucide-react";

export type AdminMenuPage = {
  key: string;
  to: string;
  icon: LucideIcon;
  lite?: true;
};

type AdminMenuSection = {
  key: string;
  icon?: LucideIcon;
  items: AdminMenuPage[];
};

// Keep ordering and edition visibility together for the sidebar and quick jump.
export const adminMenu: AdminMenuSection[] = [
  {
    key: "common",
    items: [
      { key: "overview", to: "/admin", icon: Home, lite: true },
      { key: "devices", to: "/admin/devices", icon: Boxes, lite: true },
      { key: "deviceInspection", to: "/admin/device-inspection", icon: ListChecks, lite: true },
    ],
  },
  {
    key: "catalog", icon: Cpu,
    items: [
      { key: "products", to: "/admin/products", icon: Package, lite: true },
      { key: "standardMetrics", to: "/admin/standard-metrics", icon: Gauge, lite: true },
      { key: "sensors", to: "/admin/sensors", icon: Cpu, lite: true },
      { key: "sensorsV2", to: "/admin/sensors-v2", icon: Radio, lite: true },
      { key: "firmware", to: "/admin/firmware", icon: HardDriveUpload, lite: true },
    ],
  },
  {
    key: "data", icon: Database,
    items: [
      { key: "exports", to: "/admin/exports", icon: Download, lite: true },
      { key: "imageChannels", to: "/admin/image-channels", icon: Camera, lite: true },
      { key: "processingPlans", to: "/admin/processing-plans", icon: Workflow },
      { key: "sources", to: "/admin/sources", icon: Database, lite: true },
      { key: "metadata", to: "/admin/metadata", icon: TableProperties },
    ],
  },
  {
    key: "maps", icon: Map,
    items: [
      { key: "deviceMap", to: "/admin/device-map", icon: MapPinned, lite: true },
      { key: "atlas", to: "/admin/atlas", icon: MonitorUp, lite: true },
    ],
  },
  {
    key: "accounts", icon: UsersRound,
    items: [
      { key: "users", to: "/admin/users", icon: UserRound, lite: true },
      { key: "workspaces", to: "/admin/workspaces", icon: Building2 },
      { key: "demoAccounts", to: "/admin/demo-accounts", icon: UserRoundCog },
    ],
  },
  {
    key: "business", icon: ChartNoAxesCombined,
    items: [
      { key: "traffic", to: "/admin/traffic", icon: Activity },
      { key: "billing", to: "/admin/billing", icon: CreditCard },
      { key: "announcements", to: "/admin/announcements", icon: Megaphone },
    ],
  },
  {
    key: "system", icon: Settings,
    items: [
      { key: "queues", to: "/admin/queues", icon: Layers, lite: true },
      { key: "logs", to: "/admin/logs", icon: FileText, lite: true },
      { key: "administrators", to: "/admin/administrators", icon: ShieldCheck, lite: true },
      { key: "settings", to: "/admin/settings", icon: SlidersHorizontal, lite: true },
    ],
  },
];
