import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type JsonRecord } from "@thcpn/api";
import { adminEdition } from "./edition";

export const inventorySearchOptions = [
  {value: "all", label: "综合搜索"},
  {value: "iccid", label: "ICCID"},
  {value: "name", label: "设备名称"},
  {value: "asset_no", label: "资产编号"},
  {value: "collection_id", label: "采集服务 ID"},
  {value: "hardware_sn", label: "硬件 SN"},
  {value: "project_name", label: "所属项目"},
  {value: "site_name", label: "所属样地"},
  ...(adminEdition.showWorkspaceAssignment ? [{value: "workspace_name", label: "组织名称"}] as const : []),
  ...(adminEdition.showVendorDossier ? [{value: "ops_tags", label: "运维标签"}] as const : []),
] as const;
export type InventorySearchField = typeof inventorySearchOptions[number]["value"];

export function collectionId(row: JsonRecord) {
  // Preserve the source text, including any leading zeros in gateway SNs.
  return String(row.external_key || row.external_device_id || "");
}

export function effectiveICCID(device: JsonRecord, reported?: string) {
  const card = String(reported ?? "").trim().toUpperCase();
  return card && /^[0-9A-F]{19,20}$/.test(card) ? card : String(device.iccid ?? "");
}

export function matchesInventoryKeyword(row: JsonRecord, keyword: string, field: InventorySearchField) {
  if (!keyword) return true;
  const match = (key: InventorySearchField) => {
    if (key === "iccid") {
      const card = keyword.replace(/[\s-]/g, "");
      return card.length > 0 && effectiveICCID(row).toLowerCase().includes(card);
    }
    const value = key === "collection_id" ? collectionId(row) : row[key];
    return value != null && String(value).toLowerCase().includes(keyword);
  };
  if (field !== "all") return match(field);
  return inventorySearchOptions.some(option => option.value !== "all" && match(option.value)) ||
    [row.product_series_name, row.product_name, row.id].some(value => value != null && String(value).toLowerCase().includes(keyword));
}

// Only the V2 info endpoint knows about SIMs reported by the hardware. Reuse
// detail-page reads, limit parallelism and stop scheduling when the view changes.
export function useReportedCards(ids: string[]) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["admin", "inventory-reported-cards", ids],
    enabled: ids.length > 0,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false,
    queryFn: async ({signal}) => {
      const cards = new Map<string, string>();
      let failed = 0;
      let next = 0;
      const read = async () => {
        while (next < ids.length && !signal.aborted) {
          const id = ids[next++];
          try {
            const info = await client.fetchQuery({
              queryKey: ["admin", "device", id, "lorawan-info"],
              queryFn: () => api.admin.lorawanInfo(id), staleTime: 60_000, retry: false,
            });
            if (info?.iccid) cards.set(id, String(info.iccid));
          } catch { failed++; }
        }
      };
      await Promise.all(Array.from({length: Math.min(4, ids.length)}, read));
      return { cards, failed };
    },
  });
  const refresh = async () => {
    if (!ids.length) return;
    await client.invalidateQueries({queryKey: ["admin", "inventory-reported-cards"], refetchType: "none"});
    await client.invalidateQueries({predicate: q => q.queryKey[0] === "admin" && q.queryKey[3] === "lorawan-info", refetchType: "none"});
    await query.refetch();
  };
  return { cards: query.data?.cards, failed: query.data?.failed ?? 0, loading: query.isFetching, refresh };
}
