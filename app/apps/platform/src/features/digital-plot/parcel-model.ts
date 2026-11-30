import area from "@turf/area";
import booleanValid from "@turf/boolean-valid";
import kinks from "@turf/kinks";
import type { Polygon } from "geojson";
import { resolvePackParcels, type DigitalPlotPack, type ResolvedParcel } from "./digital-plot-pack";

export type ParcelOverrides = Record<string, number[][]>;

export function parcelStorageKeyForPack(packId: string) {
  return `ecocloud:digital-plot:${packId}:boundaries:v2`;
}

export function computeParcelBounds(parcels: readonly ResolvedParcel[]): readonly [number, number, number, number] {
  const pts = parcels.flatMap((p) => p.coordinates);
  if (!pts.length) return [0, 0, 1, 1];
  return [
    Math.min(...pts.map((p) => p[0])),
    Math.min(...pts.map((p) => p[1])),
    Math.max(...pts.map((p) => p[0])),
    Math.max(...pts.map((p) => p[1])),
  ] as const;
}

export function validParcelRing(
  value: unknown,
  pack: DigitalPlotPack,
): value is number[][] {
  if (!Array.isArray(value) || value.length < 4 || value.length > 200) return false;
  const baseParcels = resolvePackParcels(pack);
  const fBounds = computeParcelBounds(baseParcels);
  const padLng = (pack.bounds[2] - pack.bounds[0]) * 0.25;
  const padLat = (pack.bounds[3] - pack.bounds[1]) * 0.25;
  const allowed = [
    Math.min(fBounds[0], pack.bounds[0]) - padLng,
    Math.min(fBounds[1], pack.bounds[1]) - padLat,
    Math.max(fBounds[2], pack.bounds[2]) + padLng,
    Math.max(fBounds[3], pack.bounds[3]) + padLat,
  ];
  if (
    !value.every(
      (p) =>
        Array.isArray(p) &&
        p.length === 2 &&
        p.every(Number.isFinite) &&
        p[0] >= allowed[0] &&
        p[0] <= allowed[2] &&
        p[1] >= allowed[1] &&
        p[1] <= allowed[3],
    )
  ) {
    return false;
  }
  if (value[0][0] !== value.at(-1)![0] || value[0][1] !== value.at(-1)![1]) return false;
  const polygon: Polygon = { type: "Polygon", coordinates: [value] };
  return booleanValid(polygon) && area(polygon) > 1 && kinks(polygon).features.length === 0;
}

export function parseParcelOverrides(raw: string | null, pack: DigitalPlotPack): ParcelOverrides {
  try {
    const parsed: unknown = JSON.parse(raw ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const validIds = new Set(pack.parcelsGeoJson.features.map((f) => f.properties.id));
    return Object.fromEntries(
      Object.entries(parsed).filter(([id, ring]) => validIds.has(id) && validParcelRing(ring, pack)),
    );
  } catch {
    return {};
  }
}

export function applyParcelOverrides(
  pack: DigitalPlotPack,
  overrides: ParcelOverrides,
): ResolvedParcel[] {
  return resolvePackParcels(pack).map((p) => {
    const ring = overrides[p.id];
    if (!ring) return p;
    const points = ring.slice(0, -1);
    return {
      ...p,
      coordinates: ring.map((q) => [q[0], q[1]] as [number, number]),
      center: [
        points.reduce((v, q) => v + q[0], 0) / points.length,
        points.reduce((v, q) => v + q[1], 0) / points.length,
      ] as [number, number],
      area: area({ type: "Polygon", coordinates: [ring] }) / 10000,
    };
  });
}
