import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Maximize2, Play, RefreshCw, Square, Video, X } from "lucide-react";
import { formatApiError, type CameraLiveSession, type DeviceMapItem } from "@thcpn/api";
import { useLocale } from "@thcpn/i18n";
import { adminAtlas, atlasApi as api } from "./atlas-api";

type PlayerHandle = {
  stop?: () => Promise<unknown> | unknown;
  destroy?: () => void;
};

function formatExpireTime(iso?: string) {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "—";
  return new Date(ms).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function AtlasCameraPlayer({
  device,
  autoStart = true,
  compact = false,
}: {
  device: Pick<DeviceMapItem, "device_id" | "name" | "asset_no">;
  autoStart?: boolean;
  compact?: boolean;
}) {
  const { locale } = useLocale();
  const baseId = useId().replaceAll(":", "");
  const [session, setSession] = useState<CameraLiveSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState(false);
  const requestSeq = useRef(0);

  const connect = useCallback(async () => {
    const seq = ++requestSeq.current;
    setBusy(true);
    setError("");
    setSession(null);
    try {
      const next = await api.devices.liveSession(device.device_id);
      if (requestSeq.current !== seq) return;
      setSession(next);
    } catch (reason) {
      if (requestSeq.current !== seq) return;
      const item = formatApiError(reason);
      setError(`${item.message}${item.requestId ? ` · ${item.requestId}` : ""}`);
    } finally {
      if (requestSeq.current === seq) setBusy(false);
    }
  }, [device.device_id]);

  const stop = useCallback(() => {
    requestSeq.current += 1;
    setBusy(false);
    setSession(null);
    setError("");
    setExpanded(false);
  }, []);

  useEffect(() => {
    setExpanded(false);
    if (autoStart) {
      void connect();
    } else {
      setSession(null);
      setError("");
    }
    return () => {
      requestSeq.current += 1;
    };
  }, [device.device_id, autoStart, connect]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExpanded(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [expanded]);

  const statusText = busy ? "连接中" : session ? "LIVE" : "已停止";

  return (
    <div className={`obs-camera-deck${compact ? " is-compact" : ""}`} aria-label="监控实时视频">
      <div className="obs-camera-toolbar">
        <span className={`obs-camera-status${session ? " is-live" : busy ? " is-busy" : ""}`}>
          <i aria-hidden="true" />
          <span>{statusText}</span>
        </span>
        <div className="obs-camera-actions">
          <button
            type="button"
            className="obs-camera-btn"
            disabled={busy}
            onClick={() => void connect()}
            aria-label={session ? "刷新实时画面" : "开始实时预览"}
            title={session ? "刷新会话" : "开始实时预览"}
          >
            {session ? <RefreshCw size={12} /> : <Play size={12} />}
            <span>{busy ? "连接中…" : session ? "刷新" : "播放"}</span>
          </button>
          {session && (
            <>
              <button
                type="button"
                className="obs-camera-btn"
                onClick={stop}
                aria-label="停止播放"
                title="停止播放"
              >
                <Square size={11} />
                <span>停止</span>
              </button>
              <button
                type="button"
                className="obs-camera-btn is-icon"
                onClick={() => setExpanded(true)}
                aria-label="放大实时画面"
                title="放大实时画面"
              >
                <Maximize2 size={12} />
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div className="obs-camera-error" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => void connect()}>
            重试
          </button>
        </div>
      )}

      <div className="obs-camera-stage">
        {session && !expanded ? (
          <EzvizStage
            containerId={`atlas-cam-${baseId}-inline`}
            session={session}
            locale={locale}
            onError={setError}
          />
        ) : session && expanded ? (
          <div className="obs-camera-placeholder">
            <Video size={22} strokeWidth={1.5} />
            <span>正在放大窗口中播放</span>
          </div>
        ) : (
          <div className="obs-camera-placeholder">
            <Video size={26} strokeWidth={1.4} />
            <span>{busy ? "正在申请短期播放会话…" : "点击「播放」查看监控站实时画面"}</span>
          </div>
        )}
      </div>

      {session && (
        <div className="obs-camera-meta" aria-label="视频会话信息">
          <span>
            <small>画质</small>
            <b>{session.provider} · {session.quality}</b>
          </span>
          <span>
            <small>通道</small>
            <b>通道 {session.channel_no}</b>
          </span>
          {session.device_serial && (
            <span>
              <small>序列号</small>
              <b>{session.device_serial}</b>
            </span>
          )}
          <span>
            <small>到期</small>
            <b>{formatExpireTime(session.expires_at)}</b>
          </span>
        </div>
      )}

      {expanded && session && (
        <div
          className="obs-camera-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`${device.name} 实时视频`}
          onClick={(event) => {
            if (event.target === event.currentTarget) setExpanded(false);
          }}
        >
          <div className="obs-camera-modal">
            <header className="obs-camera-modal-head">
              <div>
                <strong>{device.name}</strong>
                {device.asset_no && <small>{device.asset_no}</small>}
              </div>
              <button
                type="button"
                className="obs-camera-btn is-icon"
                aria-label="关闭视频弹窗"
                onClick={() => setExpanded(false)}
              >
                <X size={15} />
              </button>
            </header>
            <div className="obs-camera-modal-stage">
              <EzvizStage
                containerId={`atlas-cam-${baseId}-modal`}
                session={session}
                locale={locale}
                onError={setError}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function EzvizStage({
  containerId,
  session,
  locale,
  onError,
}: {
  containerId: string;
  session: CameraLiveSession;
  locale: string;
  onError: (message: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<PlayerHandle | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    let cancelled = false;
    const mount = async () => {
      try {
        const mod = await import("ezuikit-js");
        if (cancelled || !containerRef.current) return;
        const width = Math.max(
          280,
          Math.min(containerRef.current.clientWidth || 340, window.innerWidth - 48),
        );
        const Player = (mod as unknown as { EZUIKitPlayer?: new (opts: Record<string, unknown>) => PlayerHandle }).EZUIKitPlayer;
        if (!Player) {
          onError("视频播放器初始化失败");
          return;
        }
        playerRef.current = new Player({
          id: containerId,
          accessToken: session.access_token,
          url: session.url,
          staticPath: adminAtlas ? "/admin/ezuikit_static" : "/ezuikit_static",
          template: window.matchMedia("(max-width: 680px)").matches ? "mobileLive" : "pcLive",
          language: locale === "zh-CN" ? "zh" : "en",
          width,
          height: Math.round((width * 9) / 16),
          autoplay: true,
          audio: 0,
          handleError: (reason: unknown) => {
            if (!cancelled) {
              const msg = (reason as { message?: string } | null)?.message;
              onError(msg ? `视频连接失败：${msg}` : "视频连接失败，请核对设备网络与绑定信息");
            }
          },
        });
      } catch (reason) {
        if (!cancelled) {
          onError(`视频播放器加载失败：${formatApiError(reason).message}`);
        }
      }
    };
    void mount();
    return () => {
      cancelled = true;
      try {
        const stopped = playerRef.current?.stop?.();
        if (stopped && typeof (stopped as Promise<unknown>).catch === "function") {
          void (stopped as Promise<unknown>).catch(() => {});
        }
        playerRef.current?.destroy?.();
      } catch {
        /* ignore cleanup errors */
      } finally {
        playerRef.current = null;
        containerRef.current?.replaceChildren();
      }
    };
  }, [containerId, locale, onError, session]);

  return <div id={containerId} ref={containerRef} className="obs-camera-player-host" />;
}
