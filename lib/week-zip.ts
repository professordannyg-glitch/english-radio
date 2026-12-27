// The owner's zip files of a week, read in the browser (CLAUDE.md §24.11): one drop files every audio inside by its name.
import { LEVELS, WEEKDAYS, WEEKDAY_LABELS, type Level, type Week, type Weekday } from "@/lib/scheduler";

/** "radio-week4-sunday-viral-sfx-advanced.zip" → Week 4, Sunday. A part the name doesn't say is null: then the panel's choice counts. */
export function zipPlace(zipName: string): { week: Week | null; day: Weekday | null } {
  const name = zipName.toLowerCase();
  const week = /week[-_ ]?([1-4])(?!\d)/.exec(name)?.[1];
  const days = WEEKDAYS.filter((d) => name.includes(WEEKDAY_LABELS[d].toLowerCase()));
  return { week: week ? (Number(week) as Week) : null, day: days.length === 1 ? days[0]! : null };
}

/** What an audio file is, from its own name. "skip" = music beds, which no longer air; null = the name doesn't say. */
export function filedByName(fileName: string): { kind: "lesson" | "station_id" | "phrase" | "quote"; level: Level | null } | "skip" | null {
  const name = fileName.toLowerCase();
  if (/^music[-_ ]?bed/.test(name)) return "skip";
  if (/^station[-_ ]?id/.test(name)) return { kind: "station_id", level: null };
  if (/^phrase/.test(name)) return { kind: "phrase", level: null };
  if (/^quote[-_ ]/.test(name)) return { kind: "quote", level: LEVELS.find((l) => name.includes(`-${l}-`)) ?? null };
  // "NewYear-DEC31-Beginner-…" (§27) carries its special in front of the level.
  const lesson = name.replace(/^newyear[-_ ](dec31|jan1)[-_ ]/, "");
  const level = LEVELS.find((l) => lesson.startsWith(`${l}-`));
  return level ? { kind: "lesson", level } : null;
}

export interface ZipEntry {
  /** File name without folders. */
  name: string;
  size: number;
  /** Unpacks this one file, only when its turn comes. */
  open: () => Promise<File>;
}

/** The MP3s inside a zip, in order. Reads only the zip's own list, so a zip of any size opens at once. */
export async function mp3sInZip(zip: Blob): Promise<ZipEntry[]> {
  const bytes = async (from: number, to: number) => new DataView(await zip.slice(from, to).arrayBuffer());
  const tailAt = Math.max(0, zip.size - 65_557);
  const tail = await bytes(tailAt, zip.size);
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("This zip can't be read. It may be damaged.");
  const total = tail.getUint16(end + 10, true);
  const start = tail.getUint32(end + 16, true);
  if (total === 0xffff || start === 0xffffffff) throw new Error("This zip is too large to read. Use one zip per level.");
  const list = await bytes(start, start + tail.getUint32(end + 12, true));
  const entries: ZipEntry[] = [];
  let at = 0;
  for (let i = 0; i < total; i++) {
    if (at + 46 > list.byteLength || list.getUint32(at, true) !== 0x02014b50) throw new Error("This zip can't be read. It may be damaged.");
    const flags = list.getUint16(at + 8, true);
    const method = list.getUint16(at + 10, true);
    const packed = list.getUint32(at + 20, true);
    const size = list.getUint32(at + 24, true);
    const nameLength = list.getUint16(at + 28, true);
    const header = list.getUint32(at + 42, true);
    const path = new TextDecoder().decode(new Uint8Array(list.buffer, at + 46, nameLength));
    at += 46 + nameLength + list.getUint16(at + 30, true) + list.getUint16(at + 32, true);
    const name = path.replace(/^.*[\\/]/, "");
    if (!/\.mp3$/i.test(name) || /^\._|__MACOSX/.test(path) || name.startsWith("._")) continue;
    entries.push({
      name,
      size,
      open: async () => {
        if (flags & 1) throw new Error("This zip has a password.");
        const local = await bytes(header, header + 30);
        const from = header + 30 + local.getUint16(26, true) + local.getUint16(28, true);
        const data = zip.slice(from, from + packed);
        let content: Blob;
        if (method === 0) content = data;
        else if (method === 8) content = await new Response(data.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob();
        else throw new Error("This zip uses a packing method the Studio can't read.");
        if (content.size !== size) throw new Error("This file is damaged inside the zip.");
        return new File([content], name, { type: "audio/mpeg" });
      },
    });
  }
  return entries;
}
