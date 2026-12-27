import { readFileSync } from "node:fs";

/** What a list of programs shows of the hands, instead of their whole text. */
const TITLE = "hands";

const source = (name: string): string => readFileSync(new URL(`./${name}.mjs`, import.meta.url), "utf8");

const asAddress = (text: string): string => `data:text/javascript;base64,${Buffer.from(text).toString("base64")}`;

let command: ReadonlyArray<string> | undefined;

/**
 * The command that serves a computer over its stdin and stdout, for
 * `connectComputer` at the other end. It needs Node there and nothing else:
 * the program is in the command itself, so nothing has to be installed first
 * and it is always this side's version that runs.
 */
export function handsCommand(): ReadonlyArray<string> {
  if (!command) {
    let hands = source("hands");
    for (const name of ["line", "process"]) hands = hands.replace(`"./${name}.mjs"`, () => `"${asAddress(source(name))}"`);
    // The title also keeps a `pkill node` in there from ending the hands.
    const program = `import { serve } from "${asAddress(hands)}"; process.title = "${TITLE}"; await serve(process.stdin, process.stdout); process.exit(0);`;
    command = ["node", "--input-type=module", "-e", program];
  }
  return command;
}
