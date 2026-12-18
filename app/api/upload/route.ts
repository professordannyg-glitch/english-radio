import { NextResponse } from "next/server";
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { requireAdmin } from "@/lib/auth";
import { serverEnv } from "@/lib/env";
import { AUDIO_MIME_TYPES, MAX_UPLOAD_BYTES, isUploadKind } from "@/lib/library";

export const runtime = "nodejs";

// Issues client-upload tokens so audio goes straight from the browser to Vercel Blob
// (server functions cap request bodies at 4.5 MB). Registration happens in a server action.
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as HandleUploadBody;
    // Token requests come from the studio and need an admin session; completion callbacks are signed by Blob.
    if (body.type === "blob.generate-client-token") await requireAdmin();
    const result = await handleUpload({
      body,
      request,
      token: serverEnv.blobToken(),
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        await requireAdmin();
        if (!isUploadKind(clientPayload) || !pathname.startsWith(`audio/${clientPayload}/`)) {
          throw new Error("Invalid upload destination");
        }
        return {
          allowedContentTypes: AUDIO_MIME_TYPES,
          maximumSizeInBytes: MAX_UPLOAD_BYTES,
          addRandomSuffix: true,
        };
      },
    });
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Upload failed";
    return NextResponse.json({ error: message }, { status: message === "Unauthorized" ? 401 : 400 });
  }
}
