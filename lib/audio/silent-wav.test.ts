import { describe, expect, it } from "vitest";
import { silentWav } from "@/lib/audio/silent-wav";

describe("silentWav", () => {
  it("writes a valid 16-bit mono PCM header and the right data length", () => {
    const wav = silentWav(60, 8000);
    const view = new DataView(wav.buffer);
    const text = (o: number) => String.fromCharCode(...wav.slice(o, o + 4));
    expect(text(0)).toBe("RIFF");
    expect(text(8)).toBe("WAVE");
    expect(text(36)).toBe("data");
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(8000);
    expect(view.getUint32(40, true)).toBe(60 * 8000 * 2);
    expect(wav.length).toBe(44 + 60 * 8000 * 2);
  });

  it("contains only silence", () => {
    expect(silentWav(1).slice(44).every((b) => b === 0)).toBe(true);
  });

  it("rejects invalid input", () => {
    expect(() => silentWav(0)).toThrow();
    expect(() => silentWav(1, 0)).toThrow();
  });
});
