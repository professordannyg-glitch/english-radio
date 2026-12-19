// Asks for passwords in the terminal. On a real terminal each typed character shows as "*".
import { createInterface } from "node:readline";

/** One masked answer on a real terminal (raw mode): "*" per character, Backspace works, Ctrl+C quits. */
function askMasked(question: string): Promise<string> {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    process.stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let answer = "";
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.removeListener("data", onData);
          process.stdout.write("\n");
          resolve(answer);
          return;
        }
        if (ch === "\u0003") {
          process.stdout.write("\n");
          process.exit(130);
        }
        if (ch === "\u0008" || ch === "\u007f") {
          if (answer.length > 0) {
            answer = answer.slice(0, -1);
            process.stdout.write("\b \b");
          }
          continue;
        }
        if (ch >= " ") {
          answer += ch;
          process.stdout.write("*");
        }
      }
    };
    stdin.on("data", onData);
  });
}

/** Plain line reading, for piped input (tests). */
function askPiped(questions: string[]): Promise<string[]> {
  const rl = createInterface({ input: process.stdin, terminal: false });
  const answers: string[] = [];
  return new Promise((resolve) => {
    rl.on("line", (line) => {
      answers.push(line);
      if (answers.length === questions.length) {
        rl.close();
        resolve(answers);
      }
    });
    rl.on("close", () => resolve(answers));
  });
}

export async function askHidden(questions: string[]): Promise<string[]> {
  if (!process.stdin.isTTY) return askPiped(questions);
  const answers: string[] = [];
  for (const q of questions) answers.push(await askMasked(q));
  return answers;
}

/** Asks for a new password twice and checks it. */
export async function askNewPassword(): Promise<string> {
  const [first = "", second = ""] = await askHidden([
    "Studio password (each letter shows as *): ",
    "Type it again: ",
  ]);
  if (first !== second) throw new Error("The two passwords don't match. Run it again.");
  if (first.length < 10) throw new Error("Use at least 10 characters.");
  // Accents and keyboard-layout symbols can reach this window differently from the browser.
  if (!/^[A-Za-z0-9!#$%&*+\-.=?@_]+$/.test(first)) {
    throw new Error("Use only letters (no accents), numbers and these symbols: ! # $ % & * + - . = ? @ _  Run it again.");
  }
  console.log(`OK: ${first.length} characters.`);
  return first;
}
