import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Computer } from "./computer.js";
import { complaintOf } from "./remote.js";

/** Writes what a stream brings to a file on a computer, however much it is. Past `maxBytes` it gives up. */
export async function writeFrom(
  source: Readable,
  computer: Computer,
  path: string,
  { maxBytes = Number.POSITIVE_INFINITY, signal }: { readonly maxBytes?: number; readonly signal?: AbortSignal } = {},
): Promise<void> {
  const writer = await computer.start("sh", ["-c", 'cat > "$0"', path], { input: true });
  const complaint = complaintOf(writer);
  writer.stdout.resume();
  const counted = async function* (chunks: AsyncIterable<Buffer>) {
    let size = 0;
    for await (const chunk of chunks) {
      size += chunk.length;
      if (size > maxBytes) throw new Error(`It is larger than ${Math.round(maxBytes / 1024 ** 2)} MB.`);
      yield chunk;
    }
  };
  try {
    await pipeline(source, counted, writer.stdin, { signal });
  } catch (error) {
    writer.stop();
    await writer.exited.catch(() => undefined);
    signal?.throwIfAborted();
    // It stopped reading because something was wrong at its end, such as a full disk.
    throw complaint() ? new Error(`Couldn't write ${path}: ${complaint()}`) : error;
  }
  const { code } = await writer.exited;
  if (code !== 0) throw new Error(`Couldn't write ${path}: ${complaint() || `exit code ${code}`}`);
}
