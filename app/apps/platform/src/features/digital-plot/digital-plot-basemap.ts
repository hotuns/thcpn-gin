import type { StyleSpecification } from "maplibre-gl";

/**
 * Builds the Tianditu Satellite (`img_w` + `cia_w` labels) MapLibre style with
 * `maxzoom: 18` on raster sources so MapLibre smoothly overzooms satellite imagery
 * up to zoom 21.5 when inspecting centimetre-scale subplots & ground devices.
 * Gracefully falls back to World Imagery if `VITE_TIANDITU_TOKEN` is absent.
 */
export function createPlotSatelliteStyle(options?: {
  withLabels?: boolean;
  dimmed?: boolean;
}): StyleSpecification {
  const token = import.meta.env.VITE_TIANDITU_TOKEN?.trim();
  const withLabels = options?.withLabels !== false;
  const saturation = options?.dimmed ? -0.16 : -0.06;
  const brightnessMax = options?.dimmed ? 0.86 : 0.94;

  if (token) {
    const tiles = (layer: "img" | "cia") =>
      Array.from(
        { length: 8 },
        (_, index) =>
          `https://t${index}.tianditu.gov.cn/${layer}_w/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=${layer}&STYLE=default&TILEMATRIXSET=w&FORMAT=tiles&TILECOL={x}&TILEROW={y}&TILEMATRIX={z}&tk=${encodeURIComponent(token)}`,
      );

    return {
      version: 8,
      sources: {
        "tianditu-imagery-src": {
          type: "raster",
          tiles: tiles("img"),
          tileSize: 256,
          maxzoom: 18,
          attribution: "天地图 GS(2024)0650号",
        },
        ...(withLabels
          ? {
              "tianditu-labels-src": {
                type: "raster",
                tiles: tiles("cia"),
                tileSize: 256,
                maxzoom: 18,
              },
            }
          : {}),
      },
      layers: [
        {
          id: "plot-bg",
          type: "background",
          paint: { "background-color": "#040b0e" },
        },
        {
          id: "tianditu-imagery",
          type: "raster",
          source: "tianditu-imagery-src",
          paint: {
            "raster-saturation": saturation,
            "raster-brightness-max": brightnessMax,
            "raster-contrast": 0.06,
          },
        },
        ...(withLabels
          ? [
              {
                id: "tianditu-labels",
                type: "raster" as const,
                source: "tianditu-labels-src",
                paint: { "raster-opacity": 0.82 },
              },
            ]
          : []),
      ],
    };
  }

  return {
    version: 8,
    sources: {
      "fallback-satellite-src": {
        type: "raster",
        tiles: [
          "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        ],
        tileSize: 256,
        maxzoom: 18,
        attribution: "Esri World Imagery",
      },
    },
    layers: [
      {
        id: "plot-bg",
        type: "background",
        paint: { "background-color": "#040b0e" },
      },
      {
        id: "tianditu-imagery",
        type: "raster",
        source: "fallback-satellite-src",
        paint: {
          "raster-saturation": saturation,
          "raster-brightness-max": brightnessMax,
        },
      },
    ],
  };
}
