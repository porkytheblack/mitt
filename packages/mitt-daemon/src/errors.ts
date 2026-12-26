/** The request can't be served as asked, and the client can fix that: HTTP 400. */
export class InvalidRequestError extends Error {}

/** What the request names doesn't exist (any more): HTTP 404. */
export class NotFoundError extends Error {}

/** It is the person's alone to decide, and whoever asks isn't them: HTTP 403. */
export class ReservedError extends Error {}
