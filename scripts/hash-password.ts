// Prints an ADMIN_PASSWORD_HASH value.
// Run: pnpm hash-password   (asks for the password without showing it, so it never lands in shell history)
import { hashPassword } from "../lib/password.ts";
import { askNewPassword } from "./prompt.ts";

async function main() {
  const fromArg = process.argv[2];
  if (fromArg !== undefined && fromArg.length < 10) throw new Error("Use at least 10 characters.");
  const password = fromArg ?? (await askNewPassword());
  console.log(`ADMIN_PASSWORD_HASH=${await hashPassword(password)}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
