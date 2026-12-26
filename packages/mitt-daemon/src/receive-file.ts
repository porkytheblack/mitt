import type { IncomingMessage } from "node:http";
import { PassThrough, type Readable } from "node:stream";
import { InvalidRequestError } from "./errors.js";

/**
 * Hands `take` the request's body as a stream of its own. A reader that stops
 * early (the file is too large, the disk is full) ends that stream and not
 * the connection, so the client still gets the answer that says why.
 */
export async function receiveFile<T>(request: IncomingMessage, take: (body: Readable) => Promise<T>): Promise<T> {
  const body = new PassThrough();
  const cutOff = () => {
    if (!request.complete) body.destroy(new InvalidRequestError("The file stopped coming before all of it was here."));
  };
  request.once("error", cutOff);
  request.once("close", cutOff);
  request.pipe(body);
  try {
    return await take(body);
  } finally {
    request.off("error", cutOff);
    request.off("close", cutOff);
    request.unpipe(body);
    body.destroy();
    // The client reads its answer once it has sent everything: the rest comes in and is let go.
    request.resume();
  }
}
