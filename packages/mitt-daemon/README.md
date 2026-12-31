# mitt-daemon

A long-running host for one [Glove Foundry](https://glove.dterminal.net/foundry/docs) agent app whose agents work in folders. It runs the app's Foundry runtime once per user, so every project and every client (a terminal, a web page, another agent) shares it. Plugins hold what a run can't, because each run is a fresh process: language servers kept warm, MCP connections, browsers, worktrees, snapshots of each turn, and what each thread is given and hands over.

Mitt (`packages/mitt`) is its first app. The daemon knows nothing about Mitt or the kind of work it does: it manages projects, threads and turns, and leaves the rest to the app and the plugins.

```
daemon ── runs one app's Foundry runtime, serves its API, holds the plugins
  └─ project ── a folder, with an instance of the app's agent definition for it
       └─ thread ── a Foundry conversation, in the project or in a workspace a plugin provisions
            └─ turn ── one run: plugins hear it start, see files change, and hear it end
  └─ standing agent ── an agent of the app without a project, with threads of its own
```

## Start one

```ts
import { startDaemon } from "mitt-daemon";
import { checkpointsPlugin } from "mitt-daemon/plugins/checkpoints";
import { lspPlugin } from "mitt-daemon/plugins/lsp";
import { mcpPlugin } from "mitt-daemon/plugins/mcp";
import { outputsPlugin } from "mitt-daemon/plugins/outputs";
import { uploadsPlugin } from "mitt-daemon/plugins/uploads";
import { worktreesPlugin } from "mitt-daemon/plugins/worktrees";

const daemon = await startDaemon({
  home: "/home/me/.local/share/my-agent/daemon",
  app: {
    name: "My agent",
    foundry: { rootDir: "/path/to/foundry/project" },   // agents/, foundry.application.ts, foundry.config.ts
    route: "helper",                                     // the definition every project gets an instance of
  },
  plugins: [checkpointsPlugin(), worktreesPlugin(), lspPlugin(), mcpPlugin(), outputsPlugin(), uploadsPlugin()],
});
// daemon.url, daemon.token; await daemon.stop()
```

- **One daemon per home.** It takes a lock; a second one for the same home, in any process, is refused with `DaemonRunningError`. Foundry needs one runtime per data store, or schedules and runs would be armed twice. A lock left by a daemon that died is taken over, also when another process has its number since, as in a container that starts again.
- **Loopback by default.** It listens on `127.0.0.1` on a free port and writes the address to `<home>/daemon.json`. It listens elsewhere only with a `token` you pass.
- **A token, always.** Without one it makes a token and keeps it in `<home>/token`, readable only by you. Every route but `/health` needs it, Foundry's own API included. Whoever has it can do all you can, so treat it as a key.
- **What ran outlasts it.** See [What it keeps](#what-it-keeps).

## What it keeps

Everything lives in files under the home, so a restart, a crash or a reboot loses nothing a client needs. Each store is one of Foundry's [four persistence boundaries](https://glove.dterminal.net/foundry/docs/persistence), or the daemon's own record:

| Where | What | Kept by |
| --- | --- | --- |
| `<home>/data/` | projects (instances), threads (conversations), approvals, the event journal, transcripts | the app's Foundry data adapter and transcript store |
| `<home>/data/runs/` | the runs that wait for their turn or are at work, and the last 100 that ended | `LastingQueue`, given to Foundry by the app as its run queue |
| `<home>/history/events.jsonl` | Foundry's event log: what each run did and reported, plugins' events | `FileEventLog`, given to Foundry as its observability adapter |
| `<home>/history/runs.jsonl` | every run: its thread, message, status and times | `RunHistory`, built from Foundry's run events |
| `<home>/plugins/<name>/` | each plugin's own state (checkpoints, worktrees, what threads were given and handed over, the commands they left running, what each MCP server last said, …) | the plugin |
| `<home>/telling/` | which threads are [told](#telling-another-thread) how another one gets on | the daemon |
| `<home>/migrations.json` | which data migrations have run, by owner | the daemon (see [Migrations](#migrations)) |
| `<home>/backups/` | every file a migration changed, as it was before | the daemon |

Foundry keeps two things in memory unless it is given a place for them ([Durability](https://glove.dterminal.net/foundry/docs/durability)): its run queue and its event log. The daemon gives it `FileEventLog`, and keeps `RunHistory` beside it, so clients still see a thread's runs and what they reported after a restart. The queue is the app's to give, in its `foundry.application.ts`, since the process that works it loads that file:

```ts
export default defineApplication({
  name: "My agent",
  data: new FileFoundryDataAdapter({ file: join(dataDir, "foundry.json") }),
  // dataDir: the directory the daemon gave the app's prepare().
  runQueue: async () => (await import("mitt-daemon/lasting-queue")).LastingQueue.open(dataDir),
});
```

- **The run queue** has a file for each run, written before a change to it counts. After a restart, runs that waited go on under their own ids. A turn that was at work has failed; it isn't begun again by itself, since nobody knows how far it got. Of a run that has ended, long texts and pictures are cut to how they begin. Deleting a thread deletes its runs here too. Without a queue that lasts, runs that waited are lost with the process, except for work Foundry's journal holds.
- **The event log** writes each event as it happens, except the model's (its streamed text and request snapshots: many, large, and held by the transcript or useful only live), which stay in memory with a limit of their own. It keeps the newest 10,000 (Foundry config's `observability.maxEvents`) in at most 64 MiB, rewriting the file when it has grown. Event numbers keep rising across restarts, so a client resuming "after N" misses nothing.
- **The run history** keeps the newest 10,000 runs. As the daemon starts, it asks Foundry about those it left unfinished. One that was at work is recorded as failed, in Foundry's words, or as "The daemon stopped while this ran." when Foundry doesn't know it. Foundry delivers the work again as a new run if its journal holds it.
- The history's files are written by the daemon alone (it holds the home's lock), readable only by you, and a line a crash cut short is dropped when they are next opened.

Clients find it from the home:

```ts
import { DaemonClient, ensureDaemon } from "mitt-daemon/client";

// Connects, or starts one in the background (detached, logging to logFile) and waits for it.
const client = await ensureDaemon(home, { command: process.execPath, args: ["my-agent.mjs", "daemon", "run"], logFile });
const project = await client.open("/path/to/project");
const thread = await client.createThread(project.id, { title: "Fix login", workspace: "worktree" });
const run = await client.foundry.send(project.id, thread.id, "fix the login redirect");
for await (const event of client.runEvents(run.id)) console.log(event.type);
```

A run finds the daemon that hosts it with `hostingDaemon(home)`. Runs that waited begin before a daemon that starts can answer, so it waits for that.

`client.foundry` is Foundry's typed client on the same address and token. A daemon on another machine has a client too, `new DaemonClient(url, token)`, and its address may have a path (`https://host/agents`). The client sends its token to that address only: it joins paths to it as text and never follows a redirect. `DaemonError` is an answer that says no, and `UnreachableError` is none at all. It says whether the request may have arrived.

## The app

```ts
interface DaemonApp {
  name: string;
  foundry: { rootDir: string; agentsDir?; applicationFile?; configFile? };
  route: string;
  prepare?(dataDir): void | Promise<void>;          // once, before the runtime starts
  migrations?: Migration[];                         // changes to its data as formats change
  createInstance?(root): NewInstance | Promise<…>;  // name and starting context for a new project
  describe?(instance): Promise<Record<string, unknown>>;   // kept as context.summary
  trustItems?(instance): Promise<TrustItem[]>;      // what in the project waits for the person
  keeps?(threadId): string[];                       // files and folders it has for a thread alone
  joining?({ settings, context }): { source, metadata? };   // how a message reaches a turn under way
  aboutApproval?(approval, where): Promise<{ reason?, reserved? }>;   // why a call asks, and whose it is to allow
  aboutTurn?(events): string[];                     // what there is to know of a turn besides its reply
  methods?: Record<string, (params: unknown, call: AppCall) => Promise<unknown>>;   // the app's own API
  line?(path): Promise<AppLine | EndedLine>;        // where a connection that stays open leads
}
```

The app's own Foundry data adapter decides where its data lives; `prepare` receives the daemon's data directory (`<home>/data`) to point it there. `describe` is what clients show about a project, such as the commands its plugins add. The daemon refreshes it when a client opens the instance, when the project's settings or what it trusts change, and after each turn.

`methods` are the app's own API for its clients: `POST /daemon/app/<name>` with `{ params }` calls one, and `client.callApp(name, params)` does the same. Validate the params, and throw `InvalidRequestError` or `NotFoundError` as a plugin's method does. What a method can reach of the daemon comes in its second argument:

```ts
interface AppCall {
  signal: AbortSignal;                             // aborted when the client goes away
  instance(id): Promise<ProjectInstance>;
  thread(instanceId, threadId): Promise<{ id, settings }>;
  configure(instanceId, (settings) => changes): Promise<ProjectInstance>;
  refreshSummary(instanceId?): Promise<void>;      // describe one project again, or every one
  tell(instanceId, threadId, news): Promise<void>; // joins the turn under way, or starts one
  standing: { get, configure, open, begin, tell }; // the app's standing agents
  emit({ type, conversationId?, data? }): void;    // an event for the clients that follow
  plugin(method, params): Promise<unknown>;        // a plugin's method, such as "mcp.check"
}
```

`configure` hands `changes` the project's current settings and merges in what it returns. Changes to one project happen one after another, so adding to a list in them never loses what another client added at the same time.

`line` is for what a client keeps open both ways, such as a WebSocket. A client asks for `GET /daemon/app/line/<path>` with an HTTP upgrade and the daemon's token. The app answers with `{ port, path, headers? }`, something of its own that listens on this computer's loopback, and the daemon passes the bytes on both ways without reading them. The token goes no further; what is in `headers`, a secret for instance, shows whoever listens that the daemon sent it. For a WebSocket that comes when there is nothing any more, the app answers `{ ended, messages? }`: the client gets the messages, and then a close with that reason.

`joining`, `aboutApproval` and `aboutTurn` are for [threads that are driven](#driving-a-thread). The daemon knows neither what a mode is nor which calls only a person may allow, so it asks the app. When `aboutApproval` fails, the call counts as the person's.

### Another kind of work: a kit, or another app

Most new kinds of work need no new app. Mitt takes [kits](../mitt/README.md#kits): a folder that says what the agent does and how it goes about it, which tools it has no use for, and what it may run unasked, with skills, commands and MCP servers of its own. A kit is enough while the work is what Mitt does, an agent in a folder with files, programs and the web that hands back files or data. Code, 3D models, films, reports and data are all that.

Write another `DaemonApp` when the agent itself has to be different:

- it needs tools that can't be a program, a skill or an MCP server, or it must not get at files at all;
- other rules decide what runs without asking;
- its model, its prompt as a whole or its loop is put together in another way;
- its transcripts and data live somewhere else.

One daemon hosts one app, and two apps are two daemons, each with its own home. An agent whose work has no folder needs neither: run it on Foundry itself, or beside the app's projects as a [standing agent](#standing-agents).

### Standing agents

An app may have agents that belong to no project, such as one the person talks to about everything, which gives projects their work:

```ts
const app: DaemonApp = {
  // …
  standing: [{ route: "assistant", id: "assistant", name: "Assistant", settings: { morning: "08:00" } }],
};
```

There is one instance of each, of its own definition, with a thread to begin with. The daemon makes them as it starts, so clients can show and message them before anything was said. They are no projects: they have no folder, plugins don't hear of their turns, and lists of projects and threads leave them out. `GET /daemon/standing` answers with each one's `id`, `route`, `name`, `workspaceId`, `settings`, `threads` and whether it is `running`, and its threads are read and written to through Foundry's API like any conversation. `threadId` is the thread it is at, which is the one opened last. Every thread has its own messages, while the instance, and so the agent's name, settings and memory, is the same in all of them.

An app's methods reach them through `call.standing`: `get(id)`, `configure(id, (current) => ({ name?, settings? }))`, which merges settings as for a project, `open(id, threadId?)`, which goes to that thread or, without one, to a new one, `begin(id)`, which answers the id of a new thread the agent doesn't go to, and `tell(id, { id, source, content, metadata?, canWait? }, threadId?)`, which hands the agent an event, in the thread it is at unless another is named. It joins the turn under way or starts one, and an event with an id it has had is dropped. One that `canWait` starts none: it is kept, and joins the next turn, whatever begins that.

### Terminals

An app's agents can open [terminals](https://glove.dterminal.net/docs/terminals): options to choose from, a form, a list to go through, described as data for a client to draw. The daemon serves them once the app says so in its `foundry.application.ts`:

```ts
import { terminalAddress } from "mitt-daemon/client";

export default defineApplication({
  // …
  terminals: { url: terminalAddress },
});
```

Each is then at `/daemon/terminals/<token>`, which is also the `url` in the result of the call that opened it. `glove-react/terminals` and `glove-terminals/client` read, follow and answer it there: give them a `fetch` that adds the daemon's address and token. Whoever has the daemon's token answers as the person the agents work for, and the agent hears of it in the conversation it opened the terminal in. That a terminal changed is also in Foundry's event stream (`terminal.changed`, and `agent.foundry.terminal.changed` when its agent did it), so a client that listens there needs no stream for each.

## Plugins

A plugin is an object. Every hook is optional:

```ts
interface DaemonPlugin {
  name: string;                       // lowercase; prefixes its methods and events
  start?(context: PluginContext): void | Promise<void>;
  stop?(): void | Promise<void>;
  methods?: Record<string, (params: unknown, call: { signal }) => Promise<unknown>>;
  files?: Record<string, (query, call) => Promise<ServedFile>>;           // files clients read
  uploads?: Record<string, (query, body: Readable, call) => Promise<unknown>>;   // files clients send
  threadState?(threadId): Promise<Record<string, unknown>>;               // its part of a thread's state
  expecting?(expects): (threadId) => Promise<void>;                       // takes what a thread is to hand over
  trustItems?(workspace): Promise<TrustItem[]>;
  beforeThread?(request): Promise<string | void>;                         // a thread is about to start from the project
  provision?(request): Promise<ProvisionedWorkspace | undefined>;
  keeps?(workspace): Promise<{ path, unsaved? }[]>;                       // what it has on this computer for a thread, or a project
  release?(workspace): Promise<void>;                                     // the thread, or the project, is gone
  branchOf?(workspace): Promise<ThreadBranch | undefined>;                // the commits of a thread it made the workspace for
  hands?(root, call): Promise<Process | undefined>;                       // for workspaces on other computers
  onTurnStart?(turn): Promise<void>;
  onFilesChanged?(change): Promise<string[]>;      // notes for the model
  onTurnEnd?(turn): Promise<Record<string, unknown> | void>;
  migrations?: Migration[];                        // changes to its own folder's files
}
```

- **`start(context)`** gets a folder only this plugin writes to (`<home>/plugins/<name>`), a log, `isTrusted(instanceId, key, wantedBy?)`, `computerOf(root)`, which is where a workspace's files and commands are, `projects()`, `thread(threadId)` and `branchOf(workspace)`, which say what projects there are, where a thread works and which commits are its own, and `emit(event)`, which puts an event on Foundry's event stream, where clients already listen.
- **`methods`** are called as `<plugin>.<method>` with JSON params, over HTTP or from a run. Validate the params: they come from outside. Throw `InvalidRequestError` (400) for params the caller can fix and `NotFoundError` (404) for what doesn't exist; anything else is a 500.
- **`files` and `uploads`** are for what is too big or too binary for JSON. `GET /daemon/files/<plugin>.<name>?<query>` streams the file a method names, as `{ path, name, mediaType, lasting? }`; `PUT` to one of the `uploads` streams the request's body in and answers `{ result }`. See [Files](#files).
- **`threadState`** adds fields to the state a driver gets of a thread, and **`expecting`** reads the `expects` a message comes with. Both are how `outputs` takes part without the daemon knowing what a result is.
- **`trustItems`** lists what in a project waits for the person before the plugin runs it, such as a language server that loads the project's code. An item's `key` changes when what would run changes, so a changed definition waits again. One that a thread has only when it works on this computer is marked `onlyHere`, and a thread that works elsewhere doesn't say that it waits. One that starts a program the person set up themselves may be marked `delegable`: whoever drives a thread for them may then allow it too, and everything else only the person may. Check `isTrusted` before running anything a project names. Given the thread that has a use for it as `wantedBy`, whoever drives that thread hears of it when it isn't allowed.
- **`provision`** makes a thread's workspace of a kind it knows (`worktree`), or returns `undefined` so the next plugin can. A plugin with **`hands`** makes them on other computers, see [below](#workspaces-on-other-computers). When threads have the code to themselves in it, **`branchOf`** says which commits are theirs, for whoever does something with those.
- **`keeps` and `release`** are how a thread or a project is deleted, see [Deleting](#deleting). `release` ends what the plugin does for it and forgets it; `keeps` names the files and folders that go afterwards, and says with `unsaved` when one holds work that is nowhere else. Both get a workspace with a `threadId` for a thread, and without one for the project itself.
- **`beforeThread`** is awaited before a thread is made, wherever it is to work, so a plugin can see to what it starts from. What it returns is told to the person as `detail.note` of the thread's workspace.
- **Turn hooks.** `onTurnStart` is awaited before the agent starts work; a run that resumes after an approval starts the same turn again, so make it idempotent per run id. `onFilesChanged` returns notes for the model, such as type errors in the files. `onTurnEnd` returns what clients should know, and is also called when a run dies without saying so.

A plugin that throws in a turn hook is logged and skipped; the turn goes on.

### Deleting

`GET /daemon/storage` (`client.storage()`) measures what there is: `{ disk: { free, total }, bytes, projects }`. Each project and each of its threads has the `bytes` that go when it is deleted, and `unsaved` when some of that is nowhere else, such as changes that aren't committed. What is on other computers isn't counted.

`DELETE /daemon/threads/:id` (`client.removeThread(id)`) deletes a thread for good: its worktree, results, uploads, snapshots, the output of its commands, its runs and events, and what the app keeps for it. A worktree's commits stay on their branch. `DELETE /daemon/instances/:id` (`client.removeInstance(id)`) deletes a project with all its threads. Its folder goes only when the daemon made it, as one for work that was given none or as a copy of a repository (`ownsFolder` in the report). A folder that a person opened stays as it is, and the project leaves the list.

Neither is done while a turn is under way there. Clients hear of both as `thread.removed` and `project.removed` on the event stream. Foundry has no way to delete a conversation, an instance or an approval, so its data keeps an entry of each: the first two without a name or anything in them, an approval with the call it was about.

### The plugins here

| Plugin | Does | Methods |
| --- | --- | --- |
| `checkpoints` | snapshots the workspace into a shadow git repository before and after each turn; keeps each root's newest 100 turns from the last 30 days (`retention`) | `list {root, threadId?}`, `diff {root, runId, path?}`, `undo {root, runId, force?}` |
| `worktrees` | provisions `worktree` workspaces: a git worktree on its own branch per thread | `list {projectRoot}`, `remove {root}` |
| `machines` | provisions `sandbox` workspaces: a machine of its own per thread, a container or another computer, on a branch that comes home after every turn. See [Machines](#machines) | `sources`, `list {projectRoot?}`, `state {threadId}`, `changes {threadId}`, `diff {threadId, path?}`, `sleep {threadId}`, `remove {threadId, force?}` |
| `lsp` | language servers per project, started on demand, stopped when idle; diagnostics after an edit | `diagnostics {root, files}`, `status`, `stop` |
| `mcp` | MCP connections, held across a thread's runs and stopped when idle. What each server last listed, or why it failed, is kept in a file per definition, so a client can show a server nobody is using | `tools {servers}`, `call {key, tool, input}`, `check {server}` (connects now, or asks the connected one again), `known {keys}` (starts nothing), `status`, `close {key}`. For [accounts](#accounts-of-mcp-servers): `accounts {url?}`, `signIn {name, url, as?, account?, client?, returnTo?}`, `signInState {id, waitMs?}`, `finishSignIn {id, url}`, `cancelSignIn {id}`, `renameAccount {account, name}`, `signOut {account}` |
| `browser` | a Chrome per thread for the app's agents, opened when one first asks and kept between its turns, with an empty profile of its own; closed when idle | `open {instanceId, threadId}`, `get {id}`, `release {id}`, `list {instanceId?, threadId?}` |
| `files` | finds files and folders by part of their name, as someone types it; only reads names | `search {root, query, limit?}` |
| `git` | a workspace's branch and uncommitted files; only reads (no index lock, no fsmonitor or diff programs) | `status {root}` |
| `repositories` | repositories of a host such as GitHub: choosing one to work in, which is copied here when it isn't yet, and handing a thread's branch back, with a pull request. See [Repositories](#repositories) | `hosts`, `list {host?, search?}`, `open {host?, id}`, `giveUp {host?, id}`, `state {threadId}`, `push {threadId}`, `draft {threadId}`, `propose {threadId, title, body?, draft?}` |
| `outputs` | what threads hand over, kept apart from what they did on the way: files, folders as zips, JSON values, and where something is that is no file, every version of each; and what each is asked for | `list {threadId}`, `expect {threadId, expects}`, `deliver {…}` (runs call it); the files `file?threadId&id[&version]` and `page?threadId&id[&version][&path]` |
| `uploads` | files people give a thread, up to 1 GB each, in a folder of its own outside the project | `list {threadId}`; the upload `put?threadId&name` |
| `commands` | commands threads leave running beside their turns: a dev server, a watcher. See [Commands that go on](#commands-that-go-on) | `list {threadId?}`, `start {threadId, command, description?}`, `read {threadId, id, waitMs?}`, `tail {threadId, id}`, `stop {threadId, id?, by?}`, `told {threadId, ids}` |
| `calls` | stops one call of a turn, such as a command that hangs, while the turn goes on | `stop {threadId, callUid}`, `stopped {threadId, callUid}` (runs wait on it) |

`files.search` answers `{ matches: [{ path, kind: "file" | "folder" }], truncated? }`, paths relative to `root` and the best match first: the name before the folders it is in, the start before the middle, letters merely in order last. It finds what git tracks or would track; where git has nothing to say, a walk that leaves out `node_modules`, `.git` and build output. An empty query answers the files changed last, then the folders at the top. `limit` is 20 unless given, at most 100; `truncated` says more matched, or that the folder holds more than was looked at.

`outputs.list` answers `{ outputs, expects }`, newest first. An output has an `id`, a `name`, a `kind` (`file`, `json` or `place`), its `mediaType`, `bytes` and `version`, and a JSON value of up to 64 KB as `value`. Each version is a copy, so a later edit in the project doesn't change what was handed over. The same name handed over again is the next version.

A folder with an HTML page at its top (`index.html`, or the only one there) has that page's name as `page`. `outputs.page` answers with one of its files, by `path`, and with the page itself without one. These pages run scripts: a client that shows them serves them from an origin that isn't its own.

Something that is no file but is somewhere, such as a site that is live, is a `place`, with `where`:

```jsonc
{
  "places": [ // 1 to 12, the one that matters most first; each has a "url" or a "folder"
    { "what": "site", "url": "https://lamps.example/", "label": "production" },
    { "what": "repository", "url": "https://git.example/acme/lamps", "branch": "main", "commit": "0123abc" },
    { "what": "folder", "folder": "/work/lamps", "uncommitted": 2, "unpushed": 1 }
  ],
  "facts": { "deploy": "npm run deploy", "settings it needs": "MAIL_FROM" },
  "carryOn": "The form is in contact.html."
}
```

`what` is `site`, `repository`, `pull-request`, `release`, `package`, `document`, `folder` or `other`. All of it holds at most 8 KB. An address is `http` or `https`, without a name or password in it, and never one that leads to the reader's own computer (`localhost`). The daemon asks at none of them whether anything is there: that is for the app to see to before it hands them over.

`expects` is what a thread is asked for. Each is held to as it is handed over:

```jsonc
[
  { "name": "model", "kind": "file", "match": ["*.glb"], "description": "the lamp, in metres" },
  { "name": "views", "kind": "file", "match": ["*.png"], "atLeast": 3, "required": false },
  { "name": "size", "kind": "json", "schema": { "type": "object", "properties": { "height": { "type": "number" } }, "required": ["height"] } },
  { "name": "shop", "kind": "place", "what": "site" }
]
```

`match` is one or more patterns for a file's name, and `schema` a JSON Schema. `deliver` answers `{ refused: { expected, problem } }` for a value that doesn't fit, and keeps nothing of it. In a list each expectation also says whether it is `met`. The events `outputs.delivered` `{ threadId, output }` and `outputs.expected` `{ threadId, expects }` tell clients of changes. What an app does about a result that is missing is its own affair.

#### Commands that go on

A run is a process of its own and ends with its turn, so it can't keep a dev server. `commands.start` has the daemon run one, in the thread's workspace and on the computer that is on. It answers a `CommandInfo`:

```ts
{ threadId, id: "bg1", command, description?, startedAt,
  ports: number[],          // what it listens on, on the daemon's own computer
  elsewhere?: true,         // it runs on a computer of the thread's own
  ended?: { at, code, signal?, by?, leftRunning?, problem? },
  unread }                  // it printed something the agent hasn't read, or ended without the agent knowing
```

`read` is for the agent: it answers what is new since it last read, and with `waitMs` waits for the command to end. `tail` is for people who watch: it answers the end of the output and leaves what the agent has read as it is. `stop` ends the command with everything it started, or all of the thread's without an `id`; `by` says who did, `person` unless told. The event `commands.changed` carries the `CommandInfo` whenever one starts, listens on another port or ends.

`commandsPlugin({ computer, env, most, elsewhereIdleMs })`: a thread has six running at most. On a computer of the thread's own, one stops after 30 minutes without a turn, since it would keep that computer awake. All of them stop with the daemon, and one that was killed stops what it left behind when it next starts. How each stands and the last of what it printed are kept, for the ten that ended last.

#### Accounts of MCP servers

A server on the web may want whoever uses it to sign in. `mcp.signIn` does what the [MCP specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization) says of that (OAuth 2.1 with PKCE) and answers `{ id, url }`: the service's page, for the client to open. While someone is on it, the daemon listens at `http://localhost:4157/callback` on this computer alone, where the service sends them back to. With `returnTo`, the address of the client's own page, the browser goes on to that page, whether it worked or not; without it, the last page says how it went. `signInState` answers `{ state: "waiting" }`, `{ state: "done", account }` or `{ state: "failed", problem }`, and with `waitMs` waits for that to change. In a browser on another computer the last page can't open; its address, given to `finishSignIn`, does the same.

An account is `{ id, url, name, signedInAt }`, and an address can have several. To use one, send the server with its id as `account` and a `key` of its own:

```jsonc
{ "key": "linear@3f9c", "name": "linear", "http": { "url": "https://mcp.linear.app/mcp", "headers": {} }, "account": "3f9c…" }
```

- Tokens are in `accounts/` in the plugin's folder, in files only their owner can read. No method answers with one, and they are sent to the address the person signed in at and to no other.
- A token that ran out is renewed, once, however many calls wait for it. When that isn't possible any more, `tools` and `check` answer with `signIn: true`, and `signIn` with `account` signs the same account in again.
- Some services only let in apps they know. `signIn` then answers `{ needsClient: true, redirectUrl, problem }`: the person makes an app there that sends people back to `redirectUrl`, and `client: { clientId, clientSecret? }` signs in with it. The plugin keeps that with the account and nowhere else.
- `signOut` deletes the tokens, and tells the service so where it takes that.

`mcpPlugin` takes `clientName`, which is what a service shows as asking, `signInPort` and `signInOpenMs`, how long somebody has (15 minutes).

A plugin's options are set when the daemon starts. `browserPlugin` also takes a function that returns them, read each time a browser opens, for settings a person can change while the daemon runs.

## Workspaces on other computers

A thread can work on another computer than the daemon's: a container, a machine in the cloud. Its agent still runs here, with its model, its keys and its transcript. Only its hands are there: its files and its commands.

```ts
import { thisComputer, type Computer } from "mitt-daemon/computer";

interface Computer {
  files: { readFile, writeFile, stat, lstat, readdir, realpath, access, mkdir, rm, rename };   // as in node:fs/promises
  start(command, args, { cwd?, env?, input? }): Promise<Process>;   // stdin, stdout, stderr, exited, stop()
  tmp: string; home: string; platform: string; release: string;
}
```

What works with a workspace takes a `Computer` and needn't know which one it is. `thisComputer` is the one it runs on, and `localComputer(env)` the same with another environment. Another computer is at the end of a line:

- **`copyFile(from, to)`** copies a file from one computer to another, whole or not at all, and **`bringFolder(folder, from, to)`** sees to it that a folder is on another computer too, at the same path: it brings what isn't there and what has changed since.
- **`handsCommand()`** is the command that serves a computer's files and programs over its stdin and stdout. It is one argument for `node`, 22 or later, and holds all it needs, so nothing has to be installed there. **`computerOf(process)`** makes the `Computer` out of it, however it was started: `docker exec -i`, `ssh`, a cloud's own API.
- What comes over a line is taken as anyone's word. It is checked, and all it can break is the line. The hands ask for nothing and are told no secret.
- When a line ends, what was started over it is stopped, down to the last child. **`computerOnDemand(connect)`** opens the next one when something is asked, and never asks twice for what was under way.

A computer that should have no network can still have a way to the web, over another line:

```ts
import { gatewayCommand, gatewayEnv, openGateway } from "mitt-daemon/gateway";

const inside = await start(["docker", "exec", "--interactive", id, ...gatewayCommand(3128)]);
const gateway = await openGateway(inside, { hosts: async () => ["registry.npmjs.org", "*.debian.org"] });   // read for every connection
```

- **`gatewayCommand(port)`** opens a proxy on that computer's own loopback, and **`gatewayEnv(port)`** is the environment that programs find it by.
- Nothing is decided there. For every connection the daemon looks at the list, looks the host up, and connects to exactly the addresses it checked. They have to be public, unless the list has the host in full. `"*"` stands for every host. The ports are 80, 443 and those from 1024 up.
- A program that can't have a connection hears why from the proxy: 403 and the reason for a host it may not reach, 502 for one that isn't there.
- The rules for hosts and addresses are in `mitt-daemon/hosts`, for whatever else goes to places that somebody else may have chosen.

A plugin that provisions such workspaces starts the hands with **`hands(root)`**, and wakes the computer first if it sleeps. Its threads have `workspace.elsewhere: true`. The rest follows from that: other plugins see it on the workspace (`elsewhere`), and leave the thread alone when they only know this computer's files, as `checkpoints` and `lsp` do, or get its computer with `context.computerOf(root)`, which shares one line and closes it after a few seconds without work; and a run gets a line of its own with `client.computer(root)`. That one goes through the daemon, `GET /daemon/hands?root=…` with an HTTP upgrade to `hands`, so a run never learns how the computer is reached or with whose key.

### Machines

`machinesPlugin` gives each thread a machine of its own to work in, and keeps to a limit of how many are awake:

```ts
import { dockerMachines, machinesPlugin } from "mitt-daemon/plugins/machines";

machinesPlugin({
  providers: [dockerMachines({ home, settings: async () => ({ memoryGb: 4 }) })],
  limits: async (provider) => ({ atOnce: 2, idleMs: 10 * 60_000, keepMs: 7 * 86_400_000 }),   // read each time
});
```

- **A machine is only a copy.** What counts of a thread's code is here, in the project's own repository, under `refs/mitt/machines/<threadId>/`: the commit it started from, its last commit, and what it hasn't committed. It comes home after every turn and before the machine sleeps. So a machine can be removed at any time, by the daemon or by someone else, and the next one goes on from there.
- **When.** Provisioning only gives the thread its place. The machine is made when someone first works in it, sleeps after `idleMs` without work, and is removed after `keepMs` more. When `atOnce` are awake, the one that has been idle the longest makes room; when all of them work, the next thread waits. What didn't come home is never removed: `unsaved` says why, and only `remove` with `force` does it anyway.
- **The branch.** The thread's commits are put on a branch of the project, `mitt/<title>-<id>`, which appears with the first one. A branch that the person has checked out or added commits to is left alone, and `behind` says so. `revision` is what `git merge` takes to get every commit all the same: the branch, or the last commit while the branch isn't there yet. Ignored files, untracked ones over 5 MB and repositories inside the repository stay in the machine.
- **What comes home isn't trusted.** Git checks it, no hook of either side runs, and the only refs it can reach are the thread's own. No sign-in goes into a machine: `origin` is set without the password an address may hold.
- **Clients** see `none`, `waiting`, `starting` (with a `step`), `awake` or `asleep` in `list`, `state` and the event `machines.changed`, and a thread's own state has it as `machine`, with its `branch`, `revision`, `commits`, `files`, `added` and `removed`. During a turn the event carries the turn's `runId`, so it is among the run's own. `changes` and `diff` give what the thread changed since it started, committed or not. None of that wakes a machine.

A provider is where machines come from. It makes, wakes, puts to sleep, removes and lists them, and starts a command in one (`MachineProvider`); the plugin does the rest. `dockerMachines` makes containers with the `docker` program on this computer. They get a share of its processors and memory, few of root's rights, none of its folders and not Docker's own socket. They have no network, because Docker's leads to everything that listens on this computer. What they have is a gateway as above, to the hosts in the setting `network`: `"*"` when it isn't given. They are marked as this daemon's, and it touches no others. Unless `image` names another, they are made from an image that is built here once: Node, git, ripgrep, Python and curl on Debian.

## Repositories

`repositoriesPlugin` connects projects to a host that keeps git repositories:

```ts
import { githubRepositories, repositoriesPlugin } from "mitt-daemon/plugins/repositories";

repositoriesPlugin({
  hosts: [githubRepositories()],
  folder: async () => join(homedir(), "Mitt"),   // where copies go, each as owner/name; read each time
});
```

- **Choosing one.** `list` gives the repositories the person works on, those last sent to first, or the ones a `search` fits: part of a name, a whole one such as `acme/shop`, or an address. One that is on this computer already has its `root`, whether the daemon copied it or the person opened it as a project. `open` gives the folder of one, and copies it here first when it has to, with all of its history. `repositories.copying` tells how far that is. The copying goes on when whoever asked for it has gone, and the next one who asks gets the same; `giveUp` stops it and leaves nothing.
- **Starting from what is new.** Before a thread is made in a copy, the daemon gets what is new at the host and moves the copy's branch forward, unless work in that folder is in the way. The thread's `detail.note` says what it starts from, also when the host couldn't be reached. The person's own folders are never fetched into or moved.
- **Handing a branch back.** Nothing is sent by itself, and runs are offered no way to. `push` sends the commits of a thread with a branch of its own, in a worktree or on a machine, to a branch of that name. When the thread has rewritten its commits the branch follows, but commits that someone else put there are never lost: then it is refused. `draft` is what a pull request could say, from what the commits say, and `propose` sends what is new and opens it. `state` has the branch, how many of its commits aren't at the host yet, and the pull request; `repositories.changed` tells of changes, such as that it was merged.
- **Signing in** is left to the host's own program, so no token passes through the daemon. `githubRepositories` asks GitHub through `gh`, as whoever is signed in there, and has git sign in through it too, for GitHub alone.

A host says what it lists, how git signs in there, and opens its pull requests (`RepositoryHost`); the plugin does the rest with git, the same for each.

## Driving a thread

A person watches a thread's events. A program, a script or another agent that gives it work needs less: to start it, to hear when it is done or needs something, and to get what it made. Each of those is one request, from this machine or another:

| Route | |
| --- | --- |
| `POST /daemon/start` | `{ root?, create?, knownOnly?, title?, workspace?, settings?, expects?, message?, context?, tell? }` → `{ instance, thread, run? }`. Makes a thread in the project and sends it its message. Without `root` it works in a new folder, called after its title. What is asked for is checked before anything is made |
| `POST /daemon/threads/:id/messages` | `{ message, settings?, expects?, context?, tell? }` → `{ run }`, or `{ joined: true }` when a turn is under way: its agent reads the message at its next step |
| `GET /daemon/threads/:id/state?wait=45&known=…` | how the thread stands. With `wait`, the answer comes once it stops working or needs someone, or after that many seconds, at most 60 |
| `POST /daemon/threads/:id/answer` | `{ approvalId, decision: "approve" \| "deny", message?, context?, tell? }` → `{ status, already? }` |
| `POST /daemon/threads/:id/take-back` | `{ event }`, for a message that joined a turn, or `{ run }`, for one in line → `{ taken: true, message }`, or `{ taken: false }` when a turn has read it |
| `POST /daemon/threads/:id/reads` | `{ event }` → `{ reads }`. An agent asks it in Foundry's `prepareEvent`, and suppresses the message when it is false: it was taken back |
| `POST /daemon/threads/:id/stop` | `{ stopped }`, false when there was nothing to stop |

```ts
interface ThreadState {
  instanceId; threadId; title?; root;
  state: "new" | "working" | "waiting" | "done" | "failed" | "stopped";
  run?: { id, startedAt, finishedAt? };
  reply?: string;            // the agent's last words, once it stopped: what it did, or what it asks
  error?: string;
  notices?: string[];        // what else there is to know of the turn, in the app's words
  doing?: { tool, input, since };                                             // while it works
  approvals: { id, runId, callUid?, tool, input, since, reason?, reserved? }[];   // what waits for an answer
  untrusted?: { key, kind, title, detail, source, reserved?, wanted? }[];     // what isn't allowed in the project: the thread works without it
  machine?;                  // from the machines plugin: what it works on, and its branch
  outputs?; expects?;        // from the outputs plugin
  commands?;                 // from the commands plugin: what it has running
}
```

- **The folder.** `root` is a path on the daemon's machine and may begin with `~/`, the home there. `create` makes it when it isn't there. With `knownOnly` it must be a project already or, with `create`, a folder this request makes, with no hidden name in its path. Anything else is a 403. That is for a client that takes the folder from someone who may not choose freely, since who has work done in a folder can have it read and changed.
- **What is said.** A `message` is text, or a list of parts (text, images, video, documents) as Foundry's own API takes them, up to 32 MB. `settings` are merged into the thread's [settings](#settings), and `context` goes to the run that reads the message.
- **Files first.** Without a `message` the thread is made and waits, so files can be handed in before it hears what to do with them.
- **Waiting.** `known` lists approvals (their ids, with commas) that are no reason to answer, for whoever waits on a person to settle them. When the time is up, ask again; how a thread stands is worked out from what is on disk, so a daemon that restarted meanwhile gives the same answer.
- **Answers.** Whoever comes first decides. When someone else has settled an approval by then, the answer says how, with `already: true`, and nothing changes. A `message` with the answer reaches the thread's agent together with what became of the call: why it may not, say, and what to do instead. An approval marked `reserved` is only the person's to allow: approving it here is a 403, denying it isn't. That holds on this route. The token itself opens Foundry's API too, where the person's own clients answer.
- **What isn't allowed yet** is answered in the same way, with its `key` as the `approvalId`. One marked `reserved` is only the person's to allow. One marked `wanted` the thread had a use for since its last message. Denying one changes nothing: the thread goes on without it, and the person may still allow it.
- **Stopping** ends the thread's turns and takes back what it hadn't read by then: messages that joined, and answers given just before. Foundry would otherwise start a turn for them, at once or when the daemon next starts. It answers when that is done. A message sent afterwards starts a turn as ever.
- What is asked of one thread is done one after another, so of two messages at once the second joins the turn the first one starts.

With `DaemonClient` these are `start`, `say`, `state`, `answer` and `stopThread`.

### Telling another thread

An agent that gives a thread work needn't wait for it. `start` and `messages` take `tell`, the id of another thread: a project's or a standing agent's. The daemon then tells that thread's agent each time the one it watches asks for an answer or would use something that isn't allowed, and once when it is done, has failed or was stopped. After that it says no more, until the next message that comes with `tell`.

The news is a Foundry event from the source `daemon:thread` (`THREAD_NEWS`), with `{ instanceId, threadId, title?, state, approvals }` as its metadata (`ThreadNews`); `approvals` has the ids of what waits for an answer, the keys of what it would use among them. It starts a turn of the agent when it is idle, and joins the one under way when it isn't. Things may have moved on by the time it is read, so an app that puts it to its model asks for the thread's `state` first, in the definition's `prepareEvent`. Who is to be told is kept in `<home>/telling/`, so a daemon that starts again goes on with it.

## Files

`GET` (or `HEAD`) `/daemon/files/<plugin>.<name>?<query>` streams a file, and `Range` gets a part of it. `?download=1` has a browser save it. `PUT` to the same kind of address sends one, as the body, with no limit but the plugin's:

```sh
curl -T lamp.step -H "authorization: Bearer $TOKEN" "$DAEMON/daemon/files/uploads.put?threadId=$THREAD&name=lamp.step"
curl -OJ -H "authorization: Bearer $TOKEN" "$DAEMON/daemon/files/outputs.file?threadId=$THREAD&id=$OUTPUT&download=1"
```

A client may show these from the address of its own page, and an agent may have written anything in them. So each answer tells the browser to take a file for what it is said to be and to run nothing in it. `DaemonClient` has `file` and `upload`.

## Migrations

Formats change. Two tools keep old data readable and move it forward, both in `src/migrations/`:

**Data the daemon owns: migrations with a ledger.** The daemon, its app and each plugin list `migrations`. Each one is a named change, run once, in order, as the daemon starts: after it takes the home's lock, before anything reads the data. `<home>/migrations.json` records each one as it finishes.

```ts
const migrations: Migration[] = [
  {
    id: "runs-by-thread",                    // names it in the ledger forever
    note: "Runs are kept in a file per thread",
    async run({ dir, write, backup, log }) { /* read the old files, write the new ones */ },
  },
  {
    id: "thread-mode-setting",
    note: "A thread's mode moves into its settings",
    stage: "records",                        // with Foundry's runtime, before it starts
    async run({ runtime }) { /* listAgentInstances, listConversations, updateConversation */ },
  },
];
```

- **`files`** migrations (the default) run before Foundry opens its data. Their `dir` is the owner's folder: `<home>` for the daemon, `<home>/data` for the app, `<home>/plugins/<name>` for a plugin. **`records`** migrations run with Foundry's runtime, before it starts any run. They change what is kept on projects and threads through the runtime's API, not by editing Foundry's file.
- `write(path, text)` replaces a file through a temporary file. It backs up what was there into `<home>/backups/<time>-<owner>-<id>/` and keeps the old file's mode. `backup(path)` saves a file or folder before you change it some other way.
- A migration that throws stops the daemon from starting and isn't recorded. It runs again at the next start, so make it safe to run twice. One that can't finish yet returns `{ retry: "why" }`: it isn't recorded, and the owner's later migrations wait for it.
- **Newer data is refused.** If the ledger lists a migration this version doesn't know, a newer version has been here. The daemon won't start, rather than misread what it changed (`NewerDataError`).
- **Never rename, reorder or edit a migration that has shipped.** A migration knows the format it reads, frozen inside it, and writes exactly the format of its time. A later change is another migration.

**Files people write or carry: versioned documents.** A config file can be edited by hand, committed to a repository or copied between machines, so it says which version it is, and a reader understands every version since the first:

```ts
const Config = Versioned.of({ name: "config", first: { version: 1, note: "first format", schema: ConfigV1 } })
  .then(2, { note: "`verify` became an object", schema: ConfigV2, up: (v1) => ({ ...v1, verify: { checks: v1.verify } }) });

const { value, from, migrated } = Config.read(JSON.parse(text), file);   // always the latest format
await writeFile(file, JSON.stringify(Config.stamp(value)));             // { "version": 2, ... }
```

A file without the field is the first version, or `unversioned` if you say so. A schema is a zod schema or any `{ parse }`. Each step's result is checked by the next version's schema, so a wrong step is caught where it happens. A file newer than the reader throws `NewerVersionError`. A version a reader has retired (a data migration upgraded every such file) throws `RetiredVersionError`. A version's schema never changes once it has shipped: a change is a new version.

Caches need neither: give them a version and rebuild them when it doesn't match.

## Settings

A project and a thread each keep settings that clients set and the app reads: a flat JSON object, at most 16 KB. A `PATCH` merges keys in, and `null` removes one; an app's method changes part of a value with `call.configure`. The daemon doesn't read them. It only keeps them apart from what it owns: a thread's workspace and a project's trust and summary. Mitt keeps a session's mode, model and kit on its thread, and on the project the commands and MCP tools someone always allows and what they switched off there. A run reads them while it works, so a change applies to work in progress.

## The API

Every route but `/health` needs `Authorization: Bearer <token>`. Errors are `{ "error": "…" }` with 400 for a request the client can fix, 403 for what is only the person's to do, 404 for something that doesn't exist, 500 otherwise.

| Route | |
| --- | --- |
| `GET /health` | `{ ok, app }` |
| `GET /daemon/info` | `{ app, pid, startedAt, plugins }` |
| `GET /daemon/standing`, `/daemon/standing/:id` | the app's [standing agents](#standing-agents), or one |
| `GET /daemon/instances`, `POST {root, create?, knownOnly?}` | projects; opening a folder makes its instance once |
| `POST /daemon/folders {about}` | a project in a folder made for it, for work that is given none: called after `about`, in the folder `newFolders` says, and marked `made` |
| `GET /daemon/instances/:id`, `PATCH {settings}` | one project, with `agent.context.summary`; merging settings into `agent.context.settings` |
| `GET /daemon/instances/:id/trust`, `POST {keys}` | what waits for the person, and allowing it (only offered keys) |
| `GET /daemon/instances/:id/threads`, `POST {title?, workspace?}` | threads, newest first; a new one, in a provisioned workspace if asked |
| `GET /daemon/instances/:id/threads/:threadId`, `PATCH {settings}` | one thread; merging settings into its `settings` |
| `GET /daemon/threads?limit=n` | every project's threads, newest first, each with its instance and whether a run of it is under way |
| `DELETE /daemon/threads/:id`, `DELETE /daemon/instances/:id` | a thread or a project, for good, see [Deleting](#deleting) |
| `GET /daemon/storage` | what is on the disk for each project and thread, see [Deleting](#deleting) |
| `GET /daemon/threads/:id/runs` | the thread's runs, oldest first, from before the daemon's last restart too (`RunRecord`) |
| `POST /daemon/start`, and `messages`, `state`, `answer` and `stop` of a thread | see [Driving a thread](#driving-a-thread) |
| `GET /daemon/terminals/:token`, and `stream`, `acts` and `files` below it | what an agent opened for the person, see [Terminals](#terminals) |
| `GET /daemon/folders?path=` | the folders in a folder on the daemon's machine (home by default), marking likely projects: for a client's "open a folder" |
| `POST /daemon/turns/:runId/start` | the run's turn starts (the agent calls this) |
| `POST /daemon/turns/:runId/files {files}` | files changed; returns the plugins' notes |
| `POST /daemon/turns/:runId/end {status}` | the turn ended; returns what the plugins said |
| `POST /daemon/call/:plugin.:method {params}` | a plugin method: `{ result }` |
| `GET`, `HEAD`, `PUT /daemon/files/:plugin.:name` | a file a plugin serves or takes, see [Files](#files) |
| `POST /daemon/app/:method {params}` | one of the app's own methods: `{ result }` |
| `GET /daemon/app/line/<path>` | upgrades to whatever the app has listening for `/<path>` on this computer: see `line` under [The app](#the-app) |
| `GET /daemon/hands?root=` | upgrades to `hands`: a line to a [workspace on another computer](#workspaces-on-other-computers) |
| `POST /daemon/stop` | stops the daemon |
| `/api/*`, `/v1/*` | Foundry's whole HTTP API and event stream |

Turn routes accept only live runs of the app's agents. When a turn ends, the daemon emits `daemon.turn.ended` with what the plugins returned.

## Tests

```sh
pnpm --filter mitt-daemon test
```

The daemon's own tests start it on a fixture Foundry app with a recording plugin: the lock, the token, projects, trust, threads in provisioned workspaces, turns, and a restart that keeps each thread's runs and events. `driving.test.ts` drives threads as another program would: two messages at once, an answer someone else gave first, stopping, and how a thread stands after a restart. `standing.test.ts` covers agents without a project, and threads that are told of others, also across a restart. `history.test.ts` covers the event log and run history: restarts, a line cut short by a crash, and their limits. `computer.test.ts` holds this computer and one at the end of a line to the same behaviour, and the line to machines that lie, break off or never answer; `hands.test.ts` goes the whole way through a daemon. `lines.test.ts` has a client's connection handed on to what an app has listening. `gateway.test.ts` sends large and broken connections through both ends of a gateway, and asks it for what it must refuse. The tests of machines use folders in place of them, which only hands can reach; `DOCKER_TESTS=1` runs `docker.test.ts` against the Docker on this computer. `mcp-accounts.test.ts` signs people in to a service on this computer. Those of repositories use folders in place of a host, and a stand-in for `gh`. Each plugin has its own tests against real git repositories, a real browser when one is installed, and fake language and MCP servers.
