import { InTurn } from "../../in-turn.js";
import { sameName } from "../../names.js";
import type { HostedRepository, RepositoryHost } from "./host.js";

/** How long what a host listed is good for: whoever looks for a repository asks many times in a row. */
const FRESH_MS = 2 * 60_000;
/** Most pages that are looked through for a search. Someone with more finds the rest by their whole name. */
const MOST_PAGES = 20;
const PAGES_AT_ONCE = 8;
const MOST_FOUND = 50;

/** What a host has listed so far. */
interface Listed {
  readonly since: number;
  /** By id: one that is sent to meanwhile is on two pages. */
  readonly repositories: Map<string, HostedRepository>;
  pages: number;
  isAll: boolean;
}

/** What hosts have for whoever is signed in, as they look for one of them. */
export class Catalogue {
  private readonly listed = new Map<string, Listed>();
  private readonly asking = new InTurn();

  /** Those a text fits, best first; without one, those that were last sent to. */
  async search(host: RepositoryHost, text: string, signal: AbortSignal): Promise<HostedRepository[]> {
    const address = host.idOf(text);
    if (address) return one(host, address, signal);
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return (await this.known(host, 1, signal)).slice(0, MOST_FOUND);
    const known = await this.known(host, MOST_PAGES, signal);
    const found = known.filter(({ id, description = "" }) => words.every((word) => `${id}\n${description}`.toLowerCase().includes(word)));
    const ranked = found.map((repository) => ({ repository, rank: rankOf(repository, words[0]!) })).sort((a, b) => a.rank - b.rank);
    // A whole name may be of one that isn't theirs, which is on no list.
    const name = /^[\w-]+\/[\w.-]+$/.exec(text.trim())?.[0];
    const other = name && !known.some(({ id }) => sameName(id, name)) ? await one(host, name, signal) : [];
    return [...other, ...ranked.map(({ repository }) => repository)].slice(0, MOST_FOUND);
  }

  /** At least the first `pages` of what a host lists. */
  private known(host: RepositoryHost, pages: number, signal: AbortSignal): Promise<ReadonlyArray<HostedRepository>> {
    return this.asking.run(host.name, async () => {
      let listed = this.listed.get(host.name);
      if (!listed || Date.now() - listed.since > FRESH_MS) listed = { since: Date.now(), repositories: new Map(), pages: 0, isAll: false };
      while (!listed.isAll && listed.pages < pages) {
        signal.throwIfAborted();
        // The first alone: most people have no more than that.
        const last: number = listed.pages === 0 ? 1 : Math.min(listed.pages + PAGES_AT_ONCE, pages);
        const numbers = Array.from({ length: last - listed.pages }, (_, index) => listed!.pages + 1 + index);
        const answers = await Promise.all(numbers.map((number) => host.page(number, signal)));
        for (const repository of answers.flatMap(({ repositories }) => repositories)) listed.repositories.set(repository.id, repository);
        listed.pages = last;
        listed.isAll = answers.some(({ isLast }) => isLast);
        this.listed.set(host.name, listed);
      }
      return [...listed.repositories.values()];
    });
  }
}

async function one(host: RepositoryHost, id: string, signal: AbortSignal): Promise<HostedRepository[]> {
  const found = await host.find(id, signal);
  return found ? [found] : [];
}

/** How well a repository's name fits: what it is called counts before whose it is, and that before what it is about. */
function rankOf({ id }: HostedRepository, word: string): number {
  const [owner = "", name = ""] = id.toLowerCase().split("/");
  if (name === word) return 0;
  if (name.startsWith(word)) return 1;
  if (name.includes(word)) return 2;
  return owner.includes(word) ? 3 : 4;
}
