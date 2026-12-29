// Where the page is. `/` is home: recent sessions and a box to start one.
// `/new` starts a session, `/new?project=<id>` in that project (`mitt
// web` opens it for the folder it was run in). `/s/<project>/<session>` is
// a session. `/settings/<section>` is the person's setup, everywhere or,
// with `?project=<id>`, in one project. `/mitt` is the conversation with the
// person's own agent.

/** In the order the settings list them. */
export const SECTIONS = ["model", "agent", "auto", "permissions", "kits", "servers", "skills", "plugins", "browser", "sandboxes", "look", "drivers", "storage", "daemon"] as const;
export type Section = (typeof SECTIONS)[number];

export type StagePlace =
  | { readonly kind: "home" }
  | { readonly kind: "new"; readonly projectId: string | null }
  | { readonly kind: "session"; readonly projectId: string; readonly sessionId: string };

export type SettingsPlace = { readonly kind: "settings"; readonly section: Section; readonly projectId: string | null };

export type PartnerPlace = { readonly kind: "partner" };

/** What opens over the stage, which stays as it was under it. */
export type CoverPlace = SettingsPlace | PartnerPlace;

export type Place = StagePlace | CoverPlace;

export const isCover = (place: Place): place is CoverPlace => place.kind === "settings" || place.kind === "partner";

const SESSION = /^\/s\/([^/]+)\/([^/]+)\/?$/;
const SETTINGS = /^\/settings(?:\/([a-z]+))?\/?$/;

export function placeOf(path: string, search: string): Place {
  const project = () => new URLSearchParams(search).get("project");
  const session = SESSION.exec(path);
  if (session) return { kind: "session", projectId: decodeURIComponent(session[1]!), sessionId: decodeURIComponent(session[2]!) };
  const settings = SETTINGS.exec(path);
  if (settings) return { kind: "settings", section: SECTIONS.find((section) => section === settings[1]) ?? "model", projectId: project() };
  if (path === "/mitt" || path === "/mitt/") return { kind: "partner" };
  if (path === "/new" || path === "/new/") return { kind: "new", projectId: project() };
  return { kind: "home" };
}

const inProject = (projectId: string | null) => (projectId ? `?project=${encodeURIComponent(projectId)}` : "");

export function urlOf(place: Place): string {
  switch (place.kind) {
    case "home":
      return "/";
    case "new":
      return `/new${inProject(place.projectId)}`;
    case "session":
      return `/s/${encodeURIComponent(place.projectId)}/${encodeURIComponent(place.sessionId)}`;
    case "partner":
      return "/mitt";
    case "settings":
      return `/settings/${place.section}${inProject(place.projectId)}`;
  }
}

export const samePlace = (a: Place, b: Place) => urlOf(a) === urlOf(b);
