import type { AgentEvent } from "glove-core";
import { settingsOf, type ThreadWorkspace } from "mitt-daemon";
import { patienceOf } from "../../src/again.js";
import { needsEyes } from "../../src/models/abilities.js";
import { demoOf } from "../../src/models/demo.js";
import { eyesFor, type Eyes } from "../../src/models/media/sight.js";
import type { SessionChoice } from "../../src/models/choice.js";
import { sessionChoiceOf, sessionModel } from "../../src/models/session.js";
import { browserOn, readUserConfig, type RunConfig } from "../../src/project/config.js";
import { HookRunner, loadHooks } from "../../src/project/hooks.js";
import type { KitChoice } from "../../src/project/kits/find.js";
import { loadProject } from "../../src/project/load.js";
import { mcpRulePlaces } from "../../src/project/mcp-permissions.js";
import { Places } from "../../src/project/places.js";
import { hookSources, serverSecrets, type Catalogue } from "../../src/project/plugins.js";
import { makeRedactor, secretValues, type Redactor } from "../../src/project/redact.js";
import { trustedKeys } from "../../src/project/trust.js";
import { Workspace } from "../../src/project/workspace.js";
import { keepImage } from "../../src/state/images.js";
import { scratchDir, uploadsDir } from "../../src/state/paths.js";
import { Baseline } from "./baseline.js";
import { Background } from "./background.js";
import { TurnChanges } from "./changes.js";
import { personMode } from "../../src/events.js";
import { HOOK_FAILED_EVENT, KIT_SETTING, MCP_PERMISSIONS_SETTING, MODE_SETTING, modeOf } from "../../src/protocol.js";
import { WaitingCalls } from "./gate.js";
import { connectHost, type Host } from "./host.js";
import { LiveSettings } from "./live.js";
import type { Mode } from "./prompt.js";
import { RunResults } from "./results.js";
import { Sandbox } from "./sandbox.js";
import { StoppableCalls } from "./stoppable.js";
import { sessionStudio } from "./studio.js";
import type { Studio } from "../../src/tools/abilities.js";
import type { AnyTool } from "../../src/tools/result.js";
import { mcpTools, type McpTools } from "./tools/mcp.js";
import { ImageViewer } from "./tools/vision.js";
import { browserTools, type BrowserTools } from "./tools/browser.js";

type Emit = (event: { type: string; data: unknown }) => void;

export interface RunContext {
  readonly ws: Workspace;
  /** The project's own folder on the person's computer: a session in a worktree or a sandbox works on a copy of it. */
  readonly project: string;
  /** The branch the session works on, when it has a machine of its own. */
  readonly branch?: string;
  /** Where the agent may look: the project, its scratch folder, the files it was handed and its skills. */
  readonly places: Places;
  readonly config: RunConfig;
  /** What the session is set up for. */
  readonly kit: KitChoice;
  /** The mode the run's message asked for: what the prompt and plan mode's tools follow. */
  readonly mode: Mode;
  /** The session's mode, and what is always allowed or refused in the project, as the person sets them while the run works. */
  readonly live: LiveSettings;
  /** Calls waiting on the person, looked at again when those settings change. */
  readonly waiting: WaitingCalls;
  /** Masks the secrets this run knows of in everything its tools return. */
  readonly redact: Redactor;
  /** Images view_image loaded, waiting for the next model call. */
  readonly viewer: ImageViewer;
  /** The session's scratch folder, outside the project. */
  readonly scratch: string;
  /** The files the person handed the session, outside the project too. */
  readonly uploads: string;
  /** Sees to it that they are where the agent works, before it is told of them. */
  bringUploads(signal?: AbortSignal): Promise<void>;
  /** The skills, commands, agents and MCP servers of the kit and of the person's and the project's plugins, without what is switched off. */
  readonly catalogue: Catalogue;
  /** What the person has allowed in this project: its MCP servers, hooks and widening settings. */
  readonly trusted: ReadonlySet<string>;
  /** The daemon this run reports its turn to. */
  readonly host: Host;
  /** What the turn has changed so far. */
  readonly changes: TurnChanges;
  /** How the checks stood before the turn changed anything. */
  readonly baseline: Baseline;
  /** The person's hooks, and the project's if they allowed them. */
  readonly hooks: HookRunner;
  /** Puts an event on the run's stream, for the person's client. */
  readonly emit: Emit;
  /** The tools of the MCP servers this run may use, connected the first time they're asked for. */
  mcp(): Promise<McpTools>;
  /** Those of one server that weren't among them: the person added it, or signed in to it, while the run works. */
  arrived(server: string): Promise<AnyTool[]>;
  /** What the session has running beside its turns; undefined without a daemon that runs it. */
  background(): Promise<Background | undefined>;
  /** The calls of this turn that the person can stop one by one. */
  readonly stoppable: StoppableCalls;
  /** The browser tools, on the session's browser in the daemon; undefined without a daemon that runs browsers, or where the kit has no use for one. */
  browser(): Promise<BrowserTools | undefined>;
  /** The model that looks at pictures for the session's; undefined when that one sees, or the person set none. */
  eyes(): Promise<Eyes | undefined>;
  /** Where the tools for what the main model can't do get files and leave them. */
  studio(): Promise<Studio>;
  /** What the session hands over; undefined without a daemon that keeps it. */
  results(): Promise<RunResults | undefined>;
  /** Lets go of what the run opened. */
  close(): Promise<void>;
}

interface Assembly {
  readonly runId: string;
  readonly agentId: string;
  readonly conversationId: string;
  readonly agentInstance: { readonly context: Readonly<Record<string, unknown>> };
  /** The thread: the daemon keeps the workspace it was given on its context (a worktree, or a machine of its own). */
  readonly conversation: { readonly context: Readonly<Record<string, unknown>> };
  readonly request: { readonly context?: Readonly<Record<string, unknown>> };
  /** The events that started the run: a message the person sent as the last run ended. */
  readonly events?: ReadonlyArray<AgentEvent>;
  /** Resolvers get the run's controls; a custom `run` gets `emit` itself. */
  readonly controls?: { readonly emit: Emit };
  readonly emit?: Emit;
}

const runs = new Map<string, Promise<RunContext>>();

/**
 * The project, its config and the mode, resolved once per run and shared by
 * every resolver in it. The config is read fresh each run, so an edit to
 * mitt.json applies to the next message.
 */
export function runContext(ctx: Assembly): Promise<RunContext> {
  let found = runs.get(ctx.runId);
  if (!found) {
    found = (async () => {
      const daemon = await connectHost(ctx.runId);
      // Before a machine is woken for the turn, so that clients see that as a part of it.
      await daemon.turnStarted();
      const given = ctx.conversation.context.workspace as Partial<ThreadWorkspace> | undefined;
      const root = given?.root || projectRoot(ctx);
      const sandbox = given?.elsewhere ? new Sandbox(root, await daemon.computer(root), ctx.conversationId) : undefined;
      const ws = sandbox?.ws ?? (await Workspace.open(root));
      // How the project is worked on is read on this computer, also when the work is done on another.
      const home = sandbox ? projectRoot(ctx) : ws.root;
      const trusted = trustedKeys(ctx.agentInstance.context);
      const settings = settingsOf(ctx.agentInstance.context);
      const session = settingsOf(ctx.conversation.context);
      const load = () => loadProject(home, { trusted, settings, session, project: projectRoot(ctx) });
      const { layers, config, kit, ...loaded } = await load();
      const catalogue = sandbox ? await sandbox.take(loaded.catalogue) : loaded.catalogue;
      // The daemon's language servers and browser are on this computer too, and would see this one's files and servers.
      const without = new Set([...kit.kit.off, ...(sandbox ? (["lsp", "browser"] as const) : [])]);
      // A run that an answer to an approval starts names none: it goes on in the session's.
      const mode: Mode = modeOf(ctx.request.context?.mode) ?? personMode(ctx.events) ?? modeOf(session[MODE_SETTING]) ?? "build";
      const secrets = [...(await secretValues(config, home)), ...catalogue.mcp.flatMap(serverSecrets)];
      let masked = makeRedactor(secrets);
      const redact: Redactor = (text) => masked(text);
      // A session stays on the kit it began with, whatever the project's becomes.
      if (typeof session[KIT_SETTING] !== "string" && !kit.problem) await daemon.keep(ctx.agentId, ctx.conversationId, { [KIT_SETTING]: kit.kit.id });
      // Language servers are what has something to say of a changed file.
      const host = without.has("lsp") ? { ...daemon, filesChanged: async () => [] } : daemon;
      const emit = emitOf(ctx);
      // They are programs for this computer, and would find neither the files nor the project they are about.
      const hooks = new HookRunner(sandbox ? { hooks: [], problems: [] } : await loadHooks(ws.root, hookSources(catalogue)), {
        root: ws.root,
        sessionId: ctx.conversationId,
        allowed: trusted,
        redact,
        // A hook that fails is the person's to see; the model never reads it.
        onFailure: (failure) => emit({ type: HOOK_FAILED_EVENT, data: failure }),
      });
      const live = new LiveSettings({ mode, config, mcp: mcpRulePlaces(layers, settings[MCP_PERMISSIONS_SETTING]) }, () => host.settings(ctx.agentId, ctx.conversationId));
      const scratch = scratchDir(ctx.conversationId, ws.computer.tmp);
      await ws.files.mkdir(scratch, { recursive: true });
      const uploads = uploadsDir(ctx.conversationId);
      const waiting = new WaitingCalls(live, host);
      let mcp: Promise<McpTools> | undefined;
      const tools = () => (mcp ??= mcpTools({ servers: catalogue.mcp, trusted, live, mode, redact, host, emit }));
      let browser: Promise<BrowserTools | undefined> | undefined;
      let results: Promise<RunResults | undefined> | undefined;
      let eyes: Promise<Eyes | undefined> | undefined;
      let studio: Promise<Studio> | undefined;
      const places = new Places(ws, [scratch, uploads, ...(config.skillFolders ?? [])]);
      const lookers = () => (eyes ??= eyesIfNeeded(config, sessionChoiceOf(session), ctx));
      const handing = () => (results ??= host.results(ctx.conversationId).then((thread) => thread && new RunResults(sandbox?.results(thread) ?? thread)));
      const viewer = new ImageViewer((bytes, mediaType) => keepImage(ctx.conversationId, bytes, mediaType));
      let background: Promise<Background | undefined> | undefined;
      return {
        ws, project: projectRoot(ctx), config, kit, mode, live, waiting, redact, catalogue, trusted, host, hooks, emit, scratch, uploads,
        ...(sandbox && typeof given?.detail?.branch === "string" ? { branch: given.detail.branch } : {}),
        bringUploads: async (signal) => sandbox?.bringUploads(signal),
        places,
        viewer,
        background: () => (background ??= host.commands(ctx.conversationId).then((commands) => commands && new Background(commands))),
        stoppable: new StoppableCalls((callUid, signal) => host.callStopped(ctx.conversationId, callUid, signal)),
        changes: new TurnChanges(),
        baseline: Baseline.forWorkspace(ws),
        mcp: tools,
        async arrived(name) {
          const had = new Set((await tools()).tools.map((tool) => tool.name));
          const { catalogue: now } = await load();
          const servers = (sandbox ? sandbox.reaches(now.mcp) : now.mcp).filter((server) => server.name === name);
          // The key it was given is one more to keep out of what its tools say.
          secrets.push(...servers.flatMap(serverSecrets));
          masked = makeRedactor(secrets);
          return (await mcpTools({ servers, trusted, live, mode, redact, host, emit })).tools.filter((tool) => !had.has(tool.name));
        },
        browser: async () => {
          if (!browserOn(config) || without.has("browser")) return undefined;
          return (browser ??= host.browsers(ctx.agentId, ctx.conversationId).then((browsers) =>
            browsers ? browserTools({ browsers, allow: config.web?.allow ?? [], viewer, redact }) : undefined,
          ));
        },
        eyes: lookers,
        studio: () => (studio ??= Promise.all([lookers(), handing()]).then(([own, delivered]) => sessionStudio({
          places, config, scratch, eyes: own, delivers: delivered !== undefined, current: readUserConfig, keep: (bytes, type) => viewer.keep(bytes, type),
        }))),
        results: handing,
        close: async () => {
          waiting.stop();
          await (await background)?.close();
          if (mcp) await (await mcp).close();
          // The daemon keeps the browser for the next turn; this only disconnects.
          if (browser) await (await browser)?.close().catch(() => undefined);
          await sandbox?.close();
        },
      };
    })();
    runs.set(ctx.runId, found);
  }
  return found;
}

/** Eyes for a session whose model has none. A scripted one needs none. */
async function eyesIfNeeded(config: RunConfig, choice: SessionChoice, ctx: Assembly): Promise<Eyes | undefined> {
  if (!config.abilities?.vision || demoOf(ctx.request.context)) return undefined;
  const session = await sessionModel(config, choice).catch(() => undefined);
  return session && needsEyes(config, session.info) ? eyesFor(config, ctx.conversationId, patienceOf(ctx.runId, emitOf(ctx))) : undefined;
}

function emitOf(ctx: Assembly): Emit {
  const emit = ctx.controls?.emit ?? ctx.emit;
  if (!emit) throw new Error("This run context has no way to emit events.");
  return emit;
}

/** The project this is an instance for: what the person set up for it is filed under its root. */
function projectRoot({ agentInstance }: Assembly): string {
  const { root } = agentInstance.context;
  if (typeof root !== "string" || !root) throw new Error("This Mitt instance has no project root in its context.");
  return root;
}
