import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  api,
  isCurrentGatewayNode,
  nodeOptionLabel,
  type DataStream,
  type Device,
  type GatewayNode,
} from "@thcpn/api";
import { workspaceQueryKey } from "@thcpn/workspace";

export function isGatewayDevice(device?: Pick<Device, "device_type" | "topology_role"> | null): boolean {
  if (!device) return false;
  return (device.topology_role || device.device_type) === "gateway";
}

export function sortGatewayNodes(items: GatewayNode[]): GatewayNode[] {
  return [...items].sort((left, right) => {
    const currentDelta = Number(isCurrentGatewayNode(right)) - Number(isCurrentGatewayNode(left));
    if (currentDelta !== 0) return currentDelta;
    return nodeOptionLabel(left).localeCompare(nodeOptionLabel(right), "zh-CN");
  });
}

export function gatewayNodeDisplayLabel(node: GatewayNode): string {
  const base = nodeOptionLabel(node);
  return isCurrentGatewayNode(node) ? base : `${base}（历史）`;
}

export function resolveGatewayNodeDeviceId(gatewayId: string, node?: GatewayNode): string {
  if (!node) return "";
  if (node.target.kind === "device" && node.target.device_id) {
    return node.target.device_id;
  }
  return gatewayId;
}

export function useDeviceNodeSelection(options: {
  workspaceId?: string | null;
  devices: Device[];
  deviceId: string;
  nodeKey: string;
  enabled?: boolean;
  loadStreams?: boolean;
  allowGatewaySource?: boolean;
  streamType?: "telemetry" | "image" | "all";
}) {
  const {
    workspaceId,
    devices,
    deviceId,
    nodeKey,
    enabled = true,
    loadStreams = true,
    streamType = "all",
  } = options;

  const selectedDevice = useMemo(
    () => devices.find((item) => item.id === deviceId),
    [devices, deviceId],
  );
  const isGateway = isGatewayDevice(selectedDevice);
  const direct = options.allowGatewaySource && isGateway && nodeKey === "gateway-self";

  const nodesQuery = useQuery({
    queryKey: workspaceQueryKey(workspaceId ?? null, "gateway-nodes-picker", deviceId, "all"),
    queryFn: () => api.devices.nodes(deviceId, "all"),
    enabled: enabled && Boolean(deviceId) && isGateway,
    staleTime: 60_000,
  });

  const nodes = useMemo(
    () => sortGatewayNodes(nodesQuery.data?.items ?? []),
    [nodesQuery.data?.items],
  );

  const selectedNode = useMemo(
    () => (isGateway && nodeKey ? nodes.find((item) => item.key === nodeKey) : undefined),
    [isGateway, nodeKey, nodes],
  );

  const effectiveDeviceId = useMemo(() => {
    if (!deviceId) return "";
    if (!isGateway || direct) return deviceId;
    return resolveGatewayNodeDeviceId(deviceId, selectedNode);
  }, [deviceId, isGateway, selectedNode, direct]);

  const needsDeviceStreamsFetch = Boolean(
    enabled &&
      loadStreams &&
      effectiveDeviceId &&
      (!isGateway || direct || selectedNode?.target.kind === "device"),
  );

  const streamsQuery = useQuery({
    queryKey: workspaceQueryKey(workspaceId ?? null, "device-node-streams", effectiveDeviceId),
    queryFn: () => api.dataStreams.list(effectiveDeviceId),
    enabled: needsDeviceStreamsFetch,
    staleTime: 30_000,
  });

  const rawStreams: DataStream[] = useMemo(() => {
    if (!deviceId) return [];
    if (isGateway && !direct) {
      if (!selectedNode) return [];
      if (selectedNode.target.kind === "device") {
        return streamsQuery.data?.items ?? selectedNode.streams ?? [];
      }
      return selectedNode.streams ?? [];
    }
    return streamsQuery.data?.items ?? [];
  }, [deviceId, isGateway, selectedNode, direct, streamsQuery.data?.items]);

  const streams = useMemo(
    () =>
      rawStreams.filter((item) => {
        if (item.status !== "active") return false;
        if (streamType === "all") return true;
        return item.type === streamType;
      }),
    [rawStreams, streamType],
  );

  const targetDisplayName = useMemo(() => {
    if (!selectedDevice) return "";
    if (isGateway && selectedNode) {
      return `${selectedDevice.name} / ${nodeOptionLabel(selectedNode)}`;
    }
    return selectedDevice.name;
  }, [isGateway, selectedDevice, selectedNode]);

  return {
    selectedDevice,
    isGateway,
    nodes,
    nodesQuery,
    selectedNode,
    effectiveDeviceId,
    streams,
    streamsQuery,
    targetDisplayName,
    streamsLoading: (isGateway && nodesQuery.isLoading) || (needsDeviceStreamsFetch && streamsQuery.isLoading),
    streamsError: (isGateway ? nodesQuery.error : null) ?? (needsDeviceStreamsFetch ? streamsQuery.error : null),
  };
}
