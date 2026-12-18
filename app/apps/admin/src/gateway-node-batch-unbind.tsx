import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Modal, Progress, Space, Table, Tag } from "antd";
import { api, formatApiError, formatApiErrorText, type GatewayNode } from "@thcpn/api";
import { refreshGatewayNodes } from "./gateway-node-actions";

// The regular node key survives hardware replacement. A destructive selection must not.
export const bindingKey = (node: GatewayNode) => [node.key, node.physical_node_id, encodeURIComponent(node.node_sn ?? "")].join(":");

export function canUnbind(node: GatewayNode, deviceId: string) {
  return node.target.kind === "gateway_node" && node.target.gateway_device_id === deviceId &&
    !!node.bound && !node.indexed_only && !!node.node_sn?.trim();
}

type Target = { index: number; sn: string; name: string };
const labels = {
  completed: ["已解绑", "green"], partial: ["待同步", "orange"], failed: ["未解绑", "red"],
  unknown: ["待核实", "orange"], skipped: ["未执行", "default"],
} as const;
type Outcome = { state: keyof typeof labels; message?: string; halt?: boolean };

async function unbind(deviceId: string, target: Target): Promise<Outcome> {
  try {
    const result = await api.admin.changePhysicalNode(deviceId, {
      action: "unbind", sn: target.sn, node_index: target.index,
    });
    if (result.status === "completed") return { state: "completed" };
    if (result.status === "partial") return { state: "partial", message: String(result.message) };
    return { state: "unknown", message: "解绑结果未确认，请核对源端库存。" };
  } catch (error) {
    const { status } = formatApiError(error);
    return {
      state: status >= 400 && status < 500 && status !== 408 ? "failed" : "unknown",
      message: formatApiErrorText(error),
      halt: [0, 401, 403, 429].includes(status),
    };
  }
}

export function BatchUnbindNodes({ deviceId, gateway, selected, onFinish }: {
  deviceId: string; gateway: string; selected: GatewayNode[]; onFinish: () => void;
}) {
  const client = useQueryClient();
  const [targets, setTargets] = useState<Target[]>([]);
  const [results, setResults] = useState<Outcome[]>([]);
  const [phase, setPhase] = useState<"confirm" | "running" | "stopping" | "done">("confirm");
  const running = useRef(false);
  const stop = useRef(false);
  useEffect(() => () => { stop.current = true; }, []);
  const busy = phase === "running" || phase === "stopping";
  const done = phase === "done";

  function open() {
    setPhase("confirm");
    setResults([]);
    setTargets(selected.flatMap(node => node.target.kind === "gateway_node" && node.node_sn && canUnbind(node, deviceId)
      ? [{ index: node.target.node_index, sn: node.node_sn, name: node.name }] : []));
  }

  async function run() {
    if (running.current || phase !== "confirm" || !targets.length) return;
    running.current = true;
    stop.current = false;
    setPhase("running");
    const outcomes: Outcome[] = [];
    try {
      // Each write refreshes the same gateway directory. Never fan these requests out or retry a write.
      for (const target of targets) {
        if (stop.current) break;
        const result = await unbind(deviceId, target);
        outcomes.push(result);
        setResults([...outcomes]);
        if (result.halt) break;
      }
      while (outcomes.length < targets.length) outcomes.push({ state: "skipped" });
      setResults(outcomes);
      onFinish();
      await refreshGatewayNodes(client, deviceId);
    } finally {
      running.current = false;
      setPhase("done");
    }
  }

  const close = () => { if (!running.current) setTargets([]); };
  const summary = (Object.keys(labels) as Outcome["state"][]).flatMap(state => {
    const count = results.filter(r => r.state === state).length;
    return count ? [labels[state][0] + " " + count + " 个"] : [];
  }).join("，");
  return <>
    <Button danger disabled={!selected.length || busy} onClick={open}>批量解绑{selected.length ? "（" + selected.length + "）" : ""}</Button>
    <Modal open={!!targets.length} title={done ? "批量解绑结果" : busy ? "正在解绑节点" : "确认批量解绑节点？"}
      width={720} closable={!busy} keyboard={!busy} mask={{ closable: !busy }} onCancel={close}
      footer={done ? <Button type="primary" onClick={close}>完成</Button> : busy ?
        <Button disabled={phase === "stopping" || results.length === targets.length} onClick={() => { stop.current = true; setPhase("stopping"); }}>
          {phase === "stopping" ? "等待当前节点完成" : "停止后续解绑"}
        </Button> : <Space>
          <Button onClick={close}>取消</Button>
          <Button type="primary" danger onClick={() => void run()}>确认解绑 {targets.length} 个节点</Button>
        </Space>}>
      <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
        <strong>{gateway} · {targets.length} 个节点</strong>
        {phase === "confirm" && <Alert type="warning" showIcon title="所选节点在所有网关的自动绑定都将暂停，可通过「恢复自动绑定」解除保护。"
          description="保留原序号的名称、坐标、配置与历史数据。不再向这些节点下发配置，不会停止硬件采集。" />}
        {busy && <Progress percent={Math.round(results.length * 100 / targets.length)} format={() => results.length + " / " + targets.length} />}
        {done && <Alert type={results.every(r => r.state === "completed") ? "success" : "warning"} title={summary}
          description={results.some(r => r.state === "unknown" || r.state === "partial") ? "请先核对节点 V2 库存和网关绑定，勿重复提交待核实或待同步的节点。" : undefined} />}
        <Table<Target> size="small" rowKey="index" pagination={false} dataSource={targets} scroll={{ y: 310, x: 460 }} columns={[
          { title: "序号", dataIndex: "index", width: 60 },
          { title: "节点名称", dataIndex: "name" },
          { title: "节点 SN", dataIndex: "sn", render: sn => <span style={{ overflowWrap: "anywhere" }}>{sn}</span> },
          { title: "结果", hidden: phase === "confirm", render: (_, __, index) => {
            const result = results[index];
            if (!result) return index === results.length ? "处理中" : "等待中";
            const [label, color] = labels[result.state];
            return <><Tag color={color}>{label}</Tag>{result.message && <div>{result.message}</div>}</>;
          } },
        ]} />
      </Space>
    </Modal>
  </>;
}
