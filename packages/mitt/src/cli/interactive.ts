import { titleOf } from "mitt-daemon/client";
import type { Diff, Project, Thread, TurnRecord } from "../client/project.js";
import { injectMessage, runTurn, unreadOf, type Mode } from "../client/turn.js";
import { demoContext } from "../models/demo.js";
import { Thinking } from "../project/config.js";
import { commandNamed, type CatalogueSummary } from "../project/plugins.js";
import { ARCHIVED_SETTING, isArchived, KIT_SETTING, MODEL_SETTING, THINKING_SETTING } from "../protocol.js";
import { kitNamed } from "../setup/kit-named.js";
import type { KitList, ServerState, ServerView } from "../setup/types.js";
import { mittVersion } from "../state/version.js";
import { formatTokens, modelLine, usageLine } from "./config.js";
import { askAtTerminal } from "./approvals.js";
import { printKits } from "./kits.js";
import { LineReader } from "./line-reader.js";
import { projectAt, type SessionOptions } from "./place.js";
import { requireModel, requireReviewer } from "./preflight.js";
import { placeOf, sessionLine } from "./sessions.js";
import { printOutcome, printingHandlers } from "./stream.js";
import { bold, cyan, dim, green, print, red, short, yellow } from "./terminal.js";
import { offerTrust, printTrust } from "./trust.js";

export const SESSION_HELP = `In a session
  /plan, /build, /auto         switch mode: plan reads only; build changes files and
                               asks before commands; auto has a reviewer answer those
                               asks and bring you only what it should
  /new [worktree | sandbox]    start a new session, in a git worktree or a sandbox of its own if asked
  /sessions                    list sessions;  /resume <id> to switch
  /archive                     put this session away: the lists leave it out from then on
  /diff [n]                    what the last turn (or the nth last) changed; in a sandbox, all it changed
  /undo [n]                    put back the files the last turn (or the nth last) changed
  /trust                       what this project runs or allows;  /trust allow
  /mcp                         MCP servers: whether they run, and why not
  /<command> [args]            run a command, or /<skill> to use a skill, anywhere in a message
  @<path>                      give the agent a file, or the list of what is in a folder
  /model [n | provider/model | default]
                               this session's model: the list, or pick one by number or name
  /thinking [auto|off|low|medium|high]
                               how much this session's model thinks
  /kit [id | default]          what this session is set up for: the list, or pick one
  /cost                        what this session has spent, by model
  /help, /exit
  Typing while Mitt works   your message joins the turn at its next step
  Ctrl-C                       stop the current turn; twice at the prompt to quit`;

const BUILTIN = new Set(["exit", "quit", "help", "mcp", "trust", "plan", "build", "auto", "new", "sessions", "archive", "resume", "diff", "undo", "model", "thinking", "kit", "cost"]);

const MODE_NOTE: Record<Mode, string> = {
  plan: "plan mode: reads and plans, changes nothing",
  build: "build mode: changes files and runs commands, asking first where it can't check",
  auto: "auto mode: a reviewer answers approvals and brings you only what it should",
};

const modeLabel = (mode: Mode) => (mode === "plan" ? cyan("plan") : mode === "auto" ? yellow("auto") : green("build"));

type Commands = CatalogueSummary["commands"];

function commandList(items: Commands): string {
  if (items.length === 0) return "";
  const one = (text: string) => (text.length > 70 ? `${text.slice(0, 69)}…` : text);
  const line = (item: Commands[number]) =>
    `  /${item.name}${item.argumentHint ? ` ${item.argumentHint}` : ""}  ${dim(one(item.kind === "skill" ? `skill: ${item.description}` : item.description))}`;
  return `\n${bold("Skills and commands")}\n${items.map(line).join("\n")}\n`;
}

const SERVER_STATE: Readonly<Record<ServerState, string>> = {
  off: dim("switched off"),
  waiting: yellow("waiting for you"),
  lacking: dim("not set up"),
  idle: dim("starts when a session needs it"),
  connected: green("running"),
  "sign-in": yellow("wants you to sign in"),
  failed: red("failed"),
};

/** The MCP servers of a project, for `/mcp`: what each runs, how it stands and how many tools it has. */
function printServers(servers: ReadonlyArray<ServerView>): void {
  const used = servers.filter((server) => !server.shadowed);
  if (used.length === 0) {
    print(dim('no MCP servers: add "mcpServers" to your config, or a .mcp.json to the project\n'));
    return;
  }
  for (const { name, state, problem, tools, url, command, args = [], accounts = [] } of used) {
    const count = tools ? dim(`  ${tools.length} tool${tools.length === 1 ? "" : "s"}`) : "";
    print(`  ${bold(name)}  ${SERVER_STATE[state]}${count}\n    ${dim(url ?? [command, ...args].join(" "))}\n${problem && state !== "sign-in" ? `    ${red(problem)}\n` : ""}`);
    if (accounts.length) print(`    signed in as ${accounts.map((account) => `${account.name}${account.state === "sign-in" ? yellow(" (has run out)") : ""}`).join(", ")}\n`);
  }
  if (used.some(({ state }) => state === "waiting")) print(dim("/trust allow to start the waiting ones\n"));
  if (used.some(({ state, accounts = [] }) => state === "sign-in" || accounts.some((account) => account.state === "sign-in"))) print(dim("sign in on the web page (mitt web): settings, MCP servers\n"));
}

function printDiff({ diff, truncated }: Diff): void {
  if (!diff) print(dim("nothing changed\n"));
  for (const line of diff.split("\n")) {
    print(`${line.startsWith("+") && !line.startsWith("+++") ? green(line) : line.startsWith("-") && !line.startsWith("---") ? red(line) : line.startsWith("@@") ? cyan(line) : line}\n`);
  }
  if (truncated) print(dim("(cut short; the web page shows each file whole)\n"));
}

/** `mitt`: a conversation with the agent in this project, at the terminal. */
export async function interactiveCommand(options: SessionOptions): Promise<number> {
  await new InteractiveSession(await projectAt(options), options).run();
  return 0;
}

class InteractiveSession {
  private session: Thread | undefined;
  private mode: Mode;
  private readonly input = new LineReader();
  private readonly alwaysAllowed = new Set<string>();
  private active: AbortController | undefined;
  /** Settings chosen before the session exists (its model, its kit), kept on it once it does. */
  private pending: Record<string, unknown> = {};
  /** The models /model last listed, by their number. */
  private listed: string[] = [];

  constructor(
    private readonly project: Project,
    private readonly options: SessionOptions,
  ) {
    this.mode = options.mode;
  }

  async run(): Promise<void> {
    const { project, options } = this;
    this.session = options.session ? await project.session(options.session) : options.latest ? (await project.sessions())[0] : undefined;
    if (options.session && !this.session) throw new Error(`No session ${options.session} in this project. See mitt sessions.`);
    this.watchInterrupts();

    if (options.kit !== undefined) await this.choose({ [KIT_SETTING]: kitNamed(await project.kits(), options.kit).id });
    const model = requireModel(project);
    print(`${bold("mitt")} ${dim(`v${await mittVersion()}`)}  ${project.root}\n${dim(`model ${model}${await this.kitNote()}`)}\n`);
    if (this.mode === "auto") print(dim(`${MODE_NOTE.auto} (review by ${requireReviewer(project)})\n`));
    if (this.session) print(dim(`resuming ${short(this.session.title ?? this.session.id)}${this.where(this.session)}\n`));
    print(dim("/help for commands\n"));
    await offerTrust(project, this.input, this.session?.workspace.kind ?? options.workspace);

    try {
      for (;;) {
        print("\n");
        const line = await this.input.read(`${modeLabel(this.mode)} ${bold("›")} `);
        if (line === null) break;
        const text = line.trim();
        if (!text) continue;
        if (text.startsWith("/")) {
          const handled = await this.command(text);
          if (handled === "exit") break;
          if (handled) continue;
        }
        await this.turn(text);
      }
    } finally {
      this.input.close();
    }
  }

  /** Ctrl-C stops the turn; twice in a row at the prompt quits. */
  private watchInterrupts(): void {
    let lastInterrupt = 0;
    const rl = this.input.rl;
    rl.on("SIGINT", () => {
      if (this.active) {
        this.active.abort();
        return;
      }
      if (Date.now() - lastInterrupt < 1_500) {
        rl.close();
        return;
      }
      lastInterrupt = Date.now();
      print(dim("\n(Ctrl-C again to quit)\n"));
      rl.prompt();
    });
  }

  private where(session: Thread): string {
    const place = placeOf(session);
    return place ? ` (${place})` : "";
  }

  private async turn(text: string): Promise<void> {
    const { project } = this;
    try {
      this.session ??= await project.newSession({ title: titleOf(text), workspace: this.options.workspace });
      if (isArchived(this.session)) this.pending = { ...this.pending, [ARCHIVED_SETTING]: null };
      if (Object.keys(this.pending).length) {
        this.session = await project.configureSession(this.session, this.pending);
        this.pending = {};
      }
      const place = placeOf(this.session);
      if (place) print(dim(`working in a ${place}\n`));
    } catch (error) {
      print(`${red("✗")} ${error instanceof Error ? error.message : String(error)}\n`);
      return;
    }
    const session = this.session;
    const mode = this.mode;
    this.active = new AbortController();
    const joined: string[] = [];
    // A line typed while the agent works joins its turn as the person's words.
    const stopDiverting = this.input.divert((line) => {
      joined.push(line);
      print(dim(`\n(sent to Mitt: it reads this at its next step)\n`));
      void injectMessage(project, session, line, mode).catch((error: unknown) =>
        print(red(`\ncouldn't send that: ${error instanceof Error ? error.message : String(error)}\n`)),
      );
    });
    try {
      const result = await runTurn(project, session, text, printingHandlers(askAtTerminal(this.input, project, this.alwaysAllowed)), {
        mode,
        signal: this.active.signal,
        context: demoContext(),
      });
      printOutcome(result);
      if (result.status === "cancelled") for (const line of await unreadOf(project, session, joined)) print(dim(`(stopped before it read this, so it won't: ${short(line)})\n`));
      this.session = (await project.session(session.id)) ?? session;
      const info = await project.sessionInfo(session).catch(() => undefined);
      if (info?.usage.lines.length) print(dim(`${usageLine(info.usage)} this session\n`));
    } catch (error) {
      print(`\n${red("✗")} ${error instanceof Error ? error.message : String(error)}\n`);
    } finally {
      stopDiverting();
      this.active = undefined;
    }
  }

  /** The kit's title, unless it is plain coding. */
  private async kitNote(): Promise<string> {
    const { current, kits } = await this.kits();
    const kit = kits.find(({ id }) => id === current);
    return kit && kit.id !== "coding" ? ` · ${kit.title}` : "";
  }

  /** The kits there are, with the session's own as the one in use, if it has one. */
  private async kits(): Promise<KitList> {
    const list = await this.project.kits();
    const own = this.session ? this.session.settings[KIT_SETTING] : this.pending[KIT_SETTING];
    return typeof own === "string" && list.kits.some(({ id }) => id === own) ? { ...list, current: own, set: "session", problem: undefined } : list;
  }

  /** What `/name` runs in the session: a kit of its own brings other commands than the project's. */
  private async commands(): Promise<Commands> {
    const { catalogue, kit } = (await this.project.refresh().catch(() => this.project)).summary;
    const own = this.session?.settings[KIT_SETTING];
    const info = this.session && own !== undefined && own !== kit?.id ? await this.project.sessionInfo(this.session).catch(() => undefined) : undefined;
    return info?.commands ?? catalogue?.commands ?? [];
  }

  /** Mitt's own commands. Returns false for a command or skill of the project's, a plugin's or the kit's, which the agent runs. */
  private async command(text: string): Promise<boolean | "exit"> {
    const [command = "", ...rest] = text.slice(1).split(/\s+/);
    const argument = rest.join(" ") || undefined;
    if (command === "exit" || command === "quit") return "exit";
    const commands = await this.commands();
    // Mitt's own commands win a clash with a plugin's. What a kit brings
    // that was chosen for a session still to come, the agent knows.
    if (!BUILTIN.has(command) && (KIT_SETTING in this.pending || commandNamed(commands, command))) return false;
    try {
      switch (command) {
        case "help":
          print(`${SESSION_HELP}\n${commandList(commands)}`);
          break;
        case "plan":
        case "build":
        case "auto": {
          const reviewer = command === "auto" ? ` (review by ${requireReviewer(await this.project.refresh())})` : "";
          this.mode = command;
          print(dim(`${MODE_NOTE[command]}${reviewer}\n`));
          break;
        }
        case "new":
          if (argument !== undefined && argument !== "worktree" && argument !== "sandbox") throw new Error('"worktree" or "sandbox", or nothing for the project\'s own folder');
          this.session = argument ? await this.project.newSession({ workspace: argument }) : undefined;
          print(dim(this.session ? `new session${this.where(this.session)}\n` : "new session\n"));
          break;
        case "sessions":
          for (const item of await this.project.sessions()) print(`${sessionLine(item, this.session?.id)}\n`);
          break;
        case "archive":
          if (!this.session) {
            print(dim("no session yet\n"));
            break;
          }
          await this.project.configureSession(this.session, { [ARCHIVED_SETTING]: true });
          this.session = undefined;
          print(dim("put away: mitt sessions -a still lists it, and a message brings it back\n"));
          break;
        case "resume": {
          const found = argument ? await this.project.session(argument) : undefined;
          if (!found) print(red(`no session ${argument ?? ""}\n`));
          else {
            this.session = found;
            print(dim(`resumed ${short(found.title ?? found.id)}${this.where(found)}\n`));
          }
          break;
        }
        case "trust":
          if (argument === "allow") await offerTrust(this.project, this.input);
          else await printTrust(this.project);
          break;
        case "mcp":
          printServers((await this.project.setup()).servers);
          break;
        case "diff":
          await this.diff(argument);
          break;
        case "undo":
          await this.undo(argument);
          break;
        case "model":
          await this.model(argument);
          break;
        case "thinking":
          await this.thinking(argument);
          break;
        case "kit":
          await this.kit(argument);
          break;
        case "cost":
          await this.cost();
          break;
        default:
          print(red(`unknown command /${command}; /help lists them\n`));
      }
    } catch (error) {
      print(red(`/${command}: ${error instanceof Error ? error.message : String(error)}\n`));
    }
    return true;
  }

  /** Saves settings on the session, or keeps them for the session the next message starts. */
  private async choose(settings: Record<string, unknown>): Promise<void> {
    if (this.session) this.session = await this.project.configureSession(this.session, settings);
    else this.pending = { ...this.pending, ...settings };
  }

  private async model(argument: string | undefined): Promise<void> {
    const current = this.session ? await this.project.sessionInfo(this.session) : undefined;
    if (!argument) {
      const lists = await this.project.models();
      this.listed = [];
      const now = (this.pending[MODEL_SETTING] as string | undefined) ?? current?.model ?? requireModel(this.project);
      for (const list of lists) {
        print(`\n${bold(list.name)}${list.problem ? red(` ${list.problem}`) : ""}\n`);
        for (const model of list.models) {
          this.listed.push(model.id);
          print(`${dim(String(this.listed.length).padStart(3))} ${modelLine(model, now)}\n`);
        }
      }
      print(dim(`\n/model <n> or /model <provider/model> to switch this session; /model default for your config's.\n`));
      return;
    }
    if (argument === "default") {
      await this.choose({ [MODEL_SETTING]: null });
      print(dim(`this session uses your config's model from the next message\n`));
      return;
    }
    const picked = /^\d+$/.test(argument) ? this.listed[Number(argument) - 1] : argument;
    if (!picked || !picked.includes("/")) throw new Error(/^\d+$/.test(argument) ? "no such number: /model lists them" : "name it as provider/model");
    await this.choose({ [MODEL_SETTING]: picked });
    print(dim(`this session uses ${picked} from the next message\n`));
  }

  private async thinking(argument: string | undefined): Promise<void> {
    const info = this.session ? await this.project.sessionInfo(this.session) : undefined;
    if (!argument) {
      print(`thinking: ${info?.thinking ?? (this.pending[THINKING_SETTING] as string | undefined) ?? "auto"}${info?.levels ? dim(` (this model takes ${info.levels.join(", ")})`) : ""}\n`);
      return;
    }
    const level = Thinking.safeParse(argument);
    if (!level.success) throw new Error(`one of ${Thinking.options.join(", ")}`);
    await this.choose({ [THINKING_SETTING]: level.data });
    const takes = info?.levels && !info.levels.includes(level.data) ? yellow(` (${info.model} doesn't take ${level.data}; it stays on auto)`) : "";
    print(dim(`thinking ${level.data} from the next message`) + takes + "\n");
  }

  private async kit(argument: string | undefined): Promise<void> {
    const list = await this.kits();
    if (!argument) {
      printKits(list);
      print(dim("/kit <id> to set this session up for it; /kit default for the project's\n"));
      return;
    }
    const kit = argument === "default" ? undefined : kitNamed(list, argument);
    await this.choose({ [KIT_SETTING]: kit?.id ?? null });
    print(dim(kit ? `this session is set up for ${kit.title} from the next message\n` : "this session follows the project's kit from the next message\n"));
  }

  private async cost(): Promise<void> {
    if (!this.session) {
      print(dim("nothing spent yet: no session\n"));
      return;
    }
    const info = await this.project.sessionInfo(this.session);
    if (!info.usage.lines.length) print(dim("nothing spent yet\n"));
    for (const line of info.usage.lines) {
      const cost = line.cost !== undefined ? ` · $${line.cost.toFixed(4)}${line.pricingSource === "openrouter" ? " at list price" : ""}` : " · no price known";
      const cached = line.cacheRead ? `, ${formatTokens(line.cacheRead)} cached` : "";
      print(`${line.model}  ${dim(`${line.requests} requests · ${formatTokens(line.input)} in${cached} · ${formatTokens(line.output)} out${cost}`)}\n`);
    }
    if (info.usage.lines.length > 1) print(`${bold("total")}  ${usageLine(info.usage)}\n`);
    if (info.contextTokens !== undefined && info.compactAt) {
      print(dim(`context ${formatTokens(info.contextTokens)} of ${formatTokens(info.compactAt)} before earlier work is summarised\n`));
    }
  }

  /** The session's nth last turn that changed files and wasn't undone (1 = the last). */
  private async pickTurn(argument: string | undefined): Promise<TurnRecord | undefined> {
    if (!this.session) {
      print(dim("no session yet\n"));
      return undefined;
    }
    const nth = argument ? Number(argument) : 1;
    if (!Number.isInteger(nth) || nth < 1) throw new Error(`"${argument}" isn't a turn number: 1 is the last turn, 2 the one before`);
    const turns = (await this.project.turns(this.session)).filter((turn) => !turn.undoneAt);
    const turn = turns[nth - 1];
    if (!turn) print(dim(turns.length ? `this session has ${turns.length} turn(s) with changes\n` : "no turn in this session has changed files\n"));
    return turn;
  }

  private async diff(argument: string | undefined): Promise<void> {
    const { session } = this;
    if (session?.workspace.kind === "sandbox") return printDiff(await this.project.sandboxDiff(session));
    const turn = await this.pickTurn(argument);
    if (turn && session) printDiff(await this.project.diff(session, turn.runId));
  }

  private async undo(argument: string | undefined): Promise<void> {
    if (this.session?.workspace.kind === "sandbox") throw new Error("a sandbox's work is on a branch of its own: ask Mitt to take something back, or leave the branch alone");
    const turn = await this.pickTurn(argument);
    if (!turn || !this.session) return;
    const files = turn.files.map((file) => `  ${file.change === "added" ? green("+") : file.change === "deleted" ? red("-") : yellow("~")} ${file.path}`);
    print(`${bold("This puts back what the turn changed:")}\n${files.join("\n")}\n`);
    const answer = (await this.input.ask(`Undo it? ${dim("[y/N]")} `))?.trim() ?? "";
    if (!/^y(es)?$/i.test(answer)) {
      print(dim("left as it is\n"));
      return;
    }
    let result = await this.project.undo(this.session, turn.runId);
    if (!result.undone && "conflicts" in result) {
      print(`${yellow("These files changed after that turn:")}\n${result.conflicts.map((path) => `  ${path}`).join("\n")}\n`);
      const again = (await this.input.ask(`Put them back anyway, losing those later changes? ${dim("[y/N]")} `))?.trim() ?? "";
      if (!/^y(es)?$/i.test(again)) return;
      result = await this.project.undo(this.session, turn.runId, true);
    }
    if (result.undone) print(green(`undone: ${result.files.length} file(s) put back. Tell Mitt, so it doesn't build on the old version.\n`));
    else print(red(`not undone: ${"reason" in result ? result.reason : "files changed since"}\n`));
  }
}
