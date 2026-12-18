// Builds a silent PCM WAV file: the station bed used to heal timeline gaps.

export function silentWav(durationSec: number, sampleRate = 8000): Uint8Array {
  if (!(durationSec > 0) || !Number.isInteger(sampleRate) || sampleRate <= 0) {
    throw new Error("durationSec must be > 0 and sampleRate a positive integer");
  }
  const channels = 1;
  const bytesPerSample = 2; // 16-bit
  const dataBytes = Math.round(durationSec * sampleRate) * channels * bytesPerSample;
  const buf = new Uint8Array(44 + dataBytes); // samples stay 0 = silence
  const view = new DataView(buf.buffer);
  const ascii = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * bytesPerSample, true); // byte rate
  view.setUint16(32, channels * bytesPerSample, true); // block align
  view.setUint16(34, bytesPerSample * 8, true); // bits per sample
  ascii(36, "data");
  view.setUint32(40, dataBytes, true);
  return buf;
}
