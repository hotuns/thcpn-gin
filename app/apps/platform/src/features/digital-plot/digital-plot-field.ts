import { containsPoint, metricRGB, packReading } from "./digital-plot-model";
import { computeParcelBounds } from "./parcel-model";
import type { DigitalPlotPack, ResolvedParcel } from "./digital-plot-pack";

export function interpolatedFieldValue(
  pack: DigitalPlotPack,
  parcels: readonly ResolvedParcel[],
  lng: number,
  lat: number,
  frame: number,
  metricId: string,
) {
  if (!pack.stations.length) {
    return parcels[0] ? packReading(pack, parcels[0], frame, metricId) : 0;
  }
  const cosLat = Math.cos((lat * Math.PI) / 180);
  let weighted = 0;
  let weights = 0;
  for (const station of pack.stations) {
    const hostParcel = parcels.find((p) => p.id === station.parcelId) ?? parcels[0];
    if (!hostParcel) continue;
    const dx = (lng - station.coordinate[0]) * cosLat;
    const dy = lat - station.coordinate[1];
    const distSq = dx * dx + dy * dy;
    const value = packReading(pack, hostParcel, frame, metricId);
    if (distSq < 1e-14) return value;
    const weight = 1 / distSq;
    weighted += weight * value;
    weights += weight;
  }
  return weights > 0 ? weighted / weights : 0;
}

/**
 * Generates an RGBA DataTexture buffer registered to `computeParcelBounds(parcels)`
 * for either continuous IDW interpolation or discrete subplot classification.
 */
export function buildFieldPixels(
  pack: DigitalPlotPack,
  parcels: readonly ResolvedParcel[],
  frame: number,
  metricId: string,
  continuous: boolean,
  width = 240,
  height = 168,
) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  const spec = pack.metrics.find((m) => m.id === metricId) ?? pack.metrics[0];
  if (!spec || !parcels.length) return pixels;

  const fBounds = computeParcelBounds(parcels);
  const spanLng = Math.max(1e-8, fBounds[2] - fBounds[0]);
  const spanLat = Math.max(1e-8, fBounds[3] - fBounds[1]);

  for (let y = 0; y < height; y++) {
    const lat = fBounds[3] - ((y + 0.5) / height) * spanLat;
    for (let x = 0; x < width; x++) {
      const lng = fBounds[0] + ((x + 0.5) / width) * spanLng;
      const plot = parcels.find((p) => containsPoint(p, lng, lat));
      if (!plot) continue;
      const value = continuous
        ? interpolatedFieldValue(pack, parcels, lng, lat, frame, metricId)
        : packReading(pack, plot, frame, metricId);
      const offset = (y * width + x) * 4;
      const [r, g, b] = metricRGB(value, spec);
      pixels[offset] = r;
      pixels[offset + 1] = g;
      pixels[offset + 2] = b;
      pixels[offset + 3] = 255;
    }
  }
  return pixels;
}
