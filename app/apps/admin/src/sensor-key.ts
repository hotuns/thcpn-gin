const encoder = new TextEncoder();

export const keyValidator = {
  async validator(_: unknown, key?: string) {
    if (!key) return;
    const size = encoder.encode(key).length;
    if (key.trim() !== key) throw new Error("Key 不能带首尾空格");
    if (size > 8) throw new Error("Key 最多 8 字节，当前 " + size + " 字节");
  },
};

// Never shorten or reassign existing device keys. Only new instances enter this allocator.
export function allocateKey(preferred: string, used: Set<string>, fallback = "m") {
  if (preferred && preferred.trim() === preferred && encoder.encode(preferred).length <= 8 && !used.has(preferred)) return preferred;
  const stem = /^[a-z][a-z0-9]*$/i.test(preferred) ? preferred.toLowerCase() : fallback;
  for (let n = 1; n < 10000000; n++) {
    const suffix = n === 1 ? "" : String(n);
    const candidate = stem.slice(0, 8 - suffix.length) + suffix;
    if (!used.has(candidate)) return candidate;
  }
  throw new Error("无法分配唯一 Key，请检查设备数据流");
}

// A selection may release this row's last suggestion, never a manually entered
// key or a matching key still occupied by another protocol item.
export function suggestMetricKey(shortKey: string, occupied: Iterable<string>, key?: string, generated?: string) {
  if (key && key !== generated) return undefined;
  const keys = Array.from(occupied);
  if (key) {
    const index = keys.indexOf(key);
    if (index >= 0) keys.splice(index, 1);
  }
  return allocateKey(shortKey, new Set(keys));
}
