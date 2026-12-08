import { createContext } from "react";
import type { AccessibleWorkspace } from "@thcpn/api";

export type WorkspaceContextValue = {
  workspaces: AccessibleWorkspace[];
  current: AccessibleWorkspace | null;
  currentId: string | null;
  setCurrentId: (id: string) => void;
  loading: boolean;
  error: unknown;
  refresh: () => Promise<void>;
};

export const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);
