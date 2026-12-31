export type CRCOrder = "low_high" | "high_low";
export type RegisterRead = { address: number; function: number; register: number; count: number; crc_order: CRCOrder };

export function templateCRCOrder(variants: unknown): CRCOrder {
  const thcpn = (variants as { thcpn?: { modbus_read?: { crc_order?: unknown } } } | undefined)?.thcpn;
  return thcpn?.modbus_read?.crc_order === "high_low" ? "high_low" : "low_high";
}

export function is485(port: unknown) {
  return /^(?:RS[ -]?)?485$/i.test(String(port ?? "").trim());
}

export const functionNames: Record<string, string> = {
  "01": "读线圈", "02": "读离散输入", "03": "读保持寄存器", "04": "读输入寄存器",
  "05": "写单个线圈", "06": "写单个寄存器", "0F": "写多个线圈", "10": "写多个寄存器",
};

export type Checksum = CRCOrder | "sum" | "xor" | "none";
export type Draft = {
  mode: "rtu" | "custom" | "hex";
  address: string;
  fn: string;
  start: string;
  data: string;
  check: Checksum;
};
export type Preview = { body: string; trailer: string; command: string; count?: number; error?: never }
  | { error: string; command?: never; body?: never; trailer?: never; count?: never };

export const compact = (value: unknown) => String(value ?? "").replace(/\s/g, "").toUpperCase();
const hex = (n: number, digits = 2) => n.toString(16).padStart(digits, "0").toUpperCase();
const word = (n: number) => hex(n, 4);
const uint = (s: string) => /^(?:\d+|0x[\da-f]+)$/i.test(s.trim()) ? Number(s) : NaN;
export const functionCode = (s: string) => s.trim().replace(/^0x/i, "").toUpperCase().padStart(2, "0");
export const isWrite = (fn: string) => ["05", "06", "0F", "10"].includes(fn);
const validHex = (s: string) => /^(?:[\dA-F]{2})*$/.test(s);

function trailer(body: string, method: Checksum) {
  if (method === "none") return "";
  let result = method === "sum" || method === "xor" ? 0 : 0xffff;
  for (let i = 0; i < body.length; i += 2) {
    const byte = parseInt(body.slice(i, i+2), 16);
    if (method === "sum") result = (result + byte) & 255;
    else if (method === "xor") result ^= byte;
    else {
      result ^= byte;
      for (let j = 0; j < 8; ++j) result = (result >>> 1) ^ (result & 1 ? 0xa001 : 0);
    }
  }
  if (method === "sum" || method === "xor") return hex(result);
  return method === "high_low" ? word(result) : hex(result & 255) + hex(result >> 8);
}

function frame(body: string, check: Checksum, count?: number): Preview {
  const suffix = trailer(body, check);
  return { body, trailer: suffix, command: body + suffix, count };
}

export function generate(d: Draft): Preview {
  const data = compact(d.data);
  if (d.mode === "hex") {
    if (!data || !validHex(data)) return { error: "请输入完整的十六进制字节，例如 AA 01 02。" };
    return frame(data, d.check);
  }
  const address = uint(d.address);
  if (!(address >= 0 && address <= 255)) return { error: "通信地址应为 0–255，可用 0xFF 表示 255。" };
  if (!/^(?:0x)?[0-9a-f]{1,2}$/i.test(d.fn.trim())) return { error: "功能码应为一字节十六进制数。" };
  const fn = functionCode(d.fn);
  const header = hex(address) + fn;
  if (d.mode === "custom") {
    if (!validHex(data) || data.length > 504) return { error: "数据区最多 252 字节，请按完整十六进制字节填写。" };
    return frame(header + data, d.check);
  }
  if (!(fn in functionNames)) return { error: "请切换到自定义功能码。" };
  if (d.check !== "low_high" && d.check !== "high_low") return { error: "Modbus RTU 需要 CRC16。" };
  const start = uint(d.start);
  if (!(start >= 0 && start <= 65535)) return { error: "起始地址范围为 0–65535，可使用 0x 前缀输入十六进制。" };
  const head = header + word(start);
  if (fn === "05") {
    if (data !== "0" && data !== "1") return { error: "请选择线圈状态。" };
    return frame(head + (data === "1" ? "FF00" : "0000"), d.check);
  }
  if (fn === "06") {
    const value = uint(d.data);
    if (!(value >= 0 && value <= 65535)) return { error: "写入值应为 0–65535，支持 0x 前缀。" };
    return frame(head + word(value), d.check);
  }
  let count: number;
  let extra = "";
  if (fn === "10") {
    const values = d.data.trim().split(/[\s,，]+/).map(uint);
    if (values.length > 123 || values.some(v => !(v >= 0 && v <= 65535))) {
      return { error: "请填写 1–123 个寄存器值，每个值为 0–65535。" };
    }
    count = values.length;
    extra = hex(count*2) + values.map(word).join("");
  } else if (fn === "0F") {
    const bits = data.replace(/[,，]/g, "");
    if (!/^[01]{1,1968}$/.test(bits)) return { error: "请按地址顺序填写 1–1968 个线圈状态，每个状态为 0 或 1。" };
    count = bits.length;
    extra = hex(Math.ceil(count/8));
    // Modbus sends the lowest addressed coil as bit zero of each byte.
    for (let i = 0; i < count; i += 8) extra += hex(parseInt(bits.slice(i, i+8).split("").reverse().join(""), 2));
  } else {
    count = uint(d.data);
    const max = fn === "01" || fn === "02" ? 2000 : 125;
    if (!(count >= 1 && count <= max)) return { error: "读取数量应为 1–" + max + "。" };
  }
  if (start + count > 65536) return { error: "操作范围超过最后一个地址 65535。" };
  return frame(head + word(count) + extra, d.check, count);
}

export function blankDraft(order: CRCOrder = "low_high"): Draft {
  return { mode: "rtu", address: "1", fn: "03", start: "0", data: "1", check: order };
}

type Parsed = { draft: Draft; crc: "valid" | "missing" | "invalid"; reason?: never } |
  { reason: string; draft?: never; crc?: never };

function matchOrder(body: string, tail: string, preferred: CRCOrder) {
  const other = preferred === "low_high" ? "high_low" : "low_high";
  if (trailer(body, preferred) === tail) return preferred;
  if (trailer(body, other) === tail) return other;
}

export function inspectCommand(value: unknown, preferred: CRCOrder = "low_high"): Parsed {
  const raw = compact(value);
  if (!raw) return { reason: "" };
  if (!validHex(raw.slice(0, 4)) || raw.length < 4 || raw.length > 512) return { reason: "无法识别地址和功能码，可保留原始命令。" };
  const fn = raw.slice(2, 4);
  const draft = { ...blankDraft(preferred), address: String(parseInt(raw.slice(0, 2), 16)), fn };
  if (!(fn in functionNames)) {
    // Without a known payload length, only split off a positively identified checksum.
    const body = raw.slice(0, -4);
    const order = raw.length >= 8 && validHex(raw) && matchOrder(body, raw.slice(-4), preferred);
    if (!order) return { reason: "无法确定自定义功能码的数据长度或校验方式，已保留原始命令。" };
    return { draft: { ...draft, mode: "custom", data: body.slice(4), check: order }, crc: "valid" };
  }
  const malformed = { reason: "报文长度或参数与功能码 " + fn + " 不符，已保留原始命令。" };
  if (raw.length < 12 || !validHex(raw.slice(0, 12))) return malformed;
  draft.start = String(parseInt(raw.slice(4, 8), 16));
  const param = parseInt(raw.slice(8, 12), 16);
  draft.data = String(param);
  let length = 12;
  if (fn === "05") {
    if (param !== 0 && param !== 0xff00) return malformed;
    draft.data = param === 0 ? "0" : "1";
  }
  if (fn === "10" || fn === "0F") {
    const size = fn === "10" ? param*2 : Math.ceil(param/8);
    length = 14 + size*2;
    if (raw.length < length || !validHex(raw.slice(0, length)) || parseInt(raw.slice(12, 14), 16) !== size) return malformed;
    const payload = raw.slice(14, length);
    if (fn === "10") {
      draft.data = Array.from({ length: param }, (_, i) => parseInt(payload.slice(i*4,i*4+4),16)).join(", ");
    } else {
      draft.data = Array.from({ length: param }, (_, i) => (parseInt(payload.slice((i>>3)*2,(i>>3)*2+2),16) >> (i%8)) & 1).join("");
    }
  }
  const body = raw.slice(0, length);
  const tail = raw.slice(length);
  const built = generate(draft);
  if (built.error) return { reason: built.error };
  if (tail.length > 4 || built.body !== body) return malformed;
  const order = matchOrder(body, tail, preferred);
  if (order) draft.check = order;
  return { draft, crc: order ? "valid" : tail.length < 4 ? "missing" : "invalid" };
}

// Only verified register reads use the existing V1 structured template contract.
// Other commands travel as native command strings, never as register reads.
export function parseRead(value: unknown, preferred?: CRCOrder): RegisterRead | undefined {
  const { draft, crc } = inspectCommand(value, preferred);
  if (!draft || crc !== "valid" || !["03", "04"].includes(draft.fn)) return;
  return { address: Number(draft.address), function: Number(draft.fn), register: Number(draft.start),
    count: Number(draft.data), crc_order: draft.check === "high_low" ? "high_low" : "low_high" };
}

// The template records only how to recognise a custom addressed frame. This
// is never part of params.command or the node's native protocol array.
export type AddressRule = { payload: string; check: Checksum };

export function addressRule(draft: Draft): AddressRule | undefined {
  if (draft.mode === "hex") return;
  const result = generate(draft);
  if (!result.body) return;
  // A normal RTU frame can be recovered from its CRC, except when both bytes
  // are identical. Preserve the configured order in that case.
  if (draft.mode === "rtu" && result.trailer.slice(0, 2) !== result.trailer.slice(2)) return;
  return { payload: result.body.slice(2), check: draft.check };
}

export function matchingRule(command: unknown, rule: unknown): AddressRule | undefined {
  const { payload, check } = (rule ?? {}) as Partial<AddressRule>;
  if (!payload || typeof payload !== "string" || payload.length > 506 || !validHex(payload) ||
    !check || !["low_high", "high_low", "sum", "xor", "none"].includes(check)) return;
  const wire = compact(command);
  if (!validHex(wire) || wire.length < 4) return;
  if (frame(wire.slice(0, 2) + payload, check).command === wire) return { payload, check };
}

export function deviceAddressDraft(command: unknown, rule?: AddressRule, preferred?: CRCOrder): Draft | undefined {
  const known = matchingRule(command, rule);
  if (known) {
    const { payload, check } = known;
    return { mode: "custom", fn: payload.slice(0, 2), data: payload.slice(2), check,
      address: String(parseInt(compact(command).slice(0, 2), 16)), start: "" };
  }
  // A checksum-free or malformed legacy command must stay opaque. In particular
  // never infer SUM8 or XOR8 from a single coincidentally matching byte.
  const parsed = inspectCommand(command, preferred);
  if (parsed.crc === "valid") return parsed.draft;
}

export function addressedCommand(original: string, base: Draft, address: string): Preview {
  const result = generate({ ...base, address });
  if (result.command && result.command === compact(original)) return { ...result, command: original };
  return result;
}
