import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The Studio attaches prepared scripts when a lesson is uploaded (§19), so these pages ship the script files.
  outputFileTracingIncludes: {
    "/studio/library": ["./data/transcripts/*.json"],
    "/studio/weeks": ["./data/transcripts/*.json"],
    "/audio/time-check/[times]": ["./data/time-voice/*.mp3"], // the voices of the live time (§20)
    "/api/transcript": ["./data/transcripts/*.json", "./data/backup/transcripts/*.json"], // while the database refuses requests (§25)
  },
  async headers() {
    return [
      {
        // The service worker must always be fresh so app updates reach installed listeners.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};

export default nextConfig;
