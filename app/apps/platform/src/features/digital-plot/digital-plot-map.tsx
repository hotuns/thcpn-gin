// SPDX-License-Identifier: GPL-3.0-or-later
import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type CSSProperties } from "react";
import { useLocale } from "@thcpn/i18n";
import { RefreshCw } from "lucide-react";
import { exportCanvas } from "../../shared/maps/map-tools-model";
import { DigitalPlotScene, type DigitalPlotMapProps } from "./digital-plot-scene";
import { mapThemeStyle } from "../../vendor/three-scope-map/mapTheme";
import "./digital-plot-three.css";

export type DigitalPlotMapHandle = {
  exportSnapshot: () => Promise<void>;
};

export const DigitalPlotMap = forwardRef<DigitalPlotMapHandle, DigitalPlotMapProps>(
  function DigitalPlotMap(props, ref) {
    const { locale, t } = useLocale();
    const d = (key: string) => t(`digitalPlot.${key}`);
    const host = useRef<HTMLDivElement>(null);
    const scene = useRef<DigitalPlotScene | null>(null);
    const [ready, setReady] = useState(false);
    const [failure, setFailure] = useState("");
    const [imageError, setImageError] = useState<"" | "fallback" | "unavailable">("");
    const [attempt, setAttempt] = useState(0);

    const state = {
      ...props,
      locale,
      stationLabel: d("station"),
    };
    const current = useRef(state);
    current.current = state;

    useImperativeHandle(
      ref,
      () => ({
        async exportSnapshot() {
          if (!scene.current) return;
          const packTitle = locale.startsWith("en") ? props.pack.nameEn : props.pack.nameZh;
          const stamp = props.pack.isDemo ? `${packTitle} · ${d("demo")}` : packTitle;
          await exportCanvas(scene.current.snapshot(), `${props.pack.id}-3d.png`, stamp);
        },
      }),
      [locale, props.pack, t],
    );

    useEffect(() => {
      if (!host.current) return;
      setReady(false);
      setFailure("");
      setImageError("");
      try {
        scene.current = new DigitalPlotScene(host.current, current.current, {
          ready: () => setReady(true),
          imageError: () => setImageError("unavailable"),
          imageFallback: () => setImageError("fallback"),
          contextLost: () => setFailure("WebGL context lost"),
        });
      } catch (error) {
        setFailure(error instanceof Error ? error.message.slice(0, 180) : "WebGL unavailable");
      }
      return () => {
        scene.current?.dispose();
        scene.current = null;
      };
    }, [attempt, props.pack.id, props.parcels]);

    useEffect(() => {
      scene.current?.update(current.current);
    }, [props, locale]);

    return (
      <div className="dp-three-stage" style={mapThemeStyle as CSSProperties}>
        <div ref={host} className="dp-three-map-host" aria-label={d("directory")} />

        {!ready && !failure && (
          <div className="dp-stage-overlay" role="status">
            <span>{d("loading")}</span>
          </div>
        )}

        {failure && (
          <div className="dp-stage-overlay is-error" role="alert">
            <strong>{d("mapError")}</strong>
            <code>{failure}</code>
            <button
              type="button"
              className="dp-glass-btn"
              onClick={() => setAttempt((v) => v + 1)}
            >
              <RefreshCw size={13} />
              <span>{d("retry")}</span>
            </button>
          </div>
        )}

        {imageError && (
          <small className="dp-stage-toast" role="status">
            {d(imageError === "fallback" ? "aerialUnavailable" : "threeImageError")}
          </small>
        )}
      </div>
    );
  },
);
