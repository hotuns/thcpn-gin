import { deviceCapabilityLabel, type Device } from "@thcpn/api";
import { Badge } from "../../shared/ui";

export function DeviceAbilities({ device }: { device?: Device }) {
  if (!device) return null;
  const algorithms = [
    ...new Set(
      device.processing_options
        ?.filter((option) => option.complete && option.device_id === device.id)
        .map((option) => option.name),
    ),
  ];
  const groups = [
    {
      title: "采集",
      items: (device.capture_features ?? []).map((code) =>
        deviceCapabilityLabel(code),
      ),
    },
    {
      title: "运维",
      items: (device.operation_features ?? []).map((code) =>
        deviceCapabilityLabel(code),
      ),
    },
    { title: "算法", items: algorithms },
  ];
  return (
    <div>
      {groups.map(
        (group) =>
          group.items.length > 0 && (
            <div
              key={group.title}
              className="device-detail-capabilities device-overview-capabilities"
            >
              <span>{group.title}</span>
              {group.items.map((item) => (
                <Badge key={item} tone="info">
                  {item}
                </Badge>
              ))}
            </div>
          ),
      )}
    </div>
  );
}
