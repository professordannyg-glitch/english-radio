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

function vercel(args: string[], input?: string): string {
  const result = spawnSync("vercel", args, {
    input: input ?? "",
    shell: process.platform === "win32", // vercel is a .cmd/.ps1 shim on Windows
    stdio: ["pipe", "pipe", "pipe"],
    encoding: "utf8",
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  if (result.error || result.status !== 0) {
    console.error(output || String(result.error));
    throw new Error(`"vercel ${args.slice(0, 2).join(" ")}" failed (see above). Is the Vercel CLI installed and logged in? Run: vercel login`);
  }
  return output;
}

function saveSecret(name: string, value: string): void {
  console.log(`Saving ${name} (Secret, Production)…`);
  vercel(["env", "add", name, "--environment", "production", "--sensitive", "--force"], value);
}

async function main() {
  if (!existsSync(".vercel/project.json")) {
    console.log(`Linking this folder to the Vercel project "${PROJECT}"…`);
    console.log(vercel(["link", "--yes", "--project", PROJECT, "--scope", SCOPE]));
  }
  const password = await askNewPassword();
  const passwordHash = await hashPassword(password);
  const authSecret = randomBytes(32).toString("base64");

  saveSecret("ADMIN_PASSWORD_HASH", passwordHash);
  saveSecret("AUTH_SECRET", authSecret);

  // Check that Vercel really has both before saying so.
  const list = vercel(["env", "ls", "production"]);
  const missing = ["ADMIN_PASSWORD_HASH", "AUTH_SECRET"].filter((n) => !new RegExp(`\\b${n}\\b`).test(list));
  if (missing.length > 0) {
    console.error(list);
    throw new Error(`Vercel does not list ${missing.join(" and ")} after saving. Copy this window's text to Claude.`);
  }
  console.log("\n✓ Done: Vercel now has ADMIN_PASSWORD_HASH and AUTH_SECRET. Tell Claude, and it will redeploy the station.");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
