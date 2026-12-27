import { pauseWav } from "@/lib/audio/pause-wav";
import { PAUSE_SOUND } from "@/lib/pause-sound";

// Built once at deploy and served from the CDN (§28.6). Change ?v= in lib/pause-sound.ts when the sound changes.
export const dynamic = "force-static";

export function GET() {
  return new Response(new Uint8Array(pauseWav(PAUSE_SOUND.durationSec)), {
    headers: { "Content-Type": "audio/wav", "Cache-Control": "public, max-age=31536000, immutable" },
  });
}
