import { defineConfig } from "drizzle-kit";

// drizzle-kit does not read .env.local itself.
try {
  process.loadEnvFile(".env.local");
} catch {
  // No .env.local: rely on the real environment (e.g. Vercel or CI).
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./lib/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
  strict: true,
});
