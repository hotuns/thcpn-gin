import { act, useEffect } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { I18nProvider, useLocale } from "@thcpn/i18n";
import { DigitalPlotPage } from "../../apps/platform/src/features/digital-plot/digital-plot-page";
import {
  desertShrubDemoPack,
  resolvePackParcels,
} from "../../apps/platform/src/features/digital-plot/digital-plot-pack";
import { createPlotSatelliteStyle } from "../../apps/platform/src/features/digital-plot/digital-plot-basemap";
import {
  createPackProjector,
  safeOuterContour,
} from "../../apps/platform/src/features/digital-plot/digital-plot-geometry";
import {
  applyParcelOverrides,
  validParcelRing,
} from "../../apps/platform/src/features/digital-plot/parcel-model";
import { render, eventually } from "../render";

vi.mock("@thcpn/workspace", () => ({
  useWorkspace: () => ({ currentId: "forest", current: { name: "森林工作区" } }),
  workspaceQueryKey: (id: string, ...parts: string[]) => ["workspace", id, ...parts],
}));

vi.mock("../../apps/platform/src/features/digital-plot/digital-plot-map", () => ({
  DigitalPlotMap: ({
    selected,
    metric,
    activeTier,
    focusedDeviceId,
    onSelect,
  }: {
    selected: string;
    metric: string;
    activeTier?: string;
    focusedDeviceId?: string;
    onSelect: (id: string) => void;
  }) => (
    <div
      data-testid="stage-3d"
      data-selected={selected}
      data-metric={metric}
      data-tier={activeTier}
      data-focused-device={focusedDeviceId ?? ""}
    >
      <button type="button" onClick={() => onSelect("P01")}>
        3D拾取P01
      </button>
    </div>
  ),
}));

vi.mock("../../apps/platform/src/features/digital-plot/digital-plot-workbench", () => ({
  DigitalPlotWorkbench: ({
    mode,
    selected,
    onSaveParcel,
  }: {
    mode: string;
    selected: string;
    onSaveParcel: (id: string, ring: number[][]) => void;
  }) => {
    const base = resolvePackParcels(desertShrubDemoPack)[0].coordinates;
    return (
      <div data-testid="stage-workbench" data-mode={mode} data-selected={selected}>
        <button type="button" onClick={() => onSaveParcel(selected, base)}>
          模拟保存样方边界
        </button>
      </div>
    );
  },
}));

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("thcpn.locale", "zh-CN");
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

it("equips every subplot with ground sensors, builds overzoomable satellite basemap, and keeps outer contour resilient", () => {
  const baseParcels = resolvePackParcels(desertShrubDemoPack);
  expect(baseParcels).toHaveLength(8);
  expect(baseParcels.every((p) => p.area > 0 && p.deviceCount >= 2)).toBe(true);

  const kinds = new Set(desertShrubDemoPack.devices.map((d) => d.kind));
  expect(kinds.has("dbh_sensor")).toBe(true);
  expect(kinds.has("sap_flow")).toBe(true);
  expect(kinds.has("soil_probe")).toBe(true);
  expect(kinds.has("weather_hub")).toBe(true);

  const satStyle = createPlotSatelliteStyle({ withLabels: true });
  expect(satStyle.layers.some((l) => l.id === "tianditu-imagery")).toBe(true);

  const projector = createPackProjector(desertShrubDemoPack.bounds);
  const centerVec = projector.project([
    (desertShrubDemoPack.bounds[0] + desertShrubDemoPack.bounds[2]) / 2,
    (desertShrubDemoPack.bounds[1] + desertShrubDemoPack.bounds[3]) / 2,
  ]);
  expect(Math.abs(centerVec.x)).toBeLessThan(1e-4);
  expect(Math.abs(centerVec.y)).toBeLessThan(1e-4);

  // Move one vertex of P03 so shared edges break — safeOuterContour must NOT throw!
  const p03 = baseParcels.find((p) => p.id === "P03")!;
  const shiftedRing = p03.coordinates.map(([lng, lat], idx) =>
    idx === 1 ? [lng + 0.00005, lat + 0.00004] : [lng, lat],
  );
  expect(validParcelRing(shiftedRing, desertShrubDemoPack)).toBe(true);

  const updated = applyParcelOverrides(desertShrubDemoPack, { P03: shiftedRing });
  const contour = safeOuterContour(updated, desertShrubDemoPack);
  expect(contour.length).toBeGreaterThan(4);
});

function ZhLocale() {
  const { locale, setLocale } = useLocale();
  useEffect(() => {
    if (locale !== "zh-CN") void setLocale("zh-CN");
  }, [locale, setLocale]);
  return null;
}

it("renders Sky-Air-Ground navigator, focuses subplot DBH & Sap Flow devices in 3D, and switches stages in place", async () => {
  const { host } = await render(
    <MemoryRouter initialEntries={["/atlas/topics/digital-plot"]}>
      <I18nProvider>
        <ZhLocale />
        <Routes>
          <Route path="/atlas/topics/digital-plot" element={<DigitalPlotPage />} />
        </Routes>
      </I18nProvider>
    </MemoryRouter>,
  );

  await eventually(() => expect(host.querySelector("h1")?.textContent).toBe("荒漠灌丛数字样地"));
  expect(host.querySelector('[data-testid="stage-3d"]')).not.toBeNull();
  expect(host.querySelector(".dp-pack-badge")?.textContent).toBe("示例数据包");
  expect(host.querySelectorAll(".dp-parcel-item")).toHaveLength(8);
  expect(host.querySelectorAll(".dp-stratum-block")).toHaveLength(3);

  // Switch Sky-Air-Ground camera scale to Sky (天 · 卫星遥感)
  const skyBtn = Array.from(host.querySelectorAll<HTMLButtonElement>(".dp-tier-btn")).find((b) =>
    b.textContent?.includes("天 · 卫星遥感"),
  )!;
  await act(async () => skyBtn.click());
  expect(host.querySelector('[data-testid="stage-3d"]')?.getAttribute("data-tier")).toBe("sky");

  // Click subplot P01 in gradient leaderboard -> updates 3D selection & shows P01's 5 installed devices
  const p01Btn = Array.from(host.querySelectorAll<HTMLButtonElement>(".dp-parcel-item")).find(
    (el) => el.textContent?.includes("P01"),
  )!;
  await act(async () => p01Btn.click());
  expect(host.querySelector('[data-testid="stage-3d"]')?.getAttribute("data-selected")).toBe("P01");
  expect(host.querySelector(".dp-focused-head h2")?.textContent).toContain("P01");
  expect(host.querySelectorAll(".dp-device-chip")).toHaveLength(5);

  // Click Sap Flow device chip (树干液流监测仪 SF-01) -> focuses SF-01 in 3D, enters ground tier, and selects sapFlow metric
  const sapChip = Array.from(host.querySelectorAll<HTMLButtonElement>(".dp-device-chip")).find(
    (el) => el.textContent?.includes("树干液流监测仪"),
  )!;
  await act(async () => sapChip.click());
  expect(host.querySelector('[data-testid="stage-3d"]')?.getAttribute("data-focused-device")).toBe(
    "SF-01",
  );
  expect(host.querySelector('[data-testid="stage-3d"]')?.getAttribute("data-tier")).toBe("ground");
  expect(host.querySelector('[data-testid="stage-3d"]')?.getAttribute("data-metric")).toBe(
    "sapFlow",
  );

  // Open Layers & 3D FX studio popover
  const fxTrigger = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find((b) =>
    b.textContent?.includes("图层与视效"),
  )!;
  await act(async () => fxTrigger.click());
  expect(host.querySelector(".dp-fx-popover")).not.toBeNull();

  // Switch in-place to Swipe Compare (no Dialog modal!)
  const compareTab = Array.from(host.querySelectorAll<HTMLButtonElement>(".dp-mode-tabs button")).find(
    (b) => b.textContent?.includes("双期卷帘"),
  )!;
  await act(async () => compareTab.click());
  await eventually(() =>
    expect(host.querySelector('[data-testid="stage-workbench"]')?.getAttribute("data-mode")).toBe(
      "compare",
    ),
  );
  expect(document.querySelector('[role="dialog"].geo-workbench-dialog')).toBeNull();

  // Switch in-place to Boundary Survey
  const surveyTab = Array.from(host.querySelectorAll<HTMLButtonElement>(".dp-mode-tabs button")).find(
    (b) => b.textContent?.includes("边界测绘"),
  )!;
  await act(async () => surveyTab.click());
  await eventually(() =>
    expect(host.querySelector('[data-testid="stage-workbench"]')?.getAttribute("data-mode")).toBe(
      "survey",
    ),
  );
});
