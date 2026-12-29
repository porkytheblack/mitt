/** Under it the daemon serves what the app's agents open for the person. */
export const TERMINALS = "/daemon/terminals";

/** Where in the daemon a terminal is, for an app to give Foundry as `terminals.url`. Clients ask for it as for anything else there. */
export const terminalAddress = ({ token }: { readonly token: string }): string => `${TERMINALS}/${encodeURIComponent(token)}`;
