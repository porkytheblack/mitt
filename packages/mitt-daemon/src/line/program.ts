import { readFileSync } from "node:fs";

export interface ProgramOptions {
  /** What a list of programs shows of it, instead of its whole text. It also keeps a `pkill node` from ending it. */
  readonly title: string;
  /** What its `serve` gets besides the line. */
  readonly options?: object;
}

/** What a module imports from beside it, such as `"./line.mjs"`. */
const BESIDE = /(?<= from )"(\.{1,2}\/[^"]+)"/g;

const texts = new Map<string, string>();

/** The text of a module, which has the ones it imports in it. */
function textOf(file: URL): string {
  const known = texts.get(file.href);
  if (known !== undefined) return known;
  const text = readFileSync(file, "utf8").replace(BESIDE, (_, path: string) => JSON.stringify(addressOf(new URL(path, file))));
  texts.set(file.href, text);
  return text;
}

const addressOf = (file: URL): string => `data:text/javascript;base64,${Buffer.from(textOf(file)).toString("base64")}`;

/**
 * The command that runs a module at the other end of a line, over its stdin
 * and stdout. It needs Node there and nothing else: the module is in the
 * command itself, so nothing has to be installed first and it is always this
 * side's version that runs. The module exports `serve(from, to, options)`,
 * which is over when the line is.
 */
export function programCommand(module: URL, { title, options = {} }: ProgramOptions): ReadonlyArray<string> {
  const program = `import { serve } from "${addressOf(module)}"; process.title = ${JSON.stringify(title)}; await serve(process.stdin, process.stdout, ${JSON.stringify(options)}); process.exit(0);`;
  return ["node", "--input-type=module", "-e", program];
}
