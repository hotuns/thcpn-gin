import { useLocale } from "@thcpn/i18n";
import type { AtlasConfig } from "@thcpn/api";
import { defaultAtlasConfig } from "./atlas-model";

export type AtlasPresentation = NonNullable<AtlasConfig["presentation"]>;
export type AtlasSceneId = "deep-blue" | "plot-monitor" | "network-ops" | "visual-patrol";

export type AtlasTemplateDefinition = {
  id: AtlasSceneId;
  titleKey: string;
  descriptionKey: string;
  tagKey: string;
  defaultTitle: string;
  accent: string;
  preset: Partial<AtlasConfig>;
};

export const atlasTemplates: readonly AtlasTemplateDefinition[] = [
  {
    id: "deep-blue",
    titleKey: "templateDeepBlue",
    descriptionKey: "templateDeepBlueHint",
    tagKey: "templateDeepBlueTag",
    defaultTitle: "全域生态观测一张图",
    accent: "#34d399",
    preset: {
      presentation: "deep-blue",
      layout: "balanced",
      default_kind: "all",
      default_inspector_tab: "readings",
      trend_hours: 24,
      show_overview: true,
      show_trends: true,
      show_images: true,
      filmstrip_expanded: false,
      show_legend: true,
    },
  },
  {
    id: "plot-monitor",
    titleKey: "templatePlotMonitor",
    descriptionKey: "templatePlotMonitorHint",
    tagKey: "templatePlotMonitorTag",
    defaultTitle: "样地微气象与通量科研台",
    accent: "#2f6b4f",
    preset: {
      presentation: "plot-monitor",
      layout: "balanced",
      default_kind: "all",
      default_inspector_tab: "trends",
      trend_hours: 168,
      show_overview: true,
      show_trends: true,
      show_images: true,
      filmstrip_expanded: false,
      show_legend: false,
    },
  },
  {
    id: "network-ops",
    titleKey: "templateNetworkOps",
    descriptionKey: "templateNetworkOpsHint",
    tagKey: "templateNetworkOpsTag",
    defaultTitle: "组网拓扑与链路指挥舱",
    accent: "#e5a95c",
    preset: {
      presentation: "network-ops",
      layout: "balanced",
      default_kind: "network",
      default_inspector_tab: "readings",
      trend_hours: 24,
      show_overview: true,
      show_trends: true,
      show_images: false,
      filmstrip_expanded: false,
      show_legend: true,
      metric_defaults: {
        "device:gateway": ["rssi", "snr", "battery", "temperature"],
      },
    },
  },
  {
    id: "visual-patrol",
    titleKey: "templateVisualPatrol",
    descriptionKey: "templateVisualPatrolHint",
    tagKey: "templateVisualPatrolTag",
    defaultTitle: "物候相机与实景巡检画廊",
    accent: "#a3e635",
    preset: {
      presentation: "visual-patrol",
      layout: "balanced",
      default_kind: "all",
      default_inspector_tab: "readings",
      trend_hours: 168,
      show_overview: true,
      show_trends: true,
      show_images: true,
      filmstrip_expanded: true,
      show_legend: false,
    },
  },
];

export function resolveSceneId(presentation?: string): AtlasSceneId {
  if (presentation === "plot-monitor" || presentation === "technology") return "plot-monitor";
  if (presentation === "network-ops") return "network-ops";
  if (presentation === "visual-patrol" || presentation === "panorama") return "visual-patrol";
  return "deep-blue";
}

export function atlasTemplate(id?: string): AtlasTemplateDefinition {
  const sceneId = resolveSceneId(id);
  return atlasTemplates.find((item) => item.id === sceneId) ?? atlasTemplates[0];
}

/**
 * Applies a preset template's layout, default tab, time range, and module visibility
 * while preserving user-chosen scope (`site_ids`, `device_ids`) and custom `description`.
 */
export function applyTemplatePreset(
  sceneId: AtlasSceneId,
  previous?: Partial<AtlasConfig>,
): AtlasConfig {
  const tpl = atlasTemplate(sceneId);
  return {
    ...defaultAtlasConfig,
    description: previous?.description,
    site_ids: previous?.site_ids,
    device_ids: previous?.device_ids,
    metric_defaults: previous?.metric_defaults ?? tpl.preset.metric_defaults,
    ...tpl.preset,
    ...(previous?.metric_defaults && Object.keys(previous.metric_defaults).length > 0
      ? { metric_defaults: previous.metric_defaults }
      : tpl.preset.metric_defaults
        ? { metric_defaults: tpl.preset.metric_defaults }
        : {}),
  };
}

export function AtlasTemplatePreview({ id }: { id?: string }) {
  const tpl = atlasTemplate(id);
  const uid = `obs-prev-${tpl.id}`;

  return (
    <span className={`atlas-template-preview preview-${tpl.id} preview-observatory`} aria-hidden="true">
      <svg viewBox="0 0 320 180" fill="none" xmlns="http://www.w3.org/2000/svg" className="preview-observatory-svg">
        {tpl.id === "deep-blue" && (
          <>
            <defs>
              <radialGradient id={`${uid}-bg`} cx="50%" cy="48%" r="72%">
                <stop offset="0%" stopColor="#132c33" />
                <stop offset="60%" stopColor="#0a1620" />
                <stop offset="100%" stopColor="#050a10" />
              </radialGradient>
            </defs>
            <rect width="320" height="180" fill={`url(#${uid}-bg)`} />
            <ellipse cx="160" cy="94" rx="108" ry="46" stroke="#34d399" strokeOpacity="0.16" strokeWidth="1" />
            <ellipse cx="160" cy="94" rx="68" ry="28" stroke="#38bdf8" strokeOpacity="0.2" strokeWidth="1" />
            <path d="M124 106 Q144 68 162 88" stroke="#38bdf8" strokeWidth="1.5" />
            <path d="M198 102 Q180 70 162 88" stroke="#34d399" strokeWidth="1.5" />
            <circle cx="162" cy="88" r="8" fill="#34d399" fillOpacity="0.22" stroke="#34d399" strokeWidth="1.2" />
            <circle cx="162" cy="88" r="3" fill="#ecfdf5" />
            {/* Top floating capsule */}
            <rect x="12" y="10" width="296" height="18" rx="9" fill="#09121a" fillOpacity="0.88" stroke="#ffffff" strokeOpacity="0.15" />
            <circle cx="23" cy="19" r="3" fill="#34d399" />
            <rect x="32" y="16.5" width="56" height="5" rx="2.5" fill="#e2e8f0" fillOpacity="0.8" />
            {/* Left & Right floating glass decks */}
            <rect x="12" y="34" width="70" height="134" rx="10" fill="#09121a" fillOpacity="0.82" stroke="#ffffff" strokeOpacity="0.14" />
            <rect x="18" y="42" width="58" height="22" rx="5" fill="#34d399" fillOpacity="0.16" />
            <rect x="18" y="70" width="58" height="12" rx="4" fill="#ffffff" fillOpacity="0.08" />
            <rect x="18" y="86" width="58" height="12" rx="4" fill="#ffffff" fillOpacity="0.06" />
            <rect x="230" y="34" width="78" height="134" rx="10" fill="#09121a" fillOpacity="0.82" stroke="#ffffff" strokeOpacity="0.14" />
            <rect x="236" y="42" width="31" height="20" rx="5" fill="#34d399" fillOpacity="0.18" />
            <rect x="271" y="42" width="31" height="20" rx="5" fill="#ffffff" fillOpacity="0.08" />
            <path d="M236 122 C248 114 258 98 270 104 C282 110 290 92 302 96" stroke="#34d399" strokeWidth="1.6" />
            <rect x="112" y="150" width="96" height="16" rx="8" fill="#09121a" fillOpacity="0.85" stroke="#ffffff" strokeOpacity="0.14" />
          </>
        )}

        {tpl.id === "plot-monitor" && (
          <>
            {/* Light Ivory & Pine Scientific Bento Workbench (Single slim header + 3-col Bento) */}
            <rect width="320" height="180" fill="#f3f1e7" />
            <rect x="0" y="0" width="320" height="24" fill="#fffef9" />
            <line x1="0" y1="24" x2="320" y2="24" stroke="#d4ddd0" strokeWidth="1" />
            <circle cx="16" cy="12" r="3.5" fill="#234c38" />
            <rect x="25" y="9" width="64" height="6" rx="2" fill="#234c38" />
            <rect x="196" y="7" width="84" height="10" rx="3" fill="#edf2e8" stroke="#d4ddd0" />
            {/* Left Catalog Ledger */}
            <rect x="8" y="32" width="58" height="140" rx="4" fill="#fffef9" stroke="#d4ddd0" />
            <rect x="13" y="40" width="48" height="11" rx="2" fill="#234c38" />
            <rect x="13" y="55" width="48" height="9" rx="2" fill="#e9ede3" />
            <rect x="13" y="68" width="48" height="9" rx="2" fill="#e9ede3" />
            <rect x="13" y="81" width="48" height="9" rx="2" fill="#e9ede3" />
            {/* Center Top Map + Center Bottom Wide Multi-Curve Chart */}
            <rect x="72" y="32" width="164" height="64" rx="4" fill="#dfe7db" stroke="#c8d4c2" />
            <circle cx="146" cy="64" r="6" fill="#234c38" fillOpacity="0.25" stroke="#234c38" strokeWidth="1.3" />
            <circle cx="176" cy="58" r="4" fill="#2f6b4f" />
            <rect x="72" y="102" width="164" height="70" rx="4" fill="#fffef9" stroke="#d4ddd0" />
            <rect x="78" y="108" width="152" height="58" rx="3" fill="#0d1915" />
            <path d="M84 152 C108 128 130 144 156 122 C182 114 204 132 224 118" stroke="#34d399" strokeWidth="2" strokeLinecap="round" />
            <path d="M84 158 C110 144 134 154 160 136 C186 126 206 140 224 130" stroke="#38bdf8" strokeWidth="1.4" strokeDasharray="3 2" />
            {/* Right Observation Ledger */}
            <rect x="242" y="32" width="70" height="140" rx="4" fill="#fffef9" stroke="#d4ddd0" />
            <rect x="248" y="40" width="58" height="18" rx="3" fill="#edf2e8" stroke="#c8d5c2" />
            <rect x="248" y="62" width="58" height="18" rx="3" fill="#f5f7f2" />
            <rect x="248" y="84" width="58" height="18" rx="3" fill="#f5f7f2" />
            <rect x="248" y="138" width="27" height="26" rx="3" fill="#cbd8c5" />
            <rect x="279" y="138" width="27" height="26" rx="3" fill="#d7e0d1" />
          </>
        )}

        {tpl.id === "network-ops" && (
          <>
            {/* Tactical Charcoal & Copper Top-Map / Bottom-Command-Dock */}
            <rect width="320" height="180" fill="#121614" />
            <rect x="0" y="0" width="320" height="22" fill="#171c19" />
            <line x1="0" y1="22" x2="320" y2="22" stroke="#e5a95c" strokeOpacity="0.35" strokeWidth="1" />
            <circle cx="15" cy="11" r="3" fill="#e5a95c" />
            <rect x="24" y="8.5" width="60" height="5" rx="2" fill="#f2e6d5" fillOpacity="0.85" />
            {/* Panoramic Top Topology Stage */}
            <path d="M88 76 Q128 38 164 64" stroke="#38bdf8" strokeWidth="1.7" />
            <path d="M236 74 Q198 38 164 64" stroke="#e5a95c" strokeWidth="1.7" />
            <path d="M126 88 Q146 74 164 64" stroke="#34d399" strokeWidth="1.5" />
            <circle cx="164" cy="64" r="9" fill="#e5a95c" fillOpacity="0.22" stroke="#e5a95c" strokeWidth="1.4" />
            <circle cx="164" cy="64" r="3.2" fill="#fffbeb" />
            <circle cx="88" cy="76" r="3.5" fill="#38bdf8" />
            <circle cx="236" cy="74" r="3.5" fill="#e5a95c" />
            <circle cx="126" cy="88" r="3" fill="#34d399" />
            {/* Bottom Full-Width 3-Column Tactical Dock */}
            <rect x="0" y="102" width="320" height="78" fill="#181d1a" />
            <line x1="0" y1="102" x2="320" y2="102" stroke="#e5a95c" strokeOpacity="0.7" strokeWidth="1.5" />
            <line x1="108" y1="108" x2="108" y2="174" stroke="#ffffff" strokeOpacity="0.09" />
            <line x1="212" y1="108" x2="212" y2="174" stroke="#ffffff" strokeOpacity="0.09" />
            {/* Dock Col 1: Node signal matrix */}
            <rect x="10" y="112" width="88" height="11" rx="2" fill="#e5a95c" fillOpacity="0.18" />
            <rect x="10" y="128" width="88" height="9" rx="2" fill="#ffffff" fillOpacity="0.06" />
            <rect x="10" y="141" width="88" height="9" rx="2" fill="#ffffff" fillOpacity="0.06" />
            <rect x="10" y="154" width="88" height="9" rx="2" fill="#ffffff" fillOpacity="0.06" />
            {/* Dock Col 2: Readout tiles */}
            <rect x="116" y="112" width="42" height="26" rx="4" fill="#e5a95c" fillOpacity="0.14" stroke="#e5a95c" strokeOpacity="0.35" />
            <rect x="162" y="112" width="42" height="26" rx="4" fill="#ffffff" fillOpacity="0.05" />
            <rect x="116" y="142" width="42" height="26" rx="4" fill="#ffffff" fillOpacity="0.05" />
            <rect x="162" y="142" width="42" height="26" rx="4" fill="#ffffff" fillOpacity="0.05" />
            {/* Dock Col 3: Waveform */}
            <path d="M220 158 C236 144 248 152 264 130 C280 116 294 134 310 122" stroke="#e5a95c" strokeWidth="1.8" />
          </>
        )}

        {tpl.id === "visual-patrol" && (
          <>
            {/* Forest Slate Dual-Stage: Left Map (42%) + Right Giant Hero Phenocam Gallery (58%) */}
            <rect width="320" height="180" fill="#0b1310" />
            <rect x="0" y="0" width="320" height="22" fill="#101c17" />
            <line x1="0" y1="22" x2="320" y2="22" stroke="#a3e635" strokeOpacity="0.25" />
            <circle cx="15" cy="11" r="3" fill="#a3e635" />
            <rect x="24" y="8.5" width="60" height="5" rx="2" fill="#ecfccb" fillOpacity="0.85" />
            {/* Left 42% Map + Station Strip */}
            <rect x="8" y="28" width="124" height="112" rx="8" fill="#132620" stroke="#a3e635" strokeOpacity="0.24" />
            <circle cx="56" cy="76" r="5" fill="#a3e635" fillOpacity="0.3" stroke="#a3e635" strokeWidth="1.3" />
            <circle cx="88" cy="92" r="4" fill="#fbbf24" />
            <rect x="8" y="145" width="59" height="27" rx="6" fill="#a3e635" fillOpacity="0.16" stroke="#a3e635" strokeOpacity="0.4" />
            <rect x="73" y="145" width="59" height="27" rx="6" fill="#15251f" />
            {/* Right 58% Hero Phenocam Stage + Contact Sheet + Env Strip */}
            <rect x="138" y="28" width="174" height="92" rx="8" fill="#1a3329" stroke="#a3e635" strokeOpacity="0.38" />
            {/* Stylized mountain/canopy silhouette inside hero photo */}
            <path d="M138 102 L178 72 L212 94 L256 60 L312 98 L312 120 L138 120 Z" fill="#284e3d" />
            <circle cx="282" cy="48" r="9" fill="#fbbf24" fillOpacity="0.7" />
            {/* Contact sheet thumbs */}
            <rect x="138" y="125" width="40" height="22" rx="4" fill="#244436" stroke="#a3e635" strokeWidth="1.2" />
            <rect x="182" y="125" width="40" height="22" rx="4" fill="#1c352b" />
            <rect x="226" y="125" width="40" height="22" rx="4" fill="#1c352b" />
            <rect x="270" y="125" width="42" height="22" rx="4" fill="#1c352b" />
            {/* Env metrics bar */}
            <rect x="138" y="152" width="174" height="20" rx="5" fill="#12211b" stroke="#ffffff" strokeOpacity="0.1" />
          </>
        )}
      </svg>
    </span>
  );
}

export function AtlasTemplateChoices({
  value,
  onChange,
}: {
  value?: string;
  onChange: (id: AtlasSceneId) => void;
}) {
  const { t } = useLocale();
  const activeId = resolveSceneId(value);

  return (
    <div className="obs-template-grid" role="radiogroup" aria-label={t("atlas.chooseTemplate")}>
      {atlasTemplates.map((template) => {
        const selected = activeId === template.id;
        return (
          <button
            type="button"
            role="radio"
            key={template.id}
            aria-checked={selected}
            className={`obs-template-option${selected ? " is-selected" : ""}`}
            onClick={() => onChange(template.id)}
          >
            <AtlasTemplatePreview id={template.id} />
            <div className="obs-template-option-body">
              <div className="obs-template-option-head">
                <strong>{t(`atlas.${template.titleKey}`)}</strong>
                <span className="obs-template-tag">{t(`atlas.${template.tagKey}`)}</span>
              </div>
              <p>{t(`atlas.${template.descriptionKey}`)}</p>
            </div>
          </button>
        );
      })}
    </div>
  );
}
