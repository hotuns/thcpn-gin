export type CRCOrder = "low_high" | "high_low";
export type RegisterRead = { address: number; function: number; register: number; count: number; crc_order: CRCOrder };

export function templateCRCOrder(variants: unknown): CRCOrder {
  const thcpn = (variants as { thcpn?: { modbus_read?: { crc_order?: unknown } } } | undefined)?.thcpn;
  return thcpn?.modbus_read?.crc_order === "high_low" ? "high_low" : "low_high";
}

export function makeRead(read: RegisterRead) {
  const { address, function: fn, register, count } = read;
  if (![address, fn, register, count].every(Number.isInteger) || address < 0 || address > 255 ||
    ![3, 4].includes(fn) || register < 0 || count < 1 || count > 125 || register + count > 65536) return "";
  const bytes = [address, fn, register >> 8, register & 255, count >> 8, count & 255];
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; ++i) crc = (crc >>> 1) ^ (crc & 1 ? 0xa001 : 0);
  }
  const tail = read.crc_order === "high_low" ? [crc >> 8, crc & 255] : [crc & 255, crc >> 8];
  return [...bytes, ...tail].map(b => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

export function is485(port: unknown) {
  return /^(?:RS[ -]?)?485$/i.test(String(port ?? "").trim());
}

type Inspection =
  | { read: RegisterRead; crc: "valid" | "missing" | "invalid" }
  | { reason: string };

// Only the editor can work with an incomplete checksum. Never compile such
// a command on form submission unless the user explicitly repaired the frame.
export function inspectRead(value: unknown, preferred: CRCOrder = "low_high"): Inspection {
  const raw = String(value ?? "").replace(/\s/g, "").toUpperCase();
  if (!raw) return { reason: "" };
  if (!/^[0-9A-F]+$/.test(raw.slice(0, 12))) return { reason: "命令中包含非十六进制字符。" };
  if (raw.length < 12 || raw.length > 16) return { reason: "读寄存器命令应为 6 字节请求及 2 字节 CRC16。" };
  const read: RegisterRead = {
    address: parseInt(raw.slice(0, 2), 16),
    function: parseInt(raw.slice(2, 4), 16),
    register: parseInt(raw.slice(4, 8), 16),
    count: parseInt(raw.slice(8, 12), 16),
    crc_order: preferred,
  };
  if (![3, 4].includes(read.function)) return { reason: "当前功能码为 " + raw.slice(2, 4) + "，读寄存器分项设置支持 03 和 04。" };
  if (read.count < 1 || read.count > 125) return { reason: "读取数量超出 1–125 的范围。" };
  if (read.register + read.count > 65536) return { reason: "读取范围超过最后一个寄存器 65535。" };
  if (raw.length < 16) return { read, crc: "missing" };
  const generated = makeRead(read);
  if (generated === raw) return { read, crc: "valid" };
  if (generated.slice(14) + generated.slice(12, 14) === raw.slice(12)) {
    return { read: { ...read, crc_order: preferred === "low_high" ? "high_low" : "low_high" }, crc: "valid" };
  }
  return { read, crc: "invalid" };
}

export function parseRead(value: unknown, preferred?: CRCOrder) {
  const result = inspectRead(value, preferred);
  return "crc" in result && result.crc === "valid" ? result.read : undefined;
}
