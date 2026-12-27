/** The request can't be served as asked, and the client can fix that: HTTP 400. */
export class InvalidRequestError extends Error {}

/** What the request names doesn't exist (any more): HTTP 404. */
export class NotFoundError extends Error {}

/** It is the person's alone to decide, and whoever asks isn't them: HTTP 403. */
export class ReservedError extends Error {}

/** The HTTP status that says what went wrong. */
export function statusOf(error: unknown): number {
  if (error instanceof InvalidRequestError) return 400;
  if (error instanceof ReservedError) return 403;
  if (error instanceof NotFoundError) return 404;
  return 500;
}
