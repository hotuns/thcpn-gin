import "./data-selectors-mobile.css";
import { useEffect, useMemo, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { Check, ChevronDown, ChevronRight, ChevronsUpDown } from "lucide-react";
import { useLocale } from "@thcpn/i18n";
import { api, deviceBusinessCategories, resolveDeviceBusinessType, type ProductBusinessType, type Device } from "@thcpn/api";
import { useWorkspace, workspaceQueryKey } from "@thcpn/workspace";
import { useIsMobile } from "../hooks/use-mobile";
import { Button } from "../ui/primitives/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "../ui/primitives/dialog";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "../ui/primitives/command";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/primitives/popover";
import { Tabs, TabsList, TabsTrigger } from "../ui/primitives/tabs";

export type DeviceOption = Pick<Device, "id" | "name" | "device_type"> &
  Partial<Pick<Device, "asset_no" | "topology_role" | "tags" | "business_type" | "source_family" | "child_count">>;
export type DeviceOptionCategory = "all" | ProductBusinessType | "gateway_node";

const topology = (device: DeviceOption) => device.topology_role || device.device_type;

export const deviceOptionCategory = (device: DeviceOption): ProductBusinessType => {
  const role = topology(device);
  const resolved = resolveDeviceBusinessType({ ...device, device_type: role });
  if (resolved === "network" && role !== "gateway" && role !== "gateway_node") {
    return role === "camera" ? "camera" : role === "carbon_sink" ? "carbon" : "standalone";
  }
  return resolved;
};

export function filterDeviceOptions(
  devices: DeviceOption[],
  keyword: string,
  category: DeviceOptionCategory = "all",
  tagsByDevice: Map<string, string[]> = new Map(),
) {
  const normalized = keyword.trim().toLowerCase();
  return devices.filter((device) => {
    const role = topology(device);
    const matchesCategory =
      category === "all"
        ? true
        : category === "gateway_node"
          ? role === "gateway_node"
          : role !== "gateway_node" && deviceOptionCategory(device) === category;
    if (!matchesCategory) return false;
    return (
      !normalized ||
      [device.name, device.asset_no ?? "", device.id, ...(device.tags ?? []), ...(tagsByDevice.get(device.id) ?? [])]
        .some((item) => item.toLowerCase().includes(normalized))
    );
  });
}

type DeviceComboboxProps = {
  devices: DeviceOption[];
  ariaLabel?: string;
  placeholder?: string;
  searchPlaceholder?: string;
  className?: string;
  variant?: "compact" | "field" | "inline";
  // Only expand gateways when the business permits selecting their children.
  includeNodes?: boolean;
  disabled?: boolean;
  loading?: boolean;
} & ({
  multiple?: false;
  value: string;
  onChange: (deviceId: string) => void;
} | {
  multiple: true;
  value: string[];
  onChange: (deviceIds: string[]) => void;
  maxSelected?: number;
});

export function DeviceCombobox(props: DeviceComboboxProps) {
  const {
    devices, ariaLabel = "选择设备", placeholder = "请选择设备",
    searchPlaceholder = "搜索名称、资产编号、ID 或标签", className = "",
    variant = "field", includeNodes = false, disabled = false, loading = false,
  } = props;
  const { t } = useLocale();
  const { currentId } = useWorkspace();
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [category, setCategory] = useState<DeviceOptionCategory>("all");
  const [expandedGateways, setExpandedGateways] = useState<string[]>([]);
  useEffect(() => { setOpen(false); setKeyword(""); setCategory("all"); setExpandedGateways([]); }, [currentId]);
  const topLevelDevices = useMemo(() => devices.filter((item) => topology(item) !== "gateway_node"), [devices]);
  const gateways = useMemo(() => topLevelDevices.filter((item) => topology(item) === "gateway"), [topLevelDevices]);
  const selectedIds = props.multiple ? props.value : props.value ? [props.value] : [];
  const selectedNeedsChildren = selectedIds.some((id) => !devices.some((device) => device.id === id));
  const childQueries = useQueries({
    queries: (includeNodes ? gateways : []).map((gateway) => ({
      queryKey: workspaceQueryKey(currentId, "device-options", gateway.id, "children"),
      queryFn: () => api.devices.children(gateway.id),
      enabled: !disabled && (open || variant === "inline" || selectedNeedsChildren),
      staleTime: 60_000,
    })),
  });
  const childrenByGateway = new Map(gateways.map((gateway, index) => [
    gateway.id,
    includeNodes ? (childQueries[index]?.data?.items ?? []).map((item) => item.device) : [],
  ]));
  const allOptions = Array.from(new Map([
    ...Array.from(childrenByGateway.values()).flat(), ...devices,
  ].map((item) => [item.id, item])).values());
  const options = includeNodes ? allOptions : topLevelDevices;
  const selectedSet = new Set(selectedIds);
  const maxSelected = props.multiple ? props.maxSelected ?? Infinity : 1;
  const atLimit = selectedIds.length >= maxSelected;
  const selected = allOptions.filter((item) => selectedSet.has(item.id));
  const expandedSet = new Set(expandedGateways);
  const hasKeyword = keyword.trim().length > 0;
  const matches = filterDeviceOptions(options, keyword, category);
  const matchingIds = new Set(matches.map((item) => item.id));
  const groupedChildren = new Set<string>();
  const childrenToRender = new Map<string, DeviceOption[]>();
  if (includeNodes && category !== "gateway_node") {
    for (const gateway of gateways) {
      if (category !== "all" && deviceOptionCategory(gateway) !== category) continue;
      const children = childrenByGateway.get(gateway.id) ?? [];
      const gatewayMatches = matchingIds.has(gateway.id);
      const matchedChildren = hasKeyword ? filterDeviceOptions(children, keyword, "all") : [];
      const isExpanded = expandedSet.has(gateway.id) || matchedChildren.length > 0;
      const shown = isExpanded
        ? (hasKeyword && matchedChildren.length > 0 ? matchedChildren : children)
        : [];
      if (!gatewayMatches && !shown.length) continue;
      if (shown.length > 0) {
        childrenToRender.set(gateway.id, shown);
        shown.forEach((child) => groupedChildren.add(child.id));
      }
    }
  }
  const rootOptions =
    category === "gateway_node"
      ? options.filter((device) => topology(device) === "gateway_node" && matchingIds.has(device.id))
      : topLevelDevices.filter(
          (device) => matchingIds.has(device.id) || childrenToRender.has(device.id),
        );
  const categoryLabel = (id: DeviceOptionCategory) => id === "gateway_node" ? t("platform:deviceList.nodeFilter") : t(`platform:deviceList.category.${id}`);
  const grouped =
    category === "gateway_node"
      ? rootOptions.length > 0
        ? [{ id: "gateway_node" as DeviceOptionCategory, items: rootOptions }]
        : []
      : deviceBusinessCategories
          .filter((id) => id !== "all")
          .map((id) => ({
            id: id as DeviceOptionCategory,
            items: rootOptions.filter((device) => deviceOptionCategory(device) === id),
          }))
          .filter((group) => group.items.length > 0);
  const visibleIds = [...new Set([...rootOptions.map((device) => device.id), ...groupedChildren])];
  const availableCategories: DeviceOptionCategory[] = deviceBusinessCategories.filter(
    (id) => id === "all" || topLevelDevices.some((device) => deviceOptionCategory(device) === id),
  );
  if (includeNodes && options.some((device) => topology(device) === "gateway_node")) {
    availableCategories.push("gateway_node");
  }
  const toggleGatewayExpand = (gatewayId: string) => {
    setExpandedGateways((current) =>
      current.includes(gatewayId)
        ? current.filter((item) => item !== gatewayId)
        : [...current, gatewayId],
    );
  };
  const busy = loading || childQueries.some((query) => query.isFetching);
  const childError = childQueries.some((query) => query.isError);
  const changeOpen = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (nextOpen) { setKeyword(""); setCategory("all"); setExpandedGateways([]); }
  };
  const selectDevice = (id: string) => {
    if (disabled) return;
    if (props.multiple) {
      if (selectedSet.has(id)) props.onChange(selectedIds.filter((item) => item !== id));
      else if (!atLimit) props.onChange([...selectedIds, id]);
    } else {
      props.onChange(id);
      setKeyword("");
      setOpen(false);
    }
  };
  const renderDevice = (device: DeviceOption, child = false) => (
    <CommandItem
      key={device.id}
      value={device.id}
      disabled={disabled || (!selectedSet.has(device.id) && props.multiple && atLimit)}
      aria-label={`${device.name}${selectedSet.has(device.id) ? "，已选择" : ""}`}
      className={`device-option-item${child ? " device-option-child" : ""}${selectedSet.has(device.id) ? " selected" : ""}`}
      onSelect={() => selectDevice(device.id)}
    >
      <span><strong>{device.name}</strong>{device.asset_no && <small>资产编号 {device.asset_no}</small>}</span>
      <Check className="device-option-check" size={16} aria-hidden="true" />
    </CommandItem>
  );
  const summary = props.multiple
    ? selectedIds.length ? `${selected[0]?.name ?? "已选设备"}${selectedIds.length > 1 ? ` 等 ${selectedIds.length} 台` : ""}` : placeholder
    : selected[0]?.name ?? (props.value ? "已选设备（不在当前可选范围）" : placeholder);
  const content = (
    <Command shouldFilter={false} loop label={ariaLabel} className="device-selector-command" defaultValue={variant === "inline" ? "__device_selector_idle__" : undefined}>
      <CommandInput
        autoFocus={variant !== "inline"}
        value={keyword}
        onValueChange={setKeyword}
        disabled={disabled}
        placeholder={searchPlaceholder}
        aria-label={`${ariaLabel}：搜索`}
      />
      {availableCategories.length > 2 && <Tabs value={category} onValueChange={(value) => setCategory(value as DeviceOptionCategory)} onKeyDown={(event) => event.stopPropagation()}>
        <TabsList className="device-option-categories" aria-label="设备分类">
          {availableCategories.map(id => <TabsTrigger key={id} value={id} disabled={disabled}>{categoryLabel(id)}</TabsTrigger>)}
        </TabsList>
      </Tabs>}
      {props.multiple && <div className="device-selector-toolbar" onKeyDown={(event) => event.stopPropagation()}>
        <span aria-live="polite">已选 {selectedIds.length} 台{Number.isFinite(maxSelected) ? ` / 最多 ${maxSelected} 台` : ""}</span>
        <div>
          <Button type="button" variant="ghost" size="sm" disabled={disabled || atLimit || !visibleIds.some((id) => !selectedSet.has(id))} onClick={() => props.onChange([...selectedIds, ...visibleIds.filter((id) => !selectedSet.has(id)).slice(0, Math.max(0, maxSelected - selectedIds.length))])}>全选筛选结果</Button>
          <Button type="button" variant="ghost" size="sm" disabled={disabled || !selectedIds.length} onClick={() => props.onChange([])}>清空</Button>
        </div>
      </div>}
      {busy && <p className="device-selector-status" role="status">正在加载{loading ? "设备" : "节点"}…</p>}
      {childError && <div className="device-selector-status" role="alert">部分节点加载失败<Button type="button" variant="ghost" size="sm" onClick={() => childQueries.filter((query) => query.isError).forEach((query) => void query.refetch())}>重试</Button></div>}
      <CommandList className="device-option-results" aria-label={ariaLabel}>
        {!visibleIds.length && !busy && <CommandEmpty>{options.length ? "没有匹配的设备，请调整搜索或分类" : "暂无可选设备"}</CommandEmpty>}
        {grouped.map((group) => (
          <CommandGroup key={group.id} heading={`${categoryLabel(group.id)} · ${group.items.length}`} className="device-option-group">
            {group.items.map((device) => {
              const gatewayChildren = includeNodes && topology(device) === "gateway" ? (childrenByGateway.get(device.id) ?? []) : [];
              const canExpand = includeNodes && category !== "gateway_node" && topology(device) === "gateway" && gatewayChildren.length > 0;
              if (!canExpand) return renderDevice(device);
              const renderedChildren = childrenToRender.get(device.id) ?? [];
              const expanded = renderedChildren.length > 0;
              return (
                <div key={device.id} className="device-option-gateway">
                  <div className="device-option-gateway-row">
                    {renderDevice(device)}
                    <button
                      type="button"
                      className="device-option-expand"
                      aria-expanded={expanded}
                      aria-label={expanded ? `收起 ${device.name} 节点` : `展开 ${device.name} 节点`}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        toggleGatewayExpand(device.id);
                      }}
                    >
                      {expanded ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                      <span>{gatewayChildren.length}</span>
                    </button>
                  </div>
                  {renderedChildren.map((child) => renderDevice(child, true))}
                </div>
              );
            })}
          </CommandGroup>
        ))}
      </CommandList>
      {props.multiple && variant !== "inline" && <div className="device-selector-footer" onKeyDown={(event) => event.stopPropagation()}><Button type="button" onClick={() => setOpen(false)}>完成</Button></div>}
    </Command>
  );
  const trigger = (
    <button
      type="button"
      className="shadcn-select-trigger device-quick-switch-input"
      role="combobox"
      aria-haspopup={isMobile ? "dialog" : "listbox"}
      aria-label={ariaLabel}
      aria-expanded={open}
      disabled={disabled}
      title={summary}
    >
      <span className={`device-quick-switch-value${selectedIds.length ? "" : " placeholder"}`}>{loading && !selectedIds.length ? "正在加载设备…" : summary}</span>
      <ChevronsUpDown size={15} aria-hidden="true" />
    </button>
  );
  return <div className={`device-quick-switch-control device-selector-${variant} ${className}`.trim()}>
    {variant === "inline" ? content : isMobile ? <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="data-device-selector" aria-describedby={undefined}>
        <DialogTitle>{ariaLabel}</DialogTitle>
        {content}
      </DialogContent>
    </Dialog> : <Popover modal open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent className="device-quick-switch-menu" align={variant === "compact" ? "end" : "start"}>{content}</PopoverContent>
    </Popover>}
  </div>;
}
