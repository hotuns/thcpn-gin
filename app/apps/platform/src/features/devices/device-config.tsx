import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { api, nodeOptionLabel, type Device } from "@thcpn/api";
import { workspaceQueryKey } from "@thcpn/workspace";
import { Badge, Button, Panel, SelectInput, useConfirm } from "../../shared/ui";
import { SamplingProfilePanel } from "./sampling-profile";
import { LoRaWANNodeSamplingPanel } from "./lorawan-node-time-config";
import { DeviceCaptureSettings } from "./device-capture-config";
import { ComputedStreamsPanel, DeviceMetadataPanel } from "./device-computed-data";
import { SystemDeviceConfig } from "./system-device-config";
import { platformEdition } from "../../app/edition";

export function DeviceConfig({
  device,
  currentWorkspaceId,
  workspaces,
  systemAdmin,
  run,
}: {
  device: Device;
  currentWorkspaceId: string;
  workspaces: Array<{ id: string; name: string }>;
  systemAdmin: boolean;
  run: (
    action: () => Promise<unknown>,
    message: string,
    leavesWorkspace?: boolean,
  ) => Promise<boolean>;
}) {
  const confirm = useConfirm();
  const isGateway = device.topology_role === "gateway" || device.device_type === "gateway";
  const isLoRaGateway = isGateway && device.source_family === "lorawan_v2";
  const isTHCPNGateway = isGateway && device.source_family === "thcpn";
  const streams = useQuery({ queryKey: workspaceQueryKey(currentWorkspaceId, "device", device.id, "streams", "config"), queryFn: () => api.dataStreams.list(device.id) });
  const context = useQuery({ queryKey: workspaceQueryKey(currentWorkspaceId, "device", device.id, "context"), queryFn: () => api.devices.context(device.id) });
  const thcpnNodes = useQuery({
    queryKey: workspaceQueryKey(currentWorkspaceId, "device", device.id, "nodes", "bound"),
    queryFn: () => api.devices.nodes(device.id, "bound"),
    enabled: isTHCPNGateway,
  });
  const thcpnSamplingTargets = isTHCPNGateway
    ? [
        { id: device.id, label: `${device.name}（网关自身）` },
        ...(thcpnNodes.data?.items ?? [])
          .filter((node) => node.target.kind === "device" && Boolean(node.target.device_id))
          .map((node) => ({
            id: node.target.kind === "device" ? node.target.device_id : device.id,
            label: nodeOptionLabel(node),
          })),
      ]
    : [{ id: device.id, label: device.name }];
  const [samplingTargetId, setSamplingTargetId] = useState(device.id);
  const activeSamplingTargetId = thcpnSamplingTargets.some((t) => t.id === samplingTargetId)
    ? samplingTargetId
    : device.id;

  return (
    <div className="device-config-workspace">
      <div className="device-config-heading"><div><h2>数据配置</h2><p>管理设备业务参数、计算公式与采样方式</p></div><Badge tone="neutral">{streams.data?.items.length ?? 0} 个数据流</Badge></div>
      <div className="device-config-data-grid">
        <ComputedStreamsPanel workspaceId={currentWorkspaceId} deviceId={device.id} streams={streams.data?.items ?? []} />
        <DeviceMetadataPanel workspaceId={currentWorkspaceId} deviceId={device.id} canConfigure={Boolean(context.data?.actions.configure)} />
      </div>
      {isLoRaGateway && (
        <LoRaWANNodeSamplingPanel
          device={device}
          workspaceId={currentWorkspaceId}
          canEdit={Boolean(context.data?.actions.source_configure)}
        />
      )}
      {device.operation_features?.includes("sampling") && (
        isTHCPNGateway && thcpnSamplingTargets.length > 1 ? (
          <div style={{ display: "grid", gap: 12 }}>
            <label className="field device-capture-target">
              <span className="field-label">采集频率配置对象</span>
              <SelectInput
                aria-label="选择要配置采集频率的设备或节点"
                value={activeSamplingTargetId}
                onValueChange={setSamplingTargetId}
              >
                {thcpnSamplingTargets.map((target) => (
                  <option key={target.id} value={target.id}>{target.label}</option>
                ))}
              </SelectInput>
            </label>
            <SamplingProfilePanel key={activeSamplingTargetId} deviceId={activeSamplingTargetId} workspaceId={currentWorkspaceId} carbon={false} />
          </div>
        ) : (
          <SamplingProfilePanel deviceId={device.id} workspaceId={currentWorkspaceId} carbon={device.device_type === "carbon_sink"} />
        )
      )}
      {context.data?.actions.source_configure && device.operation_features?.includes("sensor_config") && <DeviceCaptureSettings key={`${currentWorkspaceId}:${device.id}`} device={device} workspaceId={currentWorkspaceId} />}
      {systemAdmin && (
        <SystemDeviceConfig device={device} workspaces={workspaces} run={run} />
      )}
      {platformEdition.showDeviceUnbind && (
        <Panel className="section-gap danger-zone">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">危险操作</h2>
            </div>
            <Button
              variant="danger"
              onClick={async () => {
                if (
                  await confirm({
                    title: "解绑设备",
                    description: `确认解绑“${device.name}”？`,
                    confirmLabel: "解绑",
                    tone: "danger",
                  })
                ) {
                  void run(() => api.devices.unbind(device.id), "设备已解绑", true);
                }
              }}
            >
              <Trash2 size={14} />
              解绑设备
            </Button>
          </div>
        </Panel>
      )}
    </div>
  );
}
