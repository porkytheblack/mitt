import { homedir } from "node:os";
import { join } from "node:path";
import { outputOf, thisComputer, type Output } from "../../computer/index.js";
import { shellQuote } from "../../text.js";
import { findExecutable, findProgram } from "../../which.js";
import type { HostedRepository, PullRequest, RepositoryHost, SignIn } from "./host.js";

export interface GitHubOptions {
  /** GitHub's own command line, `gh`. Default: the one that is installed. */
  readonly program?: string;
}

/** Where `gh` is when it isn't on the PATH. */
const PLACES = ["/opt/homebrew/bin/gh", "/usr/local/bin/gh", join(homedir(), ".local/bin/gh")];

/** Nothing it starts may wait for a person, and it says nothing but what it was asked. */
const ALONE = { GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", GH_SPINNER_DISABLED: "1", NO_COLOR: "1" };

const HOST = "github.com";
const ANSWER_MS = 30_000;
/** Small pages asked for at once are here much sooner than large ones after another: GitHub takes its time for each repository. */
const PER_PAGE = 50;

/** Its exit code when nobody is signed in. */
const NOBODY = 4;
const SIGN_IN = "gh auth login";

/** `git@github.com:acme/shop.git`, `https://github.com/acme/shop`, or a page below that. */
const ADDRESS = /^(?:(?:https?|ssh|git):\/\/(?:[^/@]+@)?(?:www\.|ssh\.)?github\.com(?::\d+)?\/|(?:[\w.-]+@)?github\.com:)([\w-]+\/[\w.-]+?)(?:\.git)?\/?(?:[/?#].*)?$/i;

/** GitHub didn't do what it was asked, or `gh` couldn't ask it. */
class GitHubError extends Error {
  constructor(
    readonly why: string,
    /** Of its answer, when there was one. */
    readonly status?: number,
    /** What the person can run so that it goes better. */
    readonly command?: string,
  ) {
    super(command ? `${why} To change that, run: ${command}` : why);
  }
}

/**
 * GitHub, asked through its own command line. The person signs in with that,
 * so no token passes through here.
 */
export function githubRepositories({ program }: GitHubOptions = {}): RepositoryHost {
  const installed = () => (program ? findExecutable(program) : findProgram("gh", PLACES));

  const gh = async (args: ReadonlyArray<string>, { input, signal }: { readonly input?: string; readonly signal: AbortSignal }): Promise<Output> => {
    const path = await installed();
    if (!path) throw new GitHubError("GitHub is reached with its command line, gh, which isn't installed.", undefined, "brew install gh");
    const late = AbortSignal.timeout(ANSWER_MS);
    try {
      return await outputOf(await thisComputer.start(path, args, { input: true, env: ALONE }), { input, signal: AbortSignal.any([signal, late]) });
    } catch (error) {
      if (late.aborted && !signal.aborted) throw new GitHubError("GitHub doesn't answer.");
      throw error;
    }
  };

  /** What GitHub's API answers: to a question, or with a `body` to something it is to do. */
  const api = async (path: string, signal: AbortSignal, body?: unknown): Promise<unknown> => {
    const sent = body === undefined ? {} : { input: JSON.stringify(body) };
    const { exitCode, stdout, stderr } = await gh(["api", "--hostname", HOST, path, ...(sent.input ? ["--method", "POST", "--input", "-"] : [])], { ...sent, signal });
    if (exitCode !== 0) throw problemIn(exitCode, stdout, stderr);
    return JSON.parse(stdout);
  };

  /** The same, where what isn't there, or isn't for whoever is signed in, is no problem. */
  const maybe = (path: string, signal: AbortSignal): Promise<unknown> =>
    api(path, signal).catch((error) => {
      if (error instanceof GitHubError && error.status === 404) return undefined;
      throw error;
    });

  const reader = async (signal: AbortSignal): Promise<(given: unknown) => HostedRepository[]> => {
    const { stdout } = await gh(["config", "get", "git_protocol", "--host", HOST], { signal });
    return (given) => repositoryIn(given, stdout.trim() === "ssh" ? "ssh_url" : "clone_url");
  };

  return {
    name: "github",
    title: "GitHub",
    branchUrl: (id, branch) => `https://${HOST}/${id}/tree/${branch.split("/").map(encodeURIComponent).join("/")}`,
    idOf: (address) => ADDRESS.exec(address.trim())?.[1],

    async signIn(signal): Promise<SignIn> {
      try {
        const account = textIn(await api("user", signal), "login");
        return account ? { account } : { whyNot: "GitHub doesn't say who is signed in." };
      } catch (error) {
        if (!(error instanceof GitHubError)) throw error;
        return { whyNot: error.why, ...(error.command ? { command: error.command } : {}) };
      }
    },

    async page(number, signal) {
      const [read, found] = await Promise.all([reader(signal), api(`user/repos?sort=pushed&per_page=${PER_PAGE}&page=${number}`, signal)]);
      const listed = Array.isArray(found) ? found : [];
      return { repositories: listed.flatMap(read), isLast: listed.length < PER_PAGE };
    },

    async find(id, signal) {
      const [read, found] = await Promise.all([reader(signal), maybe(`repos/${id}`, signal)]);
      return read(found)[0];
    },

    async hasBranch(id, branch, signal) {
      return (await maybe(`repos/${id}/branches/${encodeURIComponent(branch)}`, signal)) !== undefined;
    },

    async pullRequest(id, branch, signal) {
      const head = encodeURIComponent(`${id.split("/")[0]}:${branch}`);
      const found = await api(`repos/${id}/pulls?state=all&sort=created&direction=desc&per_page=1&head=${head}`, signal);
      return Array.isArray(found) ? pullRequestIn(found[0]) : undefined;
    },

    async propose(id, { branch, ...rest }, signal) {
      const made = pullRequestIn(await api(`repos/${id}/pulls`, signal, { ...rest, head: branch }));
      if (!made) throw new GitHubError("GitHub doesn't say which pull request it opened.");
      return made;
    },

    async gitSettings() {
      const path = await installed();
      const helper = `credential.https://${HOST}.helper`;
      // The empty one stands for those set elsewhere: they would be given gh's token to keep.
      return path ? ["-c", `${helper}=`, "-c", `${helper}=!${shellQuote(path)} auth git-credential`] : [];
    },
  };
}

/** Why `gh api` failed. What GitHub answered is in its output, and what `gh` itself has to say in its complaint. */
function problemIn(exitCode: number | null, stdout: string, stderr: string): GitHubError {
  const status = Number(/\(HTTP (\d{3})\)/.exec(stderr)?.[1]) || undefined;
  if (exitCode === NOBODY || status === 401) return new GitHubError("Nobody is signed in to GitHub on this computer.", status, SIGN_IN);
  if (/error connecting|could not resolve|no such host|dial tcp/i.test(stderr)) return new GitHubError("GitHub can't be reached.");
  const said = saidIn(stdout);
  const complaint = stderr.split("\n").find((line) => line.trim())?.replace(/^gh: /, "").replace(/ \(HTTP \d{3}\)$/, "");
  return new GitHubError(`GitHub says: ${said || complaint || `exit code ${exitCode}`}`, status);
}

/** `Validation Failed` says little: what exactly was wrong comes after it. */
function saidIn(answer: string): string {
  let said: unknown;
  try {
    said = JSON.parse(answer);
  } catch {
    return "";
  }
  const { errors } = objectOf(said);
  const details = Array.isArray(errors) ? errors.map((error) => (typeof error === "string" ? error : textIn(error, "message"))).filter((detail) => detail !== undefined) : [];
  return details.length ? details.join(" ") : (textIn(said, "message") ?? "");
}

const objectOf = (value: unknown): Readonly<Record<string, unknown>> => (typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {});

/** A field of an answer that is a text, and not an empty one. */
function textIn(value: unknown, field: string): string | undefined {
  const text = objectOf(value)[field];
  return typeof text === "string" && text ? text : undefined;
}

/** The repository an answer describes; none when it describes something else. */
function repositoryIn(given: unknown, address: "ssh_url" | "clone_url"): HostedRepository[] {
  const { permissions, archived, private: isPrivate, size } = objectOf(given);
  const [id, url, from, defaultBranch] = [textIn(given, "full_name"), textIn(given, "html_url"), textIn(given, address), textIn(given, "default_branch")];
  if (!id || !url || !from || !defaultBranch) return [];
  const [description, pushedAt] = [textIn(given, "description"), textIn(given, "pushed_at")];
  return [
    {
      id,
      address: from,
      url,
      ...(description ? { description } : {}),
      isPrivate: isPrivate === true,
      isReadOnly: archived === true || objectOf(permissions).push === false,
      defaultBranch,
      ...(pushedAt ? { pushedAt } : {}),
      ...(typeof size === "number" ? { bytes: size * 1024 } : {}),
    },
  ];
}

function pullRequestIn(given: unknown): PullRequest | undefined {
  const { number, state, draft, merged_at: mergedAt } = objectOf(given);
  const url = textIn(given, "html_url");
  if (typeof number !== "number" || !url) return undefined;
  return { number, url, title: textIn(given, "title") ?? "", state: mergedAt ? "merged" : state === "closed" ? "closed" : draft === true ? "draft" : "open" };
}
