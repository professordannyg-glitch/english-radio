// The last good copy of what listeners need (CLAUDE.md §26): the airing days and their transcripts, kept as files in
// Vercel's data cache. Unlike the normal cache they are not thrown away when the Library changes or a new version is
// deployed, only replaced by a newer good copy. So a database that stops answering changes nothing for listeners.
import { unstable_cache } from "next/cache";

/** A newer copy replaces the kept one after this long. */
const REPLACE_AFTER_SEC = 60;

class NoCopyError extends Error {}

// One function for writing and reading: Next finds a copy by the key and by the function's own text.
const copy = <T>(key: string, value: T | undefined): Promise<T> =>
  unstable_cache(
    async () => {
      if (value === undefined) throw new NoCopyError("no newer copy");
      return value;
    },
    ["last-good-v1", key],
    { revalidate: REPLACE_AFTER_SEC },
  )() as Promise<T>;

const written = new Map<string, string>();

/** Keeps `value` as the last good copy; true once it is stored. Then this server doesn't write the same version again. */
export async function keepCopy<T>(key: string, version: string, value: T): Promise<boolean> {
  if (written.get(key) === version) return true;
  try {
    const kept = (await copy(key, value)) as { version?: string } | null;
    // An older copy is handed back once while the new one is being stored: checked again on the next request.
    if (kept?.version !== version) return false;
    if (written.size > 2000) written.clear();
    written.set(key, version);
    return true;
  } catch {
    return false; // only a safety copy
  }
}

/** The kept copy, or null when there is none. */
export async function lastCopy<T>(key: string): Promise<T | null> {
  try {
    return await copy<T>(key, undefined);
  } catch {
    return null;
  }
}
