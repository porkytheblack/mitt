import type { Process } from "./computer.js";

export interface Output {
  /** Null when it was stopped before it ended. */
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  /** It said more than was wanted, and was stopped there. */
  readonly truncated: boolean;
}

/** Most of what a program complains about that is kept: enough for a message, never a flood. */
const STDERR_LIMIT = 16_384;

/** All that a program says and how it ended, for one that is done soon and says little. `input` is what it reads. */
export async function outputOf(
  program: Process,
  { input, maxBytes = Number.POSITIVE_INFINITY, signal }: { readonly input?: string; readonly maxBytes?: number; readonly signal?: AbortSignal } = {},
): Promise<Output> {
  const chunks: Buffer[] = [];
  let size = 0;
  let truncated = false;
  let stderr = "";
  program.stdout.on("data", (chunk: Buffer) => {
    if (truncated) return;
    const room = maxBytes - size;
    if (chunk.length <= room) {
      chunks.push(chunk);
      size += chunk.length;
      return;
    }
    chunks.push(chunk.subarray(0, room));
    truncated = true;
    program.stop();
  });
  program.stderr.on("data", (chunk: Buffer) => {
    if (stderr.length < STDERR_LIMIT) stderr += chunk.toString("utf8");
  });
  program.stdin.end(input);
  if (signal?.aborted) program.stop();
  signal?.addEventListener("abort", program.stop, { once: true });
  try {
    const { code } = await program.exited;
    signal?.throwIfAborted();
    return { exitCode: code, stdout: Buffer.concat(chunks).toString("utf8"), stderr, truncated };
  } finally {
    signal?.removeEventListener("abort", program.stop);
  }
}
