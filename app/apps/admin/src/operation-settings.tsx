import { Flex, Select, Typography } from "antd";
import type { ProductModel } from "@thcpn/api";

export const operations = [
  { code: "firmware_update", label: "固件升级" },
  { code: "calibratable", label: "设备校准" },
] as const;

type Settings = NonNullable<ProductModel["operation_defaults"]>;

export const isOperation = (code: unknown) => operations.some(op => op.code === code);

export function OperationSettings({
  value = {}, onChange, model, level, disabled,
}: {
  value?: Settings;
  onChange?: (next: Settings) => void;
  model?: ProductModel;
  level: "device" | "model";
  disabled?: boolean;
}) {
  return <Flex vertical gap={8}>
    {operations.map(({code, label}) => {
      const inherited = model?.operation_defaults?.[code];
      const source = level === "model" ? "沿用接入服务" : inherited === undefined
        ? "自动（接入服务）" : "沿用型号（" + (inherited ? "启用" : "关闭") + "）";
      return <Flex key={code} align="center" gap={16}>
        <Typography.Text>{label}</Typography.Text>
        <Select
          aria-label={label}
          style={{ flex: 1 }}
          disabled={disabled}
          value={value[code] === undefined ? "inherit" : value[code] ? "on" : "off"}
          options={[
            { value: "inherit", label: source },
            { value: "on", label: "启用" },
            { value: "off", label: "关闭" },
          ]}
          onChange={setting => {
            const next = { ...value };
            if (setting === "inherit") delete next[code];
            else next[code] = setting === "on";
            onChange?.(next);
          }}
        />
      </Flex>;
    })}
  </Flex>;
}
