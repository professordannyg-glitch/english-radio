// Browser-only helpers of the transcript import (CLAUDE.md §21): the worker, the audio decoder and the free translator.
import type { SplitResult } from "@/lib/script-split";
import { ALIGN_SAMPLE_RATE, type AlignLine, type Alignment } from "@/lib/voice-align";

export type ImportJob = { type: "pdf"; bytes: ArrayBuffer } | { type: "align"; lines: AlignLine[]; pcm: ArrayBuffer };

/** One background worker; close() it when the import ends. */
export class ImportWorker {
  private worker = new Worker(new URL("./import.worker.ts", import.meta.url), { type: "module" });
  private waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private next = 0;

  constructor() {
    this.worker.onmessage = ({ data }: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
      const w = this.waiting.get(data.id);
      this.waiting.delete(data.id);
      if (data.error !== undefined) w?.reject(new Error(data.error));
      else w?.resolve(data.result);
    };
    this.worker.onerror = () => {
      for (const w of this.waiting.values()) w.reject(new Error("The background work stopped. Reload the page and try again."));
      this.waiting.clear();
    };
  }

  private run<T>(job: ImportJob, move: Transferable[]): Promise<T> {
    const id = this.next++;
    return new Promise<T>((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.worker.postMessage({ id, job }, move);
    });
  }
  readPdf(bytes: ArrayBuffer): Promise<SplitResult> {
    return this.run({ type: "pdf", bytes }, [bytes]);
  }
  align(lines: AlignLine[], pcm: Int16Array<ArrayBuffer>): Promise<Alignment | null> {
    return this.run({ type: "align", lines, pcm: pcm.buffer }, [pcm.buffer]);
  }
  close() {
    this.worker.terminate();
    for (const w of this.waiting.values()) w.reject(new Error("Stopped."));
    this.waiting.clear();
  }
}

/** A lesson's audio as the timing needs it: one channel, 16 000 samples a second. */
export async function lessonSound(url: string): Promise<Int16Array<ArrayBuffer>> {
  const res = await fetch(url);
  if (!res.ok) throw new Error("The lesson's audio couldn't be downloaded.");
  const sound = await new OfflineAudioContext(1, ALIGN_SAMPLE_RATE, ALIGN_SAMPLE_RATE).decodeAudioData(await res.arrayBuffer());
  const channels = Array.from({ length: sound.numberOfChannels }, (_, c) => sound.getChannelData(c));
  const out = new Int16Array(sound.length);
  for (let i = 0; i < out.length; i++) {
    let v = 0;
    for (const c of channels) v += c[i]!;
    out[i] = Math.max(-32768, Math.min(32767, Math.round((v / channels.length) * 32768)));
  }
  return out;
}

// ---------------------------------------------------------------------------
// The translator built into Edge and Chrome on a computer: free, no key, runs on the computer itself.
// ---------------------------------------------------------------------------

type Availability = "unavailable" | "downloadable" | "downloading" | "available";
interface BrowserTranslator {
  translate(text: string): Promise<string>;
  destroy(): void;
}
interface TranslatorApi {
  availability(o: { sourceLanguage: string; targetLanguage: string }): Promise<Availability>;
  create(o: { sourceLanguage: string; targetLanguage: string; monitor?: (m: EventTarget) => void }): Promise<BrowserTranslator>;
}
const api = () => (globalThis as { Translator?: TranslatorApi }).Translator;
const PAIR = { sourceLanguage: "en", targetLanguage: "pt" };

export async function translatorStatus(): Promise<Availability> {
  try {
    // Some browsers inside other apps have the translator but never answer.
    const silent = new Promise<Availability>((resolve) => setTimeout(() => resolve("unavailable"), 6000));
    return (await Promise.race([api()?.availability(PAIR), silent])) ?? "unavailable";
  } catch {
    return "unavailable";
  }
}

/** Must be called from a click: the first time, the browser downloads its free Portuguese pack. */
export async function openTranslator(onDownload: (share: number) => void): Promise<BrowserTranslator> {
  const t = api();
  if (!t) throw new Error("This browser has no built-in translator. Open the Studio in Microsoft Edge or Google Chrome on a computer.");
  return t.create({
    ...PAIR,
    monitor: (m) => m.addEventListener("downloadprogress", (e) => onDownload((e as ProgressEvent).loaded)),
  });
}
