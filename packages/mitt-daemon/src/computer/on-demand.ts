import type { Computer, ComputerFiles } from "./computer.js";
import type { RemoteComputer } from "./remote.js";

export interface OnDemandComputer extends Computer {
  /** Ends its line, and with it what was started over it. The next thing asked of it opens another. */
  close(): void;
}

const FILE_WORK = ["readFile", "writeFile", "stat", "lstat", "readdir", "realpath", "access", "mkdir", "rm", "rename"] as const satisfies ReadonlyArray<keyof ComputerFiles>;

/**
 * A computer whose line is there when it is needed. One that was lost is
 * opened again by the next thing that is asked; what was under way is not
 * asked twice, since nobody knows how far it got. With `idleMs` the line is
 * closed once nothing has been asked for that long.
 */
export async function computerOnDemand(connect: () => Promise<RemoteComputer>, { idleMs }: { readonly idleMs?: number } = {}): Promise<OnDemandComputer> {
  let line: Promise<RemoteComputer> | undefined;
  let uses = 0;
  let idle: NodeJS.Timeout | undefined;

  const opened = (): Promise<RemoteComputer> => {
    if (line) return line;
    const opening = connect();
    line = opening;
    const forget = () => {
      if (line === opening) line = undefined;
    };
    opening.then((computer) => computer.lost.then(forget), forget);
    return opening;
  };
  const close = () => {
    clearTimeout(idle);
    const open = line;
    line = undefined;
    open?.then((computer) => computer.close(), () => undefined);
  };
  const begin = () => {
    uses++;
    clearTimeout(idle);
  };
  const end = () => {
    if (--uses === 0 && idleMs !== undefined) idle = setTimeout(close, idleMs).unref();
  };
  const use = async <T>(work: (computer: Computer) => Promise<T>): Promise<T> => {
    begin();
    try {
      return await work(await opened());
    } finally {
      end();
    }
  };

  const { tmp, home, platform, release } = await use(async (computer) => computer);
  const files = Object.fromEntries(
    FILE_WORK.map((name) => [name, (...asked: unknown[]) => use((computer) => (computer.files[name] as (...asked: unknown[]) => Promise<unknown>)(...asked))]),
  ) as unknown as ComputerFiles;
  return {
    files,
    start: (command, args, options) =>
      use(async (computer) => {
        const program = await computer.start(command, args, options);
        begin();
        program.exited.then(end, end);
        return program;
      }),
    tmp,
    home,
    platform,
    release,
    close,
  };
}
