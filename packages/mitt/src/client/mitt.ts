import { titleOf, type DaemonClient, type Opening, type ThreadSummary } from "mitt-daemon/client";
import type { Expectation } from "mitt-daemon/plugins/outputs";
import { FROM_SETTING, isArchived, KIT_SETTING, MODE_SETTING, type Mode, type Workplace } from "../protocol.js";
import { asSettings, type SessionChoice } from "../models/choice.js";
import { kitNamed } from "../setup/kit-named.js";
import type { KitList } from "../setup/types.js";
import { modeFor, type Driver } from "./driver.js";
import { handIn, readyFiles, withFiles, type FileToHandIn } from "./hand-in.js";
import type { Link } from "./link.js";
import { Project } from "./project.js";
import { rootHere } from "./roots.js";
import { Session } from "./session.js";

/** Work for a new session. */
export interface Work {
  /** The folder it is done in: on this computer any path, on another an absolute one, or one from the home there (`~/work/lamp`). Without one, a new folder is made for it. */
  readonly project?: string;
  /** Makes that folder when it isn't there. */
  readonly create?: boolean;
  readonly message: string;
  /** Files that go with the message. */
  readonly files?: ReadonlyArray<FileToHandIn>;
  /** What it is to hand over: files by a pattern for their names, or JSON by a schema. Its agent is held to it. */
  readonly expects?: ReadonlyArray<Expectation>;
  /** `build` (the default) changes files, and what it can't check waits for the person; `plan` only reads; `auto` has a reviewer answer first. */
  readonly mode?: Mode;
  /** What it is set up for, by the kit's id. Default: what the project says. */
  readonly kit?: string;
  /** The model it runs on, and how much that thinks. Default: what the project says, else the person's for new sessions. */
  readonly choice?: SessionChoice | undefined;
  /** Default: how the message begins. */
  readonly title?: string;
  /** Where it is done. Default: in the project's own folder. In a worktree or a sandbox it is apart from that, and from other sessions. */
  readonly workspace?: Workplace;
  readonly signal?: AbortSignal;
}

/** A project's folder, as the daemon is asked for it. */
export interface RootRequest extends Opening {
  readonly root: string;
}

/** Which folder a path that somebody names means, and on what terms it is asked for. */
export type ChooseRoot = (daemon: DaemonClient, path: string, create?: boolean) => Promise<RootRequest>;

/** A program the person runs has their rights, so it may name any folder. */
const anyRoot = ({ here }: Link): ChooseRoot => async (daemon, path, create) => ({ root: here ? await rootHere(daemon, path) : path, create });

/** Mitt on one computer, for a program or another agent to give work to. */
export class Mitt {
  constructor(
    private readonly link: Link,
    private readonly driver: Driver,
    private readonly chooseRoot: ChooseRoot = anyRoot(link),
  ) {}

  /** The projects it knows. */
  async projects(): Promise<Project[]> {
    return Project.all(await this.link.connect());
  }

  /** The project a folder is in, made when it doesn't know it yet; `create` makes the folder too. */
  async project(path: string, { create }: Pick<Work, "create"> = {}): Promise<Project> {
    const daemon = await this.link.connect();
    const { root, ...opening } = await this.chooseRoot(daemon, path, create);
    return Project.at(daemon, root, opening);
  }

  /** What it can be set up for. */
  async kits(signal?: AbortSignal): Promise<KitList> {
    return (await this.link.connect()).callApp<KitList>("kits.list", {}, signal);
  }

  /** Its latest sessions, in every project, and whether each is at work. Those the person put away are left out. */
  async sessions(limit = 50): Promise<ThreadSummary[]> {
    return (await (await this.link.connect()).recentThreads(limit)).filter((session) => !isArchived(session));
  }

  /** A session by its id, whoever started it. */
  session(id: string): Session {
    return new Session(this.link, this.driver, id);
  }

  /** Starts a session with its work. What can be looked at is, before anything is made. */
  async start({ project, create, message, files, expects, mode = "build", kit, choice, title, workspace, signal }: Work): Promise<Session> {
    const { driver, link } = this;
    const from = { name: driver.name, ...(driver.thread ? { thread: driver.thread } : {}) };
    const settings = { [MODE_SETTING]: modeFor(driver, mode), [FROM_SETTING]: from, ...(kit === undefined ? {} : { [KIT_SETTING]: kit }), ...asSettings(choice) };
    const ready = await readyFiles(files);
    if (kit !== undefined) kitNamed(await this.kits(signal), kit);
    const daemon = await link.connect();
    const request = { ...(project === undefined ? {} : await this.chooseRoot(daemon, project, create)), title: title ?? titleOf(message), workspace, settings, expects };
    const context = { ...driver.context, mode };
    const { thread: tell } = driver;
    if (ready.length === 0) return this.session((await daemon.start({ ...request, message, context, tell })).thread.id);

    // Files are a session's own, so it is made first, and hears what to do with them once they are there.
    const { thread } = await daemon.start(request);
    try {
      await daemon.say(thread.id, { message: withFiles(message, await handIn(daemon, thread.id, ready, signal)), context, tell });
    } catch (error) {
      throw new Error(`Session ${thread.id} was made, but it has no message yet: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
    return this.session(thread.id);
  }
}
