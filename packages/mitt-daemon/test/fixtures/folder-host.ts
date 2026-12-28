import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { HostedRepository, Page, Proposal, PullRequest, RepositoryHost, SignIn } from "../../src/plugins/repositories/index.js";
import { commit, folder, run } from "./git.js";

const SITE = "https://hosted.test/";

/** A host whose repositories are in a folder of this computer, which only git with its settings finds. */
export class FolderHost implements RepositoryHost {
  readonly name = "folders";
  readonly title = "Folders";
  /** What it was asked, in order. */
  readonly asked: string[] = [];
  /** Where git is led when it asks for something there. */
  private leads!: string;
  readonly pulls = new Map<string, PullRequest>();
  readonly proposals: Proposal[] = [];
  perPage = 50;

  private constructor(
    private readonly t: TestContext,
    readonly folder: string,
  ) {
    this.comeBack();
  }

  static async open(t: TestContext): Promise<FolderHost> {
    return new FolderHost(t, await folder(t, "host"));
  }

  /** Makes a repository there with a README that says hello, and a folder to change it from. */
  async repository(id: string): Promise<{ readonly there: string; readonly outside: string }> {
    const there = join(this.folder, `${id}.git`);
    await mkdir(there, { recursive: true });
    run(there, "init", "--quiet", "--bare", "--initial-branch=main");
    const outside = await folder(this.t, "outside");
    run(outside, "init", "--quiet", "--initial-branch=main");
    run(outside, "remote", "add", "origin", there);
    await writeFile(join(outside, "README.md"), "hello\n");
    commit(outside, "start");
    run(outside, "push", "--quiet", "--set-upstream", "origin", "main");
    return { there, outside };
  }

  address = (id: string): string => `${SITE}${id}.git`;

  /** From now on git finds nothing there. */
  goAway(): void {
    this.leads = "/nowhere/";
  }

  /** From now on git waits for an answer that never comes. */
  hang(): void {
    this.leads = "ext::sh -c sleep% 60 ";
  }

  /** A `file:` address has git send everything as over a network, where a path would have it link the files. */
  comeBack(): void {
    this.leads = `file://${this.folder}/`;
  }

  gitSettings = async () => ["-c", "protocol.ext.allow=always", "-c", `url.${this.leads}.insteadOf=${SITE}`];
  idOf = (address: string) => (address.startsWith(SITE) ? address.slice(SITE.length).replace(/\.git$/, "") : undefined);
  branchUrl = (id: string, branch: string) => `${SITE}${id}/tree/${branch}`;
  signIn = async (): Promise<SignIn> => ({ account: "someone" });

  async page(number: number): Promise<Page> {
    this.asked.push(`page ${number}`);
    const repositories = (await this.ids()).slice((number - 1) * this.perPage, number * this.perPage).map((id) => this.described(id));
    return { repositories, isLast: repositories.length < this.perPage };
  }

  async find(id: string): Promise<HostedRepository | undefined> {
    this.asked.push(`find ${id}`);
    const found = (await this.ids()).find((other) => other.toLowerCase() === id.toLowerCase());
    return found === undefined ? undefined : this.described(found);
  }

  async hasBranch(id: string, branch: string): Promise<boolean> {
    return run(join(this.folder, `${id}.git`), "branch", "--list", branch) !== "";
  }

  async pullRequest(_id: string, branch: string): Promise<PullRequest | undefined> {
    this.asked.push(`pull request ${branch}`);
    return this.pulls.get(branch);
  }

  async propose(id: string, proposal: Proposal): Promise<PullRequest> {
    this.proposals.push(proposal);
    const number = this.proposals.length;
    const pull: PullRequest = { number, url: `${SITE}${id}/pull/${number}`, title: proposal.title, state: proposal.draft ? "draft" : "open" };
    this.pulls.set(proposal.branch, pull);
    return pull;
  }

  private async ids(): Promise<string[]> {
    const owners = await readdir(this.folder);
    const ids = await Promise.all(owners.map(async (owner) => (await readdir(join(this.folder, owner))).map((name) => `${owner}/${name.replace(/\.git$/, "")}`)));
    return ids.flat().sort();
  }

  private described(id: string): HostedRepository {
    return { id, address: this.address(id), url: `${SITE}${id}`, isPrivate: false, isReadOnly: false, defaultBranch: "main" };
  }
}
