import type { GeoJSONSource, Map, MapLayerMouseEvent } from "maplibre-gl";
import { Popup } from "maplibre-gl";
import {
  deviceKind,
  deviceKindLabels,
  deviceKindPalettes,
  deviceSymbolId,
  deviceSymbolSvg,
  rasterizeDeviceSymbol,
  renderClusterBadgeImageData,
  symbolState,
} from "./device-symbols";
import type { DeviceMapPoint } from "./index";

export const deviceLayerIds = {
  source: "eco-devices",
  cluster: "eco-device-clusters",
  count: "eco-device-count",
  symbol: "eco-device-symbols",
  halo: "eco-device-halo",
};

function pointKind(point: DeviceMapPoint) {
  const topology = deviceKind(point.device_type);
  return topology === "node" || !point.business_type ? topology : deviceKind(point.business_type);
}

export function deviceSymbolFeatures(points: DeviceMapPoint[], selected?: string) {
  return {
    type: "FeatureCollection" as const,
    features: points
      .filter(
        (p) =>
          Number.isFinite(p.longitude) &&
          Number.isFinite(p.latitude) &&
          Math.abs(p.latitude!) <= 90 &&
          Math.abs(p.longitude!) <= 180,
      )
      .map((p) => {
        const kind = pointKind(p);
        const state = symbolState(p.status);
        const isSelected = p.device_id === selected;
        return {
          type: "Feature" as const,
          id: p.device_id,
          geometry: { type: "Point" as const, coordinates: [p.longitude!, p.latitude!] },
          properties: {
            device_id: p.device_id,
            name: p.name,
            kind,
            kindLabel: deviceKindLabels[kind],
            accent: deviceKindPalettes[kind].accent,
            state,
            selected: isSelected,
            icon: deviceSymbolId(kind, p.status, isSelected),
          },
        };
      }),
  };
}

/**
 * Native WebGL symbol layers synchronized with the basemap render frame:
 * - Unified 4-tier concentric glass cluster badges (`eco-cluster-*`) with synchronous
 *   @2x Canvas rendering — immune to missing-number or symbol-collision bugs.
 * - Scheme A Crystalline Ring Pins (`eco-*-normal/selected`) with size & z-order hierarchy.
 */
export class NativeDeviceLayer {
  private disposed = false;
  private pending = new Set<string>();
  private initialized = false;
  private points: DeviceMapPoint[] = [];
  private selected?: string;
  private popup?: Popup;

  constructor(
    private map: Map,
    private onSelect: (id: string) => void,
    private onError?: (message: string) => void,
  ) {
    map.on("load", this.initialize);
    map.on("styledata", this.ensureLayers);
    map.on("styleimagemissing", this.onStyleImageMissing);
    if (map.isStyleLoaded?.() || map.getStyle?.()?.version === 8) this.initialize();
  }

  update(points: DeviceMapPoint[], selected?: string) {
    this.points = points;
    this.selected = selected;
    if (this.initialized) this.render();
  }

  private ensureLayers = () => {
    if (this.disposed) return;
    if (!this.map.getSource(deviceLayerIds.source)) {
      this.initialized = false;
      this.initialize();
    }
  };

  private initialize = () => {
    if (this.disposed || this.initialized) return;
    if (!this.map.getStyle?.()?.version) return;
    this.initialized = true;
    const id = deviceLayerIds;

    if (!this.map.getSource(id.source)) {
      this.map.addSource(id.source, {
        type: "geojson",
        data: deviceSymbolFeatures(this.points, this.selected),
        cluster: true,
        clusterRadius: 42,
        clusterMaxZoom: 13,
      });
    }

    // Selected device ground aura
    if (!this.map.getLayer(id.halo)) {
      this.map.addLayer({
        id: id.halo,
        type: "circle",
        source: id.source,
        filter: ["all", ["!", ["has", "point_count"]], ["==", ["get", "selected"], true]],
        paint: {
          "circle-radius": 14,
          "circle-color": ["coalesce", ["get", "accent"], "#34d399"],
          "circle-opacity": 0.22,
          "circle-blur": 0.35,
          "circle-stroke-color": ["coalesce", ["get", "accent"], "#6ee7b7"],
          "circle-stroke-width": 1.4,
          "circle-stroke-opacity": 0.72,
        },
      });
    }

    // Unified 4-tier concentric glass cluster badge (ring + core + count in one @2x sprite)
    if (!this.map.getLayer(id.cluster)) {
      this.map.addLayer({
        id: id.cluster,
        type: "symbol",
        source: id.source,
        filter: ["has", "point_count"],
        layout: {
          "icon-image": [
            "concat",
            "eco-cluster-",
            ["to-string", ["get", "point_count_abbreviated"]],
          ],
          "icon-size": 1,
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
          "icon-pitch-alignment": "viewport",
          "icon-rotation-alignment": "viewport",
        },
      });
    }

    // Individual Crystalline Ring Pins
    if (!this.map.getLayer(id.symbol)) {
      this.map.addLayer({
        id: id.symbol,
        type: "symbol",
        source: id.source,
        filter: ["!", ["has", "point_count"]],
        layout: {
          "icon-image": ["get", "icon"],
          "icon-size": [
            "case",
            ["boolean", ["get", "selected"], false],
            0.78,
            ["==", ["get", "kind"], "node"],
            0.56,
            0.65,
          ],
          "icon-anchor": "bottom",
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
          "icon-pitch-alignment": "viewport",
          "icon-rotation-alignment": "viewport",
          "symbol-sort-key": [
            "case",
            ["boolean", ["get", "selected"], false],
            10,
            ["==", ["get", "state"], "alert"],
            5,
            1,
          ],
        },
      });
    }

    this.map.off("click", id.symbol, this.select);
    this.map.off("click", id.cluster, this.expand);
    this.map.off("mouseenter", id.symbol, this.pointerSymbol);
    this.map.off("mouseleave", id.symbol, this.unpointer);
    this.map.off("mouseenter", id.cluster, this.pointerCluster);
    this.map.off("mouseleave", id.cluster, this.unpointer);

    this.map.on("click", id.symbol, this.select);
    this.map.on("click", id.cluster, this.expand);
    this.map.on("mouseenter", id.symbol, this.pointerSymbol);
    this.map.on("mouseleave", id.symbol, this.unpointer);
    this.map.on("mouseenter", id.cluster, this.pointerCluster);
    this.map.on("mouseleave", id.cluster, this.unpointer);

    this.render();
  };

  private render() {
    if (this.disposed) return;
    for (const p of this.points) {
      const selected = p.device_id === this.selected;
      const kind = pointKind(p);
      const key = deviceSymbolId(kind, p.status, selected);
      if (this.map.hasImage(key) || this.pending.has(key)) continue;
      this.pending.add(key);
      void rasterizeDeviceSymbol(
        deviceSymbolSvg(kind, symbolState(p.status), selected),
      )
        .then((image) => {
          if (!this.disposed && !this.map.hasImage(key)) {
            this.map.addImage(key, image, { pixelRatio: 2 });
          }
        })
        .catch(() => {
          if (!this.disposed) this.onError?.("设备图标加载失败，请刷新重试");
        })
        .finally(() => this.pending.delete(key));
    }
    const source = this.map.getSource(deviceLayerIds.source) as GeoJSONSource | undefined;
    source?.setData(deviceSymbolFeatures(this.points, this.selected));
  }

  private onStyleImageMissing = (event: { id: string }) => {
    if (this.disposed || this.map.hasImage(event.id)) return;

    if (event.id.startsWith("eco-cluster-")) {
      const label = event.id.slice("eco-cluster-".length) || "2";
      try {
        const badge = renderClusterBadgeImageData(label);
        this.map.addImage(event.id, badge, { pixelRatio: 2 });
      } catch {
        // Ignore headless test environments without 2D canvas
      }
      return;
    }

    // Re-hydrate device pin image if basemap style was swapped dynamically
    if (event.id.startsWith("eco-") && !this.pending.has(event.id)) {
      const parts = event.id.split("-");
      if (parts.length === 4) {
        const [, kind, state, sel] = parts;
        this.pending.add(event.id);
        void rasterizeDeviceSymbol(
          deviceSymbolSvg(
            kind as ReturnType<typeof deviceKind>,
            state as ReturnType<typeof symbolState>,
            sel === "selected",
          ),
        )
          .then((image) => {
            if (!this.disposed && !this.map.hasImage(event.id)) {
              this.map.addImage(event.id, image, { pixelRatio: 2 });
            }
          })
          .finally(() => this.pending.delete(event.id));
      }
    }
  };

  private select = (event: MapLayerMouseEvent) => {
    const id = event.features?.[0]?.properties?.device_id;
    if (typeof id === "string") this.onSelect(id);
  };

  private expand = async (event: MapLayerMouseEvent) => {
    const feature = event.features?.[0];
    if (!feature || feature.geometry.type !== "Point") return;
    try {
      const zoom = await (
        this.map.getSource(deviceLayerIds.source) as GeoJSONSource
      ).getClusterExpansionZoom(Number(feature.properties?.cluster_id));
      if (!this.disposed) {
        this.map.easeTo({
          center: feature.geometry.coordinates as [number, number],
          zoom,
        });
      }
    } catch {
      if (!this.disposed) this.onError?.("设备聚合读取失败，请重试");
    }
  };

  private pointerSymbol = (event: MapLayerMouseEvent) => {
    this.map.getCanvas().style.cursor = "pointer";
    const feature = event.features?.[0];
    if (feature?.geometry.type === "Point" && typeof feature.properties?.name === "string") {
      this.popup?.remove();
      const kindLabel =
        typeof feature.properties.kindLabel === "string"
          ? `${feature.properties.kindLabel} · `
          : "";
      this.popup = new Popup({
        className: "device-map-hover-popup",
        closeButton: false,
        closeOnClick: false,
        offset: 40,
        maxWidth: "280px",
      })
        .setLngLat(feature.geometry.coordinates as [number, number])
        .setText(`${kindLabel}${feature.properties.name}`)
        .addTo(this.map);
    }
  };

  private pointerCluster = (event: MapLayerMouseEvent) => {
    this.map.getCanvas().style.cursor = "pointer";
    const feature = event.features?.[0];
    const count = feature?.properties?.point_count;
    if (feature?.geometry.type === "Point" && count !== undefined) {
      this.popup?.remove();
      this.popup = new Popup({
        className: "device-map-hover-popup",
        closeButton: false,
        closeOnClick: false,
        offset: 24,
        maxWidth: "240px",
      })
        .setLngLat(feature.geometry.coordinates as [number, number])
        .setText(`聚合站点 · ${String(count)} 台（点击展开）`)
        .addTo(this.map);
    }
  };

  private unpointer = () => {
    this.map.getCanvas().style.cursor = "";
    this.popup?.remove();
  };

  dispose() {
    this.disposed = true;
    this.map.off("load", this.initialize);
    this.map.off("styledata", this.ensureLayers);
    this.map.off("styleimagemissing", this.onStyleImageMissing);
    this.popup?.remove();
    if (!this.initialized) return;
    const id = deviceLayerIds;
    this.map.off("click", id.symbol, this.select);
    this.map.off("click", id.cluster, this.expand);
    this.map.off("mouseenter", id.symbol, this.pointerSymbol);
    this.map.off("mouseleave", id.symbol, this.unpointer);
    this.map.off("mouseenter", id.cluster, this.pointerCluster);
    this.map.off("mouseleave", id.cluster, this.unpointer);
    for (const layer of [id.symbol, id.halo, id.count, id.cluster]) {
      if (this.map.getLayer(layer)) this.map.removeLayer(layer);
    }
    if (this.map.getSource(id.source)) this.map.removeSource(id.source);
  }
}
