import { describe, expect, it } from "vitest";
import { addressedCommand, addressRule, blankDraft, deviceAddressDraft, generate, inspectCommand, is485, matchingRule, parseRead } from "../../apps/admin/src/modbus-command";

describe("sensor command builder", () => {
  it.each([
    ["0101001300250C14", "01", "19", "37"],
    ["010200C40016B839", "02", "196", "22"],
    ["FF030001000341D5", "03", "1", "3"],
    ["01040000000131CA", "04", "0", "1"],
    ["010500ACFF004C1B", "05", "172", "1"],
    ["0006010700003826", "06", "263", "0"],
    ["010F0013000A02CD0172CB", "0F", "19", "1011001110"],
    ["01100001000204000A01029230", "10", "1", "10, 258"],
  ])("round trips %s with either CRC byte order", (wire, fn, start, data) => {
    for (const check of ["low_high", "high_low"] as const) {
      const expected = check === "low_high" ? wire : wire.slice(0,-4) + wire.slice(-2) + wire.slice(-4,-2);
      const result = inspectCommand(expected.toLowerCase());
      expect(result).toMatchObject({ crc: "valid", draft: { mode: "rtu", fn, start, data, check } });
      expect(generate(result.draft!).command).toBe(expected);
      if (fn !== "03" && fn !== "04") expect(parseRead(expected)).toBeUndefined();
    }
  });

  it("keeps the V1 structured register read contract", () => {
    for (const port of [485, "485", "rs-485", "RS485"]) expect(is485(port)).toBe(true);
    expect(is485("ad")).toBe(false);
    expect(parseRead("ff 03 00 01 00 03 41 d5")).toEqual({
      address: 255, function: 3, register: 1, count: 3, crc_order: "low_high",
    });
    expect(parseRead("FF0300010003D541")?.crc_order).toBe("high_low");
  });

  it("changes only the address and CRC, preserving byte order and the original on restore", () => {
    for (const wire of ["ff 03 00 01 00 03 41 d5", "ff 03 00 01 00 03 d5 41"]) {
      const base = deviceAddressDraft(wire)!;
      const result = addressedCommand(wire, base, "0x02");
      expect(result.body).toBe("020300010003");
      expect(inspectCommand(result.command)).toMatchObject({ crc: "valid", draft: { check: base.check } });
      expect(addressedCommand(wire, base, "255").command).toBe(wire);
      for (const address of ["", "256", "0x"]) expect(addressedCommand(wire, base, address).error).toBeTruthy();
    }
    for (const wire of ["FF0300010003", "FF03000100030000", "READ"]) expect(deviceAddressDraft(wire)).toBeUndefined();
  });

  it("uses a matching template rule for custom commands without guessing the checksum", () => {
    for (const check of ["sum", "xor", "none"] as const) {
      const d = { ...blankDraft(), mode: "custom" as const, fn: "41", address: "1", data: "00 01", check };
      const wire = generate(d).command!;
      const rule = addressRule(d);
      expect(deviceAddressDraft(wire)).toBeUndefined();
      expect(matchingRule(wire, { ...rule, payload: "410002" })).toBeUndefined();
      const base = deviceAddressDraft(wire, rule)!;
      const next = addressedCommand(wire, base, "5");
      expect(next.command).toBe(generate({ ...d, address: "5" }).command);
      expect(matchingRule(next.command, rule)).toEqual(rule);
    }
  });

  it("allows explicit repair without declaring the original valid", () => {
    for (const tail of ["", "41", "0000", "XXXX"]) {
      const raw = "FF0300010003" + tail;
      const result = inspectCommand(raw);
      expect(parseRead(raw)).toBeUndefined();
      expect(result.crc).toBe(tail.length < 4 ? "missing" : "invalid");
      expect(generate(result.draft!).command).toBe("FF030001000341D5");
    }
  });

  it("builds custom commands and supports complete payloads with optional checksum", () => {
    const draft = { ...blankDraft(), mode: "custom" as const, address: "0xFF", fn: "41", data: "00 01" };
    expect(generate(draft).command).toBe("FF410001A1E4");
    expect(inspectCommand("FF410001A1E4").draft).toMatchObject({ mode: "custom", data: "0001" });
    const payload = { ...draft, mode: "hex" as const, data: "AA 55 01" };
    expect(generate({ ...payload, check: "none" }).command).toBe("AA5501");
    expect(generate({ ...payload, check: "sum" }).command).toBe("AA550100");
    expect(generate({ ...payload, check: "xor" }).command).toBe("AA5501FE");
  });

  it("rejects invalid lengths, addresses, writes and quantity overflows", () => {
    for (const raw of ["custom", "0106", "0105000100030000", "0103000000000000", "01100001000202000A01029230"]) {
      expect(inspectCommand(raw).reason).toBeTruthy();
    }
    for (const patch of [{ address: "" }, { address: "256" }, { start: "65535", data: "2" },
      { fn: "06", data: "" }, { fn: "01", data: "2001" }, { fn: "0F", data: "102" },
      { fn: "10", data: "1,65536" }, { fn: "10", data: Array(124).fill(1).join(",") }]) {
      expect(generate({ ...blankDraft(), ...patch }).error).toBeTruthy();
    }
  });
});
