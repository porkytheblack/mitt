// A hook for the tests: appends what it was given (its input, the folder it
// ran in and the hook environment) to the file in argv[2] as one JSON line,
// then prints argv[3] on stdout.
import { appendFileSync } from "node:fs";

const [file, stdout = ""] = process.argv.slice(2);
let input = "";

process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  input += chunk;
});
process.stdin.on("end", () => {
  const { CLAUDE_PROJECT_DIR, CLAUDE_PLUGIN_ROOT, MITT_PLUGIN_ROOT } = process.env;
  const record = { input: JSON.parse(input), cwd: process.cwd(), env: { CLAUDE_PROJECT_DIR, CLAUDE_PLUGIN_ROOT, MITT_PLUGIN_ROOT } };
  appendFileSync(file, `${JSON.stringify(record)}\n`);
  process.stdout.write(stdout);
});
