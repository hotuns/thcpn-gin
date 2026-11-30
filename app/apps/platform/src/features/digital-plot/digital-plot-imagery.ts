// SPDX-License-Identifier: GPL-3.0-or-later
// Georeferenced XYZ tile mosaic loader for DigitalPlotPack imagery sources.
import {
  desertShrubDemoPack,
  gridBounds,
  tileLatitude,
  tileLongitude,
  type PlotImageryGrid,
} from "./digital-plot-pack";

export { tileLatitude, tileLongitude };

export const defaultImagery = {
  id: desertShrubDemoPack.id,
  catalog: desertShrubDemoPack.sourceUrl ?? "",
  tiles: desertShrubDemoPack.baseImagery.grid!.tiles,
  preview: desertShrubDemoPack.baseImagery.previewUrl,
  grid: desertShrubDemoPack.baseImagery.grid!,
  minzoom: desertShrubDemoPack.baseImagery.grid!.minzoom,
  maxzoom: desertShrubDemoPack.baseImagery.grid!.maxzoom,
  attribution: desertShrubDemoPack.sourceCreditZh,
};

/** Legacy alias preserved for any external imports */
export const hongliulin = defaultImagery;
export const hongliulinBounds = gridBounds(defaultImagery.grid);

export function formatTileUrl(template: string, x: number, y: number, z: number) {
  return template
    .replace("{z}", String(z))
    .replace("{x}", String(x))
    .replace("{y}", String(y));
}

/** Loads and stitches an XYZ tile grid into a single georeferenced canvas texture. */
export async function loadTileGridMosaic(grid: PlotImageryGrid, signal: AbortSignal) {
  const canvas = document.createElement("canvas");
  canvas.width = grid.columns * grid.tileSize;
  canvas.height = grid.rows * grid.tileSize;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Imagery canvas unavailable");
  context.fillStyle = "#061116";
  context.fillRect(0, 0, canvas.width, canvas.height);
  await Promise.all(
    Array.from({ length: grid.columns * grid.rows }, async (_, index) => {
      const column = index % grid.columns;
      const row = Math.floor(index / grid.columns);
      const response = await fetch(formatTileUrl(grid.tiles, grid.x + column, grid.y + row, grid.z), {
        signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
      });
      if (!response.ok) throw new Error(`Imagery tile HTTP ${response.status}`);
      const bitmap = await createImageBitmap(await response.blob());
      try {
        signal.throwIfAborted();
        context.drawImage(
          bitmap,
          column * grid.tileSize,
          row * grid.tileSize,
          grid.tileSize,
          grid.tileSize,
        );
      } finally {
        bitmap.close();
      }
    }),
  );
  return canvas;
}
