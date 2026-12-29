/** No connection was made, so nothing was sent. */
const NOT_SENT = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "ENETDOWN", "UND_ERR_CONNECT_TIMEOUT", "bad port"]);
const REASONS: Readonly<Record<string, string>> = {
  ECONNREFUSED: "nothing listens there",
  ENOTFOUND: "there is no such host",
  EAI_AGAIN: "its host's name can't be looked up now",
  EHOSTUNREACH: "there is no way to its host",
  ENETUNREACH: "there is no network",
  ENETDOWN: "there is no network",
  UND_ERR_CONNECT_TIMEOUT: "it takes too long to answer",
  // What `fetch` calls one on its list, such as 6000 or 4190. It has no code for it.
  "bad port": "browsers and other web clients refuse its port, so it has to listen on another",
  UND_ERR_HEADERS_TIMEOUT: "it takes too long to answer",
  UND_ERR_BODY_TIMEOUT: "it stopped answering",
  UND_ERR_SOCKET: "it closed the connection",
  ECONNRESET: "it closed the connection",
};

/** Why the network failed a `fetch`, in words that go after "can't be reached", and whether the request may have been sent all the same. */
export function networkFailure(error: TypeError): { readonly reason: string; readonly sent: boolean } {
  // Every address a name has was tried: each failure is one of `errors`.
  const cause = error.cause as { code?: string; message?: string; errors?: ReadonlyArray<{ code?: string }> } | undefined;
  const code = cause?.code ?? cause?.errors?.[0]?.code ?? cause?.message ?? "";
  const certificate = /CERT|SELF_SIGNED|SIGNATURE|UNABLE_TO_/.test(code);
  const reason = certificate ? `its certificate can't be trusted (${code})` : (REASONS[code] ?? (code || error.message));
  return { reason, sent: !NOT_SENT.has(code) && !certificate };
}
