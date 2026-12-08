import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock3, Plus, RefreshCw, X } from "lucide-react";
import {
  api,
  describeNodeTimeSchedule,
  formatApiError,
  formatNodeTimeSchedule,
  nodeOptionLabel,
  parseNodeTimeSchedule,
  type Device,
} from "@thcpn/api";
import { useLocale } from "@thcpn/i18n";
import { workspaceQueryKey } from "@thcpn/workspace";
import { Badge, Button, Input, Panel, SelectInput, StateView, useConfirm } from "../../shared/ui";

const allHours = Array.from({ length: 24 }, (_, hour) => hour);

const frequencyPresets = [
  { id: "hourly", label: "每小时 1 次", minutes: [0], hours: allHours },
  { id: "30m", label: "每 30 分钟", minutes: [0, 30], hours: allHours },
  { id: "20m", label: "每 20 分钟", minutes: [0, 20, 40], hours: allHours },
  { id: "15m", label: "每 15 分钟", minutes: [0, 15, 30, 45], hours: allHours },
  { id: "10m", label: "每 10 分钟", minutes: [0, 10, 20, 30, 40, 50], hours: allHours },
] as const;

function matchPreset(minutes: number[], hours: number[]): string {
  const key = formatNodeTimeSchedule(minutes, hours);
  const found = frequencyPresets.find((preset) => formatNodeTimeSchedule([...preset.minutes], [...preset.hours]) === key);
  return found?.id ?? "custom";
}

export function LoRaWANNodeTimeConfig({
  deviceId,
  nodeIndex,
  workspaceId,
  canEdit = false,
  embedded = false,
}: {
  deviceId: string;
  nodeIndex: number;
  workspaceId: string;
  canEdit?: boolean;
  embedded?: boolean;
}) {
  const { locale } = useLocale();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const [showHistory, setShowHistory] = useState(false);
  const [minutes, setMinutes] = useState<number[]>([0, 30]);
  const [hours, setHours] = useState<number[]>(allHours);
  const [minuteInput, setMinuteInput] = useState("15");
  const [edited, setEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorText, setErrorText] = useState("");

  const queryKey = workspaceQueryKey(workspaceId, "device", deviceId, "node", String(nodeIndex), "time-config");
  const historyKey = workspaceQueryKey(workspaceId, "device", deviceId, "node", String(nodeIndex), "time-configs");
  const query = useQuery({
    queryKey,
    queryFn: () => api.devices.nodeTimeConfig(deviceId, nodeIndex),
    retry: false,
  });
  const history = useQuery({
    queryKey: historyKey,
    queryFn: () => api.devices.nodeTimeConfigs(deviceId, nodeIndex),
    enabled: showHistory,
    retry: false,
  });

  useEffect(() => {
    setEdited(false);
    setNotice("");
    setErrorText("");
    if (!query.data?.content) return;
    const parsed = parseNodeTimeSchedule(query.data.content);
    if (parsed.valid) {
      setMinutes(parsed.minutes);
      setHours(parsed.hours);
    }
  }, [deviceId, nodeIndex, query.data?.content, query.data?.id]);

  const draftContent = useMemo(
    () => (minutes.length > 0 && hours.length > 0 ? formatNodeTimeSchedule(minutes, hours) : ""),
    [minutes, hours],
  );
  const presetId = useMemo(() => matchPreset(minutes, hours), [minutes, hours]);
  const currentContent = query.data?.content?.trim() ?? "";
  const valid = minutes.length > 0 && hours.length > 0 && parseNodeTimeSchedule(draftContent).valid;
  const dirty = edited && draftContent !== currentContent;

  const applyPreset = (presetMinutes: readonly number[], presetHours: readonly number[]) => {
    setMinutes([...presetMinutes]);
    setHours([...presetHours]);
    setEdited(true);
    setNotice("");
    setErrorText("");
  };

  const addMinute = () => {
    const val = Number(minuteInput);
    if (!Number.isInteger(val) || val < 0 || val > 59) {
      setErrorText("分钟必须是 0 到 59 的整数。");
      return;
    }
    setMinutes((current) => Array.from(new Set([...current, val])).sort((a, b) => a - b));
    setEdited(true);
    setErrorText("");
    setNotice("");
  };

  const toggleHour = (hour: number) => {
    setHours((current) =>
      current.includes(hour) ? current.filter((h) => h !== hour) : [...current, hour].sort((a, b) => a - b),
    );
    setEdited(true);
    setErrorText("");
    setNotice("");
  };

  const save = async () => {
    if (!canEdit || !valid || busy) return;
    const beforeDesc = currentContent ? describeNodeTimeSchedule(currentContent, locale) : "未设置";
    const afterDesc = describeNodeTimeSchedule(draftContent, locale);
    const ok = await confirm({
      title: `更新节点 ${nodeIndex} 的采集频率`,
      description: `原计划：${beforeDesc}\n新计划：${afterDesc}\n\n配置将写入源端服务，节点将在下次通信时应用。`,
      confirmLabel: "保存并下发",
    });
    if (!ok) return;
    setBusy(true);
    setErrorText("");
    setNotice("");
    try {
      await api.devices.updateNodeTimeConfig(deviceId, nodeIndex, draftContent);
      setEdited(false);
      setNotice("源端已保存新的采集时间配置，节点将在下次唤醒通信时生效。");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({ queryKey: historyKey }),
      ]);
    } catch (error) {
      const detail = formatApiError(error);
      setErrorText(`${detail.message}${detail.requestId ? ` · ${detail.requestId}` : ""}`);
    } finally {
      setBusy(false);
    }
  };

  const body = (
    <div className="sampling-profile-body">
      {query.isLoading ? (
        <StateView type="loading" title="正在读取节点采集频率" description="正在读取源端保存的节点时间配置。" />
      ) : query.error ? (
        <StateView type="error" title="采集频率读取失败" description={formatApiError(query.error).message} />
      ) : (
        <>
          <div className="sampling-summary">
            <Clock3 size={15} />
            <span>
              {query.data
                ? `当前计划：${describeNodeTimeSchedule(query.data.content, locale)}（更新于 ${new Date(query.data.updated_at ?? query.data.created_at).toLocaleString()}）`
                : "源端尚未保存该节点的采集时间配置，可在下方直接设置并下发。"}
            </span>
          </div>

          {canEdit && (
            <>
              <div className="sampling-mode-control" role="radiogroup" aria-label="快捷采集频率">
                {frequencyPresets.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={presetId === preset.id}
                    className={presetId === preset.id ? "active" : ""}
                    disabled={busy}
                    onClick={() => applyPreset(preset.minutes, preset.hours)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="sampling-custom-grid">
                <section>
                  <h3>每小时采集分钟（0–59）</h3>
                  <div className="minute-tags">
                    {minutes.map((minute) => (
                      <button
                        key={minute}
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setMinutes((values) => values.filter((item) => item !== minute));
                          setEdited(true);
                        }}
                      >
                        {String(minute).padStart(2, "0")} 分<X size={12} />
                      </button>
                    ))}
                  </div>
                  <div className="sampling-add-minute">
                    <Input
                      type="number"
                      min={0}
                      max={59}
                      aria-label="新增采集分钟"
                      value={minuteInput}
                      disabled={busy}
                      onChange={(event) => setMinuteInput(event.target.value)}
                    />
                    <Button type="button" variant="secondary" disabled={busy} onClick={addMinute}>
                      <Plus size={13} />添加分钟
                    </Button>
                  </div>
                </section>

                <section>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <h3>生效小时段（设备时钟）</h3>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        setHours(hours.length === 24 ? [8, 12, 16, 20] : [...allHours]);
                        setEdited(true);
                      }}
                    >
                      {hours.length === 24 ? "仅白天" : "全天 24 小时"}
                    </Button>
                  </div>
                  <div className="hour-grid">
                    {allHours.map((hour) => (
                      <button
                        key={hour}
                        type="button"
                        disabled={busy}
                        className={hours.includes(hour) ? "active" : ""}
                        onClick={() => toggleHour(hour)}
                      >
                        {String(hour).padStart(2, "0")}:00
                      </button>
                    ))}
                  </div>
                </section>
              </div>

              <div className="sampling-summary">
                <span>
                  {valid
                    ? `待下发计划：${describeNodeTimeSchedule(draftContent, locale)}（配置表达式：${draftContent}）`
                    : "请至少选择一个分钟和一个小时。"}
                </span>
              </div>
            </>
          )}

          {notice && <div className="command-note">{notice}</div>}
          {errorText && <div className="form-error">{errorText}</div>}

          <div className="sampling-profile-actions" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setShowHistory(!showHistory)}>
              {showHistory ? "收起历史配置" : "查看历史配置"}
            </Button>
            {canEdit && (
              <Button type="button" disabled={(!dirty && Boolean(currentContent)) || !valid || busy} onClick={() => void save()}>
                {busy ? "下发中…" : "保存采集频率"}
              </Button>
            )}
          </div>

          {showHistory ? (
            history.isLoading ? (
              <StateView type="loading" title="正在读取历史配置" description="正在读取源端历史记录。" />
            ) : history.error ? (
              <StateView type="error" title="历史配置读取失败" description={formatApiError(history.error).message} />
            ) : (history.data ?? []).length === 0 ? (
              <div className="command-note">暂无历史时间配置记录。</div>
            ) : (
              <div style={{ display: "grid", gap: 8 }}>
                {(history.data ?? []).map((item) => (
                  <section key={item.id} style={{ padding: "8px 12px", borderRadius: 8, background: "var(--surface-subtle, rgba(0,0,0,0.03))" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                      <strong>#{item.id} · {new Date(item.created_at).toLocaleString()}</strong>
                      {canEdit && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            const parsed = parseNodeTimeSchedule(item.content);
                            if (parsed.valid) {
                              setMinutes(parsed.minutes);
                              setHours(parsed.hours);
                              setEdited(true);
                            }
                          }}
                        >
                          套用此配置
                        </Button>
                      )}
                    </div>
                    <p style={{ margin: "4px 0 0" }}>{describeNodeTimeSchedule(item.content, locale)}（<code>{item.content}</code>）</p>
                  </section>
                ))}
              </div>
            )
          ) : null}
        </>
      )}
    </div>
  );

  if (embedded) return body;

  return (
    <Panel className="sampling-profile-panel">
      <div className="panel-header">
        <h2 className="panel-title">节点采集频率</h2>
        <div className="header-actions">
          {!canEdit && <Badge tone="neutral">只读</Badge>}
          <Button type="button" variant="secondary" disabled={query.isFetching} onClick={() => void query.refetch()}>
            <RefreshCw size={14} />刷新
          </Button>
        </div>
      </div>
      {body}
    </Panel>
  );
}

export function LoRaWANNodeSamplingPanel({
  device,
  workspaceId,
  canEdit,
}: {
  device: Device;
  workspaceId: string;
  canEdit: boolean;
}) {
  const nodesQuery = useQuery({
    queryKey: workspaceQueryKey(workspaceId, "device", device.id, "nodes", "bound"),
    queryFn: () => api.devices.nodes(device.id, "bound"),
    refetchOnWindowFocus: false,
  });
  const boundNodes = (nodesQuery.data?.items ?? []).filter(
    (node) => node.bound && node.target.kind === "gateway_node",
  );
  const [selectedKey, setSelectedKey] = useState("");
  const currentNode = boundNodes.find((node) => node.key === selectedKey) ?? boundNodes[0];

  return (
    <Panel className="sampling-profile-panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">节点采集频率</h2>
          <div className="panel-kicker">选择网关下的节点，查看或修改其数据采集时间计划</div>
        </div>
        <div className="header-actions">
          {!canEdit && <Badge tone="neutral">只读</Badge>}
        </div>
      </div>
      <div className="sampling-profile-body">
        {nodesQuery.isLoading ? (
          <StateView type="loading" title="正在读取节点" description="正在读取当前网关已绑定节点。" />
        ) : nodesQuery.error ? (
          <StateView type="error" title="节点读取失败" description={formatApiError(nodesQuery.error).message} />
        ) : !currentNode || currentNode.target.kind !== "gateway_node" ? (
          <StateView type="empty" title="暂无已绑定节点" description="绑定节点后即可设置节点的数据采集频率。" />
        ) : (
          <>
            <label className="field device-capture-target">
              <span className="field-label">选择节点</span>
              <SelectInput
                aria-label="选择要配置采集频率的节点"
                value={currentNode.key}
                onValueChange={setSelectedKey}
              >
                {boundNodes.map((node) => (
                  <option key={node.key} value={node.key}>
                    {nodeOptionLabel(node)}
                  </option>
                ))}
              </SelectInput>
            </label>
            <LoRaWANNodeTimeConfig
              key={`${device.id}:${currentNode.target.node_index}`}
              deviceId={device.id}
              nodeIndex={currentNode.target.node_index}
              workspaceId={workspaceId}
              canEdit={canEdit}
              embedded
            />
          </>
        )}
      </div>
    </Panel>
  );
}
