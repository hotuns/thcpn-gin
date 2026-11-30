import {
  desertShrubDemoPack,
  resolvePackParcels,
  type DigitalPlotPack,
  type PlotFlightSpec,
  type PlotMetricSpec,
  type ResolvedParcel,
} from "./digital-plot-pack";

export type Plot = ResolvedParcel;
export type PlotMetric = string;
export type Flight = PlotFlightSpec;

export const defaultPack = desertShrubDemoPack;
export const plots = resolvePackParcels(defaultPack);
export const imageBounds = defaultPack.bounds;
export const orthophoto = defaultPack.baseImagery.previewUrl;
export const flights = defaultPack.flights;

export function flightAt(pack: DigitalPlotPack, frame: number): PlotFlightSpec | undefined {
  return [...pack.flights].reverse().find((flight) => flight.frame <= frame) ?? pack.flights[0];
}

export function frameDate(pack: DigitalPlotPack, frame: number) {
  return new Date(Date.parse(pack.timeline.startIso) + frame * 3600000);
}

export function dateFrame(pack: DigitalPlotPack, value: string) {
  const parsed = Date.parse(`${value}:00+08:00`);
  if (!Number.isFinite(parsed)) return undefined;
  const start = Date.parse(pack.timeline.startIso);
  return Math.max(
    0,
    Math.min(pack.timeline.lastFrame, Math.round((parsed - start) / 3600000)),
  );
}

export function inputDate(pack: DigitalPlotPack, frame: number) {
  return new Date(frameDate(pack, frame).getTime() + 8 * 3600000)
    .toISOString()
    .slice(0, 16);
}

export function advanceFrame(pack: DigitalPlotPack, frame: number) {
  return Math.min(pack.timeline.lastFrame, frame + 1);
}

export function containsPoint(plot: ResolvedParcel, lng: number, lat: number) {
  let inside = false;
  for (let i = 0, j = plot.coordinates.length - 1; i < plot.coordinates.length; j = i++) {
    const [x, y] = plot.coordinates[i];
    const [px, py] = plot.coordinates[j];
    if (y > lat !== py > lat && lng < ((px - x) * (lat - y)) / (py - y) + x) {
      inside = !inside;
    }
  }
  return inside;
}

export function packReading(
  pack: DigitalPlotPack,
  parcel: Pick<ResolvedParcel, "id" | "index">,
  frame: number,
  metricId: string,
): number {
  const realSeries = pack.series?.[`${parcel.id}:${metricId}`];
  if (realSeries && realSeries[frame] !== undefined) {
    return realSeries[frame];
  }
  return pack.readValue(parcel.index, frame, metricId);
}

export function packMeanReading(
  pack: DigitalPlotPack,
  parcels: readonly ResolvedParcel[],
  frame: number,
  metricId: string,
): number {
  if (!parcels.length) return 0;
  const spec = pack.metrics.find((m) => m.id === metricId);
  const sum = parcels.reduce((acc, p) => acc + packReading(pack, p, frame, metricId), 0);
  return Number((sum / parcels.length).toFixed(spec?.digits ?? 1));
}

export function metricRGB(value: number, spec: Pick<PlotMetricSpec, "min" | "max">) {
  const span = Math.max(1e-6, spec.max - spec.min);
  const n = Math.max(0, Math.min(1, (value - spec.min) / span));
  const stops = [
    [14, 116, 214],
    [34, 197, 210],
    [52, 211, 153],
    [250, 204, 21],
    [249, 115, 22],
  ];
  const index = Math.min(stops.length - 2, Math.floor(n * (stops.length - 1)));
  const f = n * (stops.length - 1) - index;
  return stops[index].map((v, i) => Math.round(v + (stops[index + 1][i] - v) * f));
}

export function metricColor(value: number, spec: Pick<PlotMetricSpec, "min" | "max">) {
  return `rgb(${metricRGB(value, spec).join(",")})`;
}
