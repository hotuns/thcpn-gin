import { describe, expect, it } from "vitest";
import { inspectRead, is485, makeRead, parseRead } from "../../apps/admin/src/modbus-command";

describe("485 command editing", () => {
  it("recognizes vendor address FF and retains the checksum order after editing", () => {
    for (const port of [485, "485", "rs-485", "RS485"]) expect(is485(port)).toBe(true);
    expect(is485("ad")).toBe(false);
    const low = parseRead("ff 03 00 01 00 03 41 d5");
    const high = parseRead("FF0300010003D541");
    expect(low).toEqual({ address: 255, function: 3, register: 1, count: 3, crc_order: "low_high" });
    expect(high?.crc_order).toBe("high_low");
    for (const read of [low!, high!]) {
      const changed = { ...read, address: 0 };
      expect(parseRead(makeRead(changed), changed.crc_order)).toEqual(changed);
    }
  });

  it("allows explicit repair but does not submit an invalid structured request", () => {
    for (const tail of ["", "41", "0000", "XXXX"]) {
      const raw = "FF0300010003" + tail;
      const result = inspectRead(raw);
      expect(parseRead(raw)).toBeUndefined();
      expect(result).toMatchObject({ crc: tail.length < 4 ? "missing" : "invalid" });
      if ("read" in result) expect(makeRead(result.read)).toBe("FF030001000341D5");
    }
  });

  it("leaves other protocols and non-read commands in raw mode with a reason", () => {
    for (const raw of ["custom", "0106", "0106000100030000", "0103000000000000"]) {
      expect(inspectRead(raw)).toMatchObject({ reason: expect.any(String) });
    }
  });
});
