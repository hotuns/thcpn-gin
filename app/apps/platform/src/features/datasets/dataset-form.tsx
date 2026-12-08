import "./datasets-mobile.css";
import { isCurrentGatewayNode, isMeasurement, nodeOptionLabel, streamPurposeLabel } from "@thcpn/api";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Database, Plus, RefreshCw, X } from "lucide-react";
import { api, formatApiError, type Dataset, type Device, type GatewayNode, type JsonRecord } from "@thcpn/api";
import { Badge, Button, CheckboxInput, Input, SelectInput, StateView } from "../../shared/ui";
import { DataRangeFields, validDataRange } from "../../shared/data/data-builder";
import { Alert, AlertDescription, AlertTitle } from "../../shared/ui/primitives/alert";
import { SearchInput, Tabs, TabsList, TabsTrigger } from "../../shared/ui";
import { DeviceCombobox } from "../../shared/data/device-combobox";
import { type SourceInput, selectDatasetStreams, type AddableSourceType, type DatasetPrefill, datasetDeviceSystem, localTime, buildDatasetPayload } from "./dataset-model";
import { datasetTypeLabel, datasetStatusLabel, sourceTypeLabel } from "./dataset-format";
import { SourceName } from "./dataset-sources";

type DeviceSystemTab = "standard" | "group";

export function DatasetForm({
  workspaceId,
  dataset,
  prefill,
  projects,
  devices,
  busy,
  feedback,
  onBusyChange,
  onDirtyChange,
  onCancel,
  onSaved,
}: {
  workspaceId: string;
  dataset: Dataset | null;
  prefill?: DatasetPrefill;
  projects: JsonRecord[];
  devices: JsonRecord[];
  busy: boolean;
  feedback?: string;
  onBusyChange: (busy: boolean) => void;
  onDirtyChange: (dirty: boolean) => void;
  onCancel: () => void;
  onSaved: (
    action: () => Promise<Dataset>,
    message: string,
  ) => Promise<boolean>;
}) {
  const initialDataType = dataset?.data_type ?? "telemetry";
  const initialStartTime =
    dataset
      ? localTime(dataset.time_start)
      : prefill?.startTime ?? localTime(new Date(Date.now() - 7 * 86_400_000));
  const initialEndTime =
    dataset
      ? localTime(dataset.time_end)
      : prefill?.endTime ?? localTime(new Date());
  const generatedName = `${datasetTypeLabel(initialDataType)} ${initialStartTime.slice(0, 10)}`;
  const [name, setName] = useState(
    dataset?.name ?? prefill?.name ?? generatedName,
  );
  const [description, setDescription] = useState(dataset?.description ?? "");
  const [projectId, setProjectId] = useState(dataset?.project_id ?? "");
  const [dataType, setDataType] = useState<Dataset["data_type"]>(initialDataType);
  const [startTime, setStartTime] = useState(initialStartTime);
  const [endTime, setEndTime] = useState(initialEndTime);
  const [status, setStatus] = useState<Dataset["status"]>(
    dataset?.status ?? "draft",
  );
  const [sources, setSources] = useState<SourceInput[]>(
    () =>
      dataset?.sources.map((item) => ({
        source_type: item.source_type,
        source_id: item.source_id,
      })) ?? prefill?.sources ?? [],
  );
  const initialSourceType: AddableSourceType =
    dataset?.sources.some((item) => item.source_type === "device")
      ? "device"
      : "data_stream";
  const [sourceType, setSourceType] =
    useState<AddableSourceType>(initialSourceType);
  const [streamKind, setStreamKind] = useState<"telemetry" | "image">(
    dataset?.data_type === "image" ? "image" : "telemetry",
  );
  const [standaloneDeviceId, setStandaloneDeviceId] = useState("");
  const [gatewayId, setGatewayId] = useState("");
  const [nodeScope, setNodeScope] = useState<"bound" | "history">("bound");
  const [nodeSearch, setNodeSearch] = useState("");
  const [checkedNodeKeys, setCheckedNodeKeys] = useState<string[]>([]);
  const [selectedNodeKey, setSelectedNodeKey] = useState("");
  const [streamSearch, setStreamSearch] = useState("");
  const selectedStreamIds = sources.filter((source) => source.source_type === "data_stream").map((source) => source.source_id);
  const [error, setError] = useState("");

  const standaloneDevices = useMemo(
    () => devices.filter((item) => String(item.device_type ?? "") === "standalone"),
    [devices],
  );
  const gatewayDevices = useMemo(
    () => devices.filter((item) => String(item.device_type ?? "") === "gateway"),
    [devices],
  );
  const [systemTab, setSystemTab] = useState<DeviceSystemTab>(() => {
    const existingDeviceIds = (dataset?.sources ?? prefill?.sources ?? [])
      .filter((item) => item.source_type === "device")
      .map((item) => item.source_id);
    if (existingDeviceIds.some((id) => devices.some((d) => String(d.id) === id && String(d.device_type ?? "") === "gateway_node"))) {
      return "group";
    }
    if (!standaloneDevices.length && gatewayDevices.length) return "group";
    return "standard";
  });

  const childQueries = useQueries({
    queries: gatewayDevices.map((gateway) => ({
      queryKey: ["device", String(gateway.id), "children", "dataset-form"],
      queryFn: () => api.devices.children(String(gateway.id)),
      staleTime: 60_000,
    })),
  });
  const datasetSelectableDevices = useMemo(() => {
    const items = [...devices];
    for (const result of childQueries) {
      for (const item of result.data?.items ?? []) {
        const child = item.device as unknown as JsonRecord;
        if (!items.some((candidate) => String(candidate.id) === String(child.id))) items.push(child);
      }
    }
    return items;
  }, [childQueries, devices]);

  // Detect locked device system from currently selected sources (if any).
  const lockedSystem = useMemo<DeviceSystemTab | null>(() => {
    for (const source of sources) {
      if (source.source_type === "device") {
        const dev = datasetSelectableDevices.find((item) => String(item.id) === source.source_id);
        const sys = datasetDeviceSystem(dev);
        if (sys === "standard" || sys === "group") return sys;
      }
    }
    return null;
  }, [sources, datasetSelectableDevices]);

  const initialFingerprint = useRef<string | undefined>(undefined);
  const fingerprint = JSON.stringify({
    name,
    description,
    projectId,
    dataType,
    startTime,
    endTime,
    status,
    sources,
  });
  if (initialFingerprint.current === undefined) initialFingerprint.current = fingerprint;
  const dirty = initialFingerprint.current !== fingerprint;
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  // Gateway nodes for the currently selected gateway (supports both LoRaWAN V2 and THCPN).
  const selectedGateway = gatewayDevices.find((item) => String(item.id) === gatewayId);
  const isLoRaGateway = String(selectedGateway?.source_family ?? "") === "lorawan_v2";
  const gatewayNodesQuery = useQuery({
    queryKey: ["device", gatewayId, "nodes", "all", "dataset-form"],
    queryFn: () => api.devices.nodes(gatewayId, "all"),
    enabled: systemTab === "group" && Boolean(gatewayId),
    staleTime: 60_000,
  });
  const scopedGatewayNodes = useMemo(() => {
    const raw = gatewayNodesQuery.data?.items ?? [];
    if (!isLoRaGateway) return raw;
    return raw.filter((node) => (nodeScope === "bound" ? isCurrentGatewayNode(node) : !isCurrentGatewayNode(node)));
  }, [gatewayNodesQuery.data?.items, isLoRaGateway, nodeScope]);
  const filteredGatewayNodes = useMemo(() => {
    const kw = nodeSearch.trim().toLowerCase();
    if (!kw) return scopedGatewayNodes;
    return scopedGatewayNodes.filter((node) =>
      `${nodeOptionLabel(node)} ${node.asset_no ?? ""} ${node.node_sn ?? ""} ${node.product_name ?? ""}`
        .toLowerCase()
        .includes(kw),
    );
  }, [scopedGatewayNodes, nodeSearch]);

  const activeGatewayNode: GatewayNode | undefined = useMemo(
    () => scopedGatewayNodes.find((node) => node.key === selectedNodeKey) ?? scopedGatewayNodes[0],
    [scopedGatewayNodes, selectedNodeKey],
  );

  // Determine which device ID needs api.dataStreams.list:
  // - In standard mode: standaloneDeviceId
  // - In group + data_stream mode: THCPN child device ID (LoRaWAN V2 already provides node.streams!)
  const streamQueryDeviceId =
    systemTab === "standard"
      ? standaloneDeviceId
      : activeGatewayNode?.target.kind === "device"
        ? activeGatewayNode.target.device_id
        : "";
  const streamsQuery = useQuery({
    queryKey: ["device", streamQueryDeviceId, "streams", "dataset-form"],
    queryFn: () => api.dataStreams.list(streamQueryDeviceId),
    enabled: Boolean(streamQueryDeviceId),
  });

  useEffect(() => {
    setStreamSearch("");
  }, [standaloneDeviceId, gatewayId, selectedNodeKey, systemTab, sourceType, streamKind]);

  useEffect(() => {
    setCheckedNodeKeys([]);
    setSelectedNodeKey("");
    setNodeSearch("");
  }, [gatewayId, nodeScope]);

  const checkSystemCompatible = (nextSystem: DeviceSystemTab) => {
    if (lockedSystem && lockedSystem !== nextSystem) {
      setError("一个数据集不能混用独立站和组网站节点，请先移除已选来源后再切换。");
      return false;
    }
    return true;
  };

  // Add a whole standalone device
  const addStandaloneDevice = () => {
    if (!standaloneDeviceId || !checkSystemCompatible("standard")) return;
    if (sources.some((source) => source.source_type === "device" && source.source_id === standaloneDeviceId)) return;
    setSources((current) => [...current, { source_type: "device", source_id: standaloneDeviceId }]);
    setDataType("mixed");
    setError("");
  };

  // Add one or more checked nodes under the selected gateway
  const addCheckedGatewayNodes = () => {
    if (!gatewayId || !checkedNodeKeys.length || !checkSystemCompatible("group")) return;
    const chosen = scopedGatewayNodes.filter((node) => checkedNodeKeys.includes(node.key));
    if (!chosen.length) return;
    const nextDeviceIds: string[] = [];
    const nextStreamIds: string[] = [];
    for (const node of chosen) {
      if (node.target.kind === "device" && node.target.device_id) {
        nextDeviceIds.push(node.target.device_id);
      } else {
        const ids = node.streams
          .filter((stream) => stream.type === "telemetry" && stream.status === "active" && isMeasurement(stream))
          .map((stream) => stream.id);
        nextStreamIds.push(...ids);
      }
    }
    if (!nextDeviceIds.length && !nextStreamIds.length) {
      setError("所选节点暂无可用的采集指标。");
      return;
    }
    setSources((current) => {
      let updated = current;
      for (const id of nextDeviceIds) {
        if (!updated.some((s) => s.source_type === "device" && s.source_id === id)) {
          updated = [...updated, { source_type: "device", source_id: id }];
        }
      }
      if (nextStreamIds.length) {
        updated = selectDatasetStreams(updated, nextStreamIds, true);
      }
      return updated;
    });
    setDataType((current) => {
      if (nextDeviceIds.length) return "mixed";
      return sources.length && current !== "telemetry" ? "mixed" : "telemetry";
    });
    setCheckedNodeKeys([]);
    setError("");
  };

  // Streams shown in "按数据指标" mode
  const rawNodeStreams =
    systemTab === "group" && activeGatewayNode?.target.kind === "gateway_node"
      ? activeGatewayNode.streams
      : streamsQuery.data?.items ?? [];
  const supportsImages = !(systemTab === "group" && isLoRaGateway);
  const effectiveStreamKind = supportsImages ? streamKind : "telemetry";
  const availableStreams = rawNodeStreams.filter((item) =>
    effectiveStreamKind === "image"
      ? item.type === "image"
      : item.type === "telemetry" &&
        ((item.status === "active" && isMeasurement(item)) || selectedStreamIds.includes(item.id)),
  );
  const visibleStreams = availableStreams.filter((item) =>
    `${item.name} ${item.code} ${item.unit ?? ""}`.toLowerCase().includes(streamSearch.toLowerCase()),
  );
  const availableStreamIds = visibleStreams.map((item) => item.id);
  const allStreamsSelected =
    availableStreamIds.length > 0 && availableStreamIds.every((id) => selectedStreamIds.includes(id));

  const changeStreams = (ids: string[], checked: boolean) => {
    if (checked && !checkSystemCompatible(systemTab)) return;
    setSources((current) => selectDatasetStreams(current, ids, checked));
    if (checked) {
      setDataType((current) =>
        current === "mixed" || (sources.length > 0 && current !== effectiveStreamKind)
          ? "mixed"
          : effectiveStreamKind,
      );
    }
    setError("");
  };
  const toggleStream = (streamId: string) => changeStreams([streamId], !selectedStreamIds.includes(streamId));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!sources.length) {
      setError("请至少添加一个设备或数据流来源");
      return;
    }
    const startMs = Date.parse(startTime);
    const endMs = Date.parse(endTime);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs >= endMs) {
      setError("请选择有效的时间范围，且结束时间必须晚于开始时间");
      return;
    }
    onBusyChange(true);
    setError("");
    const draft = {
      workspaceId,
      projectId,
      name,
      description,
      dataType,
      startTime,
      endTime,
      sources,
      status,
    };
    try {
      const payload = buildDatasetPayload(draft, Boolean(dataset));
      await onSaved(
        () =>
          dataset
            ? api.datasets.update(dataset.id, payload)
            : api.datasets.create(payload),
        dataset ? "数据集已更新" : "数据集已创建",
      );
    } catch (reason) {
      const item = formatApiError(reason);
      setError(
        `${item.message}${item.requestId ? ` · request id ${item.requestId}` : ""}`,
      );
    } finally {
      onBusyChange(false);
    }
  };

  const hasTargetSelected =
    systemTab === "standard" ? Boolean(standaloneDeviceId) : Boolean(gatewayId && activeGatewayNode);

  return (
    <div className="section-gap dataset-editor-page">
      <form id="dataset-form" className="dataset-builder" onSubmit={submit}>
        <div className="dataset-builder-main">
          <section className="dataset-editor-section">
            <div className="dataset-editor-section-heading">
              <div className="dataset-step-heading">
                <span>1</span>
                <div>
                  <h2>定义数据集</h2>
                  <p>
                    {prefill?.sources.length
                      ? `已带入 ${prefill.sources.length} 个数据指标和查询时间，可继续调整`
                      : dataset
                        ? "修改名称、时间范围和关联项目"
                        : "设置名称和数据覆盖的时间范围"}
                  </p>
                </div>
              </div>
              {dirty && <Badge tone="warning">未保存</Badge>}
            </div>
            <div className="dataset-form-grid">
              <label className="field">
                <div className="dataset-field-label-row">
                  <span className="field-label">名称</span>
                  <button
                    type="button"
                    className="dataset-auto-name"
                    onClick={() =>
                      setName(`${datasetTypeLabel(dataType)} ${startTime.slice(0, 10)}`)
                    }
                  >
                    <RefreshCw size={11} />
                    自动生成
                  </button>
                </div>
                <Input required aria-label="名称" value={name} onChange={(event) => setName(event.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">项目</span>
                <SelectInput value={projectId} disabled={Boolean(dataset)} onChange={(event) => setProjectId(event.target.value)}>
                  <option value="">不关联项目</option>
                  {projects.map((item) => <option key={String(item.id)} value={String(item.id)}>{String(item.name)}</option>)}
                </SelectInput>
              </label>
              <div className="dataset-description"><DataRangeFields start={startTime} end={endTime} setStart={setStartTime} setEnd={setEndTime} /></div>
              {dataset && (
                <label className="field">
                  <span className="field-label">状态</span>
                  <SelectInput value={status} onChange={(event) => setStatus(event.target.value as Dataset["status"])}>
                    {["draft", "published", "locked", "archived"].map((item) => <option key={item} value={item}>{datasetStatusLabel(item as Dataset["status"])}</option>)}
                  </SelectInput>
                </label>
              )}
              <label className="field dataset-description">
                <span className="field-label">描述</span>
                <Input value={description} onChange={(event) => setDescription(event.target.value)} />
              </label>
            </div>
          </section>

          <section className="dataset-editor-section dataset-sources" data-onboarding="dataset-sources">
            <div className="dataset-editor-section-heading">
              <div className="dataset-step-heading">
                <span>2</span>
                <div>
                  <h2>选择数据来源</h2>
                  <p>按设备类型选择独立站，或先选择组网站网关再勾选里面的节点与指标。</p>
                </div>
              </div>
              <span className="dataset-source-count">{sources.length} 个已选择</span>
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "space-between" }}>
              <Tabs value={systemTab} onValueChange={(value) => { setSystemTab(value as DeviceSystemTab); setError(""); }}>
                <TabsList aria-label="设备类型">
                  <TabsTrigger value="standard">独立站（{standaloneDevices.length}）</TabsTrigger>
                  <TabsTrigger value="group">组网站（网关 → 节点，{gatewayDevices.length}）</TabsTrigger>
                </TabsList>
              </Tabs>
              <Tabs value={sourceType} onValueChange={(value) => setSourceType(value as AddableSourceType)}>
                <TabsList aria-label="添加粒度">
                  <TabsTrigger value="device">{systemTab === "group" ? "按节点添加" : "整台设备"}</TabsTrigger>
                  <TabsTrigger value="data_stream">按数据指标</TabsTrigger>
                </TabsList>
              </Tabs>
            </div>

            {lockedSystem && lockedSystem !== systemTab && (
              <Alert variant="default">
                <AlertDescription>
                  当前数据集已包含{lockedSystem === "standard" ? "独立站" : "组网站"}来源；同一数据集不能混用两种设备体系，如需切换请先移除下方已选内容。
                </AlertDescription>
              </Alert>
            )}

            {systemTab === "standard" ? (
              <div className="source-picker">
                <label className="field">
                  <span className="field-label">选择独立站</span>
                  <DeviceCombobox
                    devices={standaloneDevices as Device[]}
                    includeNodes={false}
                    value={standaloneDeviceId}
                    onChange={setStandaloneDeviceId}
                    placeholder="请选择独立站"
                    ariaLabel="搜索独立站设备"
                  />
                </label>
                {sourceType === "device" && (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={!standaloneDeviceId || sources.some((source) => source.source_type === "device" && source.source_id === standaloneDeviceId)}
                    onClick={addStandaloneDevice}
                  >
                    <Plus size={13} />
                    添加整台设备
                  </Button>
                )}
              </div>
            ) : (
              <div style={{ display: "grid", gap: 12 }}>
                <div className="source-picker">
                  <label className="field">
                    <span className="field-label">第一步：选择网关（组网站）</span>
                    <DeviceCombobox
                      devices={gatewayDevices as Device[]}
                      includeNodes={false}
                      value={gatewayId}
                      onChange={setGatewayId}
                      placeholder="请先选择组网站网关"
                      ariaLabel="搜索组网站网关"
                    />
                  </label>
                  {gatewayId && isLoRaGateway && (
                    <label className="field" style={{ maxWidth: 160 }}>
                      <span className="field-label">节点范围</span>
                      <SelectInput aria-label="节点范围" value={nodeScope} onChange={(event) => setNodeScope(event.target.value as "bound" | "history")}>
                        <option value="bound">当前节点</option>
                        <option value="history">历史节点</option>
                      </SelectInput>
                    </label>
                  )}
                </div>

                {!gatewayId ? (
                  <div className="dataset-stream-empty">请先选择一个网关，随后在下方选择该网关下的节点。</div>
                ) : gatewayNodesQuery.isLoading ? (
                  <div className="dataset-stream-empty">正在加载该网关下的节点…</div>
                ) : gatewayNodesQuery.error ? (
                  <StateView type="error" title="网关节点加载失败" description={formatApiError(gatewayNodesQuery.error).message} />
                ) : !scopedGatewayNodes.length ? (
                  <div className="dataset-stream-empty">该网关当前范围内暂无可选节点。</div>
                ) : sourceType === "device" ? (
                  <div className="dataset-stream-picker">
                    <div className="dataset-stream-picker-header">
                      <div>
                        <strong>第二步：选择该网关下的节点</strong>
                        <span>已勾选 {checkedNodeKeys.length} / {scopedGatewayNodes.length} 个节点</span>
                      </div>
                      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                        <button
                          type="button"
                          className="dataset-stream-select-all"
                          onClick={() => {
                            const visibleKeys = filteredGatewayNodes.map((node) => node.key);
                            const allChecked = visibleKeys.length > 0 && visibleKeys.every((key) => checkedNodeKeys.includes(key));
                            setCheckedNodeKeys(
                              allChecked
                                ? checkedNodeKeys.filter((key) => !visibleKeys.includes(key))
                                : [...new Set([...checkedNodeKeys, ...visibleKeys])],
                            );
                          }}
                        >
                          {filteredGatewayNodes.length > 0 && filteredGatewayNodes.every((node) => checkedNodeKeys.includes(node.key)) ? "清空勾选" : "全选节点"}
                        </button>
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={!checkedNodeKeys.length}
                          onClick={addCheckedGatewayNodes}
                        >
                          <Plus size={13} />
                          添加所选节点（{checkedNodeKeys.length}）
                        </Button>
                      </div>
                    </div>
                    {(scopedGatewayNodes.length > 5 || nodeSearch) && (
                      <div className="data-builder-stream-toolbar">
                        <SearchInput value={nodeSearch} onChange={(event) => setNodeSearch(event.target.value)} placeholder="搜索节点名称、资产编号、SN 或型号" />
                      </div>
                    )}
                    <div className="dataset-stream-options">
                      {filteredGatewayNodes.map((node) => {
                        const checked = checkedNodeKeys.includes(node.key);
                        const metricCount = node.streams.filter((s) => s.type === "telemetry" && s.status === "active" && isMeasurement(s)).length;
                        return (
                          <label key={node.key} className={`dataset-stream-option${checked ? " selected" : ""}`}>
                            <CheckboxInput
                              checked={checked}
                              onChange={() =>
                                setCheckedNodeKeys((current) =>
                                  checked ? current.filter((k) => k !== node.key) : [...current, node.key],
                                )
                              }
                            />
                            <span>
                              <strong>{nodeOptionLabel(node)}</strong>
                              <small>
                                {[node.product_name, node.asset_no ? `资产编号 ${node.asset_no}` : "", `${metricCount} 个采集指标`]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </small>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <label className="field">
                    <span className="field-label">第二步：选择节点（只展示该节点的指标）</span>
                    <SelectInput
                      aria-label="选择网关节点"
                      value={activeGatewayNode?.key ?? ""}
                      onChange={(event) => setSelectedNodeKey(event.target.value)}
                    >
                      {scopedGatewayNodes.map((node) => (
                        <option key={node.key} value={node.key}>
                          {nodeOptionLabel(node)}{node.product_name ? ` · ${node.product_name}` : ""}
                        </option>
                      ))}
                    </SelectInput>
                  </label>
                )}
              </div>
            )}

            {sourceType === "data_stream" && (
              <div className="dataset-stream-picker">
                <div className="dataset-stream-picker-header">
                  <div>
                    <strong>
                      {systemTab === "group" && activeGatewayNode ? `${activeGatewayNode.name} · ` : ""}
                      可选{effectiveStreamKind === "image" ? "图片数据流" : "数据指标"}
                    </strong>
                    <span>
                      {hasTargetSelected
                        ? `${availableStreams.filter((item) => selectedStreamIds.includes(item.id)).length} 项已选`
                        : systemTab === "group"
                          ? "请先选择网关与节点"
                          : "选择设备后加载指标"}
                    </span>
                  </div>
                  {hasTargetSelected && availableStreamIds.length > 0 && (
                    <button
                      type="button"
                      className="dataset-stream-select-all"
                      onClick={() => changeStreams(availableStreamIds, !allStreamsSelected)}
                    >
                      {allStreamsSelected ? "清空选择" : "全选指标"}
                    </button>
                  )}
                </div>
                <div className="data-builder-stream-toolbar">
                  {supportsImages && (
                    <Tabs value={streamKind} onValueChange={(value) => setStreamKind(value as "telemetry" | "image")}>
                      <TabsList aria-label="数据类型">
                        <TabsTrigger value="telemetry">设备数据</TabsTrigger>
                        <TabsTrigger value="image">图片</TabsTrigger>
                      </TabsList>
                    </Tabs>
                  )}
                  <SearchInput value={streamSearch} onChange={(event) => setStreamSearch(event.target.value)} placeholder="搜索指标名称或编码" />
                </div>

                {!hasTargetSelected ? (
                  <div className="dataset-stream-empty">
                    {systemTab === "group" ? "请先选择网关与节点" : "请先选择设备"}
                  </div>
                ) : Boolean(streamQueryDeviceId) && streamsQuery.isLoading ? (
                  <div className="dataset-stream-empty">正在加载数据指标…</div>
                ) : Boolean(streamQueryDeviceId) && streamsQuery.error ? (
                  <StateView type="error" title="设备数据加载失败" description={formatApiError(streamsQuery.error).message} />
                ) : visibleStreams.length ? (
                  <div className="dataset-stream-options">
                    {visibleStreams.map((item) => (
                      <label
                        key={item.id}
                        className={`dataset-stream-option${selectedStreamIds.includes(item.id) ? " selected" : ""}`}
                      >
                        <CheckboxInput
                          checked={selectedStreamIds.includes(item.id)}
                          onChange={() => toggleStream(item.id)}
                        />
                        <span>
                          <strong>{item.name}{!isMeasurement(item) && ` · ${streamPurposeLabel(item)}`}</strong>
                          <small>
                            {item.unit ? `${item.code} · ${item.unit}` : item.code}
                          </small>
                        </span>
                      </label>
                    ))}
                  </div>
                ) : (
                  <div className="dataset-stream-empty">
                    {streamSearch ? "没有匹配的指标" : <>暂无可用{effectiveStreamKind === "image" ? "图片数据流" : "数据指标"}</>}
                  </div>
                )}
              </div>
            )}

            <div className="dataset-selected-sources">
              <div><strong>已选内容</strong><span>创建前可随时移除</span></div>
              {sources.length ? (
                <div className="source-chips">
                  {sources.map((source) => (
                    <div
                      key={`${source.source_type}-${source.source_id}`}
                      title={source.source_id}
                    >
                      <Database size={13} />
                      <SourceName source={source} devices={datasetSelectableDevices} />
                      <small>{sourceTypeLabel(source.source_type)}</small>
                      <button
                        type="button"
                        aria-label="移除来源"
                        onClick={() =>
                          setSources((current) =>
                            current.filter((item) => item !== source),
                          )
                        }
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="dataset-source-empty">尚未选择来源</div>
              )}
            </div>
          </section>
        </div>

        <aside className="dataset-builder-summary" data-onboarding="dataset-save">
          <div className="dataset-builder-summary-heading"><span>3</span><div><h2>检查并保存</h2><p>确认范围与来源后创建数据集</p></div></div>
          <dl>
            <div><dt>名称</dt><dd>{name || "未填写"}</dd></div>
            <div><dt>数据类型</dt><dd>{datasetTypeLabel(dataType)}</dd></div>
            <div><dt>数据来源</dt><dd>{sources.length ? `${sources.length} 项` : "未选择"}</dd></div>
            <div><dt>时间范围</dt><dd>{startTime.replace("T", " ")}<span>至</span>{endTime.replace("T", " ")}</dd></div>
            <div><dt>关联项目</dt><dd>{projects.find((item) => String(item.id) === projectId)?.name?.toString() ?? "未关联"}</dd></div>
          </dl>
          {(error || feedback) && <Alert variant="destructive"><AlertTitle>无法保存数据集</AlertTitle><AlertDescription>{error || feedback}</AlertDescription></Alert>}
          <div className="dataset-builder-actions mobile-form-actions">
            <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>取消</Button>
            <Button type="submit" disabled={busy || !name.trim() || !sources.length || !validDataRange(startTime, endTime)}>
              {busy ? "保存中…" : dataset ? "保存数据集" : "创建数据集"}
            </Button>
          </div>
        </aside>
      </form>
    </div>
  );
}
