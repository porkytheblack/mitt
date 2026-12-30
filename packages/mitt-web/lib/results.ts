"use client";

import { FIRST_PROFILE, profileHere } from "./profile";
import { createContext, useCallback, useEffect, useMemo, useState } from "react";
import type { IconName, TileKind } from "@/components/ui/Icon";
import { api } from "./api";
import { bytesText } from "./bytes";
import type { EventHub } from "./hub";
import { isModel } from "./model/read";
import type { Item, ToolItem } from "./timeline";

// What a session hands back, as the daemon's outputs plugin keeps it: files,
// folders, data, and where something is that isn't a file, each with every
// version it was handed over in, and what whoever asked still wants.

export interface OutputVersion {
  readonly version: number;
  readonly at: string;
  readonly bytes: number;
  readonly runId: string;
}

/** What can be somewhere. */
export type What = "site" | "repository" | "pull-request" | "release" | "package" | "document" | "folder" | "other";

/** One place something is at: an address, or a folder on the daemon's computer. */
export interface Place {
  readonly what: What;
  readonly url?: string;
  readonly folder?: string;
  readonly label?: string;
  /** Code: the branch and commit it was at, and what of it was in neither a commit nor another repository. */
  readonly branch?: string;
  readonly commit?: string;
  readonly uncommitted?: number;
  readonly unpushed?: number;
}

/** Where something is that isn't a file, and what there is to know to go on with it. */
export interface Whereabouts {
  readonly places: ReadonlyArray<Place>;
  readonly facts?: Readonly<Record<string, string>>;
  readonly carryOn?: string;
}

export interface Output {
  /** The same for every version. */
  readonly id: string;
  readonly name: string;
  readonly kind: "file" | "json" | "place";
  readonly title?: string;
  readonly note?: string;
  readonly mediaType: string;
  readonly bytes: number;
  /** A picture's. */
  readonly size?: { readonly width: number; readonly height: number };
  /** A folder, handed over as a zip: how many files are in it. */
  readonly entries?: number;
  /** A folder that is a web page with all it needs: the page it opens with. */
  readonly page?: string;
  /** A JSON value; a large one is read as a file. */
  readonly value?: unknown;
  /** Where something is; an older version's is read as a file. */
  readonly where?: Whereabouts;
  readonly version: number;
  readonly versions?: ReadonlyArray<OutputVersion>;
  readonly at: string;
  readonly runId: string;
  readonly callUid?: string;
  /** The wanted result it is, by name. */
  readonly meets?: string;
  /** Where it was in the workspace. */
  readonly source?: string;
}

/** Something that should be handed back. */
export interface Expectation {
  readonly name: string;
  readonly kind: "file" | "json" | "place";
  readonly description?: string;
  /** Without it, Mitt is sent back for it. */
  readonly required?: boolean;
  /** A file: patterns for its name, such as `*.glb`. */
  readonly match?: ReadonlyArray<string>;
  readonly atLeast?: number;
  /** Data: a JSON Schema it must meet. */
  readonly schema?: Readonly<Record<string, unknown>>;
  /** Somewhere: what must be there. */
  readonly what?: What;
}

export interface Wanted extends Expectation {
  readonly met: boolean;
  /** How many of it were handed over. */
  readonly have?: number;
}

// ── What one is ──────────────────────────────────────────────────────────────

/** How a result is shown. */
export type Look = "image" | "model" | "video" | "audio" | "pdf" | "page" | "writing" | "table" | "text" | "data" | "folder" | "file" | "site" | "repository" | "pull" | "somewhere";

export const LOOKS: Readonly<Record<Look, { readonly label: string; readonly kind: TileKind; readonly icon: IconName }>> = {
  image: { label: "Picture", kind: "image", icon: "image" },
  model: { label: "3D model", kind: "search", icon: "cube" },
  video: { label: "Video", kind: "plug", icon: "film" },
  audio: { label: "Sound", kind: "plug", icon: "music" },
  pdf: { label: "PDF", kind: "git", icon: "file" },
  page: { label: "Web page", kind: "web", icon: "globe" },
  writing: { label: "Document", kind: "read", icon: "file" },
  table: { label: "Table", kind: "check", icon: "table" },
  text: { label: "Text", kind: "edit", icon: "code" },
  data: { label: "Data", kind: "shell", icon: "braces" },
  folder: { label: "Folder", kind: "read", icon: "folder" },
  file: { label: "File", kind: "quiet", icon: "file" },
  site: { label: "Live site", kind: "web", icon: "globe" },
  repository: { label: "Repository", kind: "git", icon: "branch" },
  pull: { label: "Pull request", kind: "git", icon: "branch" },
  somewhere: { label: "Link", kind: "web", icon: "link" },
};

/** What is at a place, for the eye. */
export const WHATS: Readonly<Record<What, { readonly label: string; readonly look: Look; readonly icon: IconName }>> = {
  site: { label: "Site", look: "site", icon: "globe" },
  repository: { label: "Repository", look: "repository", icon: "branch" },
  "pull-request": { label: "Pull request", look: "pull", icon: "branch" },
  release: { label: "Release", look: "somewhere", icon: "box" },
  package: { label: "Package", look: "somewhere", icon: "box" },
  document: { label: "Document", look: "somewhere", icon: "file" },
  folder: { label: "Folder", look: "folder", icon: "folder" },
  other: { label: "Link", look: "somewhere", icon: "link" },
};

/** What a place is; one that a newer daemon has is a link. */
export const whatOf = ({ what }: Pick<Place, "what">) => WHATS[what] ?? WHATS.other;

/** An address to follow, and as much of it as says where it leads; nothing for one a browser shouldn't follow. */
export function linkOf({ url }: Pick<Place, "url">): { readonly href: string; readonly shown: string } | undefined {
  if (url === undefined || !URL.canParse(url)) return undefined;
  const { protocol, host, pathname, href } = new URL(url);
  return protocol === "https:" || protocol === "http:" ? { href, shown: `${host}${pathname.replace(/\/+$/, "")}` } : undefined;
}

export function lookOf({ kind, name, mediaType, entries, page, where }: Pick<Output, "kind" | "name" | "mediaType" | "entries" | "page" | "where">): Look {
  if (kind === "place") return where?.places[0] ? whatOf(where.places[0]).look : "somewhere";
  if (kind === "json") return "data";
  if (page !== undefined) return "page";
  if (entries !== undefined) return "folder";
  if (isModel(name)) return "model";
  const [type = "", detail = ""] = mediaType.split(";")[0]!.split("/");
  if (type === "image" || type === "video" || type === "audio") return type;
  if (detail === "pdf") return "pdf";
  if (detail === "html") return "page";
  if (detail === "markdown") return "writing";
  if (detail === "csv" || detail === "tab-separated-values") return "table";
  return type === "text" || detail === "json" ? "text" : "file";
}

const ENDINGS: ReadonlyArray<readonly [look: Look, endings: RegExp]> = [
  ["image", /\.(png|jpe?g|gif|webp|svg|avif|heic|bmp|tiff?)$/i],
  ["video", /\.(mp4|mov|webm|mkv)$/i],
  ["audio", /\.(mp3|wav|m4a|ogg|flac|aac)$/i],
  ["pdf", /\.pdf$/i],
  ["page", /\.html?$/i],
  ["table", /\.(csv|tsv|xlsx?)$/i],
  ["data", /\.jsonl?$/i],
];

/** What a file is, as far as its name tells. */
export const lookOfName = (name: string): Look => (isModel(name) ? "model" : (ENDINGS.find(([, endings]) => endings.test(name))?.[0] ?? "file"));

/** What to call it: its title, or its name. */
export const titleOf = (output: Output): string => output.title ?? output.name;

/** The rest in a line: its file name when that isn't its title, what it is, and how large. */
export function aboutOf(output: Output): string {
  const { name, title, size, entries, bytes, kind, where } = output;
  if (where) return [...new Set([...(title ? [name] : []), ...where.places.map((place) => whatOf(place).label)])].join(" · ");
  const large = size ? `${size.width} × ${size.height}` : entries !== undefined ? `${entries} ${entries === 1 ? "file" : "files"}` : undefined;
  return [title ? name : undefined, LOOKS[lookOf(output)].label, large, kind === "file" ? bytesText(bytes) : undefined].filter(Boolean).join(" · ");
}

/** The result a call handed over, once it has. */
export function outputOf({ name, result }: ToolItem): Output | undefined {
  if (name !== "deliver" || result?.status !== "success") return undefined;
  const { output } = (result.data ?? {}) as { output?: Output };
  return output && typeof output.id === "string" && typeof output.name === "string" ? output : undefined;
}

// ── A session's ──────────────────────────────────────────────────────────────

const CHANGED: ReadonlySet<string> = new Set(["outputs.delivered", "outputs.expected"]);
/** The same list every time nothing is known, so what depends on it doesn't change. */
const NONE: SessionResultsList = { outputs: [], expects: [] };

export interface SessionResultsList {
  /** Newest first, each at its latest version. */
  readonly outputs: ReadonlyArray<Output>;
  readonly expects: ReadonlyArray<Wanted>;
}

export interface Results extends SessionResultsList {
  /** Asks for these instead of what was asked for; an empty list asks for nothing. */
  readonly expect: (expects: ReadonlyArray<Expectation>) => Promise<void>;
}

/** What the session handed back and what is still wanted, read again as either changes. */
export function useResults(sessionId: string | null, hub: EventHub): Results {
  const [read, setRead] = useState<{ readonly sessionId: string; readonly list: SessionResultsList }>();
  useEffect(() => {
    if (!sessionId) return;
    let live = true;
    const reload = () => {
      api.results(sessionId).then(
        (list) => live && setRead({ sessionId, list }),
        // An older daemon has no results to list.
        () => undefined,
      );
    };
    reload();
    const offEvents = hub.subscribe((event) => {
      if (CHANGED.has(event.type) && [event.conversationId, event.data.threadId].includes(sessionId)) reload();
    });
    const offReset = hub.onReset(reload);
    return () => {
      live = false;
      offEvents();
      offReset();
    };
  }, [sessionId, hub]);

  const expect = useCallback(
    async (expects: ReadonlyArray<Expectation>) => {
      if (!sessionId) return;
      const answer = await api.expect(sessionId, expects);
      setRead((current) => ({ sessionId, list: { outputs: current?.sessionId === sessionId ? current.list.outputs : [], expects: answer.expects } }));
    },
    [sessionId],
  );
  const list = read?.sessionId === sessionId ? read.list : NONE;
  return useMemo(() => ({ ...list, expect }), [list, expect]);
}

/** The latest version of each result a thread's calls handed over, by id. */
export function latestVersions(items: ReadonlyArray<Item>): ReadonlyMap<string, number> {
  const latest = new Map<string, number>();
  for (const item of items) {
    const output = item.kind === "tool" ? outputOf(item) : undefined;
    if (output) latest.set(output.id, Math.max(output.version, latest.get(output.id) ?? 0));
  }
  return latest;
}

/** Whose results the thread's cards show, and how to see one whole. */
export interface ShownResults {
  readonly sessionId: string;
  readonly open: (id: string) => void;
  readonly carryOn?: CarryOn;
}

// ── Going on from one ────────────────────────────────────────────────────────

/** A result of a session that a new one goes on from. */
export interface FromResult {
  readonly session: string;
  /** Its id: that stays, whatever is handed over since. */
  readonly result: string;
  readonly version: number;
}

/** The same, and what to call it. */
export interface Carried extends FromResult {
  readonly title: string;
}

/** Begins a new session that goes on from a result of this one. */
export type CarryOn = (sessionId: string, output: Output) => void;

/** As the daemon is asked for it. */
export const fromOf = ({ session, result, version }: Carried): FromResult => ({ session, result, version });

export const carriedOf = (sessionId: string, output: Output): Carried => ({ session: sessionId, result: output.id, version: output.version, title: titleOf(output) });

export const SessionResults = createContext<ShownResults | null>(null);

/**
 * Where a web page that was handed over runs: an address of its own, so its
 * scripts work and still reach nothing of Mitt's (gate.mjs).
 */
export const pageUrl = (sessionId: string, { id, version }: Pick<Output, "id" | "version">, { protocol, port }: Pick<Location, "protocol" | "port"> = window.location, here = profileHere()): string =>
  `${protocol}//v${version}-${id}.${sessionId}${here === FIRST_PROFILE ? "" : `.p-${here}`}.localhost${port ? `:${port}` : ""}/`;

/** Where a result's bytes are. A named version never changes, so the browser keeps it. */
export const resultUrl = (sessionId: string, { id, version }: Pick<Output, "id" | "version">, download = false): string => api.resultUrl(sessionId, id, version, download);
