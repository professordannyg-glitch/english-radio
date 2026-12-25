import { defineConfig } from "drizzle-kit";

// drizzle-kit does not read .env.local itself.
try {
  process.loadEnvFile(".env.local");
} catch {
  // No .env.local: rely on the real environment (e.g. Vercel or CI).
}

export default defineConfig({
  dialect: "turso",
  schema: "./lib/db/schema.ts",
  out: "./drizzle-turso",
  dbCredentials: { url: process.env.TURSO_DATABASE_URL ?? "file:local.db", authToken: process.env.TURSO_AUTH_TOKEN },
  strict: true,
});
