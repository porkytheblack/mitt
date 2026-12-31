"use client";

import type { Workspace } from "@/lib/types";
import { homePath } from "@/lib/describe";

const ICONS = {
  sidebar: "M3.5 4.5h13v11h-13zM8 4.5v11",
  panel: "M3.5 4.5h13v11h-13zM12 4.5v11",
  plus: "M10 4.5v11M4.5 10h11",
  search: "M8.75 14a5.25 5.25 0 1 0 0-10.5 5.25 5.25 0 0 0 0 10.5zM12.5 12.5l4 4",
  more: "M4.5 10h1M9.5 10h1M14.5 10h1",
  branch: "M6.5 4v12M13.5 4v2.5c0 3.5-7 3-7 7",
  folder: "M3.5 5.5h4.5l1.5 1.5h7v8.5h-13z",
  file: "M5.5 3.5h6l3 3v10h-9zM11.5 3.5v3h3",
  terminal: "M4.5 6.5l3 3.5-3 3.5M9.5 14h6",
  subagent: "M10 4l1.6 4.4L16 10l-4.4 1.6L10 16l-1.6-4.4L4 10l4.4-1.6z",
  machine: "M3.5 5h13v8.5h-13zM7.5 16.5h5M10 13.5v3",
  check: "M5 10.5l3 3 7-7.5",
  sliders: "M3.5 6.5h13M3.5 13.5h13M7.5 4.5v4M12.5 11.5v4",
  pencil: "M12.5 4.5l3 3-8 8h-3v-3zM10.5 6.5l3 3",
  image: "M3.5 5h13v10h-13zM3.5 13l4-4 3 3 2-2 4 4M12.5 8a.75.75 0 1 0 1.5 0 .75.75 0 1 0-1.5 0",
  speech: "M4 4.5h12v8.5H9.5L6.5 16v-3H4zM7 7.75h6M7 10h4",
  globe: "M10 3.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 1 0 0-13zM3.5 10h13M10 3.5c-2.4 2.4-2.4 10.6 0 13M10 3.5c2.4 2.4 2.4 10.6 0 13",
  plug: "M7.5 3.5v3M12.5 3.5v3M5.5 6.5h9v2.5a4.5 4.5 0 0 1-9 0zM10 13.5v3",
  list: "M7.5 6h8M7.5 10h8M7.5 14h8M4.25 6h.5M4.25 10h.5M4.25 14h.5",
  layers: "M10 4l6.5 3.5L10 11 3.5 7.5zM3.5 11L10 14.5 16.5 11",
  shield: "M10 3.5l5.5 2v4.5c0 3.4-2.4 5.7-5.5 6.5-3.1-.8-5.5-3.1-5.5-6.5V5.5z",
  box: "M3.5 6.5L10 3.5l6.5 3v7L10 16.5l-6.5-3zM3.5 6.5L10 9.5l6.5-3M10 9.5v7",
  /** A container, as they stand on ships. */
  sandbox: "M3 5.5h14v9H3zM6.5 8v4M10 8v4M13.5 8v4",
  arrowUp: "M10 15.5V5M5.5 9.5L10 5l4.5 4.5",
  arrowDown: "M10 4.5V15M5.5 10.5L10 15l4.5-4.5",
  close: "M5.5 5.5l9 9M14.5 5.5l-9 9",
  back: "M12 4.5L6.5 10l5.5 5.5",
  undo: "M7.5 4.5L4 8l3.5 3.5M4.5 8h7a4 4 0 0 1 0 8H8.5",
  forward: "M8 4.5l5.5 5.5L8 15.5",
  slash: "M12.5 4l-5 12",
  at: "M13 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM13 7v4a2 2 0 0 0 3.5 1.2A6.5 6.5 0 1 0 13.8 15.3",
  book: "M10 5.5c-1.8-1.3-4-1.5-6.5-1.2v10.4c2.5-.3 4.7-.1 6.5 1.3 1.8-1.4 4-1.6 6.5-1.3V4.3c-2.5-.3-4.7-.1-6.5 1.2zM10 5.5V16",
  spark: "M10 3.5v4M10 12.5v4M3.5 10h4M12.5 10h4M5.7 5.7l2 2M12.3 12.3l2 2M14.3 5.7l-2 2M7.7 12.3l-2 2",
  puzzle: "M8 5.5a1.75 1.75 0 1 1 3.5 0H15v3.5a1.75 1.75 0 1 0 0 3.5V16h-3.5a1.75 1.75 0 1 0-3.5 0H4.5v-3.5a1.75 1.75 0 1 0 0-3.5V5.5z",
  key: "M12.5 10.5a3.5 3.5 0 1 0-3.3-2.3L3.5 14v2.5H6v-2h2v-2l1.3-1.3a3.5 3.5 0 0 0 3.2-.7zM13 6.5h.01",
  bolt: "M11 3.5L5 11.5h4.5l-.5 5 6-8h-4.5z",
  hand: "M7 10V5.25a1.25 1.25 0 0 1 2.5 0V9M9.5 8.5v-4a1.25 1.25 0 0 1 2.5 0V9M12 9V5.5a1.25 1.25 0 0 1 2.5 0v6c0 3-1.8 5-4.5 5-2.2 0-3.3-1-4.3-2.7L3.9 11.2a1.2 1.2 0 0 1 2-1.3L7 11.5",
  hook: "M12.5 3.5v8a3.75 3.75 0 0 1-7.5 0V10l2 2M12.5 3.5h.01M10.5 5.5h4",
  sun: "M10 13.25a3.25 3.25 0 1 0 0-6.5 3.25 3.25 0 0 0 0 6.5zM10 3v1.5M10 15.5V17M3 10h1.5M15.5 10H17M5.05 5.05l1.06 1.06M13.9 13.9l1.05 1.05M14.95 5.05L13.9 6.1M6.1 13.9l-1.05 1.05",
  moon: "M16 11.5A6.5 6.5 0 0 1 8.5 4a6.5 6.5 0 1 0 7.5 7.5z",
  trash: "M4.5 6h11M8 6V4.5h4V6M6 6l.7 10h6.6L14 6M8.75 9v4M11.25 9v4",
  link: "M8.5 11.5l3-3M9 6.5l1.3-1.3a3 3 0 0 1 4.3 4.3L13.3 10.8M11 13.5l-1.3 1.3a3 3 0 0 1-4.3-4.3L6.7 9.2",
  /** Leads out of the page. */
  out: "M9 5H4.5v10.5H15V11M11.5 4.5h4v4M15.5 4.5L9 11",
  refresh: "M15.5 8A6 6 0 0 0 4.6 7.5M4.5 4.5v3h3M4.5 12a6 6 0 0 0 10.9.5M15.5 15.5v-3h-3",
  download: "M10 4v8M6.5 9L10 12.5 13.5 9M4.5 15.5h11",
  stop: "M6 6h8v8H6z",
  cube: "M10 3.2l6 3.4v6.8l-6 3.4-6-3.4V6.6zM4 6.6l6 3.4 6-3.4M10 10v6.8",
  code: "M7 6L3 10l4 4M13 6l4 4-4 4M11.25 4.5l-2.5 11",
  braces: "M8 4H7a1.5 1.5 0 0 0-1.5 1.5V8A1.8 1.8 0 0 1 4 10a1.8 1.8 0 0 1 1.5 2v2.5A1.5 1.5 0 0 0 7 16h1M12 4h1a1.5 1.5 0 0 1 1.5 1.5V8A1.8 1.8 0 0 0 16 10a1.8 1.8 0 0 0-1.5 2v2.5A1.5 1.5 0 0 1 13 16h-1",
  table: "M3.5 4.5h13v11h-13zM3.5 8.2h13M3.5 11.8h13M8.5 8.2v7.3",
  eye: "M2.5 10S5.2 5 10 5s7.5 5 7.5 5-2.7 5-7.5 5-7.5-5-7.5-5zM10 12.25a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5z",
  mic: "M10 3.5a2.25 2.25 0 0 1 2.25 2.25v4a2.25 2.25 0 0 1-4.5 0v-4A2.25 2.25 0 0 1 10 3.5zM5.25 9.75a4.75 4.75 0 0 0 9.5 0M10 14.5v2.25",
  micOff: "M12.25 9.5V5.75a2.25 2.25 0 0 0-4.4-.67M7.75 8v1.75a2.25 2.25 0 0 0 3.4 1.94M5.25 9.75a4.75 4.75 0 0 0 7.4 3.94M14.5 11.2c.16-.46.25-.94.25-1.45M10 14.5v2.25M4 4l12 12",
  /** The receiver, taken up and put down. */
  call: "M7.3 3.9l1.6 3-1.4 1.5a9.2 9.2 0 0 0 4.1 4.1l1.5-1.4 3 1.6c.2 1.9-1 3.4-2.8 3.4C8.2 16 4 11.8 3.9 6.7c0-1.8 1.5-3 3.4-2.8z",
  hangUp: "M3 11.6c3.9-3.7 10.1-3.7 14 0 .4 1.2 0 2.4-1 3l-3-1.1-.3-2.2a9 9 0 0 0-5.4 0L7 13.5l-3 1.1c-1-.6-1.4-1.8-1-3z",
  film: "M3.5 4.5h13v11h-13zM7 4.5v11M13 4.5v11M3.5 8.2H7M3.5 11.8H7M13 8.2h3.5M13 11.8h3.5",
  sound: "M4 8v4h2.5L10 15V5L6.5 8zM12.75 7.75a3.2 3.2 0 0 1 0 4.5M14.75 5.75a6 6 0 0 1 0 8.5",
  mute: "M4 8v4h2.5L10 15V5L6.5 8zM13 8.25l3.5 3.5M16.5 8.25L13 11.75",
  music: "M7.5 14.5V5l8-1.5V13M7.5 14.5a2 2 0 1 1-4 0 2 2 0 1 1 4 0zM15.5 13a2 2 0 1 1-4 0 2 2 0 1 1 4 0z",
  pen: "M10 3.5l4 8-2.5 5h-3L6 11.5zM10 3.5v7M8.9 11.6a1.1 1.1 0 1 0 2.2 0 1.1 1.1 0 1 0-2.2 0",
  chart: "M4 16h12.5M5.75 13V9.5M9.25 13V5M12.75 13V8M16.25 13V6",
  flask: "M8 3.5h4M8.75 3.5V8l-4.15 6.6a1.3 1.3 0 0 0 1.1 1.9h8.6a1.3 1.3 0 0 0 1.1-1.9L11.25 8V3.5M6.6 12h6.8",
  wrench: "M15.8 6.2l-2.6 2.6-2-2 2.6-2.6a4 4 0 0 0-5.2 5.1L4 13.9A1.5 1.5 0 0 0 6.1 16l4.6-4.6a4 4 0 0 0 5.1-5.2z",
  expand: "M11.5 4.5h4v4M15.5 4.5L11 9M8.5 15.5h-4v-4M4.5 15.5L9 11",
  inbox: "M3.5 11l2-6.5h9l2 6.5v4.5h-13zM3.5 11h4a2.5 2.5 0 0 0 5 0h4",
  bell: "M6 13.5V9a4 4 0 0 1 8 0v4.5l1.5 1.5h-11zM8.5 16.5h3",
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 20 20" width="16" height="16" aria-hidden>
      <path d={ICONS[name]} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** ChatGPT's own mark, for its button and for what is on its plan. OpenAI's brand guidelines say how it may look. */
export function ChatGptLogo() {
  return (
    <svg className="icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden>
      <path
        fill="currentColor"
        d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z"
      />
    </svg>
  );
}

/** What a tile stands for, which sets its colour: the kind of work, as an app icon would. */
export type TileKind = "shell" | "edit" | "read" | "search" | "check" | "image" | "web" | "agent" | "plug" | "git" | "ask" | "mitt" | "quiet";
type TileSize = "small" | "large";

const sized = (size: TileSize | undefined) => (size ? `tile tile-${size}` : "tile");

/** A small app icon: a coloured, rounded square with a white glyph. */
export function Tile({ kind, icon, size }: { kind: TileKind; icon: IconName; size?: TileSize }) {
  return (
    <span className={sized(size)} data-kind={kind} aria-hidden>
      <Icon name={icon} />
    </span>
  );
}

/** How many colours a name's tile may have (app/styles/base.css). */
const HUES = 7;

/** One of them, the same every time for the same name. */
function hueOf(name: string): number {
  let hash = 2_166_136_261;
  for (const character of name) hash = Math.imul(hash ^ character.charCodeAt(0), 16_777_619);
  return ((hash ^ (hash >>> 15)) >>> 0) % HUES;
}

/** A project's tile, or anything else known by its name: its letter on its own colour. */
export function NameTile({ name, size }: { name: string; size?: TileSize }) {
  return (
    <span className={sized(size)} data-hue={hueOf(name)} aria-hidden>
      {(name.match(/[a-z0-9]/i)?.[0] ?? "·").toUpperCase()}
    </span>
  );
}

/** A session that works in a worktree or a sandbox of its own: which one, on hover. */
export function WorkspaceMark({ workspace }: { workspace: Workspace | undefined }) {
  if (!workspace || workspace.kind === "project") return null;
  const { kind, root, detail } = workspace;
  const branch = detail?.branch ? ` on ${detail.branch}` : "";
  const place = kind === "sandbox" ? `Works in a sandbox${branch}` : `Works in a git worktree${branch}: ${homePath(root)}`;
  return (
    <span className="workspace-mark" title={place} aria-label={`In a ${kind}`}>
      <Icon name={kind === "sandbox" ? "sandbox" : "branch"} />
    </span>
  );
}
