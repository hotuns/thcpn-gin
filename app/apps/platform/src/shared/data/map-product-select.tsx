import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, deviceProductFilters, mapDeviceProduct, type DeviceMapItem } from "@thcpn/api";
import { useLocale } from "@thcpn/i18n";
import { SelectInput } from "../ui";

type Props = {
  devices: DeviceMapItem[];
  value: string;
  onChange: (id: string) => void;
  admin?: boolean;
  themeClassName?: string;
  includeNodes?: boolean;
};

export function MapProductSelect({ devices, value, onChange, admin = false, includeNodes = false, themeClassName }: Props) {
  const { locale, t } = useLocale();
  const catalog = useQuery({
    queryKey: admin ? ["admin", "product-catalog"] : ["product-catalog"],
    queryFn: admin ? api.admin.productCatalog : api.devices.productCatalog,
    staleTime: 60_000,
  });
  const groups = useMemo(() => deviceProductFilters(devices.map(mapDeviceProduct), catalog.data, locale, includeNodes), [devices, catalog.data, locale, includeNodes]);
  return <SelectInput themeClassName={themeClassName} className="map-product-select" aria-label={t("platform:deviceList.productFilter")} value={value} onValueChange={onChange}>
    <option value="">{t("platform:deviceList.productFilter")}</option>
    <option value="unset">{t("platform:deviceList.unassignedModel")}</option>
    {groups.flatMap(group => [
      <option key={group.value} value={group.value}>{group.label}</option>,
      ...(group.children ?? []).map(model => <option key={model.value} value={model.value}>{group.label} / {model.label}</option>),
    ])}
  </SelectInput>;
}
