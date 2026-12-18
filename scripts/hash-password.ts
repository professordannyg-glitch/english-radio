// Prints an ADMIN_PASSWORD_HASH value. Run: pnpm hash-password "your password"
import { hashPassword } from "../lib/password.ts";

const password = process.argv[2];
if (!password) {
  console.error('Usage: pnpm hash-password "your password"');
  process.exit(1);
}

hashPassword(password)
  .then((hash) => console.log(`ADMIN_PASSWORD_HASH=${hash}`))
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
