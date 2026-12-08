import { act, useState } from "react";
import { expect, it, vi } from "vitest";
import { api, type DataStream, type DeviceMapItem } from "@thcpn/api";
import { EcoDeviceInspector } from "../../apps/platform/src/features/atlas/eco-device";
import { AtlasFilmstrip } from "../../apps/platform/src/features/atlas/atlas-filmstrip";
import { render, eventually } from "../render";

vi.mock("@thcpn/auth", () => ({ useAuth: () => ({ user: { id: "observer" } }), useAuthenticatedActorId: () => "observer" }));

const stamp = "2026-11-03T00:00:00Z";
const metrics: DataStream[] = [
  ...Array.from({ length: 6 }, (_, index) => ({
    id: `stream${index}`,
    name: `指标${index}`,
    unit: index === 0 ? "°C" : "%",
    code: `metric${index}`,
    type: "telemetry" as const,
    status: "active" as const,
    device_id: "station",
    computed: false,
    created_by: "observer",
    created_at: stamp,
    updated_at: stamp,
  })),
  {
    id: "battery",
    name: "电池电压",
    unit: "V",
    code: "battery",
    purpose: "status",
    type: "telemetry",
    status: "active",
    device_id: "station",
    computed: false,
    created_by: "observer",
    created_at: stamp,
    updated_at: stamp,
  },
];

const device: DeviceMapItem = {
  device_id: "station",
  name: "青山标准站",
  asset_no: "ST001",
  device_type: "station",
  status: "active",
  location_source: "none",
  child_count: 0,
  environment: {},
};

it("shows pinned spotlight cards, stacked multi-curve carousel with inline pinning, and switches into full-height multi-metric trends", async () => {
  localStorage.clear();
  vi.spyOn(api.dataStreams, "list").mockResolvedValue({ items: metrics });
  vi.spyOn(api.telemetry, "dataStream").mockImplementation(async (streamId) => ({
    device_id: "station",
    start_time: stamp,
    end_time: stamp,
    limit: 3,
    series:
      streamId === "stream0"
        ? [
            {
              data_stream_id: "stream0",
              code: "metric0",
              name: "指标0",
              unit: "°C",
              source_count: 3,
              returned_count: 3,
              sampled: false,
              complete: true,
              points: [
                { ts: "2026-11-03T00:00:00Z", value: 18.2, quality: "good" },
                { ts: "2026-11-03T06:00:00Z", value: 21.6, quality: "good" },
                { ts: "2026-11-03T12:00:00Z", value: 24.4, quality: "good" },
              ],
            },
          ]
        : [],
  }));

  const { host } = await render(
    <EcoDeviceInspector
      device={device}
      workspaceId="forest"
      motionEnabled={false}
      config={{
        trend_hours: 24,
        layout: "balanced",
        presentation: "deep-blue",
        show_trends: true,
        show_images: false,
        metric_defaults: { "device:station": ["metric0", "metric1"] },
      }}
    />,
  );

  // Readings tab renders 2 pinned cards + stacked 3-card curve carousel (7 metrics -> 3 pages)
  await eventually(() => expect(host.querySelectorAll(".eco-observation-row")).toHaveLength(2));
  expect(host.querySelector(".eco-all-metrics")).toBeNull();
  expect(host.querySelectorAll(".obs-curve-card")).toHaveLength(3);
  expect(host.querySelector(".obs-curve-pager span")?.textContent).toBe("1 / 3");
  expect(host.querySelectorAll(".obs-curve-dot")).toHaveLength(3);
  await eventually(() => expect(api.telemetry.dataStream).toHaveBeenCalledTimes(7));
  await eventually(() => expect(host.querySelectorAll(".obs-curve-svg path").length).toBeGreaterThanOrEqual(2));

  // Inline pin adds metric2 to spotlight cards without opening modal
  const pinMetric2 = host.querySelector<HTMLButtonElement>('button[aria-label="关注 指标2"]')!;
  await act(async () => pinMetric2.click());
  expect(host.querySelectorAll(".eco-observation-row")).toHaveLength(3);

  // Advance carousel to page 2 (指标3, 指标4, 指标5) and click 指标5 curve to open Trends tab
  const nextGroup = host.querySelector<HTMLButtonElement>('button[aria-label="下一组"]')!;
  await act(async () => nextGroup.click());
  expect(host.querySelector(".obs-curve-pager span")?.textContent).toBe("2 / 3");

  const metric5Curve = host.querySelector<HTMLButtonElement>('button[aria-label="查看 指标5 趋势曲线"]')!;
  await act(async () => metric5Curve.click());

  expect(host.querySelectorAll(".eco-trend-viewer")).toHaveLength(1);
  expect(host.querySelector<HTMLSelectElement>('select[aria-label="趋势指标"]')?.value).toBe("stream5");
  expect(host.querySelector(".eco-trend-pager span")?.textContent).toBe("6 / 7");
  expect(host.querySelector(".eco-trend-viewer .eco-section-heading > span")?.textContent).toBe("%");

  // Overlay a second metric in Trends tab
  const compareSelect = host.querySelector<HTMLSelectElement>('select[aria-label="叠加对比指标"]')!;
  await act(async () => {
    compareSelect.value = "stream0";
    compareSelect.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(host.querySelectorAll(".obs-compare-chip")).toHaveLength(2);
  expect(host.querySelector(".eco-panel-title")?.textContent).toBe("设备采集数据");
  expect(host.querySelectorAll(".eco-time-pills button")).toHaveLength(3);
});

it("renders bottom imagery filmstrip collapsed by default, expands into horizontal strip, and opens fullscreen gallery", async () => {
  vi.spyOn(api.dataStreams, "list").mockResolvedValue({
    items: [
      {
        id: "cam1",
        name: "根系",
        unit: "",
        code: "cam1",
        type: "image",
        status: "active",
        device_id: "station",
        computed: false,
        created_by: "observer",
        created_at: stamp,
        updated_at: stamp,
      },
    ],
  });
  const images = vi.spyOn(api.media, "images").mockResolvedValue({
    items: Array.from({ length: 4 }, (_, index) => ({
      id: `photo-${index}`,
      device_id: "station",
      data_stream_id: "cam1",
      captured_at: stamp,
      media_type: "image",
      preview_url: `/photo-${index}.jpg`,
      thumbnail_url: `/thumb-${index}.jpg`,
      download_allowed: false,
      delete_allowed: false,
    })),
    total: 16,
    page: 1,
    page_size: 20,
  });
  vi.spyOn(api.devices, "profile").mockResolvedValue({
    device_id: "station",
    location_source: "none",
    images: [],
    can_configure: false,
    can_manage_placement: false,
  });

  function FilmstripHost() {
    const [open, setOpen] = useState(false);
    return (
      <AtlasFilmstrip
        workspaceId="forest"
        device={device}
        selectedNodeKey="gateway"
        hours={24}
        open={open}
        onOpenChange={setOpen}
        hudCollapsed={false}
        motionEnabled={false}
      />
    );
  }

  const { host } = await render(<FilmstripHost />);

  await eventually(() =>
    expect(host.querySelector(".obs-filmstrip-trigger")?.textContent).toContain("影像 · 16"),
  );
  await act(async () => host.querySelector<HTMLButtonElement>(".obs-filmstrip-trigger")!.click());

  await eventually(() => expect(host.querySelectorAll(".obs-filmstrip-thumb")).toHaveLength(4));
  expect(host.querySelector(".obs-filmstrip-count")?.textContent).toBe("共 16 张");

  const viewAllBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(
    (b) => b.textContent === "查看全部",
  )!;
  await act(async () => viewAllBtn.click());

  const gallery = document.querySelector<HTMLElement>(".eco-gallery")!;
  expect(gallery).toBeTruthy();
  expect(gallery.querySelector('[aria-pressed="true"]')?.textContent).toBe("采集图片");
  expect(gallery.textContent).toContain("资产照片");
  await eventually(() =>
    expect(images).toHaveBeenCalledWith("station", expect.objectContaining({ page_size: 12 })),
  );
});

it("syncs inline pin toggles to onLivePinCodes in WYSIWYG edit mode and honors default_inspector_tab", async () => {
  localStorage.clear();
  vi.spyOn(api.dataStreams, "list").mockResolvedValue({ items: metrics });
  vi.spyOn(api.telemetry, "dataStream").mockResolvedValue({
    device_id: "station",
    start_time: stamp,
    end_time: stamp,
    limit: 1,
    series: [],
  });
  const onLivePinCodes = vi.fn();

  const { host } = await render(
    <EcoDeviceInspector
      device={device}
      workspaceId="forest"
      onLivePinCodes={onLivePinCodes}
      config={{
        trend_hours: 168,
        layout: "balanced",
        presentation: "plot-monitor",
        default_inspector_tab: "trends",
        show_trends: true,
        show_images: false,
        metric_defaults: { "device:station": ["metric0", "metric1"] },
      }}
    />,
  );

  await eventually(() => expect(host.querySelector(".eco-trend-viewer")).not.toBeNull());

  // Switch to readings tab and pin metric2 -> emits ["metric0", "metric1", "metric2"]
  const readingsBtn = Array.from(host.querySelectorAll<HTMLButtonElement>(".obs-inspector-tabs button")).find(
    (b) => b.textContent?.includes("读数"),
  )!;
  await act(async () => readingsBtn.click());
  const pinMetric2 = host.querySelector<HTMLButtonElement>('button[aria-label="关注 指标2"]')!;
  await act(async () => pinMetric2.click());

  expect(onLivePinCodes).toHaveBeenCalledWith("station", ["metric0", "metric1", "metric2"]);
});

it("renders live camera video playback automatically for camera stations with stop and refresh controls", async () => {
  localStorage.clear();
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  vi.spyOn(api.dataStreams, "list").mockResolvedValue({ items: [] });
  const liveSession = vi.spyOn(api.devices, "liveSession").mockResolvedValue({
    provider: "ezviz",
    device_serial: "C88991122",
    channel_no: 1,
    quality: "hd",
    access_token: "token-abc",
    url: "ezopen://open.ys7.com/C88991122/1.hd.live",
    expires_at: "2026-11-03T01:00:00Z",
  });

  const cameraDevice: DeviceMapItem = {
    device_id: "cam-station",
    name: "山脊监控站",
    asset_no: "CAM-001",
    device_type: "camera",
    status: "active",
    location_source: "device",
    child_count: 0,
    environment: {},
  };

  const { host } = await render(
    <EcoDeviceInspector
      device={cameraDevice}
      workspaceId="forest"
      motionEnabled={false}
      config={{
        trend_hours: 24,
        layout: "balanced",
        presentation: "deep-blue",
        show_trends: true,
        show_images: true,
      }}
    />,
  );

  await eventually(() => expect(liveSession).toHaveBeenCalledWith("cam-station"));
  await eventually(() => expect(host.querySelector(".obs-camera-status.is-live")).not.toBeNull());
  expect(host.querySelector(".eco-panel-title")?.textContent).toBe("监控实时画面");
  expect(host.textContent).toContain("通道 1");
  expect(host.textContent).toContain("C88991122");

  const stopBtn = host.querySelector<HTMLButtonElement>('button[aria-label="停止播放"]')!;
  await act(async () => stopBtn.click());
  expect(host.querySelector(".obs-camera-status")?.textContent).toContain("已停止");
});
