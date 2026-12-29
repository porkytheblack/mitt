import { mkdir, realpath } from "node:fs/promises";
import { basename } from "node:path";
import { InvalidRequestError, NotFoundError } from "../../errors.js";
import type { Step } from "../../git/index.js";
import { paramsOf, threadIdOf } from "../../params.js";
import type { DaemonPlugin, PluginContext } from "../../plugin.js";
import { Branches } from "./branches.js";
import { Catalogue } from "./catalogue.js";
import { Checkouts, nameKey, type Named } from "./checkouts.js";
import type { HostedRepository, RepositoryHost, SignIn } from "./host.js";

export type { Draft, ThreadRepository } from "./branches.js";
export { githubRepositories, type GitHubOptions } from "./github.js";
export type { HostedRepository, Page, Proposal, PullRequest, PullRequestState, RepositoryHost, SignIn } from "./host.js";

export interface RepositoriesOptions {
  readonly hosts: ReadonlyArray<RepositoryHost>;
  /** Where copies of repositories go, each in a folder of its owner's name. Asked for each. */
  folder(): Promise<string>;
}

/** A host, and who is signed in to it here. */
export type HostState = SignIn & { readonly name: string; readonly title: string };

/** A repository someone may choose to work in. */
export interface RepositoryChoice extends HostedRepository {
  readonly host: string;
  /** Its folder, when it is on this computer. */
  readonly root?: string;
}

/** The folder of a repository that was chosen. */
export interface OpenedRepository {
  readonly root: string;
  readonly name: string;
  /** It wasn't here, and a copy was made. */
  readonly copied: boolean;
}

/** How far the copy of a repository is, as `repositories.copying` tells it. */
export type Copying = Step & Pick<RepositoryChoice, "host" | "id">;

/** How much further a copy is before that is told again. */
const TOLD_EVERY = 0.05;

/**
 * Repositories that a host such as GitHub has: choosing one to work in, and
 * handing a thread's branch back. All of it is done as the person who is
 * signed in there, and only when they ask: a run is offered none of it.
 * Methods, which take the first host unless `host` names another:
 *
 * - `hosts()`: who is signed in to each host, or why nobody is;
 * - `list({ host?, search? })`: the repositories they work on, last sent to first, each with its folder if it is here;
 * - `open({ host?, id })`: the folder of one, which is copied here first when it isn't: `{ root, name, copied }`. The copying goes on when whoever asked has gone;
 * - `giveUp({ host?, id })`: stops the copying of one;
 * - `state({ threadId })`: a thread's branch at its repository's host; null for one that has none to send;
 * - `push({ threadId })`: sends its commits there;
 * - `draft({ threadId })`: what a pull request for it could say: `{ base, title, body }`;
 * - `propose({ threadId, title, body?, draft? })`: sends what is new, and opens the pull request.
 *
 * Emits `repositories.copying` with how far a copy is, and
 * `repositories.changed` with what `state` says of a thread.
 */
export function repositoriesPlugin({ hosts, folder }: RepositoriesOptions): DaemonPlugin {
  let opened: { readonly context: PluginContext; readonly checkouts: Checkouts; readonly branches: Branches } | undefined;
  const started = () => {
    if (!opened) throw new Error("The repositories plugin hasn't started.");
    return opened;
  };
  const catalogue = new Catalogue();
  const hostOf = (name: unknown): RepositoryHost => {
    const host = name === undefined ? hosts[0] : hosts.find((candidate) => candidate.name === name);
    if (!host) throw new InvalidRequestError(`There is no host ${JSON.stringify(name)}.`);
    return host;
  };
  /** The repository that a call to a method names. */
  const namedIn = (method: string, params: unknown): Named => {
    const { host, id } = paramsOf(`repositories.${method}`, params);
    if (typeof id !== "string" || !/^[\w-]+(?:\/[\w.-]+)+$/.test(id)) throw new InvalidRequestError(`repositories.${method}: "id" must be the name of a repository, such as "acme/shop".`);
    return { host: hostOf(host), id };
  };

  return {
    name: "repositories",
    async start(given) {
      await mkdir(given.home, { recursive: true });
      const context = { ...given, home: await realpath(given.home) };
      const checkouts = await Checkouts.open(context, hosts, folder);
      opened = { context, checkouts, branches: new Branches(context, checkouts) };
    },
    async stop() {
      await opened?.checkouts.stop();
    },
    beforeThread: async ({ project }) => started().checkouts.freshen(project.projectRoot),
    async onTurnStart({ runId, workspace }) {
      if (workspace.root === workspace.projectRoot) await started().checkouts.turnStarted(runId, workspace.root);
    },
    async onTurnEnd({ runId }) {
      started().checkouts.turnEnded(runId);
    },
    keeps: async ({ threadId, root }) => (threadId ? [] : started().checkouts.keeps(root)),
    async release({ threadId, root }) {
      if (threadId) await started().branches.forget(threadId);
      else await started().checkouts.forget(root);
    },
    methods: {
      hosts: async (_params, { signal }) => Promise.all(hosts.map(async (host): Promise<HostState> => ({ name: host.name, title: host.title, ...(await host.signIn(signal)) }))),

      async list(params, { signal }) {
        const { host: name, search = "" } = paramsOf("repositories.list", params ?? {});
        if (typeof search !== "string") throw new InvalidRequestError('repositories.list: "search" must be a text.');
        const host = hostOf(name);
        const [found, here] = await Promise.all([catalogue.search(host, search, signal), started().checkouts.here()]);
        return found.map((repository): RepositoryChoice => {
          const root = here.get(nameKey({ host, id: repository.id }));
          return { ...repository, host: host.name, ...(root ? { root } : {}) };
        });
      },

      async open(params, { signal }): Promise<OpenedRepository> {
        const { host, id } = namedIn("open", params);
        const repository = await host.find(id, signal);
        if (!repository) throw new NotFoundError(`${host.title} has no ${id} that whoever is signed in there may see.`);
        const { context, checkouts } = started();
        let told: Step | undefined;
        const { root, copied } = await checkouts.bring(host, repository, (step) => {
          if (told?.step === step.step && step.done < 1 && step.done - told.done < TOLD_EVERY) return;
          told = step;
          context.emit({ type: "repositories.copying", data: { host: host.name, id: repository.id, ...step } satisfies Copying });
        });
        return { root, name: basename(root), copied };
      },

      giveUp: async (params) => started().checkouts.giveUp(namedIn("giveUp", params)),

      state: async (params) => started().branches.state(threadIdOf(paramsOf("repositories.state", params).threadId)),
      push: async (params, { signal }) => started().branches.push(threadIdOf(paramsOf("repositories.push", params).threadId), signal),
      draft: async (params, { signal }) => started().branches.draft(threadIdOf(paramsOf("repositories.draft", params).threadId), signal),
      async propose(params, { signal }) {
        const { threadId, title, body = "", draft = false } = paramsOf("repositories.propose", params);
        if (typeof title !== "string" || !title.trim()) throw new InvalidRequestError("A pull request needs a title.");
        if (typeof body !== "string" || typeof draft !== "boolean") throw new InvalidRequestError('repositories.propose: "body" must be a text, and "draft" true or false.');
        return started().branches.propose(threadIdOf(threadId), { title: title.trim(), body, draft }, signal);
      },
    },
  };
}
