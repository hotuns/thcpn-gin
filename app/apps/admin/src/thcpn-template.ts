import type { JsonRecord, SensorTemplate } from "@thcpn/api";

const labels = ["name", "unit", "type", "index", "min", "max"] as const;

// Read both generations of V1 templates. New records store display fields in
// metrics, while a legacy record may only have them in params.contents.info.
export function templateFields(params: JsonRecord, metrics: JsonRecord[]) {
  const lookup = new Map(metrics.map(metric => [String(metric.key), metric]));
  const contents = (Array.isArray(params.contents) ? params.contents : []) as JsonRecord[];
  return contents.map((entry): JsonRecord => {
    const metric = lookup.get(String(entry.key));
    if (!metric) return { ...entry };
    const raw = (metric.raw ?? {}) as JsonRecord;
    const info = { ...(entry.info as JsonRecord), ...(raw.info as JsonRecord), ...(metric.info as JsonRecord) };
    for (const label of labels) {
      const value = metric[label] ?? raw[label];
      if (value != null) info[label] = value;
    }
    return { ...entry, info, standard_code: metric.standard_code ?? entry.standard_code };
  });
}

export function templateDraft(item: JsonRecord) {
  const entry = (item.config_entry ?? {}) as JsonRecord;
  const params = (entry.params ?? item.params ?? {}) as JsonRecord;
  const contents = templateFields(params, (item.metrics ?? []) as JsonRecord[])
    .map(({ standard_code, ...field }) => field);
  const port = entry.port ?? item.port;
  const sensor = entry.sensor ?? item.driver;
  const portNum = entry.port_num ?? (port || sensor || item.port_num ? item.port_num : undefined);
  return {
    sensorType: item.sensor_type, description: item.description, port_nums: item.port_nums,
    port: port || undefined, sensor: sensor || undefined, port_num: portNum,
    params: { ...params, contents },
  };
}

export function connectionLabel(item: JsonRecord) {
  const port = String(item.port ?? "").toUpperCase();
  const driver = item.sensor || item.driver;
  const number = item.port_num;
  if (!port && !driver && (number == null || (number === 0 && item.config_entry != null))) return "";
  return [port || driver, number != null && `端口 ${number}`].filter(Boolean).join(" · ");
}

export function splitTemplateFields(entries: JsonRecord[]) {
  const contents = entries.map(({ standard_code, info, ...native }) => {
    const extensions = { ...(info as JsonRecord) };
    for (const key of labels) {
      delete extensions[key];
      delete native[key];
    }
    return Object.keys(extensions).length ? { ...native, info: extensions } : native;
  });
  const metrics = entries.map(entry => {
    const info = { ...entry, ...(entry.info as JsonRecord) };
    return {
      key: entry.key, standard_code: entry.standard_code,
      info: Object.fromEntries(labels.filter(name => name in info).map(name => [name, info[name]])),
    };
  });
  return { contents, metrics };
}

export function readV1TemplateJSON(params: JsonRecord, rawMetrics: unknown) {
  const metrics = JSON.parse(String(rawMetrics ?? "[]"));
  const contents = params.contents;
  if (!Array.isArray(contents) || !Array.isArray(metrics) || ![...contents, ...metrics].every(x => x && typeof x === "object" && typeof x.key === "string")) {
    throw new Error("采集协议的 contents 和平台指标都应为带 Key 的数组");
  }
  const keys = new Set(contents.map(entry => entry.key));
  if (metrics.some(metric => !keys.has(metric.key)) || new Set(metrics.map(metric => metric.key)).size !== metrics.length) {
    throw new Error("平台指标的 Key 须与采集协议对应且不能重复");
  }
  const fields = templateFields(params, metrics);
  if (fields.some(field => !String((field.info as JsonRecord)?.name ?? field.name ?? "").trim())) {
    throw new Error("请为每个上报 Key 填写平台名称");
  }
  return { ...params, contents: fields };
}

export function protocolLabel(item: SensorTemplate) {
  const command = item.params.command;
  if (command == null || command === "") return item.driver || item.port || "无命令";
  return item.driver?.toLowerCase() === "modbusrtu" ? "Modbus RTU" : item.driver || item.port || "自定义命令";
}
