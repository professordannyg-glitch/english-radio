import { timeCheckMp3 } from "@/lib/audio/time-check-mp3";

// Joined on the first request, then served from the CDN (§20). The clips ship with this route (next.config.ts).
export const runtime = "nodejs";
export const dynamic = "force-static";

export function generateStaticParams() {
  return [];
}

export async function GET(_req: Request, { params }: { params: Promise<{ times: string }> }) {
  const mp3 = timeCheckMp3((await params).times);
  if (!mp3) return new Response("No such announcement", { status: 404, headers: { "Cache-Control": "no-store" } });
  return new Response(mp3, { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "public, max-age=31536000, immutable" } });
}
