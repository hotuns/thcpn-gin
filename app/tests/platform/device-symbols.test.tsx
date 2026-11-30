import { expect, it } from "vitest";
import {
  clusterTierStyle,
  clusterTierSvg,
  deviceKind,
  deviceKindPalettes,
  deviceSymbolFeatures,
  deviceSymbolSvg,
  parseAbbreviatedCount,
  primaryDeviceKinds,
} from "@thcpn/device-map";

it("generates distinct Crystalline Ring Pin SVGs and palettes across all 5 primary topology kinds", () => {
  const seenAccents = new Set<string>();
  const seenSvgs = new Set<string>();

  for (const kind of primaryDeviceKinds) {
    seenAccents.add(deviceKindPalettes[kind].accent);
    const svg = deviceSymbolSvg(kind, "active", false);
    expect(svg).toContain('viewBox="0 0 64 76"');
    expect(svg).toContain(deviceKindPalettes[kind].accent);
    seenSvgs.add(svg);
  }

  expect(seenAccents.size).toBe(5);
  expect(seenSvgs.size).toBe(5);

  // Alert state highlights outer bezel in coral and renders exclamation mark
  const alertSvg = deviceSymbolSvg("standard", "alert", false);
  expect(alertSvg).toContain("#fb7185");

  // Selected state adds double selection halo
  const selectedSvg = deviceSymbolSvg("gateway", "active", true);
  expect(selectedSvg).toContain('rx="8.8"');
});

it("scales concentric cluster badges across 4 density tiers and maps GeoJSON symbol features cleanly", () => {
  expect(parseAbbreviatedCount("8")).toBe(8);
  expect(parseAbbreviatedCount("1.2k")).toBe(1200);

  const t1 = clusterTierStyle(5);
  const t2 = clusterTierStyle(25);
  const t3 = clusterTierStyle(72);
  const t4 = clusterTierStyle(128);

  expect(t1.coreRadius).toBeLessThan(t2.coreRadius);
  expect(t2.coreRadius).toBeLessThan(t3.coreRadius);
  expect(t3.coreRadius).toBeLessThan(t4.coreRadius);
  expect(t4.crownTicks).toBe(true);
  expect(clusterTierSvg(105)).toContain("105");

  expect(deviceKind("standalone")).toBe("standard");
  expect(deviceKind("gateway")).toBe("gateway");
  expect(deviceKind("gateway_node")).toBe("node");
  expect(deviceKind("carbon_sink")).toBe("carbon");
  expect(deviceKind("camera")).toBe("camera");

  const fc = deviceSymbolFeatures(
    [
      {
        device_id: "d1",
        name: "青海标准站",
        device_type: "standalone",
        status: "active",
        longitude: 100.5,
        latitude: 36.2,
      },
      {
        device_id: "d2",
        name: "组网节点01",
        device_type: "gateway_node",
        status: "error",
        longitude: 100.6,
        latitude: 36.3,
      },
    ],
    "d1",
  );
  expect(fc.features).toHaveLength(2);
  expect(fc.features[0].properties.selected).toBe(true);
  expect(fc.features[0].properties.kind).toBe("standard");
  expect(fc.features[1].properties.kind).toBe("node");
  expect(fc.features[1].properties.state).toBe("alert");
});
