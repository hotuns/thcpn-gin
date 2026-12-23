import { api, formatApiError, type JsonRecord } from "@thcpn/api";

export type NodeConfigResult = { node: number; status: "submitting" | "synced" | "sync_failed" | "failed"; source?: "accepted" | "unchanged"; detail: string };

export function sensorConfigTargets(current: number, selected: number[], available: number[], applyOthers: boolean): number[] {
  return [...new Set([current, ...(applyOthers ? selected : [])])].filter(index=>available.includes(index));
}

export async function submitNodeConfigBatch(deviceId: string, targets: number[], payload: JsonRecord, onProgress: (results: NodeConfigResult[]) => void, kind: "sensor" | "time", bindings: ReadonlyMap<number, string | null | undefined>): Promise<NodeConfigResult[]> {
  const nodes = [...new Set(targets)];
  await verifyNodeConfigTargets(deviceId,nodes,bindings);
  const results: (NodeConfigResult | undefined)[] = new Array(nodes.length);
  const report = () => onProgress(results.filter((item): item is NodeConfigResult => item !== undefined).map(item => ({ ...item })));
  let next = 0;
  const worker = async () => {
    while (next < nodes.length) {
      const index = next++;
      const node = nodes[index];
      results[index] = { node, status: "submitting", detail: "" };
      report();
      try {
        const result = await api.admin.updateDeviceSourceConfig(deviceId, kind, payload, node);
        const state = result.write_state as JsonRecord | undefined;
        const partial = state?.platform === "failed";
        const source = state?.source === "unchanged" ? "unchanged" : "accepted";
        const detail = kind === "time" && !partial
          ? source === "unchanged" ? "时间配置一致，无需下发。" : "时间配置已提交，等待设备回报。"
          : source === "unchanged"
          ? partial ? "指标资料已保存，请重新读取节点配置以恢复同步。本次未下发。" : "已保存平台指标，未下发设备配置。"
          : partial ? "源端已接受，平台同步失败，请重新读取节点配置，无需再次下发。" : "源端已接受，平台已同步；设备是否应用尚未确认。";
        results[index] = { node, status: partial ? "sync_failed" : "synced", source, detail };
      } catch (error) {
        const detail = formatApiError(error);
        results[index] = { node, status: "failed", detail: detail.message + (detail.requestId ? " · request id " + detail.requestId : "") };
      }
      report();
    }
  };
  await Promise.all(Array.from({ length: kind === "time" ? 1 : Math.min(3, nodes.length) }, worker));
  return results.filter((item): item is NodeConfigResult => item !== undefined);
}

export async function verifyNodeConfigTargets(deviceId:string,targets:number[], bindings: ReadonlyMap<number, string | null | undefined>) {
  if (!targets.length) throw new Error("请选择已绑定的节点");
  const current = await api.admin.deviceNodes(deviceId);
  const installed = new Map(current.items.flatMap(node=>node.bound && node.target.kind === "gateway_node" ? [[node.target.node_index,node.node_sn] as const] : []));
  const missing = targets.filter(index=>!installed.has(index) || installed.get(index) !== bindings.get(index));
  if (missing.length) throw new Error(`节点 ${missing.join("、")} 绑定关系已变化，请刷新后重新选择`);
  return current.items;
}
