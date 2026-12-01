import type { ReactNode } from "react";
import type { AtlasConfig, DeviceMapItem } from "@thcpn/api";
import type { AtlasSceneId } from "./atlas-templates";

/** Shared data/interaction contract; each template owns its entire visual composition. */
export type AtlasScreenProps = {
  title: string;
  sceneId?: AtlasSceneId;
  editing?: boolean;
  isDraftNew?: boolean;
  workspaceId: string;
  boardId?: string;
  config: AtlasConfig;
  devices: DeviceMapItem[];
  selectedDevice?: DeviceMapItem;
  selectedNodeKey: string;
  productFiltered?: boolean;
  productSelector?: ReactNode;
  kind: string;
  onKindChange: (kind: string) => void;
  onSelect: (id: string) => void;
  onSelectNode: (key: string) => void;
  onLivePinCodes?: (deviceType: string, codes: string[]) => void;
  viewSwitcher?: (subtitle: string, revealed: boolean) => ReactNode;
  map: ReactNode;
  settings?: ReactNode;
  warning?: ReactNode;
  canManage: boolean;
  editDeviceAction?: ReactNode;
  onEdit: () => void;
  onBack: () => void;
  backLabel: string;
  presenting: boolean;
  onFullscreen: () => void;
  motion: { enabled: boolean; paused: boolean; reduced: boolean; toggle: () => void };
};
