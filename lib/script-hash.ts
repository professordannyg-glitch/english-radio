// The hash stored next to every script (lesson_transcripts.source_hash). Plain Node loads this too.
import { createHash } from "node:crypto";

export const scriptHash = (source: string): string => createHash("md5").update(source, "utf8").digest("hex");
