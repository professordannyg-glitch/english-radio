import { describe, expect, it } from "vitest";
import { parseBool, parseEpochMs, parseTimeZone, readStationConfig } from "@/lib/env";

describe("env parsing", () => {
  it("parses booleans with a fallback", () => {
    expect(parseBool(undefined, false)).toBe(false);
    expect(parseBool("true", false)).toBe(true);
    expect(parseBool(" 0 ", true)).toBe(false);
    expect(() => parseBool("yes", false)).toThrow();
  });

  it("requires a non-negative integer epoch", () => {
    expect(parseEpochMs("1767236400000")).toBe(1767236400000);
    expect(() => parseEpochMs(undefined)).toThrow();
    expect(() => parseEpochMs("1.5")).toThrow();
    expect(() => parseEpochMs("-1")).toThrow();
  });

  it("validates IANA time zones", () => {
    expect(parseTimeZone(undefined, "America/Sao_Paulo")).toBe("America/Sao_Paulo");
    expect(() => parseTimeZone("Mars/Olympus", "UTC")).toThrow();
  });

  it("defaults forward seeking and HLS mode to off", () => {
    const cfg = readStationConfig({ STATION_EPOCH_UTC_MS: "1767236400000" });
    expect(cfg.allowSeekForward).toBe(false);
    expect(cfg.liveHlsMode).toBe(false);
    expect(cfg.timeZone).toBe("America/Sao_Paulo");
  });
});
