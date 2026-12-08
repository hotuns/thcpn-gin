import { act, useState } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { api, type AtlasConfig, type AtlasView, type DeviceMapItem } from "@thcpn/api";
import { AtlasPage } from "../../apps/platform/src/features/atlas/atlas-page";
import { atlasZh } from "../../packages/i18n/src/atlas";
import { render, eventually } from "../render";

vi.mock("@thcpn/auth", () => ({
  useAuth: () => ({ user: { id: "observer" } }),
  useAuthenticatedActorId: () => "observer",
}));
vi.mock("@thcpn/workspace", () => ({
  useWorkspace: () => ({ currentId: "forest", current: { name: "森林工作区" } }),
  workspaceQueryKey: (id: string, ...parts: string[]) => ["workspace", id, ...parts],
}));
vi.mock("@thcpn/i18n", () => ({
  useLocale: () => ({
    locale: "zh-CN",
    formatNumber: String,
    t: (key: string) =>
      key.startsWith("atlas.")
        ? atlasZh[key.slice(6) as keyof typeof atlasZh] ?? key
        : key === "digitalPlot.title"
          ? "数字样地专题"
          : key,
  }),
}));
vi.mock("../../apps/platform/src/features/atlas/atlas-health", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/platform/src/features/atlas/atlas-health")>()),
  AtlasHealth: () => null,
}));
vi.mock("../../apps/platform/src/features/atlas/atlas-map", () => ({
  AtlasMap: ({
    points,
    onSelect,
    appearance,
  }: {
    points: DeviceMapItem[];
    onSelect: (id: string) => void;
    appearance?: string;
  }) => (
    <div data-testid="map" data-appearance={appearance}>
      {points.map((point) => (
        <button
          type="button"
          className="map-marker"
          key={point.device_id}
          onClick={() => onSelect(point.device_id)}
        >
          {point.name}
        </button>
      ))}
    </div>
  ),
}));
vi.mock("../../apps/platform/src/shared/config/system-policy", () => ({
  usePolicyLimit: (_key: string, fallback: number) => fallback,
  policyLimit: (_key: string, fallback: number) => fallback,
}));
vi.mock("../../apps/platform/src/features/atlas/atlas-device", () => ({
  AtlasEmpty: ({ text }: { text: string }) => <p>{text}</p>,
  AtlasError: () => <p role="alert">请求失败</p>,
}));
vi.mock("../../apps/platform/src/features/atlas/eco-device", () => ({
  EcoDeviceInspector: ({
    device,
    selectedNodeKey,
    onLivePinCodes,
  }: {
    device: DeviceMapItem;
    selectedNodeKey?: string;
    onLivePinCodes?: (deviceType: string, codes: string[]) => void;
  }) => {
    const [count, setCount] = useState(0);
    return (
      <div>
        <button
          data-testid="inspector"
          data-device-id={device.device_id}
          data-node-key={selectedNodeKey}
          onClick={() => setCount(count + 1)}
        >
          {device.name} · {count}
        </button>
        {onLivePinCodes && (
          <button
            type="button"
            data-testid="mock-pin"
            onClick={() => onLivePinCodes(device.device_type, ["temperature", "humidity"])}
          >
            置顶温湿度
          </button>
        )}
      </div>
    );
  },
}));
vi.mock("../../apps/platform/src/features/atlas/atlas-filmstrip", () => ({
  AtlasFilmstrip: ({ open }: { open: boolean }) => (
    <div data-testid="filmstrip" data-open={String(open)} />
  ),
}));

const stamp = "2026-11-03T06:00:00Z";
function view(
  id: string,
  name: string,
  presentation: AtlasConfig["presentation"] = "deep-blue",
  extraConfig: Partial<AtlasConfig> = {},
): AtlasView {
  return {
    id,
    name,
    workspace_id: "forest",
    template_code: "atlas-tech",
    template_version: 1,
    template_name: "Atlas",
    component_key: "atlas",
    status: "active",
    created_by: "observer",
    created_at: stamp,
    updated_at: stamp,
    config: {
      presentation,
      trend_hours: 24,
      layout: "balanced",
      show_images: true,
      show_trends: true,
      ...extraConfig,
    },
  };
}

const devices: DeviceMapItem[] = ["standalone", "gateway", "gateway_node", "carbon_sink", "camera"].map(
  (role, index) => ({
    device_id: `device-${index}`,
    asset_no: `SN-${index}`,
    name: `${role}设备`,
    device_type: role,
    status: "active",
    site_id: index < 2 ? "site-a" : "site-b",
    location_source: "device",
    child_count: 0,
    latitude: 30 + index / 10,
    longitude: 110,
    environment: {},
  }),
);

let views: AtlasView[];
let canManage: boolean;

function Location() {
  const location = useLocation();
  return (
    <output data-testid="route" data-search={location.search}>
      {location.pathname}
    </output>
  );
}

function visibleButtons(scope: ParentNode = document) {
  return Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).filter(
    (item) => !item.closest("[hidden]"),
  );
}

function button(text: string, scope: ParentNode = document) {
  const found = visibleButtons(scope).find(
    (item) =>
      item.textContent?.trim() === text ||
      item.getAttribute("aria-label") === text,
  );
  expect(found, `button ${text}`).toBeTruthy();
  return found!;
}

async function click(text: string, scope: ParentNode = document) {
  await act(async () => button(text, scope).click());
}

async function input(element: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      element,
      value,
    );
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function mount(path = "/atlas") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Location />
      <Routes>
        <Route path="/atlas" element={<AtlasPage />} />
        <Route path="/atlas/:id" element={<AtlasPage />} />
        <Route path="/dashboard" element={<h1>控制台首页</h1>} />
        <Route path="/atlas/topics/digital-plot" element={<h1>数字样地专题页</h1>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  views = [view("blue", "青山观测"), view("command", "湿地观测", "technology")];
  canManage = true;
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const count = { value: 0, complete: true, covered_devices: 0, total_devices: 5 };
  vi.spyOn(api, "dashboard").mockResolvedValue({
    generated_at: stamp,
    statistics_updated_at: stamp,
    timezone: "Asia/Shanghai",
    days: 7,
    refresh_interval_seconds: 30,
    records: { total: count, today: count, first_observed_at: stamp },
    images: { total: count, today: count },
    trend: [],
    devices: { total: 5, reporting: 0, delayed: 0, no_data: 5, unknown: 0, inactive: 0 },
    attention: [],
    active_alerts: 0,
  });
  vi.spyOn(api.devices, "nodes").mockResolvedValue({ items: [] });
  vi.spyOn(api.dataStreams, "list").mockResolvedValue({ items: [] });
  vi.spyOn(api.projects, "list").mockResolvedValue({
    items: [{ id: "proj-1", name: "国家公园监测项目" }],
    total: 1,
  });
  vi.spyOn(api.sites, "list").mockResolvedValue({
    items: [
      { id: "site-a", name: "高山针叶林样地", project_id: "proj-1" },
      { id: "site-b", name: "河谷湿地样地", project_id: "proj-1" },
    ],
    total: 2,
  });
  vi.spyOn(api.atlas, "list").mockImplementation(async () => ({
    items: views,
    total: views.length,
    can_manage: canManage,
  }));
  vi.spyOn(api.atlas, "get").mockImplementation(
    async (_workspace, id) => views.find((item) => item.id === id)!,
  );
  vi.spyOn(api.devices, "map").mockResolvedValue({
    items: devices,
    total: devices.length,
    located: devices.length,
    unlocated: 0,
    unclassified: 0,
  });
});

it("lands directly on the active observatory screen at /atlas and switches saved views or topics via top capsule", async () => {
  const { host } = await mount("/atlas");
  await eventually(() => expect(host.querySelector(".eco-screen")).not.toBeNull());
  expect(host.querySelector("h1")?.textContent).toBe("青山观测");

  await click("切换一张图视图", host);
  const popover = host.querySelector(".obs-switcher-popover")!;
  expect(popover).not.toBeNull();
  expect(popover.textContent).toContain("青山观测");
  expect(popover.textContent).toContain("湿地观测");

  // Switch to another saved view
  const second = Array.from(popover.querySelectorAll<HTMLButtonElement>(".obs-switcher-item-main")).find(
    (el) => el.textContent?.includes("湿地观测"),
  )!;
  await act(async () => second.click());
  await eventually(() => expect(host.querySelector('[data-testid="route"]')?.textContent).toBe("/atlas/command"));
  expect(host.querySelector("h1")?.textContent).toBe("湿地观测");

  // Enter curated Digital Plot topic from switcher
  await click("切换一张图视图", host);
  await click("数字样地专题", host);
  await eventually(() =>
    expect(host.querySelector('[data-testid="route"]')?.textContent).toBe("/atlas/topics/digital-plot"),
  );
});

it("creates a new view from any of the 4 scene preset templates with live WYSIWYG preview", async () => {
  const create = vi.spyOn(api.atlas, "create").mockImplementation(async (_workspace, payload) => {
    const result = { ...view("created-ops", payload.name), config: payload.config };
    views.push(result);
    return result;
  });

  const { host } = await mount("/atlas");
  await eventually(() => expect(host.querySelector(".eco-screen")).not.toBeNull());

  // Open switcher -> New from template -> pick "组网拓扑运维"
  await click("切换一张图视图", host);
  await click("从模板新建", host.querySelector(".obs-switcher-tabs")!);
  expect(host.querySelectorAll(".obs-switcher-template-card")).toHaveLength(4);

  const networkCard = Array.from(
    host.querySelectorAll<HTMLButtonElement>(".obs-switcher-template-card"),
  ).find((el) => el.textContent?.includes("组网拓扑"))!;
  await act(async () => networkCard.click());

  // Canvas morphs into NetworkOpsScreen (top map + bottom dock) immediately BEFORE saving!
  expect(host.querySelector(".obs-editor-drawer")).not.toBeNull();
  expect(host.querySelector(".nops-screen")).not.toBeNull();
  expect(host.querySelector(".nops-dock")).not.toBeNull();
  expect(host.querySelector(".eco-screen")?.getAttribute("data-scene")).toBe("network-ops");
  expect(host.querySelector("h1")?.textContent).toBe("组网拓扑与链路指挥舱");
  expect(host.querySelectorAll(".map-marker")).toHaveLength(1); // top-level shows gateway only (excludes gateway_node)

  await click("创建并保存", host.querySelector(".obs-editor-drawer")!);
  await eventually(() =>
    expect(host.querySelector('[data-testid="route"]')?.textContent).toBe("/atlas/created-ops"),
  );
  expect(create).toHaveBeenCalledWith(
    "forest",
    expect.objectContaining({
      name: "组网拓扑与链路指挥舱",
      template_code: "atlas-tech",
      config: expect.objectContaining({
        presentation: "network-ops",
        default_kind: "network",
        show_images: false,
      }),
    }),
  );
});

it("previews title, site scope, module toggles, and inline metric pins live in the WYSIWYG drawer and saves in place", async () => {
  const update = vi.spyOn(api.atlas, "update").mockImplementation(async (_workspace, id, payload) => {
    const updated = { ...views.find((item) => item.id === id)!, ...payload };
    views = views.map((item) => (item.id === id ? updated : item));
    return updated;
  });

  const { host } = await mount("/atlas/blue");
  await eventually(() => expect(host.querySelectorAll(".map-marker")).toHaveLength(4));

  // Explicitly select standalone station and preserve inspector interaction state across live edits
  await click("standalone设备", host.querySelector('[data-testid="map"]')!);
  await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="inspector"]')!.click());
  expect(host.querySelector('[data-testid="inspector"]')?.textContent).toContain("· 1");

  await click("编辑大屏", host);
  const drawer = host.querySelector(".obs-editor-drawer")!;
  expect(drawer).not.toBeNull();

  // 1. Live title update
  const titleInput = drawer.querySelector<HTMLInputElement>("input")!;
  await input(titleInput, "国家公园生态监测");
  expect(host.querySelector("h1")?.textContent).toBe("国家公园生态监测");

  // 2. Scope by sample plot / site ("按项目样地") filters map markers immediately
  await click("按项目样地", drawer);
  await eventually(() => expect(drawer.textContent).toContain("高山针叶林样地"));
  const siteRow = Array.from(drawer.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')).find(
    (el) => el.textContent?.includes("高山针叶林样地"),
  )!;
  await act(async () => siteRow.click());
  expect(host.querySelectorAll(".map-marker")).toHaveLength(2);

  // 3. Toggle overview & legend modules off live
  expect(host.querySelector(".eco-overview")).not.toBeNull();
  expect(host.querySelector(".eco-map-legend")).not.toBeNull();
  const overviewSwitch = Array.from(drawer.querySelectorAll<HTMLButtonElement>('[role="switch"]')).find(
    (el) => el.textContent?.includes("左侧运行统计总览"),
  )!;
  const legendSwitch = Array.from(drawer.querySelectorAll<HTMLButtonElement>('[role="switch"]')).find(
    (el) => el.textContent?.includes("左下角地图图例"),
  )!;
  await act(async () => overviewSwitch.click());
  await act(async () => legendSwitch.click());
  expect(host.querySelector(".eco-overview")).toBeNull();
  expect(host.querySelector(".eco-map-legend")).toBeNull();

  // 4. Pinning metrics on the canvas syncs directly into draft config
  await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="mock-pin"]')!.click());

  await click("保存修改", drawer);
  await eventually(() => expect(host.querySelector(".obs-editor-drawer")).toBeNull());
  expect(update).toHaveBeenCalledWith(
    "forest",
    "blue",
    expect.objectContaining({
      name: "国家公园生态监测",
      config: expect.objectContaining({
        site_ids: ["site-a"],
        show_overview: false,
        show_legend: false,
        metric_defaults: { "device:standalone": ["temperature", "humidity"] },
      }),
    }),
  );
  expect(host.querySelector('[data-testid="inspector"]')?.textContent).toContain("· 1");
});

it("hides customization and template creation actions for read-only viewers", async () => {
  canManage = false;
  const { host } = await mount("/atlas");
  await eventually(() => expect(host.querySelector(".eco-screen")).not.toBeNull());
  expect(visibleButtons(host).some((item) => item.getAttribute("aria-label") === "编辑大屏")).toBe(false);

  await click("切换一张图视图", host);
  const popover = host.querySelector(".obs-switcher-popover")!;
  expect(visibleButtons(popover).some((item) => item.textContent?.includes("从模板新建"))).toBe(false);
  expect(popover.querySelectorAll(".obs-switcher-item-actions")).toHaveLength(0);
});

it("supports save-as copy and confirmed deletion from the switcher or drawer", async () => {
  const create = vi.spyOn(api.atlas, "create").mockImplementation(async (_workspace, payload) => {
    const copy = { ...view("copy", payload.name), config: payload.config };
    views.push(copy);
    return copy;
  });
  const archive = vi.spyOn(api.atlas, "archive").mockImplementation(async (_workspace, id) => {
    views = views.filter((item) => item.id !== id);
  });

  const { host } = await mount("/atlas/blue");
  await eventually(() => expect(host.querySelector(".eco-screen")).not.toBeNull());

  // Duplicate from switcher
  await click("切换一张图视图", host);
  await click("另存为新视图 青山观测", host);
  expect(host.querySelector(".obs-editor-drawer")).not.toBeNull();
  await click("创建并保存", host.querySelector(".obs-editor-drawer")!);
  await eventually(() => expect(create).toHaveBeenCalled());

  // Delete from switcher with confirmation dialog
  await click("切换一张图视图", host);
  await click("删除视图 青山观测", host);
  expect(archive).not.toHaveBeenCalled();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
  await click("删除视图", document.querySelector('[role="dialog"]')!);
  await eventually(() => expect(archive).toHaveBeenCalledWith("forest", "blue"));
});

it("hides child nodes at top level and expands gateway nodes only after selecting a gateway", async () => {
  const virtual = {
    ...devices[2],
    device_id: "gateway:device-1:node:3",
    name: "虚拟节点 3",
    gateway_device_id: "device-1",
    node_index: 3,
  };
  vi.mocked(api.devices.map).mockResolvedValue({
    items: [...devices, virtual],
    total: 6,
    located: 6,
    unlocated: 0,
    unclassified: 0,
  });
  vi.mocked(api.devices.nodes).mockResolvedValue({
    items: [
      {
        key: "gateway:device-1:node:3",
        name: "林下节点 3",
        custom_name: "",
        node_sn: "LR-003",
        can_rename: false,
        streams: [],
        target: { kind: "gateway_node", gateway_device_id: "device-1", node_index: 3 },
      },
    ],
  });

  const { host } = await mount("/atlas/blue");
  // Only the 4 top-level stations/gateways appear on the map (neither V1 gateway_node nor V2 virtual node)
  await eventually(() => expect(host.querySelectorAll(".map-marker")).toHaveLength(4));
  expect(host.querySelector(".eco-node-table")).toBeNull();
  expect(host.querySelector('[data-testid="inspector"]')).toBeNull();

  // Select the gateway -> expands its child nodes in the directory & opens gateway inspector
  await click("gateway设备", host.querySelector('[data-testid="map"]')!);
  await eventually(() => expect(host.querySelector(".eco-node-table")).not.toBeNull());
  expect(host.textContent).toContain("林下节点 3");
  expect(host.querySelector('[data-testid="inspector"]')?.getAttribute("data-device-id")).toBe("device-1");

  // Select child node -> inspector focuses that node
  await act(async () => host.querySelector<HTMLButtonElement>(".eco-node-table button")!.click());
  expect(host.querySelector('[data-testid="inspector"]')?.getAttribute("data-node-key")).toBe(
    "gateway:device-1:node:3",
  );

  // Collapse back to top-level device list
  await click("返回设备列表", host);
  expect(host.querySelector(".eco-node-table")).toBeNull();
  expect(host.querySelector('[data-testid="inspector"]')).toBeNull();
});

it.each([
  ["deep-blue", "deep-blue", ".eco-left-column", '[data-collapsed="true"]'],
  ["plot-monitor", "plot-monitor", ".pm-screen", ".pm-map-priority"],
  ["technology", "plot-monitor", ".pm-screen", ".pm-map-priority"],
  ["network-ops", "network-ops", ".nops-screen", ".nops-dock-collapsed"],
  ["visual-patrol", "visual-patrol", ".vpat-screen", ".vpat-map-priority"],
  ["panorama", "visual-patrol", ".vpat-screen", ".vpat-map-priority"],
] as const)(
  "renders distinct screen composition for %s (%s) and supports map focus toggle",
  async (presentation, expectedScene, screenSelector, collapsedSelector) => {
    views = [view("selected", "独立模板观测", presentation)];
    vi.spyOn(api.media, "images").mockResolvedValue({ items: [], total: 0, page: 1, page_size: 16 });
    vi.spyOn(api.devices, "profile").mockResolvedValue({
      device_id: "device-0",
      location_source: "device",
      images: [],
      can_configure: false,
      can_manage_placement: false,
    });
    const { host } = await mount("/atlas/selected");
    await eventually(() => expect(host.querySelector('[data-testid="map"]')).not.toBeNull());
    expect(host.querySelector(".eco-screen")?.getAttribute("data-scene")).toBe(expectedScene);
    expect(host.querySelector(screenSelector)).not.toBeNull();
    expect(host.querySelector("h1")?.textContent).toBe("独立模板观测");
    await click("地图专注模式", host);
    expect(host.querySelector(collapsedSelector)).not.toBeNull();
  },
);
