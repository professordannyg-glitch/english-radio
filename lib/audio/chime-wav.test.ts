import { describe, expect, it } from "vitest";
import { chimeWav } from "./chime-wav";
import { TIME_CHECK_SEC } from "@/lib/scheduler";
import { TIME_VOICE_AT_SEC } from "@/lib/time-voice";

describe("station chime", () => {
  const rate = 16_000;
  const wav = chimeWav(TIME_CHECK_SEC, rate);
  const view = new DataView(wav.buffer);
  const peak = (from: number, to: number) => {
    let p = 0;
    for (let i = Math.floor(from * rate); i < Math.floor(to * rate); i++) p = Math.max(p, Math.abs(view.getInt16(44 + i * 2, true)) / 32767);
    return p;
  };
  it("is as long as the announcement", () => expect((wav.length - 44) / 2 / rate).toBe(TIME_CHECK_SEC));
  it("is audible but soft", () => {
    expect(peak(0, TIME_VOICE_AT_SEC)).toBeGreaterThan(0.1);
    expect(peak(0, TIME_VOICE_AT_SEC)).toBeLessThan(0.4);
  });
  it("is silent while the voice speaks", () => expect(peak(TIME_VOICE_AT_SEC, TIME_CHECK_SEC)).toBe(0));
});
