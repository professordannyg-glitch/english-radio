// The Portuguese already written for this station, for reuse by the Studio's import (CLAUDE.md §21). Server only.
import { asc } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { memoryKey, translationMemory } from "@/lib/script-translate";

const PAGE = 150;
const KEEP_MS = 10 * 60_000;
let kept: { at: number; memory: Promise<Map<string, string>> } | null = null;

async function load(): Promise<Map<string, string>> {
  const t = schema.lessonTranscripts;
  const pairs: { en: string; pt: string | null }[] = [];
  for (let page = 0; ; page++) {
    const rows = await getDb().select({ lines: t.lines }).from(t).orderBy(asc(t.assetId)).limit(PAGE).offset(page * PAGE);
    for (const r of rows) for (const l of r.lines) if (l.pt && !/\uFFFD/.test(l.en + l.pt)) pairs.push({ en: l.en, pt: l.pt });
    if (rows.length < PAGE) break;
  }
  const byKey = new Map<string, string>();
  for (const [en, pt] of translationMemory(pairs)) byKey.set(memoryKey(en), pt);
  return byKey;
}

/** Portuguese by sentence key (memoryKey). One import asks many times, so the memory stays in this server for ten minutes. */
export async function lookUpPortuguese(keys: readonly string[]): Promise<Record<string, string>> {
  if (!kept || Date.now() - kept.at > KEEP_MS) kept = { at: Date.now(), memory: load() };
  let memory;
  try {
    memory = await kept.memory;
  } catch (error) {
    kept = null;
    throw error;
  }
  return Object.fromEntries(keys.flatMap((k) => (memory.has(k) ? [[k, memory.get(k)!] as const] : [])));
}
