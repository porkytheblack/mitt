/*
 * What a site that keeps git repositories is to the daemon: GitHub, or one
 * like it. An adapter asks it things, and knows how git signs in there. What
 * is done with git here is the same for all of them.
 */

/** A repository as its host describes it. */
export interface HostedRepository {
  /** What it is called there: "acme/shop". */
  readonly id: string;
  /** Where git gets it, and sends to. */
  readonly address: string;
  /** Its page. */
  readonly url: string;
  readonly description?: string;
  readonly isPrivate: boolean;
  /** Nothing can be sent to it: it is kept as it is, or whoever is signed in may only read it. */
  readonly isReadOnly: boolean;
  /** The branch that work starts from and goes back to. */
  readonly defaultBranch: string;
  /** When something was last sent to it. */
  readonly pushedAt?: string;
  /** How much there is to get, about. */
  readonly bytes?: number;
}

export type PullRequestState = "draft" | "open" | "merged" | "closed";

export interface PullRequest {
  readonly number: number;
  /** Its page. */
  readonly url: string;
  readonly title: string;
  readonly state: PullRequestState;
}

/** What a pull request asks for: that `branch` is taken into `base`. */
export interface Proposal {
  readonly branch: string;
  readonly base: string;
  readonly title: string;
  readonly body: string;
  /** It isn't ready to be taken in yet. */
  readonly draft: boolean;
}

/** Who is signed in to a host on this computer, or why nobody is. */
export type SignIn =
  | { readonly account: string; readonly whyNot?: undefined }
  | {
      readonly account?: undefined;
      readonly whyNot: string;
      /** What the person can run to change that. */
      readonly command?: string;
    };

/** Some of the repositories that whoever is signed in works on. */
export interface Page {
  readonly repositories: ReadonlyArray<HostedRepository>;
  /** There are none after these. */
  readonly isLast: boolean;
}

export interface RepositoryHost {
  /** What the daemon calls it: "github". */
  readonly name: string;
  /** What people call it: "GitHub". */
  readonly title: string;
  signIn(signal: AbortSignal): Promise<SignIn>;
  /** What a git address, or that of a page, names of this host's repositories. Asks nobody. */
  idOf(address: string): string | undefined;
  /** The repositories that whoever is signed in works on, last sent to first. The first page is 1. Several are asked for at once. */
  page(number: number, signal: AbortSignal): Promise<Page>;
  /** One by its id; undefined when there is none that whoever is signed in may see. */
  find(id: string, signal: AbortSignal): Promise<HostedRepository | undefined>;
  hasBranch(id: string, branch: string, signal: AbortSignal): Promise<boolean>;
  /** The last pull request there was for a branch. */
  pullRequest(id: string, branch: string, signal: AbortSignal): Promise<PullRequest | undefined>;
  propose(id: string, proposal: Proposal, signal: AbortSignal): Promise<PullRequest>;
  /** The page of a branch. */
  branchUrl(id: string, branch: string): string;
  /** What git is told before its command, so that it is signed in there too. */
  gitSettings(): Promise<ReadonlyArray<string>>;
}
