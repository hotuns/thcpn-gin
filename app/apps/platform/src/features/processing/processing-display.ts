export const statusLabel: Record<string, string> = { active: "已启用", paused: "已暂停", archived: "已归档" };
export const statusTone = (status: string) => status === "active" ? "success" : status === "paused" ? "warning" : "neutral";

export const executionStatusLabel: Record<string, string> = { pending: "等待中", queued: "已排队", submitted: "已提交", running: "处理中", success: "成功", failed: "失败", superseded: "已替代" };
export const executionTone = (status: string) => status === "success" ? "success" : status === "failed" ? "danger" : ["pending", "queued", "submitted", "running"].includes(status) ? "warning" : "neutral";
export const displayTime = (input?: string) => input ? new Intl.DateTimeFormat(document.documentElement.lang || "zh-CN", { dateStyle: "medium", timeStyle: "medium" }).format(new Date(input)) : "—";
