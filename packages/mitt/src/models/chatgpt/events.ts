import { Readable } from "node:stream";
import type { ReadableStream } from "node:stream/web";

/** The events of an answer that comes bit by bit (`text/event-stream`), each read from its JSON. */
export async function* eventsIn({ body }: Response): AsyncGenerator<unknown> {
  if (!body) return;
  let rest = "";
  for await (const text of Readable.fromWeb(body as ReadableStream, { encoding: "utf8" }) as AsyncIterable<string>) {
    const lines = (rest + text).split("\n");
    // The last one has yet to end.
    rest = lines.pop()!;
    for (const line of lines) {
      // OpenAI has each event in one line, and says in it what kind it is.
      if (!line.startsWith("data:")) continue;
      const data = line.slice("data:".length).trim();
      if (data !== "[DONE]") yield JSON.parse(data);
    }
  }
}
