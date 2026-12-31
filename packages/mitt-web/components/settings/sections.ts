import type { Section } from "@/lib/routes";
import type { Setup } from "@/lib/setup";
import type { IconName, TileKind } from "../ui/Icon";

export interface SectionInfo {
  readonly label: string;
  readonly about: string;
  readonly kind: TileKind;
  readonly icon: IconName;
  /** It can be about one project, not only about everywhere. */
  readonly scoped?: true;
}

export const SECTION: Readonly<Record<Section, SectionInfo>> = {
  model: { label: "Models", about: "The main one, tiers for your agent to choose from, those that see and make things, and your keys.", kind: "ask", icon: "spark" },
  agent: { label: "Personal agent", about: "What it is called, how it works for you, and what it remembers.", kind: "mitt", icon: "hand" },
  voice: { label: "Voice", about: "Talking with your agent: what carries the call, and how it sounds.", kind: "check", icon: "call" },
  language: { label: "Language", about: "What Mitt speaks and writes to you in.", kind: "ask", icon: "speech" },
  profiles: { label: "Profiles", about: "Each a Mitt of its own, with its own agent and settings.", kind: "agent", icon: "layers" },
  auto: { label: "Auto mode", about: "What the reviewer settles alone, and what it brings to you.", kind: "git", icon: "bolt" },
  permissions: { label: "Permissions", about: "What runs without asking, and what never does.", kind: "check", icon: "shield", scoped: true },
  kits: { label: "Kits", about: "What Mitt is set up for: coding, 3D modelling, or work of your own.", kind: "mitt", icon: "box", scoped: true },
  servers: { label: "MCP servers", about: "Tools from other programs and services, and what each may do.", kind: "plug", icon: "plug", scoped: true },
  skills: { label: "Skills and commands", about: "What Mitt knows how to do. Run one by typing its name after a slash.", kind: "read", icon: "book", scoped: true },
  plugins: { label: "Plugins", about: "Skills, commands, hooks and servers that come as one folder.", kind: "search", icon: "puzzle", scoped: true },
  browser: { label: "Browser and web", about: "The browser Mitt drives, the sites it reads, and the services it asks.", kind: "web", icon: "globe" },
  sandboxes: { label: "Sandboxes", about: "Machines of their own for sessions: how many, and what each may use and reach.", kind: "web", icon: "sandbox" },
  look: { label: "Appearance", about: "How this page looks and when it notifies you, in this browser.", kind: "image", icon: "sun" },
  drivers: { label: "Other agents", about: "Let Claude Code, Codex and others hand Mitt work, here or on another computer.", kind: "agent", icon: "subagent" },
  storage: { label: "Storage", about: "What Mitt keeps on the disk, and clearing it out.", kind: "quiet", icon: "trash" },
  daemon: { label: "Daemon", about: "The background program that does the work.", kind: "shell", icon: "machine" },
};

export const SECTION_GROUPS: ReadonlyArray<readonly [name: string, sections: ReadonlyArray<Section>]> = [
  ["How it works", ["model", "agent", "voice", "language", "profiles", "auto", "permissions"]],
  ["What it can use", ["kits", "servers", "skills", "plugins", "browser", "sandboxes"]],
  ["Here", ["look", "drivers", "storage", "daemon"]],
];

/** How many of a section's things are on, for its row in the list. */
export function countOf(section: Section, setup: Setup | undefined): number | undefined {
  const on = (items: ReadonlyArray<{ on: boolean; shadowed?: true }>) => items.filter((item) => item.on && !item.shadowed).length;
  if (!setup) return undefined;
  if (section === "servers") return on(setup.servers);
  if (section === "skills") return on(setup.skills) + on(setup.commands) + on(setup.agents);
  if (section === "plugins") return on(setup.plugins);
  return undefined;
}

/** Something in the section waits for the person, or went wrong. */
export const needsLook = (section: Section, setup: Setup | undefined): boolean => section === "servers" && (setup?.servers.some((server) => server.on && (server.state === "waiting" || server.state === "failed")) ?? false);
