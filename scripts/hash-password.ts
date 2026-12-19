// Prints an ADMIN_PASSWORD_HASH value.
// Run: pnpm hash-password   (asks for the password without showing it, so it never lands in shell history)
import { createInterface } from "node:readline";
import { hashPassword } from "../lib/password.ts";

/** Asks each question in turn on one prompt session; typed characters are hidden on a real terminal. */
function askHidden(questions: string[]): Promise<string[]> {
  const tty = Boolean(process.stdin.isTTY);
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: tty });
  if (tty) {
    const writer = rl as unknown as { _writeToOutput: (s: string) => void };
    let showNext = true;
    writer._writeToOutput = (s: string) => {
      if (showNext) {
        process.stdout.write(s); // the question itself
        showNext = false;
      } else if (s.includes("\n") || s.includes("\r")) {
        process.stdout.write("\n");
      }
    };
    rl.on("line", () => {
      showNext = true;
    });
  }
  const answers: string[] = [];
  return new Promise((resolve) => {
    const next = () => {
      const q = questions[answers.length];
      if (q === undefined) {
        rl.close();
        resolve(answers);
        return;
      }
      rl.question(q, (answer) => {
        answers.push(answer);
        next();
      });
    };
    next();
  });
}

async function main() {
  let password = process.argv[2];
  if (!password) {
    const [first = "", second = ""] = await askHidden(["Studio password (typing is hidden): ", "Type it again: "]);
    if (first !== second) throw new Error("The two passwords don't match. Run it again.");
    password = first;
  }
  if (password.length < 10) throw new Error("Use at least 10 characters.");
  console.log(`ADMIN_PASSWORD_HASH=${await hashPassword(password)}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
