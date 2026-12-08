import { act } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { MemoryRouter, RouterProvider, createMemoryRouter } from "react-router-dom";
import { api, type DataStream, type Device, type GatewayNode } from "@thcpn/api";
import { LoRaWANNodeTimeConfig } from "../../apps/platform/src/features/devices/lorawan-node-time-config";
import { DatasetForm } from "../../apps/platform/src/features/datasets/dataset-form";
import { DataComparisonPage } from "../../apps/platform/src/features/comparison/data-comparison-page";
import { CreateRuleDialog } from "../../apps/platform/src/features/alerts/alerts-page";
import { ProcessingTaskCreatePage } from "../../apps/platform/src/features/processing/processing-page";
import { ConfirmDialogProvider } from "../../apps/platform/src/shared/ui";
import { render, eventually } from "../render";

vi.mock("@thcpn/workspace", () => ({
  useWorkspace: () => ({ currentId: "ws-1" }),
  workspaceQueryKey: (id: string, ...parts: string[]) => ["workspace", id, ...parts],
}));

vi.mock("@thcpn/i18n", () => ({
  useLocale: () => ({
    locale: "zh-CN",
    t: (key: string) =>
      ({
        "platform:deviceList.nodeFilter": "节点",
        "platform:deviceList.category.all": "全部",
        "platform:deviceList.category.standalone": "独立站",
        "platform:deviceList.category.network": "组网站",
        "platform:deviceList.category.carbon": "碳汇站",
        "platform:deviceList.category.camera": "视频站",
      })[key] ?? key,
  }),
}));

const stamp = "2026-12-08T00:00:00Z";

const loraGateway: Device = {
  id: "gw-lora-1",
  name: "林场 LoRa 网关",
  device_type: "gateway",
  topology_role: "gateway",
  source_family: "lorawan_v2",
  business_type: "network",
  asset_no: "GW-100",
  status: "active",
  lifecycle_status: "online",
  capabilities: [],
  child_count: 2,
  created_at: stamp,
  updated_at: stamp,
};

const node1Stream: DataStream = {
  id: "stream-n1-temp",
  device_id: "gw-lora-1",
  code: "temp",
  name: "土壤温度",
  type: "telemetry",
  unit: "°C",
  status: "active",
  purpose: "measurement",
  created_by: "u-1",
  created_at: stamp,
  updated_at: stamp,
};

const node2Stream: DataStream = {
  id: "stream-n2-sap",
  device_id: "gw-lora-1",
  code: "sap",
  name: "树干液流",
  type: "telemetry",
  unit: "g/h",
  status: "active",
  purpose: "measurement",
  created_by: "u-1",
  created_at: stamp,
  updated_at: stamp,
};

const loraNodes: GatewayNode[] = [
  {
    key: "gateway:gw-lora-1:node:1",
    name: "样地一号节点",
    custom_name: "样地一号节点",
    can_rename: true,
    bound: true,
    asset_no: "LR-001",
    node_sn: "SN-001",
    product_name: "LSTH102",
    target: { kind: "gateway_node", gateway_device_id: "gw-lora-1", node_index: 1 },
    streams: [node1Stream],
  },
  {
    key: "gateway:gw-lora-1:node:2",
    name: "液流二号节点",
    custom_name: "液流二号节点",
    can_rename: true,
    bound: true,
    asset_no: "LR-002",
    node_sn: "SN-002",
    product_name: "LS100",
    target: { kind: "gateway_node", gateway_device_id: "gw-lora-1", node_index: 2 },
    streams: [node2Stream],
  },
];

beforeEach(() => {
  vi.restoreAllMocks();
  Element.prototype.scrollIntoView = vi.fn();
  HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
  HTMLElement.prototype.setPointerCapture = vi.fn();
  HTMLElement.prototype.releasePointerCapture = vi.fn();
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
});

it("allows editing and dispatching LoRaWAN node collection frequency", async () => {
  vi.spyOn(api.devices, "nodeTimeConfig").mockResolvedValue({
    id: 10,
    gateway_sn: "GW-100",
    node_index: 1,
    content: "0,30 *",
    wait_time: 0,
    created_at: stamp,
    updated_at: stamp,
  });
  const updateSpy = vi.spyOn(api.devices, "updateNodeTimeConfig").mockResolvedValue({
    id: 11,
    gateway_sn: "GW-100",
    node_index: 1,
    content: "0,15,30,45 *",
    wait_time: 0,
    created_at: stamp,
    updated_at: stamp,
  });

  const { host } = await render(
    <ConfirmDialogProvider>
      <LoRaWANNodeTimeConfig deviceId="gw-lora-1" nodeIndex={1} workspaceId="ws-1" canEdit />
    </ConfirmDialogProvider>,
  );

  await eventually(() => expect(host.textContent).toContain("每小时的 0、30 分启动采集"));

  const presetBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('button[role="radio"]')).find(
    (btn) => btn.textContent?.trim() === "每 15 分钟",
  )!;
  await act(async () => presetBtn.click());

  expect(host.textContent).toContain("0,15,30,45 *");

  const saveBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(
    (btn) => btn.textContent?.trim() === "保存采集频率",
  )!;
  await act(async () => saveBtn.click());

  await eventually(() => {
    const confirmBtn = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
      (btn) => btn.textContent?.trim() === "保存并下发",
    );
    expect(confirmBtn).not.toBeUndefined();
  });
  const confirmBtn = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
    (btn) => btn.textContent?.trim() === "保存并下发",
  )!;
  await act(async () => confirmBtn.click());

  await eventually(() => expect(updateSpy).toHaveBeenCalledWith("gw-lora-1", 1, "0,15,30,45 *"));
});

it("lets DatasetForm select a gateway first and then choose nodes under that gateway", async () => {
  vi.spyOn(api.devices, "children").mockResolvedValue({ items: [] });
  vi.spyOn(api.devices, "nodes").mockResolvedValue({ items: loraNodes });
  vi.spyOn(api.dataStreams, "get").mockResolvedValue(node1Stream);

  const { host } = await render(
    <DatasetForm
      workspaceId="ws-1"
      dataset={null}
      projects={[]}
      devices={[loraGateway as unknown as Record<string, unknown>]}
      busy={false}
      onBusyChange={() => {}}
      onDirtyChange={() => {}}
      onCancel={() => {}}
      onSaved={async () => true}
    />,
  );

  expect(host.textContent).toContain("第一步：选择网关（组网站）");

  const combo = host.querySelector<HTMLButtonElement>('button[aria-label="搜索组网站网关"]')!;
  await act(async () => combo.click());
  await eventually(() => expect(document.body.textContent).toContain("林场 LoRa 网关"));
  const gwOption = Array.from(document.querySelectorAll<HTMLElement>(".device-option-item")).find(
    (el) => el.textContent?.includes("林场 LoRa 网关"),
  )!;
  await act(async () => gwOption.click());

  await eventually(() => expect(host.textContent).toContain("样地一号节点"));
  expect(host.textContent).toContain("土壤温度");
  expect(host.textContent).not.toContain("树干液流");
});

it("cascades from gateway to node in DataComparisonPage and scopes metrics to the selected node", async () => {
  vi.spyOn(api.devices, "list").mockResolvedValue({ items: [loraGateway] });
  vi.spyOn(api.devices, "nodes").mockResolvedValue({ items: loraNodes });

  const { host } = await render(
    <MemoryRouter initialEntries={["/compare"]}>
      <DataComparisonPage />
    </MemoryRouter>,
  );

  await eventually(() => {
    const nodeTrigger = host.querySelector<HTMLButtonElement>('button[aria-label="选择 林场 LoRa 网关 下的节点"]');
    expect(nodeTrigger).not.toBeNull();
    expect(nodeTrigger?.textContent).toContain("样地一号节点");
  });

  // Metric selector shows node 1's stream (土壤温度) and NOT node 2's stream (树干液流)
  await eventually(() => expect(host.textContent).toContain("土壤温度"));
  expect(host.textContent).not.toContain("树干液流");

  // Open node SelectTrigger and choose node 2
  const nodeTrigger = host.querySelector<HTMLButtonElement>('button[aria-label="选择 林场 LoRa 网关 下的节点"]')!;
  await act(async () => {
    nodeTrigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    nodeTrigger.click();
  });

  await eventually(() => {
    const opt = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
      (el) => el.textContent?.includes("液流二号节点"),
    );
    expect(opt).not.toBeUndefined();
  });
  const node2Opt = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
    (el) => el.textContent?.includes("液流二号节点"),
  )!;
  await act(async () => node2Opt.click());

  await eventually(() => expect(host.textContent).toContain("树干液流"));
  expect(host.textContent).not.toContain("土壤温度");
});

it("cascades gateway to node in CreateRuleDialog and scopes alert metrics to the chosen node", async () => {
  vi.spyOn(api.devices, "list").mockResolvedValue({ items: [loraGateway] });
  vi.spyOn(api.devices, "nodes").mockResolvedValue({ items: loraNodes });
  vi.spyOn(api.members, "list").mockResolvedValue({ items: [] });

  await render(
    <CreateRuleDialog
      open
      workspaceId="ws-1"
      initialDeviceId="gw-lora-1"
      onClose={() => {}}
      onSaved={() => {}}
    />,
  );

  await eventually(() => {
    const nodeTrigger = document.querySelector<HTMLButtonElement>('button[aria-label="选择节点"]');
    expect(nodeTrigger).not.toBeNull();
  });

  // Metric selector should not appear until a node is chosen
  expect(document.querySelector('button[aria-label="指标"]')).toBeNull();

  const nodeTrigger = document.querySelector<HTMLButtonElement>('button[aria-label="选择节点"]')!;
  await act(async () => {
    nodeTrigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    nodeTrigger.click();
  });
  await eventually(() => {
    const opt = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find((el) =>
      el.textContent?.includes("液流二号节点"),
    );
    expect(opt).not.toBeUndefined();
  });
  const node2Opt = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find((el) =>
    el.textContent?.includes("液流二号节点"),
  )!;
  await act(async () => node2Opt.click());

  await eventually(() => expect(document.querySelector('button[aria-label="指标"]')).not.toBeNull());
  const metricTrigger = document.querySelector<HTMLButtonElement>('button[aria-label="指标"]')!;
  await act(async () => {
    metricTrigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    metricTrigger.click();
  });
  await eventually(() => {
    const options = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).map((el) => el.textContent ?? "");
    expect(options.some((text) => text.includes("树干液流"))).toBe(true);
    expect(options.some((text) => text.includes("土壤温度"))).toBe(false);
  });
  expect(document.body.textContent).toContain("林场 LoRa 网关 / 液流二号节点");
});

it("cascades gateway to node in ProcessingTaskCreatePage and scopes input streams to the chosen node", async () => {
  const imageNode1: DataStream = { ...node1Stream, id: "stream-img-1", code: "cam1", name: "一号冠层图", type: "image", unit: undefined };
  const imageNode2: DataStream = { ...node2Stream, id: "stream-img-2", code: "cam2", name: "二号冠层图", type: "image", unit: undefined };
  const imageNodes: GatewayNode[] = [
    { ...loraNodes[0], streams: [imageNode1] },
    { ...loraNodes[1], streams: [imageNode2] },
  ];
  vi.spyOn(api.processing, "plans").mockResolvedValue({
    items: [
      {
        id: "plan-1",
        code: "canopy",
        name: "冠层覆盖度分析",
        description: "分析冠层图像覆盖度",
        status: "published",
        current_version: 1,
        published_version: 1,
        processor_code: "canopy_gcc",
        processor_version: "1.0.0",
        processor_manifest: {
          code: "canopy_gcc",
          version: "1.0.0",
          name: "冠层覆盖度",
          category: "image",
          inputs: [{ code: "image", name: "冠层图像", kind: "image" }],
          outputs: [{ code: "gcc", name: "绿度指数", kind: "metric" }],
        },
        parameters: {},
        trigger: { mode: "each_input" },
        target_types: ["device", "site"],
        created_at: stamp,
        updated_at: stamp,
      },
    ],
  });
  vi.spyOn(api.devices, "list").mockResolvedValue({ items: [loraGateway] });
  vi.spyOn(api.sites, "list").mockResolvedValue({ items: [] });
  vi.spyOn(api.devices, "nodes").mockResolvedValue({ items: imageNodes });

  const router = createMemoryRouter(
    [
      {
        path: "/processing/new",
        element: (
          <ConfirmDialogProvider>
            <ProcessingTaskCreatePage />
          </ConfirmDialogProvider>
        ),
      },
    ],
    { initialEntries: ["/processing/new"] },
  );
  const { host } = await render(<RouterProvider router={router} />);

  await eventually(() => expect(host.textContent).toContain("冠层覆盖度分析"));
  const nextBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent?.trim() === "下一步")!;
  await act(async () => nextBtn.click());

  await eventually(() => expect(host.querySelector('button[aria-label="搜索目标设备"]')).not.toBeNull());
  const deviceBtn = host.querySelector<HTMLButtonElement>('button[aria-label="搜索目标设备"]')!;
  await act(async () => deviceBtn.click());
  await eventually(() => expect(document.body.textContent).toContain("林场 LoRa 网关"));
  const gwOption = Array.from(document.querySelectorAll<HTMLElement>(".device-option-item")).find((el) =>
    el.textContent?.includes("林场 LoRa 网关"),
  )!;
  await act(async () => gwOption.click());

  await eventually(() => expect(host.querySelector('button[aria-label="选择目标节点"]')).not.toBeNull());
  const nodeTrigger = host.querySelector<HTMLButtonElement>('button[aria-label="选择目标节点"]')!;
  await act(async () => {
    nodeTrigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    nodeTrigger.click();
  });
  await eventually(() => {
    const opt = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find((el) =>
      el.textContent?.includes("液流二号节点"),
    );
    expect(opt).not.toBeUndefined();
  });
  const node2Opt = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find((el) =>
    el.textContent?.includes("液流二号节点"),
  )!;
  await act(async () => node2Opt.click());

  await eventually(() => {
    const streamTrigger = host.querySelector<HTMLButtonElement>('button[aria-label="选择冠层图像数据流"]');
    expect(streamTrigger).not.toBeNull();
    expect(streamTrigger?.disabled).toBe(false);
  });
  const streamTrigger = host.querySelector<HTMLButtonElement>('button[aria-label="选择冠层图像数据流"]')!;
  await act(async () => {
    streamTrigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    streamTrigger.click();
  });
  await eventually(() => {
    const options = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).map((el) => el.textContent ?? "");
    expect(options.some((text) => text.includes("二号冠层图"))).toBe(true);
    expect(options.some((text) => text.includes("一号冠层图"))).toBe(false);
  });
});
