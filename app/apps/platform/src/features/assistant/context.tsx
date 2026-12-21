import { createContext, useContext, useEffect } from "react";
import type { AssistantQuestion } from "@thcpn/api";
import { Sparkles } from "lucide-react";
import { Button } from "../../shared/ui";

export type QueryScope = Pick<AssistantQuestion,"device_id"|"node"|"start"|"end"|"metrics"|"field"|"comparison">;
export const AssistantContext = createContext<null | ((scope: QueryScope | null) => void)>(null);
export const openAssistant = "ieswatch:open-assistant";
export const AssistantHost = createContext<((node: HTMLDivElement | null) => void) | null>(null);

export function AssistantPage() {
  const host = useContext(AssistantHost);
  return <div className="assistant-page" ref={host} />;
}

export function AnalyzeQuery({ scope }: { scope: QueryScope }) {
  const register = useContext(AssistantContext);
  const json = JSON.stringify(scope);
  useEffect(() => {
    register?.(JSON.parse(json) as QueryScope);
    return () => register?.(null);
  }, [register, json]);
  if (!register) return null;
  return <Button variant="secondary" onClick={() => window.dispatchEvent(new Event(openAssistant))}><Sparkles size={14} />AI 分析</Button>;
}
