import { describe, expect, it } from "vitest";
import { suggestMetricKey } from "../../apps/admin/src/sensor-key";

describe("standard metric reporting keys", () => {
  it("assigns distinct keys across repeated measurements and protocol items", () => {
    const keys: string[] = [];
    for (let n = 0; n < 3; n++) keys.push(suggestMetricKey("st", keys)!);
    expect(keys).toEqual(["st", "st2", "st3"]);
    expect(suggestMetricKey("st", ["st", "st3"])).toBe("st2");
    expect(suggestMetricKey("st", ["st", "st2"], "st2", "st2")).toBe("st2");
    expect(suggestMetricKey("st", ["st", "st2", "st2"], "st2", "st2")).toBe("st3");
  });

  it("reserves suffix bytes even when the catalogue short key uses all eight", () => {
    const keys: string[] = [];
    for (let n = 0; n < 11; n++) keys.push(suggestMetricKey("abcdefgh", keys)!);
    expect(keys[0]).toBe("abcdefgh");
    expect(keys[1]).toBe("abcdefg2");
    expect(keys[9]).toBe("abcdef10");
    expect(new Set(keys).size).toBe(11);
    expect(keys.every(k => new TextEncoder().encode(k).length <= 8)).toBe(true);
  });

  it("only replaces an untouched suggestion when changing the standard", () => {
    expect(suggestMetricKey("rh", ["st", "rh"], "st", "st")).toBe("rh2");
    expect(suggestMetricKey("rh", ["st"], "st")).toBeUndefined();
    expect(suggestMetricKey("rh", ["tempA"], "tempA", "st")).toBeUndefined();
  });
});
