import { act } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { api, type Device } from "@thcpn/api";
import { DeviceCombobox, filterDeviceOptions } from "../../apps/platform/src/shared/data/device-combobox";
import { deviceBusinessCategory, isTopLevelDevice } from "../../apps/platform/src/features/devices/device-model";
import { render, eventually } from "../render";

vi.mock("@thcpn/workspace", () => ({
  useWorkspace: () => ({ currentId: "forest" }),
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

const stamp = "2026-11-03T00:00:00Z";

function mockDevice(
  overrides: Pick<Device, "id" | "name" | "device_type" | "topology_role"> & Partial<Device>,
): Device {
  return {
    status: "active",
    lifecycle_status: "online",
    capabilities: [],
    child_count: 0,
    created_at: stamp,
    updated_at: stamp,
    ...overrides,
  };
}

const sampleDevices: Device[] = [
  mockDevice({ id: "st-1", name: "高山标准站", device_type: "standalone", topology_role: "standalone", asset_no: "ST-001" }),
  mockDevice({ id: "gw-1", name: "林下组网网关", device_type: "gateway", topology_role: "gateway", asset_no: "GW-001", business_type: "network", child_count: 2 }),
  mockDevice({ id: "node-1", name: "土壤节点 01", device_type: "gateway_node", topology_role: "gateway_node", asset_no: "ND-001", business_type: "network" }),
  mockDevice({ id: "node-2", name: "液流节点 02", device_type: "gateway_node", topology_role: "gateway_node", asset_no: "ND-002", business_type: "network" }),
];

beforeEach(() => {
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
  vi.spyOn(api.devices, "children").mockResolvedValue({
    items: [
      {
        relation: {
          id: "rel-1",
          parent_device_id: "gw-1",
          child_device_id: "node-1",
          relation_type: "gateway_node",
          data_source_id: "ds-1",
          external_parent_device_id: 1,
          external_child_device_id: 11,
          status: "active",
          synced_at: stamp,
          created_at: stamp,
          updated_at: stamp,
        },
        device: sampleDevices[2] as never,
      },
      {
        relation: {
          id: "rel-2",
          parent_device_id: "gw-1",
          child_device_id: "node-2",
          relation_type: "gateway_node",
          data_source_id: "ds-1",
          external_parent_device_id: 1,
          external_child_device_id: 12,
          status: "active",
          synced_at: stamp,
          created_at: stamp,
          updated_at: stamp,
        },
        device: sampleDevices[3] as never,
      },
    ],
  });
});

it("classifies only gateways under network and filters out gateway_node in filterDeviceOptions", () => {
  expect(isTopLevelDevice(sampleDevices[1])).toBe(true);
  expect(isTopLevelDevice(sampleDevices[2])).toBe(false);
  expect(
    deviceBusinessCategory({
      device_type: "standalone",
      topology_role: "standalone",
      source_family: "thcpn",
      business_type: "network",
    }),
  ).toBe("standalone");
  expect(
    deviceBusinessCategory({
      device_type: "gateway",
      topology_role: "gateway",
      source_family: "thcpn",
      business_type: "network",
    }),
  ).toBe("network");

  const networkOnly = filterDeviceOptions(sampleDevices, "", "network");
  expect(networkOnly.map((item) => item.id)).toEqual(["gw-1"]);
});

it("lists only gateways under 组网站 when includeNodes is false", async () => {
  const { host } = await render(
    <DeviceCombobox
      devices={sampleDevices}
      variant="inline"
      includeNodes={false}
      value=""
      onChange={() => {}}
    />,
  );

  // Child nodes are never shown when includeNodes is false
  expect(host.textContent).toContain("林下组网网关");
  expect(host.textContent).not.toContain("土壤节点 01");
  expect(host.textContent).not.toContain("液流节点 02");

  // Click 组网站 tab (Radix Tabs activates on mousedown/pointerdown) -> only gateway appears
  const networkTab = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find(
    (el) => el.textContent?.trim() === "组网站",
  )!;
  await act(async () => {
    networkTab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    networkTab.click();
  });

  expect(host.querySelectorAll(".device-option-item")).toHaveLength(1);
  expect(host.textContent).toContain("林下组网网关");
  expect(host.textContent).not.toContain("土壤节点 01");
});

it("keeps gateways collapsed under 组网站 when includeNodes is true and expands nodes on demand", async () => {
  const { host } = await render(
    <DeviceCombobox
      devices={sampleDevices}
      variant="inline"
      includeNodes
      value=""
      onChange={() => {}}
    />,
  );

  await eventually(() =>
    expect(host.querySelector('button[aria-label="展开 林下组网网关 节点"]')).not.toBeNull(),
  );

  // Nodes are collapsed by default
  expect(host.textContent).toContain("林下组网网关");
  expect(host.textContent).not.toContain("土壤节点 01");

  // Expand the gateway -> child nodes appear indented underneath
  const expandBtn = host.querySelector<HTMLButtonElement>('button[aria-label="展开 林下组网网关 节点"]')!;
  await act(async () => expandBtn.click());

  expect(host.textContent).toContain("土壤节点 01");
  expect(host.textContent).toContain("液流节点 02");
  expect(host.querySelectorAll(".device-option-child")).toHaveLength(2);
});
