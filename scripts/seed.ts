// Seeds the admin user, the silent station bed and a "Demo day" template. Safe to run again.
// Run: pnpm db:seed   (plain Node with type stripping, so imports are relative with .ts extensions)
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { eq } from "drizzle-orm";
import { put } from "@vercel/blob";
import * as schema from "../lib/db/schema.ts";
import { serverEnv } from "../lib/env.ts";
import { silentWav } from "../lib/audio/silent-wav.ts";

const BED_SECONDS = 60;
const BED_PATHNAME = "station/silent-bed.wav";
const DEMO_TEMPLATE = "Demo day";
const DAY_SECONDS = 86_400;

async function main() {
  const db = drizzle(neon(serverEnv.databaseUrl()), { schema });
  const { users, assets, templates, templateSegments } = schema;

  // 1. Admin user, from env. The hash comes from `pnpm hash-password`.
  const email = serverEnv.adminEmail().trim().toLowerCase();
  const passwordHash = serverEnv.adminPasswordHash().trim();
  if (!passwordHash.startsWith("scrypt:")) {
    throw new Error("ADMIN_PASSWORD_HASH must come from `pnpm hash-password` (it starts with scrypt:)");
  }
  await db
    .insert(users)
    .values({ email, passwordHash })
    .onConflictDoUpdate({ target: users.email, set: { passwordHash } });
  console.log(`✓ admin user ${email}`);

  // 2. Silent station bed: generated here, uploaded to Blob once.
  let [bed] = await db.select().from(assets).where(eq(assets.blobPathname, BED_PATHNAME)).limit(1);
  if (!bed) {
    const wav = silentWav(BED_SECONDS);
    const blob = await put(BED_PATHNAME, Buffer.from(wav), {
      access: "public",
      contentType: "audio/wav",
      addRandomSuffix: false,
      allowOverwrite: true,
      cacheControlMaxAge: 7 * 24 * 3600, // fixed name, may be overwritten by a re-seed
      token: serverEnv.blobToken(),
    });
    [bed] = await db
      .insert(assets)
      .values({
        kind: "bed",
        title: "Station bed (silence)",
        durationSec: BED_SECONDS,
        weight: 0,
        blobUrl: blob.url,
        blobPathname: blob.pathname,
        mimeType: "audio/wav",
        sizeBytes: wav.length,
        isStationBed: true,
      })
      .returning();
  }
  if (!bed) throw new Error("Station bed could not be created");
  console.log(`✓ station bed ${bed.blobUrl}`);

  // 3. Demo template: the bed looped for the whole day, so the station is on air from the first deploy.
  const [existing] = await db.select().from(templates).where(eq(templates.name, DEMO_TEMPLATE)).limit(1);
  if (existing) {
    console.log(`✓ template "${DEMO_TEMPLATE}" already exists`);
  } else {
    const [hasDefault] = await db
      .select({ id: templates.id })
      .from(templates)
      .where(eq(templates.isDefault, true))
      .limit(1);
    const [template] = await db
      .insert(templates)
      .values({ name: DEMO_TEMPLATE, isDefault: !hasDefault })
      .returning();
    if (!template) throw new Error("Template could not be created");
    await db.insert(templateSegments).values({
      templateId: template.id,
      position: 0,
      kind: "bed",
      assetId: bed.id,
      startSec: 0,
      durationSec: DAY_SECONDS,
    });
    console.log(`✓ template "${DEMO_TEMPLATE}"${template.isDefault ? " (default)" : ""}`);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
