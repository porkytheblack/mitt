import type { IconName, TileKind } from "@/components/ui/Icon";
import { describe, mcpTool } from "./describe";
import type { Mood } from "./mitt/moods";
import { latestTasks, type Item, type ToolItem } from "./timeline";

// What a tool call is, for the eye: the tile a row wears, and what the glove
// does while it runs.

/** The tile a call is drawn with: what kind of work it is. */
export function tileOf(name: string): { kind: TileKind; icon: IconName } {
  switch (name) {
    case "bash":
    case "bash_output":
      return { kind: "shell", icon: "terminal" };
    case "edit_file":
    case "write_file":
      return { kind: "edit", icon: "pencil" };
    case "read_file":
      return { kind: "read", icon: "file" };
    case "list":
      return { kind: "read", icon: "folder" };
    case "grep":
      return { kind: "search", icon: "search" };
    case "run_checks":
      return { kind: "check", icon: "check" };
    case "view_image":
    case "look_at_picture":
    case "make_picture":
    case "browser_screenshot":
      return { kind: "image", icon: "image" };
    case "make_video":
      return { kind: "image", icon: "film" };
    case "make_speech":
      return { kind: "image", icon: "sound" };
    case "transcribe":
      return { kind: "read", icon: "mic" };
    case "find_servers":
    case "suggest_server":
      return { kind: "plug", icon: "plug" };
    case "deliver":
      return { kind: "mitt", icon: "box" };
    case "earlier_results":
      return { kind: "read", icon: "box" };
    case "web":
    case "web_fetch":
    case "web_search":
    case "research_start":
    case "research_result":
    case "x_search":
    case "x_read":
      return { kind: "web", icon: "globe" };
    case "explorer":
    case "glove_invoke_subagent":
      return { kind: "agent", icon: "subagent" };
    case "send_message":
      return { kind: "mitt", icon: "pencil" };
    case "message_agent":
    case "look_in_on_agent":
    case "mitt_start":
    case "mitt_send":
    case "mitt_answer":
    case "mitt_stop":
      return { kind: "agent", icon: "subagent" };
    case "mitt_projects":
    case "mitt_look":
    case "mitt_read":
    case "mitt_output":
      return { kind: "read", icon: "list" };
    case "repositories":
    case "open_repository":
      return { kind: "web", icon: "globe" };
    case "remind":
    case "glove_context_set":
      return { kind: "edit", icon: "pencil" };
    default:
      if (name.startsWith("browser_")) return { kind: "web", icon: "globe" };
      return mcpTool(name) ? { kind: "plug", icon: "plug" } : { kind: "quiet", icon: "list" };
  }
}

const DOING: Partial<Record<TileKind, Mood>> = {
  shell: "run",
  edit: "edit",
  read: "read",
  search: "read",
  image: "read",
  check: "check",
  web: "browse",
  agent: "help",
  plug: "run",
  mitt: "talk",
};

/** The call going on now: the last one without a result, unless something was said since. */
export function current(items: ReadonlyArray<Item>): ToolItem | undefined {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]!;
    if (item.kind === "tool") return item.result ? undefined : item;
    if (item.kind === "text" || item.kind === "user") return undefined;
  }
  return undefined;
}

/** What the work is at, in a few words: its own, when it keeps a list, or the call going on. */
export function doingNow(items: ReadonlyArray<Item>): string {
  const task = latestTasks(items).find(({ status }) => status === "in_progress");
  if (task) return task.activeForm ?? task.content;
  const tool = current(items);
  if (!tool) return "Thinking";
  const { verb, target } = describe(tool);
  return [verb, target].filter(Boolean).join(" ");
}

/** What the glove does for a session in this state. */
export function moodOf({ running, waiting, items, writing }: { running: boolean; waiting: boolean; items: ReadonlyArray<Item>; writing: boolean }): Mood {
  if (waiting) return "ask";
  if (!running) return writing ? "watch" : "idle";
  const tool = current(items);
  if (tool) return DOING[tileOf(tool.name).kind] ?? "think";
  const last = items[items.length - 1];
  return last?.kind === "text" && last.streaming ? "talk" : "think";
}
