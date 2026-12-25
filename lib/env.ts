// Typed, validated access to environment variables. Server code reads env only through here.
// Secrets are read lazily (on first use), so `pnpm build` works before they are provisioned.

type RawEnv = Record<string, string | undefined>;

export function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === "") return fallback;
  const v = value.trim().toLowerCase();
  if (v === "true" || v === "1") return true;
  if (v === "false" || v === "0") return false;
  throw new Error(`Expected a boolean ("true" or "false"), got "${value}"`);
}

export function parseEpochMs(value: string | undefined): number {
  if (value === undefined || value.trim() === "") {
    throw new Error("STATION_EPOCH_UTC_MS is required (midnight in STATION_TZ, as UTC milliseconds)");
  }
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new Error(`STATION_EPOCH_UTC_MS must be a non-negative integer, got "${value}"`);
  }
  return n;
}

export function parseTimeZone(value: string | undefined, fallback: string): string {
  const tz = value?.trim() || fallback;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
  } catch {
    throw new Error(`STATION_TZ is not a valid IANA time zone: "${tz}"`);
  }
  return tz;
}

function required(raw: RawEnv, name: string): string {
  const v = raw[name];
  if (v === undefined || v.trim() === "") throw new Error(`Missing required env var ${name}`);
  return v;
}

export function readStationConfig(raw: RawEnv = process.env) {
  return {
    timeZone: parseTimeZone(raw.STATION_TZ, "America/Sao_Paulo"),
    epochUTCms: parseEpochMs(raw.STATION_EPOCH_UTC_MS),
    allowSeekForward: parseBool(raw.ALLOW_SEEK_FORWARD, false),
    liveHlsMode: parseBool(raw.LIVE_HLS_MODE, false),
    liveHlsUrl: raw.LIVE_HLS_URL?.trim() || null,
  } as const;
}

export const serverEnv = {
  /** Turso (§26): both are set by Vercel when the Turso database is connected to the project. */
  tursoUrl: () => required(process.env, "TURSO_DATABASE_URL"),
  tursoToken: () => process.env.TURSO_AUTH_TOKEN?.trim() || undefined,
  databaseConnected: () => Boolean(process.env.TURSO_DATABASE_URL?.trim()),
  /** The old Neon database: read once, to copy it (§26). */
  oldDatabaseUrl: () => process.env.DATABASE_URL?.trim() || undefined,
  blobToken: () => required(process.env, "BLOB_READ_WRITE_TOKEN"),
  authSecret: () => required(process.env, "AUTH_SECRET"),
  adminEmail: () => required(process.env, "ADMIN_EMAIL"),
  adminPasswordHash: () => required(process.env, "ADMIN_PASSWORD_HASH"),
  station: () => readStationConfig(process.env),
  /** Set by Vercel on every deployment (system env vars); "local" elsewhere. Scopes caches to one deployment. */
  deploymentId: () => process.env.VERCEL_DEPLOYMENT_ID ?? process.env.VERCEL_GIT_COMMIT_SHA ?? "local",
};
