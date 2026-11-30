/**
 * Local, network-independent cartographic symbol system for IES Watch:
 * - Scheme A: Crystalline Ring Pin (微晶圆环针) — obsidian glass disc, category luminous bezel,
 *   precision instrument glyph, upper-right status jewel, and slender ground anchor needle.
 * - 4-Tier Concentric Glass Cluster Badges — density-graded translucent aura rings with
 *   synchronous @2x Canvas rendering (immune to blank-circle race conditions).
 */
export const deviceKinds = [
  "standard",
  "gateway",
  "node",
  "carbon",
  "camera",
  "sensor",
  "unknown",
] as const;

/** Primary 5 topology categories showcased in legends and filters */
export const primaryDeviceKinds = [
  "standard",
  "gateway",
  "node",
  "carbon",
  "camera",
] as const;

export type DeviceKind = (typeof deviceKinds)[number];
export type SymbolState = "active" | "inactive" | "alert" | "unknown";

export const deviceKindLabels: Record<DeviceKind, string> = {
  standard: "综合标准站",
  gateway: "组网网关站",
  node: "组网感知节点",
  carbon: "碳汇通量站",
  camera: "生态视觉监控",
  sensor: "独立传感器",
  unknown: "其他设备",
};

export const deviceKindPalettes: Record<
  DeviceKind,
  { accent: string; glow: string; tint: string }
> = {
  standard: { accent: "#38bdf8", glow: "#0284c7", tint: "#e0f2fe" },
  gateway: { accent: "#34d399", glow: "#059669", tint: "#d1fae5" },
  node: { accent: "#2dd4bf", glow: "#0d9488", tint: "#ccfbf1" },
  carbon: { accent: "#fbbf24", glow: "#d97706", tint: "#fef3c7" },
  camera: { accent: "#a78bfa", glow: "#7c3aed", tint: "#ede9fe" },
  sensor: { accent: "#22d3ee", glow: "#0891b2", tint: "#cffafe" },
  unknown: { accent: "#94a3b8", glow: "#475569", tint: "#f1f5f9" },
};

export const symbolStates: Record<SymbolState, { label: string; color: string }> = {
  active: { label: "已启用", color: "#34d399" },
  alert: { label: "异常/预警", color: "#fb7185" },
  unknown: { label: "待上报/未知", color: "#f59e0b" },
  inactive: { label: "已停用", color: "#64748b" },
};

export function deviceKind(type: string): DeviceKind {
  if (["standard", "standard_station", "station", "standalone"].includes(type)) return "standard";
  if (["gateway", "lorawan_v2", "lorawanv2", "network"].includes(type)) return "gateway";
  if (["node", "gateway_node"].includes(type)) return "node";
  if (["camera", "video"].includes(type)) return "camera";
  if (["carbon", "carbon_station", "carbon_sink"].includes(type)) return "carbon";
  if (type === "sensor") return "sensor";
  return "unknown";
}

export function symbolState(status: string): SymbolState {
  if (["active", "enabled", "online"].includes(status)) return "active";
  if (["inactive", "disabled", "offline"].includes(status)) return "inactive";
  if (["error", "alert", "fault"].includes(status)) return "alert";
  return "unknown";
}

/**
 * Precision 24×24 SVG inner paths shared by both WebGL map pins and UI directory badges.
 */
export function topologyGlyphSvgInner(kind: DeviceKind, accentFill = "currentColor"): string {
  switch (kind) {
    case "standard":
      // Meteorological tripod mast + cross-arm wind cups + pyranometer apex
      return `<path d="M12 5.4v12.2M12 11.6 7.4 19.6M12 11.6l4.6 8M5.8 19.6h12.4M6.8 8.2h10.4"/><circle cx="6.1" cy="8.2" r="1.35"/><circle cx="17.9" cy="8.2" r="1.35"/><rect x="9.9" y="11" width="4.2" height="2.9" rx=".8" fill="${accentFill}" fill-opacity=".28"/><circle cx="12" cy="4.1" r="1.25" fill="${accentFill}" stroke="none"/>`;
    case "gateway":
      // Central LoRaWAN hub spire + symmetrical dual RF wave arcs
      return `<path d="M12 10.6v8.8M8.4 19.4h7.2M9.8 15.8h4.4"/><path d="M8.7 6.4a4.6 4.6 0 0 0 0 5.4M15.3 6.4a4.6 4.6 0 0 1 0 5.4"/><path d="M6.1 4.1a8 8 0 0 0 0 10M17.9 4.1a8 8 0 0 1 0 10" stroke-opacity=".78"/><circle cx="12" cy="9.1" r="1.95" fill="${accentFill}"/>`;
    case "node":
      // Compact wireless telemetry node capsule + whip antenna + ground sensor pin
      return `<path d="M12 4.6v3.2M15 4.8a3.2 3.2 0 0 1 1.8 2.2M12 16.2v3.6M9.8 19.8h4.4"/><rect x="7.6" y="7.8" width="8.8" height="8.4" rx="2.5" fill="${accentFill}" fill-opacity=".2"/><path d="M9.9 12h4.2"/><circle cx="12" cy="3.9" r="1.15" fill="${accentFill}" stroke="none"/>`;
    case "carbon":
      // Botanical leaf contour + upward eddy-covariance flux vein
      return `<path d="M6.6 17.4C6.3 10.3 11.2 5.3 18.4 5.1c.2 7.2-4.6 12.6-11.8 12.3Z" fill="${accentFill}" fill-opacity=".2"/><path d="M6.6 17.4 4.9 19.3M7.3 16.7l7.1-7.1M11.3 12.7V9.6M11.3 12.7h3.1"/>`;
    case "camera":
      // Weatherproof field phenology/monitoring camera with sun-hood & aperture lens
      return `<path d="M4.6 9.4h10.8a2.1 2.1 0 0 1 2.1 2.1v3.9a2.1 2.1 0 0 1-2.1 2.1H6.6a2 2 0 0 1-2-2V9.4Z" fill="${accentFill}" fill-opacity=".18"/><path d="M3.8 9.2h14.6M17.5 11.4l2.7-1.4v6.9l-2.7-1.4M8.6 17.5l-1.7 2.4M5.2 19.9h4.2"/><circle cx="10.8" cy="13.5" r="2.15"/>`;
    case "sensor":
      return `<rect x="8.4" y="4.8" width="7.2" height="12.2" rx="3.4" fill="${accentFill}" fill-opacity=".18"/><path d="M12 8.2v5.4M12 17v2.8"/><circle cx="12" cy="14.2" r="1.2" fill="${accentFill}" stroke="none"/>`;
    case "unknown":
      return `<path d="m12 4.6 6.8 3.9v7.8L12 20.2l-6.8-3.9V8.5Z" fill="${accentFill}" fill-opacity=".16"/><path d="m5.2 8.5 6.8 3.9 6.8-3.9M12 12.4v7.8"/>`;
  }
}

export function deviceSymbolId(type: string, status: string, selected = false) {
  return `eco-${deviceKind(type)}-${symbolState(status)}-${selected ? "selected" : "normal"}`;
}

/**
 * Scheme A: Crystalline Ring Pin (微晶圆环针)
 * ViewBox 64×76, bottom tip anchored at (32, 71).
 */
export function deviceSymbolSvg(kind: DeviceKind, state: SymbolState, selected = false) {
  const palette = deviceKindPalettes[kind];
  const isInactive = state === "inactive";
  const isAlert = state === "alert";

  const ringAccent = isAlert ? "#fb7185" : isInactive ? "#64748b" : palette.accent;
  const ringGlow = isAlert ? "#e11d48" : isInactive ? "#334155" : palette.glow;
  const glyphTint = isInactive ? "#cbd5e1" : palette.tint;
  const glyphAccent = isInactive ? "#94a3b8" : palette.accent;
  const statusColor = symbolStates[state].color;
  const rootOpacity = isInactive && !selected ? ' opacity="0.72"' : "";
  const isCompactNode = kind === "node";
  const uid = `${kind}-${state}-${selected ? "s" : "n"}`;

  const selectedDecor = selected
    ? `<ellipse cx="32" cy="71" rx="8.8" ry="3.2" fill="${palette.accent}" fill-opacity=".22" stroke="${palette.accent}" stroke-width="1.4" stroke-opacity=".88"/>` +
      `<circle cx="32" cy="28" r="25.5" fill="${palette.accent}" fill-opacity=".14" stroke="${palette.accent}" stroke-width="1.7" stroke-opacity=".82"/>`
    : "";

  const statusBadge =
    state === "alert"
      ? `<circle cx="48" cy="12.5" r="6.3" fill="${statusColor}" stroke="#050e17" stroke-width="2"/><path d="M48 9.4v3.4m0 2.4v.1" stroke="#fff" stroke-width="1.9" stroke-linecap="round"/>`
      : state === "inactive"
        ? `<circle cx="48" cy="12.5" r="5.2" fill="${statusColor}" stroke="#050e17" stroke-width="2"/><path d="M45.8 12.5h4.4" stroke="#e2e8f0" stroke-width="1.6" stroke-linecap="round"/>`
        : state === "unknown"
          ? `<circle cx="48" cy="12.5" r="5.2" fill="${statusColor}" stroke="#050e17" stroke-width="2"/><circle cx="48" cy="12.5" r="1.6" fill="#050e17"/>`
          : `<circle cx="48" cy="12.5" r="4.6" fill="${statusColor}" stroke="#050e17" stroke-width="2"/><circle cx="46.7" cy="11.2" r="1.1" fill="#ecfdf5" fill-opacity=".9"/>`;

  const glyphTransform = isCompactNode
    ? "translate(20.6 16.6) scale(0.95)"
    : "translate(19.4 15.4) scale(1.05)";

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="76" viewBox="0 0 64 76">` +
    `<defs>` +
    `<linearGradient id="bg-${uid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#102636" stop-opacity=".96"/><stop offset="100%" stop-color="#061018" stop-opacity=".98"/></linearGradient>` +
    `<linearGradient id="rim-${uid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${ringAccent}"/><stop offset="100%" stop-color="${ringGlow}" stop-opacity=".68"/></linearGradient>` +
    `<radialGradient id="wash-${uid}" cx="50%" cy="24%" r="68%"><stop offset="0%" stop-color="${glyphAccent}" stop-opacity=".28"/><stop offset="100%" stop-color="${glyphAccent}" stop-opacity="0"/></radialGradient>` +
    `<linearGradient id="pin-${uid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${ringAccent}"/><stop offset="100%" stop-color="#e2e8f0" stop-opacity=".88"/></linearGradient>` +
    `</defs>` +
    `<g${rootOpacity}>` +
    `<ellipse cx="32" cy="71.2" rx="5.6" ry="2.1" fill="#020810" fill-opacity=".46"/>` +
    selectedDecor +
    `<circle cx="32" cy="29" r="22.8" fill="#020810" fill-opacity=".42"/>` +
    `<path d="M29.5 47.8 L32 69.8 L34.5 47.8 Z" fill="url(#pin-${uid})"/>` +
    `<circle cx="32" cy="71" r="2.6" fill="${ringAccent}" stroke="#050e17" stroke-width="1.3"/>` +
    `<circle cx="32" cy="28" r="20.4" fill="url(#bg-${uid})" stroke="url(#rim-${uid})" stroke-width="${selected ? 2.5 : 1.85}"/>` +
    `<circle cx="32" cy="28" r="19.5" fill="url(#wash-${uid})"/>` +
    `<circle cx="32" cy="28" r="16.2" fill="none" stroke="${ringAccent}" stroke-opacity=".26" stroke-width="1"/>` +
    `<path d="M16.8 18.8 A17.8 17.8 0 0 1 47.2 18.8" fill="none" stroke="${glyphTint}" stroke-opacity=".62" stroke-width="1.25" stroke-linecap="round"/>` +
    `<g transform="${glyphTransform}" fill="none" stroke="#f8fafc" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">${topologyGlyphSvgInner(kind, glyphAccent)}</g>` +
    statusBadge +
    `</g></svg>`
  );
}

export async function rasterizeDeviceSymbol(svg: string): Promise<ImageData> {
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 152;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Device symbol canvas unavailable");
  ctx.drawImage(image, 0, 0, 128, 152);
  return ctx.getImageData(0, 0, 128, 152);
}

export type ClusterTierStyle = {
  accent: string;
  secondary: string;
  coreRadius: number;
  haloRadius: number;
  fontSize: number;
  crownTicks: boolean;
};

export function parseAbbreviatedCount(label: string): number {
  const clean = label.trim().toLowerCase();
  if (clean.endsWith("k")) return Math.round(parseFloat(clean) * 1000) || 100;
  if (clean.endsWith("m")) return Math.round(parseFloat(clean) * 1000000) || 1000;
  return parseInt(clean.replace(/,/g, ""), 10) || 2;
}

export function clusterTierStyle(count: number): ClusterTierStyle {
  if (count >= 100) {
    return {
      accent: "#fbbf24",
      secondary: "#fb7185",
      coreRadius: 21,
      haloRadius: 29,
      fontSize: 14.5,
      crownTicks: true,
    };
  }
  if (count >= 50) {
    return {
      accent: "#f59e0b",
      secondary: "#34d399",
      coreRadius: 19,
      haloRadius: 26,
      fontSize: 14,
      crownTicks: false,
    };
  }
  if (count >= 10) {
    return {
      accent: "#34d399",
      secondary: "#2dd4bf",
      coreRadius: 16.5,
      haloRadius: 23,
      fontSize: 13.5,
      crownTicks: false,
    };
  }
  return {
    accent: "#38bdf8",
    secondary: "#22d3ee",
    coreRadius: 14.5,
    haloRadius: 20,
    fontSize: 13,
    crownTicks: false,
  };
}

/**
 * Synchronously renders a 4-tier concentric glass cluster badge at @2x Retina (128×128 px -> 64×64 logical px).
 * Eliminates async `styleimagemissing` race conditions and blank cluster circles.
 */
export function renderClusterBadgeImageData(label: string, numericCount?: number): ImageData {
  const count = numericCount ?? parseAbbreviatedCount(label);
  const tier = clusterTierStyle(count);
  const size = 128; // @2x for 64×64 logical box
  const c = size / 2;
  const s = 2; // pixelRatio scale

  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Cluster badge canvas unavailable");

  const haloR = tier.haloRadius * s;
  const coreR = tier.coreRadius * s;

  // 1. Soft atmospheric radial aura
  const aura = ctx.createRadialGradient(c, c, coreR * 0.65, c, c, haloR + 4);
  aura.addColorStop(0, hexWithAlpha(tier.accent, 0.34));
  aura.addColorStop(0.72, hexWithAlpha(tier.accent, 0.14));
  aura.addColorStop(1, hexWithAlpha(tier.accent, 0));
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(c, c, haloR + 4, 0, Math.PI * 2);
  ctx.fill();

  // 2. Thin concentric outer halo ring
  ctx.strokeStyle = hexWithAlpha(tier.accent, 0.46);
  ctx.lineWidth = 1.15 * s;
  ctx.beginPath();
  ctx.arc(c, c, haloR - 1.5, 0, Math.PI * 2);
  ctx.stroke();

  // Optional 4 cardinal ticks for 100+ mega-clusters
  if (tier.crownTicks) {
    ctx.strokeStyle = hexWithAlpha(tier.accent, 0.8);
    ctx.lineWidth = 1.4 * s;
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      ctx.beginPath();
      ctx.moveTo(c + Math.cos(a) * (coreR + 3), c + Math.sin(a) * (coreR + 3));
      ctx.lineTo(c + Math.cos(a) * (haloR - 1.5), c + Math.sin(a) * (haloR - 1.5));
      ctx.stroke();
    }
  }

  // 3. Obsidian glass inner disc
  const coreGrad = ctx.createLinearGradient(c, c - coreR, c, c + coreR);
  coreGrad.addColorStop(0, "rgba(14, 34, 49, 0.92)");
  coreGrad.addColorStop(1, "rgba(6, 15, 23, 0.95)");
  ctx.fillStyle = coreGrad;
  ctx.beginPath();
  ctx.arc(c, c, coreR, 0, Math.PI * 2);
  ctx.fill();

  // 4. Luminous gradient bezel stroke
  const rimGrad = ctx.createLinearGradient(c - coreR, c - coreR, c + coreR, c + coreR);
  rimGrad.addColorStop(0, tier.accent);
  rimGrad.addColorStop(1, tier.secondary);
  ctx.strokeStyle = rimGrad;
  ctx.lineWidth = 1.85 * s;
  ctx.beginPath();
  ctx.arc(c, c, coreR, 0, Math.PI * 2);
  ctx.stroke();

  // 5. Top specular glass arc
  ctx.strokeStyle = "rgba(255, 255, 255, 0.42)";
  ctx.lineWidth = 1.0 * s;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(c, c, coreR - 2.6, -Math.PI * 0.78, -Math.PI * 0.22);
  ctx.stroke();

  // 6. Crisp centered count numeral
  ctx.fillStyle = "#f8fafc";
  ctx.font = `700 ${Math.round(tier.fontSize * s)}px ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label.slice(0, 6), c, c + 0.8);

  return ctx.getImageData(0, 0, size, size);
}

/** SVG preview of a cluster tier for legend dialogs */
export function clusterTierSvg(count: number, label = String(count)): string {
  const tier = clusterTierStyle(count);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">` +
    `<circle cx="32" cy="32" r="${tier.haloRadius}" fill="${tier.accent}" fill-opacity=".14" stroke="${tier.accent}" stroke-opacity=".46" stroke-width="1.15"/>` +
    `<circle cx="32" cy="32" r="${tier.coreRadius}" fill="#0a1924" fill-opacity=".94" stroke="${tier.accent}" stroke-width="1.85"/>` +
    `<text x="32" y="32.8" text-anchor="middle" dominant-baseline="central" fill="#f8fafc" font-family="system-ui, sans-serif" font-size="${tier.fontSize}" font-weight="700">${label}</text>` +
    `</svg>`
  );
}

function hexWithAlpha(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16) || 56;
  const g = parseInt(clean.slice(2, 4), 16) || 189;
  const b = parseInt(clean.slice(4, 6), 16) || 248;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
