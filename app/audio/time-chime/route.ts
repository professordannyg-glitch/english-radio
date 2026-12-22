import { chimeWav } from "@/lib/audio/chime-wav";
import { TIME_CHECK_SEC } from "@/lib/scheduler";

// Built once at deploy and served from the CDN (§20). Change ?v= in lib/station.ts when the sound changes.
export const dynamic = "force-static";

export function GET() {
  return new Response(new Uint8Array(chimeWav(TIME_CHECK_SEC)), {
    headers: { "Content-Type": "audio/wav", "Cache-Control": "public, max-age=31536000, immutable" },
  });
}
