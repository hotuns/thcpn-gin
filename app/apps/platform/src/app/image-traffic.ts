import { useLayoutEffect } from "react";
import { observeImageResponses, reportImageUsage, type BrowserImageUsage } from "@thcpn/api";

type Kind = BrowserImageUsage["kind"];

// Only URLs issued by the application's media and device profile queries are
// eligible. Never report addresses, filenames, signed query strings or pixels.
export function useImageTraffic(workspace: string | null | undefined) {
  useLayoutEffect(() => {
    if (!workspace) return;
    const urls = new Map<string, Kind>();
    const seen = new Map<string, number>();
    const batches = new Map<Kind, BrowserImageUsage>();
    const timing = new Map<string, PerformanceResourceTiming>();
    function remember(raw: unknown, kind: Kind) {
      if (typeof raw !== "string" || !raw) return;
      try {
        const url = new URL(raw, location.href);
        if (!["https:", "http:"].includes(url.protocol)) return;
        url.hash = "";
        urls.delete(url.href);
        urls.set(url.href, kind);
        if (urls.size > 4096) {
          const oldest = urls.keys().next().value!;
          urls.delete(oldest);
          seen.delete(oldest);
          timing.delete(oldest);
        }
      } catch { /* Ignore malformed media records. */ }
    }
    function register(value: unknown, depth = 0) {
      if (!value || typeof value !== "object" || depth > 5) return;
      if (Array.isArray(value)) {
        for (const item of value) register(item, depth + 1);
        return;
      }
      const row = value as Record<string, unknown>;
      if (!row.media_type || row.media_type === "image") {
        remember(row.thumbnail_url, "thumbnail");
        remember(row.preview_url, "preview");
      }
      register(row.items, depth + 1);
      register(row.images, depth + 1);
    }
    const stop = observeImageResponses(register);
    const flush = () => {
      for (const batch of batches.values()) {
        void reportImageUsage(workspace, batch).catch(() => {});
      }
      batches.clear();
    };
    // Keep the most recent timing even when a long-running dashboard fills
    // the browser's shared resource timing buffer.
    const observer = typeof PerformanceObserver === "undefined" ? null :
      new PerformanceObserver(list => {
        for (const entry of list.getEntries() as PerformanceResourceTiming[]) {
          if (urls.has(entry.name)) timing.set(entry.name, entry);
        }
      });
    observer?.observe({ entryTypes: ["resource"] });
    const loaded = (event: Event) => {
      const img = event.target;
      if (!(img instanceof HTMLImageElement) || !img.naturalWidth || !img.naturalHeight) return;
      const url = (img.currentSrc || img.src).split("#")[0];
      const kind = urls.get(url);
      if (!kind) return;
      const entries = performance.getEntriesByName(url, "resource") as PerformanceResourceTiming[];
      const buffered = entries[entries.length - 1];
      const recent = timing.get(url);
      const entry = recent && (!buffered || recent.startTime > buffered.startTime) ? recent : buffered;
      const stamp = entry?.startTime ?? -1;
      if (seen.get(url) === stamp) return;
      seen.set(url, stamp);
      // A visible response size with zero transfer means local cache.
      if (entry && entry.transferSize === 0 && entry.encodedBodySize > 0) return;
      const batch = batches.get(kind) ?? { kind, loads: 0, measured_bytes: 0, estimated_bytes: 0, estimated_loads: 0 };
      if (entry?.encodedBodySize) {
        batch.measured_bytes += entry.encodedBodySize;
      } else {
        // Cross-origin OSS often hides response sizes. Use a labelled estimate
        // based on the rendered asset's intrinsic pixels, never for billing.
        batch.estimated_bytes += Math.min(64 * 1024 ** 2, Math.max(1, Math.round(img.naturalWidth * img.naturalHeight * 0.15)));
        batch.estimated_loads++;
      }
      batch.loads++;
      batches.set(kind, batch);
      if (batch.loads >= 100) flush();
    };
    const onVisibility = () => { if (document.hidden) flush(); };
    document.addEventListener("load", loaded, true);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flush);
    const timer = window.setInterval(flush, 10_000);
    return () => {
      stop();
      observer?.disconnect();
      document.removeEventListener("load", loaded, true);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flush);
      window.clearInterval(timer);
      flush();
    };
  }, [workspace]);
}
