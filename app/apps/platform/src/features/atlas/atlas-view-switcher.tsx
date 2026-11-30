import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Compass,
  Copy,
  ExternalLink,
  Layers3,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { AtlasView } from "@thcpn/api";
import { useLocale } from "@thcpn/i18n";
import {
  atlasTemplate,
  atlasTemplates,
  AtlasTemplatePreview,
  type AtlasSceneId,
} from "./atlas-templates";

export type AtlasViewSwitcherProps = {
  title: string;
  subtitle: string;
  activeViewId?: string;
  isDraftNew?: boolean;
  editing?: boolean;
  sceneId: AtlasSceneId;
  views: AtlasView[];
  canManage: boolean;
  showDigitalPlot?: boolean;
  onSelectView: (id: string) => void;
  onStartFromTemplate: (sceneId: AtlasSceneId) => void;
  onDuplicateView: (view: AtlasView) => void;
  onDeleteView: (view: AtlasView) => void;
  onOpenDigitalPlot?: () => void;
  revealed?: boolean;
};

export function AtlasViewSwitcher({
  title,
  subtitle,
  activeViewId,
  isDraftNew = false,
  editing = false,
  sceneId,
  views,
  canManage,
  showDigitalPlot = false,
  onSelectView,
  onStartFromTemplate,
  onDuplicateView,
  onDeleteView,
  onOpenDigitalPlot,
  revealed = true,
}: AtlasViewSwitcherProps) {
  const { t } = useLocale();
  const a = (key: string) => t(`atlas.${key}`);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"views" | "templates">("views");
  const [search, setSearch] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const currentTpl = atlasTemplate(sceneId);
  const filteredViews = views.filter((item) =>
    `${item.name} ${item.config.description ?? ""}`
      .toLocaleLowerCase()
      .includes(search.trim().toLocaleLowerCase()),
  );

  return (
    <div className="obs-switcher-anchor" ref={containerRef}>
      <button
        type="button"
        className={`obs-switcher-trigger${open ? " is-open" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={a("switchView")}
        onClick={() => {
          setOpen((prev) => {
            const next = !prev;
            if (next && !views.length && canManage) setTab("templates");
            else if (next) setTab("views");
            return next;
          });
        }}
      >
        <div className={`eco-heading t-stagger${revealed ? " is-shown" : ""}`}>
          <div className="obs-title-row t-stagger-line t-stagger-line--1">
            <h1>{title}</h1>
            <span className="obs-scene-chip" style={{ "--scene-accent": currentTpl.accent } as React.CSSProperties}>
              {a(currentTpl.tagKey)}
            </span>
            {(editing || isDraftNew) && (
              <span className="obs-editing-pill">
                <Sparkles size={11} aria-hidden="true" />
                {a(isDraftNew ? "unsavedPreset" : "editingBadge")}
              </span>
            )}
            <ChevronDown size={15} className="obs-switcher-chevron" aria-hidden="true" />
          </div>
          <p className="t-stagger-line t-stagger-line--2">
            <Compass size={11} aria-hidden="true" />
            <span key={subtitle} className="obs-coord-swap">
              {subtitle}
            </span>
          </p>
        </div>
      </button>

      {open && (
        <div
          className="obs-switcher-popover"
          role="dialog"
          aria-label={a("switchView")}
        >
          <div className="obs-switcher-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-label={a("myViews")}
              aria-selected={tab === "views"}
              className={tab === "views" ? "is-active" : ""}
              onClick={() => setTab("views")}
            >
              <Layers3 size={13} aria-hidden="true" />
              <span>{a("myViews")}</span>
              <em>{views.length}</em>
            </button>
            {canManage && (
              <button
                type="button"
                role="tab"
                aria-label={a("newFromTemplate")}
                aria-selected={tab === "templates"}
                className={tab === "templates" ? "is-active" : ""}
                onClick={() => setTab("templates")}
              >
                <Plus size={13} aria-hidden="true" />
                <span>{a("newFromTemplate")}</span>
                <em>{atlasTemplates.length}</em>
              </button>
            )}
          </div>

          {tab === "views" ? (
            <div className="obs-switcher-body">
              {views.length > 3 && (
                <label className="obs-switcher-search">
                  <Search size={13} aria-hidden="true" />
                  <input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder={a("searchViews")}
                    aria-label={a("searchViews")}
                  />
                </label>
              )}

              {filteredViews.length > 0 ? (
                <div className="obs-switcher-list" role="listbox" aria-label={a("savedViews")}>
                  {filteredViews.map((item) => {
                    const tpl = atlasTemplate(item.config.presentation);
                    const isCurrent = !isDraftNew && item.id === activeViewId;
                    return (
                      <div
                        key={item.id}
                        className={`obs-switcher-item${isCurrent ? " is-current" : ""}`}
                      >
                        <button
                          type="button"
                          className="obs-switcher-item-main"
                          onClick={() => {
                            onSelectView(item.id);
                            setOpen(false);
                          }}
                        >
                          <i
                            className="obs-switcher-dot"
                            style={{ background: tpl.accent }}
                            aria-hidden="true"
                          />
                          <span className="obs-switcher-copy">
                            <strong>{item.name}</strong>
                            <small>
                              {a(tpl.titleKey)}
                              {item.config.description ? ` · ${item.config.description}` : ""}
                            </small>
                          </span>
                          {isCurrent && <Check size={14} className="obs-switcher-check" aria-hidden="true" />}
                        </button>
                        {canManage && (
                          <div className="obs-switcher-item-actions">
                            <button
                              type="button"
                              aria-label={`${a("saveAs")} ${item.name}`}
                              title={a("saveAs")}
                              onClick={() => {
                                onDuplicateView(item);
                                setOpen(false);
                              }}
                            >
                              <Copy size={13} />
                            </button>
                            <button
                              type="button"
                              aria-label={`${a("delete")} ${item.name}`}
                              title={a("delete")}
                              onClick={() => {
                                onDeleteView(item);
                                setOpen(false);
                              }}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="obs-switcher-empty">
                  <p>{views.length ? a("noMatchingViews") : a("noSavedViews")}</p>
                  {canManage && !views.length && (
                    <button
                      type="button"
                      className="obs-switcher-cta"
                      onClick={() => setTab("templates")}
                    >
                      <Plus size={14} />
                      {a("newFromTemplate")}
                    </button>
                  )}
                </div>
              )}

              {canManage && views.length > 0 && (
                <div className="obs-switcher-footer">
                  <button
                    type="button"
                    className="obs-switcher-new-btn"
                    onClick={() => setTab("templates")}
                  >
                    <Plus size={14} />
                    <span>{a("newFromTemplate")}</span>
                  </button>
                  {showDigitalPlot && onOpenDigitalPlot && (
                    <button
                      type="button"
                      className="obs-switcher-topic-btn"
                      onClick={() => {
                        setOpen(false);
                        onOpenDigitalPlot();
                      }}
                    >
                      <span>{t("digitalPlot.title")}</span>
                      <ExternalLink size={12} />
                    </button>
                  )}
                </div>
              )}

              {!canManage && showDigitalPlot && onOpenDigitalPlot && (
                <div className="obs-switcher-footer">
                  <button
                    type="button"
                    className="obs-switcher-topic-btn"
                    onClick={() => {
                      setOpen(false);
                      onOpenDigitalPlot();
                    }}
                  >
                    <span>{t("digitalPlot.title")}</span>
                    <ExternalLink size={12} />
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="obs-switcher-body obs-switcher-templates">
              <p className="obs-switcher-hint">{a("homeHint")}</p>
              <div className="obs-switcher-template-grid">
                {atlasTemplates.map((tpl) => (
                  <button
                    type="button"
                    key={tpl.id}
                    className="obs-switcher-template-card"
                    onClick={() => {
                      onStartFromTemplate(tpl.id);
                      setOpen(false);
                    }}
                  >
                    <AtlasTemplatePreview id={tpl.id} />
                    <div className="obs-switcher-template-meta">
                      <div>
                        <strong>{a(tpl.titleKey)}</strong>
                        <span>{a(tpl.tagKey)}</span>
                      </div>
                      <p>{a(tpl.descriptionKey)}</p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
