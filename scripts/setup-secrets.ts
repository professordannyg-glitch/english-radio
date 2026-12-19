// One-time setup of the two secrets on Vercel. Run: pnpm setup-secrets
// Asks for the studio password (hidden), creates a random AUTH_SECRET, and stores both on the
// linked Vercel project as Secrets for Production. The values are never printed.
// Needs the Vercel CLI and a login: run `vercel login` first.
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { hashPassword } from "../lib/password.ts";
import { askNewPassword } from "./prompt.ts";

const PROJECT = "english-radio";
const SCOPE = "professor-denny";

function vercel(args: string[], input?: string): void {
  const result = spawnSync("vercel", args, {
    input,
    shell: process.platform === "win32", // vercel is a .cmd/.ps1 shim on Windows
    stdio: input === undefined ? "inherit" : ["pipe", "inherit", "inherit"],
    encoding: "utf8",
  });
  if (result.status !== 0) throw new Error(`"vercel ${args[0]} ${args[1] ?? ""}" failed. Are you logged in? Run: vercel login`);
}

async function main() {
  if (!existsSync(".vercel/project.json")) {
    console.log(`Linking this folder to the Vercel project "${PROJECT}"…`);
    vercel(["link", "--yes", "--project", PROJECT, "--scope", SCOPE]);
  }
  const password = await askNewPassword();
  const passwordHash = await hashPassword(password);
  const authSecret = randomBytes(32).toString("base64");

  console.log("Saving ADMIN_PASSWORD_HASH (Secret, Production)…");
  vercel(["env", "add", "ADMIN_PASSWORD_HASH", "production", "--sensitive", "--force"], passwordHash);
  console.log("Saving AUTH_SECRET (Secret, Production)…");
  vercel(["env", "add", "AUTH_SECRET", "production", "--sensitive", "--force"], authSecret);
  console.log("\n✓ Done. Tell Claude, and it will redeploy the station so the studio login works.");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
