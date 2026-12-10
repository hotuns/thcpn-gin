import { useSystemPolicy } from "../../shared/config/system-policy";

// The trend window can be longer than the image API allows. Only constrain
// captured images; the chart and installation photos keep their own ranges.
export function useAtlasImageWindow(range: { start: string; end: string }, size: number) {
  const policy = useSystemPolicy();
  const days = policy.data?.values.media_days ?? 1;
  const pageSize = Math.min(size, policy.data?.values.media_page_size ?? 100);
  const earliest = Date.parse(range.end) - days * 86_400_000;
  const limited = Date.parse(range.start) < earliest;
  return {
    start: limited ? new Date(earliest).toISOString() : range.start,
    end: range.end,
    pageSize,
    ready: !policy.isPending,
    limited,
    days,
  };
}
