import { describe, expect, it } from "vitest";
import { pauseWav } from "@/lib/audio/pause-wav";
import { PAUSE_SOUND, volumeAt, withPauseSound } from "@/lib/pause-sound";
import type { Segment } from "@/lib/scheduler";

const seg = (id: string, kind: Segment["kind"], startSec: number, durationSec: number) =>
  ({ id, kind, assetId: kind === "bed" ? "bed" : id, title: id, artist: null, startSec, durationSec, endSec: startSec + durationSec, loop: kind === "bed" }) as Segment;

describe("the soft sound in the pauses (CLAUDE.md §28.6)", () => {
  const rate = 16_000;
  const wav = pauseWav(PAUSE_SOUND.durationSec, rate);
  const view = new DataView(wav.buffer);
  const at = (i: number) => view.getInt16(44 + i * 2, true) / 32767;
  const samples = (wav.length - 44) / 2;

  it("is soft but audible, and starts and ends in silence so it repeats without a click", () => {
    let peak = 0, sum = 0;
    for (let i = 0; i < samples; i++) { peak = Math.max(peak, Math.abs(at(i))); sum += at(i) ** 2; }
    expect(samples / rate).toBe(PAUSE_SOUND.durationSec);
    expect(peak).toBeLessThan(0.17);
    expect(Math.sqrt(sum / samples)).toBeGreaterThan(0.02);
    expect(Math.abs(at(0))).toBeLessThan(0.001);
    expect(Math.abs(at(samples - 1))).toBeLessThan(0.001);
  });

  it("plays only in pauses, and changes no time, no order and no other item", () => {
    const segments = [seg("l1", "lesson", 0, 500), seg("p1", "bed", 500, 40), seg("q", "quote", 540, 90), seg("p2", "bed", 630, 3), seg("l2", "lesson", 633, 500), seg("empty", "bed", 1133, 3000)];
    const day = withPauseSound({ segments, audio: { bed: { url: "b", durationSec: 60 } } });
    expect(day.segments.map((s) => s.assetId)).toEqual(["l1", PAUSE_SOUND.id, "q", "bed", "l2", "bed"]);
    expect(day.segments.map((s) => ({ ...s, assetId: "" }))).toEqual(segments.map((s) => ({ ...s, assetId: "" })));
    expect(day.audio.bed).toEqual({ url: "b", durationSec: 60 });
  });

  it("fades out before the next item, and never touches the volume of anything else", () => {
    expect(volumeAt(PAUSE_SOUND.id, 20)).toBe(1);
    expect(volumeAt(PAUSE_SOUND.id, 1.25)).toBeCloseTo(0.5);
    expect(volumeAt(PAUSE_SOUND.id, -0.1)).toBe(0);
    for (const left of [100, 1, 0, -1]) expect(volumeAt("lesson", left)).toBe(1);
  });
});
