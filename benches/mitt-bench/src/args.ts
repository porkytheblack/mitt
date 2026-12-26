import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { BENCH_DIR } from "./paths.js";

/** A mistake on the command line: reported with the usage, exit status 2. */
export class UsageError extends Error {}

export const USAGE = `Usage: node --import tsx src/run.ts [options]

  --tasks a,b    only these tasks (default: all)
  --attempts n   attempts per task (default 1)
  --label name   names the run; it is written to runs/<YYYY-MM-DD>/<label> (default "mitt")
  --out dir      write the run here instead
  --auto         run Mitt in auto mode: its reviewer answers approvals
  --dry          run every task's check against its untouched fixture (must fail) and
                 its reference solution (must pass); starts no agent
  -h, --help`;

export type Options =
  | { mode: "help" }
  | { mode: "dry"; tasks?: string[] }
  | { mode: "bench"; tasks?: string[]; attempts: number; label: string; outDir: string; auto: boolean };

/** Reads the command line. `now` dates the default output directory. */
export function parseOptions(argv: readonly string[], now = new Date()): Options {
  const { values } = parse(argv);
  if (values.help) return { mode: "help" };
  const tasks = values.tasks?.split(",").map((id) => id.trim()).filter(Boolean);
  if (values.dry) {
    const extra = (["attempts", "label", "out", "auto"] as const).filter((name) => values[name] !== undefined);
    if (extra.length) throw new UsageError(`--dry takes only --tasks, not ${extra.map((name) => `--${name}`).join(", ")}`);
    return { mode: "dry", tasks };
  }
  const attempts = Number(values.attempts ?? 1);
  if (!Number.isInteger(attempts) || attempts < 1) throw new UsageError(`--attempts must be a whole number of at least 1, not ${values.attempts}`);
  const label = values.label ?? "mitt";
  if (!/^[\w.-]+$/.test(label)) throw new UsageError(`--label is used as a directory name: letters, digits, ".", "-" and "_" only, not ${label}`);
  const outDir = values.out ? resolve(values.out) : join(BENCH_DIR, "runs", localDate(now), label);
  return { mode: "bench", tasks, attempts, label, outDir, auto: values.auto ?? false };
}

function parse(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      strict: true,
      allowPositionals: false,
      options: {
        tasks: { type: "string" },
        attempts: { type: "string" },
        label: { type: "string" },
        out: { type: "string" },
        auto: { type: "boolean" },
        dry: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
}

/** YYYY-MM-DD in local time: the day the person running the bench sees. */
function localDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
