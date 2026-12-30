import { ADDITIONS_HELP } from "./additions.js";
import { CONFIG_HELP } from "./config.js";
import { DAEMON_HELP } from "./daemon.js";
import { SESSION_HELP } from "./interactive.js";
import { KITS_HELP } from "./kits.js";
import { MCP_HELP } from "./mcp.js";
import { MIGRATE_HELP } from "./migrate.js";
import { PROFILES_HELP } from "./profiles.js";
import { PS_HELP } from "./ps.js";
import { RUN_HELP } from "./run.js";
import { SESSIONS_HELP } from "./sessions.js";
import { bold } from "./terminal.js";
import { WEB_HELP } from "./web.js";

export const HELP = `${bold("mitt")}: an agent for the project you are in, for coding or whatever you set it up for

Usage
  mitt                      start a session in this project
  mitt -c, --continue       continue the latest session
  mitt -s, --session <id>   continue a session
  mitt -w, --worktree       new sessions work in a git worktree of their own
  mitt -x, --sandbox        new sessions work in a sandbox of their own: a container, by Docker
  mitt --auto               start in auto mode (see below)
  mitt --kit <id>           set the session up for other work than the project's (see kits)
${RUN_HELP}
${SESSIONS_HELP}
${ADDITIONS_HELP}
${KITS_HELP}
${CONFIG_HELP}
${PROFILES_HELP}
${MIGRATE_HELP}
${PS_HELP}
${WEB_HELP}
${MCP_HELP}
${DAEMON_HELP}
  mitt serve [--host h] [--port p]
                               the daemon in the foreground on a fixed address (default
                               port 4150); beyond loopback it needs "server": { "token" }

Mitt's agents run in one background daemon, like Docker's: it starts the first
time a command needs it, and every project, terminal and web page is its client.

Other computers: run, sessions, ps, web and mcp take --remote <name>, for the Mitt your
  config names under "remotes": { "<name>": { "url", "token" } }. --project <folder> says
  where on that computer. The token is the one under "server" in the config there.

${SESSION_HELP}

Plugins (Claude Code's format): ~/.config/mitt/plugins/<name>/ and "plugins" in your
  config are yours; .mitt/plugins/<name>/ is the project's. Skills, commands, agents
  and hooks also live in ~/.config/mitt/, .mitt/ and .claude/.
  Your MCP servers and hooks always run. A project's own MCP servers, hooks and language
  servers, and anything its mitt.json allows without asking, wait until you allow them.
  Switch any of them off by name: "off": { "plugins", "skills", "commands", "agents", "servers" }.
MCP tools: "permission": { "mcp": { server: decision, or { tool pattern: decision } } }.

Kits: what Mitt does and how, in a folder: kit.json, ROLE.md, and skills, commands,
  agents, hooks and MCP servers that are there while it is in use. Your own live in
  ~/.config/mitt/kits/<id>/ or anywhere you add. "kit" in mitt.json or your config
  names the one to use.

Config: mitt.json at the project root, ~/.config/mitt/config.json for you.
Model: "model" (provider/model); keys and endpoints under "providers" in your config.
Checks: "checks" in mitt.json; Mitt runs them when a turn changes files and sends
  the agent back to fix failures ("verify": { "checks", "rounds" } or false).
Web: "web": { "services": { exa, parallel, brave, tavily, x: { "apiKey" }, searxng: { "url" } },
  "search": the one web_search asks, "allow": [hosts] } in your config.
Calls with your own agent: "voice": { "use": elevenlabs, openai or gemini, "voices": { service: voice },
  "speech": { service: model }, "model" } in your config; the keys under "providers".
Language servers: "lsp": { "servers": [...] } in your config, besides those installed.
Auto mode: "auto": { "classifier", "decider", "confidence" } in your config; both
  models default to "model". Credentials, Mitt's config, anything outside the
  project, and mitt.json, .git and CI files always come to you.`;
