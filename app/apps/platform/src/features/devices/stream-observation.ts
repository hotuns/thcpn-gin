import type { DataStream } from "@thcpn/api";

type Reading = Pick<DataStream, "name" | "observation" | "code" | "unit">;

// The display label can be more specific without changing names, source keys or query IDs.
export function readingLabel(stream: Reading, useStandard = false) {
  const o = stream.observation;
  const name = useStandard && o?.standard_name || stream.name;
  if (!o) return name;
  const compact = name.replace(/\s/g, "").toLowerCase().replaceAll("厘米", "cm");
  const extra = [
    o.position && !name.includes(o.position) && o.position,
    o.depth_cm != null && !compact.includes(o.depth_cm + "cm") && "深 " + o.depth_cm + " cm",
    o.height_cm != null && !compact.includes(o.height_cm + "cm") && "高 " + o.height_cm + " cm",
  ];
  return [name, ...extra].filter(Boolean).join(" · ");
}

export function comparisonKey(stream: Reading) {
  const o = stream.observation;
  // A reference unit is not a conversion. Never combine different source units.
  const metric = o?.standard_code ? ["standard", o.standard_code] : ["local", stream.code, stream.name];
  return JSON.stringify([...metric, stream.unit ?? "", o?.position ?? "", o?.depth_cm ?? null, o?.height_cm ?? null]);
}
