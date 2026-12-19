// Asks questions in the terminal; typed characters are hidden on a real terminal (for passwords).
import { createInterface } from "node:readline";

export function askHidden(questions: string[]): Promise<string[]> {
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

/** Asks for a new password twice (hidden) and checks it. */
export async function askNewPassword(): Promise<string> {
  const [first = "", second = ""] = await askHidden(["Studio password (typing is hidden): ", "Type it again: "]);
  if (first !== second) throw new Error("The two passwords don't match. Run it again.");
  if (first.length < 10) throw new Error("Use at least 10 characters.");
  return first;
}
