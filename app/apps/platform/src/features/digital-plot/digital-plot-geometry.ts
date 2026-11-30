// SPDX-License-Identifier: GPL-3.0-or-later
// Pack-driven geographic-to-Three.js local tangent projector and parcel mesh builder.
import * as THREE from "three";
import { computeParcelBounds } from "./parcel-model";
import { resolvePackParcels, type DigitalPlotPack, type ResolvedParcel } from "./digital-plot-pack";

export const parcelTop = 6.2;
export const parcelBottom = 0.25;

export type PackProjector = {
  project: (coord: readonly number[], z?: number) => THREE.Vector3;
  shapeForRing: (ring: readonly (readonly number[])[]) => THREE.Shape;
  parcelGeometry: (
    plot: ResolvedParcel,
    imageBounds: readonly number[],
    fieldBounds: readonly number[],
  ) => {
    top: THREE.BufferGeometry;
    heat: THREE.BufferGeometry;
    side: THREE.BufferGeometry;
  };
};

export function createPackProjector(bounds: readonly [number, number, number, number]): PackProjector {
  const originLng = (bounds[0] + bounds[2]) / 2;
  const originLat = (bounds[1] + bounds[3]) / 2;
  const cosLat = Math.cos((originLat * Math.PI) / 180);
  const spanLng = Math.max(1e-7, (bounds[2] - bounds[0]) * cosLat);
  const projectionScale = 500 / spanLng;

  const project = ([lng, lat]: readonly number[], z = parcelTop) =>
    new THREE.Vector3((lng - originLng) * cosLat * projectionScale, (lat - originLat) * projectionScale, z);

  const shapeForRing = (ring: readonly (readonly number[])[]) => {
    const shape = new THREE.Shape();
    ring.forEach((point, index) => {
      const projected = project(point);
      if (index === 0) shape.moveTo(projected.x, projected.y);
      else shape.lineTo(projected.x, projected.y);
    });
    shape.closePath();
    return shape;
  };

  const applyUV = (geometry: THREE.BufferGeometry, uvBounds: readonly number[]) => {
    const min = project([uvBounds[0], uvBounds[1]]);
    const max = project([uvBounds[2], uvBounds[3]]);
    const dx = Math.max(1e-5, max.x - min.x);
    const dy = Math.max(1e-5, max.y - min.y);
    const positions = geometry.getAttribute("position");
    const uv = new Float32Array(positions.count * 2);
    for (let index = 0; index < positions.count; index++) {
      uv[index * 2] = (positions.getX(index) - min.x) / dx;
      uv[index * 2 + 1] = (positions.getY(index) - min.y) / dy;
    }
    geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    return geometry;
  };

  const parcelGeometry = (
    plot: ResolvedParcel,
    imageBounds: readonly number[],
    fieldBounds: readonly number[],
  ) => {
    const top = applyUV(new THREE.ShapeGeometry(shapeForRing(plot.coordinates)), imageBounds);
    const heat = applyUV(top.clone(), fieldBounds);
    const positions: number[] = [];
    const indices: number[] = [];
    for (let index = 0; index < plot.coordinates.length - 1; index++) {
      const a = plot.coordinates[index];
      const b = plot.coordinates[index + 1];
      const offset = positions.length / 3;
      [
        project(a, parcelTop),
        project(b, parcelTop),
        project(b, parcelBottom),
        project(a, parcelBottom),
      ].forEach((pt) => positions.push(pt.x, pt.y, pt.z));
      indices.push(offset, offset + 1, offset + 2, offset, offset + 2, offset + 3);
    }
    const side = new THREE.BufferGeometry();
    side.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    side.setIndex(indices);
    side.computeVertexNormals();
    return { top, heat, side };
  };

  return { project, shapeForRing, parcelGeometry };
}

/**
 * Extracts a closed outer contour ring when parcels form a contiguous mosaic;
 * gracefully falls back to the pack's base unedited parcels or bounding hull
 * when user vertex edits separate shared seams (never crashes WebGL).
 */
export function safeOuterContour(
  parcels: readonly ResolvedParcel[],
  pack: DigitalPlotPack,
): number[][] {
  const tryWalk = (source: readonly ResolvedParcel[]): number[][] | null => {
    const key = (pt: readonly number[]) => pt.map((v) => v.toFixed(9)).join(":");
    const edges = new Map<string, { a: number[]; b: number[]; count: number }>();
    for (const plot of source) {
      for (let i = 0; i < plot.coordinates.length - 1; i++) {
        const a = plot.coordinates[i];
        const b = plot.coordinates[i + 1];
        const id = [key(a), key(b)].sort().join("|");
        const found = edges.get(id);
        if (found) found.count++;
        else edges.set(id, { a, b, count: 1 });
      }
    }
    const boundary = [...edges.values()].filter((edge) => edge.count === 1);
    if (!boundary.length) return null;
    const ring = [boundary[0].a, boundary[0].b];
    boundary.splice(0, 1);
    while (boundary.length && key(ring.at(-1)!) !== key(ring[0])) {
      const idx = boundary.findIndex(
        (edge) => key(edge.a) === key(ring.at(-1)!) || key(edge.b) === key(ring.at(-1)!),
      );
      if (idx < 0) return null;
      const edge = boundary.splice(idx, 1)[0];
      ring.push(key(edge.a) === key(ring.at(-1)!) ? edge.b : edge.a);
    }
    if (boundary.length || key(ring.at(-1)!) !== key(ring[0])) return null;
    return ring;
  };

  const walked = tryWalk(parcels) ?? tryWalk(resolvePackParcels(pack));
  if (walked) return walked;

  const b = computeParcelBounds(parcels);
  return [
    [b[0], b[1]],
    [b[2], b[1]],
    [b[2], b[3]],
    [b[0], b[3]],
    [b[0], b[1]],
  ];
}
