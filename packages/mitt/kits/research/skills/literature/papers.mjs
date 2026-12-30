#!/usr/bin/env node
// Papers: finding them, following their citations, and making sure the ones in a .bib exist.
// Asks OpenAlex, Crossref, arXiv and PubMed, which need no key.
//
//   node papers.mjs search "sleep and memory consolidation" [--in openalex|crossref|arxiv|pubmed] [--from 2018] [--to 2024] [--sort cited|new] [--limit 10] [--reviews]
//   node papers.mjs get 10.1038/nature12373 arXiv:1706.03762 …
//   node papers.mjs refs 10.1038/nature12373       what it cites
//   node papers.mjs cited-by 10.1038/nature12373   what cites it
//   node papers.mjs bib 10.1038/nature12373 … [--to refs.bib]
//   node papers.mjs check refs.bib
//
// --json with any but bib gives everything there is, for a script to read.

import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { alike, keyOf, plain, readBib, words, writeBib } from "./bib.mjs";

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** What an address answers, tried again when the site is busy; undefined for what isn't there. */
async function ask(url, read = "json") {
  for (let turn = 0; ; turn += 1) {
    let response;
    try {
      response = await fetch(url, { headers: { "user-agent": "mitt-research-kit/1.0" }, signal: AbortSignal.timeout(30_000) });
    } catch (error) {
      if (turn < 2) {
        await pause(1_000 * (turn + 1));
        continue;
      }
      throw new Error(`${new URL(url).host} can't be reached: ${error.cause?.message ?? error.message}`);
    }
    if (response.ok) return response[read]();
    if (response.status === 404 || response.status === 400) return undefined;
    if (turn >= 3 || (response.status !== 429 && response.status < 500)) throw new Error(`${new URL(url).host} answered ${response.status}${response.status === 429 ? ": it wants fewer questions. Wait a minute, or search with another --in" : ""}`);
    await pause(Math.min(20, Number(response.headers.get("retry-after")) || 2 ** turn) * 1_000);
  }
}

/** All of them, a few at a time and in order: these sites are free, and stay so for those who ask gently. */
async function each(items, work, atOnce = 3) {
  const done = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(atOnce, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        done[index] = await work(items[index]);
      }
    }),
  );
  return done;
}

// ── What each site calls things ─────────────────────────────────────────────

const named = (whole) => {
  const parts = whole.trim().split(/\s+/);
  let from = parts.length - 1;
  while (from > 1 && /^(van|von|de|der|den|del|della|di|da|dos|la|le|ten|ter|al|bin|ibn)$/.test(parts[from - 1])) from -= 1;
  return { family: parts.slice(from).join(" "), given: parts.slice(0, from).join(" ") };
};
const bare = (doi) => doi?.replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").toLowerCase();
const arxivOf = (text) => /(?:arxiv[:./]|arxiv\.org\/(?:abs|pdf)\/)\s*((?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7}))(?:v\d+)?/i.exec(text ?? "")?.[1];

function unfolded(inverted) {
  if (!inverted) return undefined;
  const text = [];
  for (const [word, places] of Object.entries(inverted)) for (const place of places) text[place] = word;
  return text.join(" ").replace(/\s+/g, " ").trim();
}

const OPENALEX = "https://api.openalex.org/works";
const FIELDS = "id,doi,title,publication_year,type,cited_by_count,is_retracted,open_access,primary_location,authorships,biblio,abstract_inverted_index,referenced_works,ids";
const fromOpenAlex = (work) => ({
  title: plain(work.title ?? ""),
  authors: (work.authorships ?? []).map(({ author, raw_author_name: raw }) => named(author?.display_name ?? raw ?? "")),
  year: work.publication_year,
  venue: work.primary_location?.source?.type === "repository" ? undefined : (work.primary_location?.source?.display_name ?? undefined),
  type: work.type,
  doi: bare(work.doi),
  arxiv: arxivOf(work.doi) ?? arxivOf(work.primary_location?.landing_page_url),
  pmid: work.ids?.pmid?.split("/").at(-1),
  url: work.primary_location?.landing_page_url ?? work.doi ?? work.id,
  volume: work.biblio?.volume ?? undefined,
  issue: work.biblio?.issue ?? undefined,
  pages: [work.biblio?.first_page, work.biblio?.last_page].filter(Boolean).filter((page, i, all) => all.indexOf(page) === i).join("-") || undefined,
  cited: work.cited_by_count,
  full: work.open_access?.oa_url ?? undefined,
  retracted: work.is_retracted || undefined,
  abstract: unfolded(work.abstract_inverted_index),
  openalex: work.id?.split("/").at(-1),
  references: (work.referenced_works ?? []).map((id) => id.split("/").at(-1)),
});

const fromCrossref = (work) => ({
  title: plain(work.title?.[0] ?? ""),
  authors: (work.author ?? work.editor ?? []).map(({ family, given, name }) => (family ? { family, given } : { family: name ?? "" })),
  year: (work["published-print"] ?? work.published ?? work.issued)?.["date-parts"]?.[0]?.[0],
  // Online first, then in an issue of the next year: both are given as its year.
  years: [work["published-print"], work["published-online"], work.published, work.issued].map((date) => date?.["date-parts"]?.[0]?.[0]).filter(Boolean),
  venue: plain(work["container-title"]?.[0] ?? "") || undefined,
  type: work.type,
  doi: bare(work.DOI),
  arxiv: arxivOf(work.DOI),
  url: work.URL,
  volume: work.volume,
  issue: work.issue,
  pages: work.page ?? work["article-number"],
  publisher: work.publisher,
  cited: work["is-referenced-by-count"],
  retracted: (work["updated-by"] ?? []).some(({ type }) => /retraction|withdrawal|removal/.test(type)) || /^(retracted|withdrawn)\b/i.test(work.title?.[0] ?? "") || undefined,
  abstract: work.abstract ? plain(work.abstract) : undefined,
});

const unescaped = (text) => text.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
function fromArxiv(feed) {
  return [...feed.matchAll(/<entry>([^]*?)<\/entry>/g)].flatMap(([, entry]) => {
    const one = (tag) => unescaped(new RegExp(`<${tag}[^>]*>([^]*?)</${tag}>`).exec(entry)?.[1] ?? "");
    const arxiv = one("id").split("/abs/")[1]?.replace(/v\d+$/, "");
    if (!arxiv) return [];
    const doi = one("arxiv:doi").toLowerCase();
    return [{
      title: one("title"),
      authors: [...entry.matchAll(/<name>([^<]*)<\/name>/g)].map(([, name]) => named(unescaped(name))),
      year: Number(one("published").slice(0, 4)),
      type: "preprint",
      arxiv,
      doi: `10.48550/arxiv.${arxiv}`,
      ...(doi ? { published: doi } : {}),
      url: `https://arxiv.org/abs/${arxiv}`,
      full: `https://arxiv.org/pdf/${arxiv}`,
      retracted: /^(this paper has been )?withdrawn/i.test(one("arxiv:comment")) || undefined,
      abstract: one("summary"),
    }];
  });
}

// ── Finding ─────────────────────────────────────────────────────────────────

const address = (base, query) => `${base}?${new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined && value !== ""))}`;
const thisYear = new Date().getFullYear();

const SEARCHES = {
  async openalex(text, { from, to, sort, limit, reviews }) {
    // In its title or abstract: a word somewhere in the whole text finds Llama 2 for sleep.
    const words = text.replace(/[,|:]/g, " ").replace(/\s+/g, " ").trim();
    const filter = [`title_and_abstract.search:${words}`, from && `from_publication_date:${from}-01-01`, to && `to_publication_date:${to}-12-31`, reviews && "type:review", "is_paratext:false"].filter(Boolean).join(",");
    const found = await ask(address(OPENALEX, { filter, sort: { cited: "cited_by_count:desc", new: "publication_date:desc" }[sort] ?? "relevance_score:desc", "per-page": limit, select: FIELDS }));
    return { total: found?.meta.count ?? 0, papers: (found?.results ?? []).map(fromOpenAlex) };
  },
  async crossref(text, { from, to, sort, limit }) {
    const filter = [from && `from-pub-date:${from}`, to && `until-pub-date:${to}`].filter(Boolean).join(",");
    const found = await ask(address("https://api.crossref.org/works", { "query.bibliographic": text, filter, sort: { cited: "is-referenced-by-count", new: "published" }[sort], rows: limit }));
    return { total: found?.message["total-results"] ?? 0, papers: (found?.message.items ?? []).map(fromCrossref).filter(({ title }) => title) };
  },
  async arxiv(text, { from, to, sort, limit }) {
    // As its own search has it when the text does (`au:` or `AND`), else every word of it.
    const asked = /\b(all|ti|au|abs|cat):|\b(AND|OR|ANDNOT)\b/.test(text) ? text : (text.match(/"[^"]+"|\S+/g) ?? []).map((word) => `all:${word}`).join(" AND ");
    const dates = from || to ? ` AND submittedDate:[${from ?? 1990}01010000 TO ${to ?? thisYear}12312359]` : "";
    const feed = await ask(address("https://export.arxiv.org/api/query", { search_query: `(${asked})${dates}`, max_results: limit, ...(sort === "new" ? { sortBy: "submittedDate", sortOrder: "descending" } : { sortBy: "relevance" }) }), "text");
    return { total: Number(/totalResults[^>]*>(\d+)/.exec(feed ?? "")?.[1] ?? 0), papers: fromArxiv(feed ?? "") };
  },
  async pubmed(text, { from, to, sort, limit, reviews }) {
    const dates = from || to ? ` AND ${from ?? 1800}:${to ?? 3000}[dp]` : "";
    const base = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils";
    const found = await ask(address(`${base}/esearch.fcgi`, { db: "pubmed", retmode: "json", term: `(${text})${reviews ? " AND review[pt]" : ""}${dates}`, retmax: limit, sort: sort === "new" ? "pub_date" : "relevance" }));
    const ids = found?.esearchresult?.idlist ?? [];
    if (!ids.length) return { total: 0, papers: [] };
    // OpenAlex knows PubMed's papers by their number, with who cites them and where they can be read.
    const known = await ask(address(OPENALEX, { filter: `pmid:${ids.join("|")}`, "per-page": ids.length, select: FIELDS }));
    const papers = new Map((known?.results ?? []).map(fromOpenAlex).map((paper) => [paper.pmid, paper]));
    const missing = ids.filter((id) => !papers.has(id));
    const { result = {} } = missing.length ? ((await ask(address(`${base}/esummary.fcgi`, { db: "pubmed", retmode: "json", id: missing.join(",") }))) ?? {}) : {};
    for (const id of missing) {
      const one = result[id];
      if (one?.title) papers.set(id, { title: unescaped(one.title).replace(/\.$/, ""), authors: (one.authors ?? []).map(({ name }) => ({ family: name.replace(/\s+[A-Z]+$/, ""), given: /\s([A-Z]+)$/.exec(name)?.[1] })), year: Number(one.pubdate?.slice(0, 4)) || undefined, venue: one.fulljournalname, type: "article", doi: bare(one.articleids?.find(({ idtype }) => idtype === "doi")?.value), pmid: id, volume: one.volume, issue: one.issue, pages: one.pages, url: `https://pubmed.ncbi.nlm.nih.gov/${id}/` });
    }
    return { total: Number(found.esearchresult.count), papers: ids.flatMap((id) => papers.get(id) ?? []) };
  },
};

export async function search(text, { in: site = "openalex", limit = 10, ...options } = {}) {
  const there = SEARCHES[site];
  if (!there) throw new Error(`There is no "${site}" to search: ${Object.keys(SEARCHES).join(", ")}`);
  return there(text, { ...options, limit: Math.max(1, Math.min(100, limit)) });
}

/** What a paper is called by: a DOI, an arXiv number or a PubMed one, on its own or in an address. */
export function idOf(given) {
  const arxiv = arxivOf(given) ?? /^(\d{4}\.\d{4,5})(?:v\d+)?$/.exec(given.trim())?.[1];
  if (arxiv) return { arxiv };
  const doi = /\b10\.\d{4,9}\/[^\s"<>]+/.exec(decodeURIComponent(given))?.[0].replace(/[.,;)\]}]+$/, (end, at, whole) => (end.startsWith(")") && whole.slice(0, at).includes("(") ? ")" : ""));
  if (doi) return { doi: doi.toLowerCase() };
  const pmid = /^(?:pmid:?\s*|https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/)?(\d{5,9})\/?$/i.exec(given.trim())?.[1];
  if (pmid) return { pmid };
  const openalex = /\b(W\d{4,})\b/.exec(given)?.[1];
  return openalex ? { openalex } : undefined;
}

const openAlexOf = async ({ doi, arxiv, pmid, openalex }) => {
  const work = await ask(`${OPENALEX}/${openalex ?? (pmid ? `pmid:${pmid}` : `doi:${encodeURIComponent(doi ?? `10.48550/arxiv.${arxiv}`)}`)}?select=${FIELDS}`);
  return work && fromOpenAlex(work);
};
const crossrefOf = async (doi) => {
  const found = await ask(`https://api.crossref.org/works/${encodeURIComponent(doi)}`);
  return found && fromCrossref(found.message);
};

/** One paper: its particulars from who registered it, and who cites it and where it can be read from OpenAlex. */
export async function get(given) {
  const id = typeof given === "string" ? idOf(given) : given;
  if (!id) throw new Error(`"${given}" is no DOI, arXiv number or PubMed number. Look for it by its title with search`);
  if (id.arxiv) {
    const [paper] = fromArxiv((await ask(address("https://export.arxiv.org/api/query", { id_list: id.arxiv }), "text")) ?? "");
    const known = await openAlexOf(id).catch(() => undefined);
    return paper ? { ...paper, cited: known?.cited, openalex: known?.openalex, references: known?.references } : known;
  }
  const known = await openAlexOf(id);
  const registered = id.doi || known?.doi ? await crossrefOf(id.doi ?? known.doi) : undefined;
  if (!registered) return known;
  const said = Object.fromEntries(Object.entries(registered).filter(([, value]) => value !== undefined && value !== "" && !(Array.isArray(value) && !value.length)));
  return { ...known, ...said, cited: known?.cited ?? registered.cited, abstract: known?.abstract ?? registered.abstract, retracted: known?.retracted || registered.retracted };
}

/** What a paper cites, or what cites it, the most cited first. */
export async function around(given, way, limit = 20) {
  const id = idOf(given);
  const paper = id && (await openAlexOf(id));
  if (!paper) throw new Error(`OpenAlex doesn't know ${given}`);
  const found = await ask(address(OPENALEX, { filter: `${way === "refs" ? "cited_by" : "cites"}:${paper.openalex}`, sort: "cited_by_count:desc", "per-page": Math.min(100, limit), select: FIELDS }));
  return { of: paper, total: found?.meta.count ?? 0, papers: (found?.results ?? []).map(fromOpenAlex) };
}

// ── Checking a .bib ─────────────────────────────────────────────────────────

/** Why an entry isn't the paper that was found for it. */
function differences({ fields }, paper) {
  const wrong = [];
  if (fields.title && alike(fields.title, paper.title) < 0.75) wrong.push(`the title there is "${paper.title}"`);
  const year = Number(/\d{4}/.exec(fields.year ?? fields.date ?? "")?.[0]);
  const years = paper.years?.length ? paper.years : [paper.year];
  if (year && years[0] && !years.some((one) => Math.abs(one - year) <= (paper.years ? 0 : 1))) wrong.push(`the year there is ${[...new Set(years)].join(" or ")}`);
  const family = words(paper.authors?.[0]?.family ?? "").at(-1);
  if (fields.author && family && !words(fields.author.split(/\s+and\s+/)[0]).includes(family)) wrong.push(`the first author there is ${paper.authors[0].family}`);
  return wrong;
}

/** Whether every entry is a paper there is, and as it says: `{ key, state: ok | wrong | unknown | retracted, about }`. */
export async function check(entries) {
  return each(entries, async (entry) => {
    const { key, type, fields } = entry;
    const say = (state, about) => ({ key, state, ...(about ? { about } : {}) });
    const id = idOf(fields.doi ?? "") ?? idOf(/arxiv/i.test(fields.archiveprefix ?? fields.eprinttype ?? "") ? `arXiv:${fields.eprint}` : (fields.url ?? "")) ?? (fields.pmid ? { pmid: fields.pmid } : undefined);
    if (id) {
      const paper = await get(id);
      if (!paper) return say("wrong", `nothing is registered as ${Object.values(id)[0]}`);
      if (paper.retracted) return say("retracted", `"${paper.title}" was retracted or withdrawn`);
      const wrong = differences(entry, paper);
      return wrong.length ? say("wrong", `${Object.values(id)[0]} is another paper, or is given wrongly: ${wrong.join("; ")}`) : say("ok");
    }
    if (!fields.title) return say("unknown", "it has neither a title nor a DOI");
    const { papers } = await search(`${plain(fields.title)} ${plain(fields.author ?? "").split(/,| and /)[0]}`, { in: "crossref", limit: 5 });
    const [best] = papers.map((paper) => ({ paper, share: alike(fields.title, paper.title) })).sort((a, b) => b.share - a.share);
    if (best?.share >= 0.85) {
      const wrong = differences(entry, best.paper);
      if (!wrong.length) return best.paper.retracted ? say("retracted", `"${best.paper.title}" was retracted or withdrawn`) : say("ok", `it has no DOI. There it is ${best.paper.doi}`);
      return say("unknown", `the nearest is ${best.paper.doi}, but ${wrong.join("; ")}`);
    }
    if (/^(online|misc|software|manual|dataset|electronic|www|unpublished)$/.test(type) && fields.url) return say("unknown", `it is no paper with a DOI: open ${fields.url} and see that it says what it is cited for`);
    return say("unknown", "nothing of this title was found. It may not exist: find it yourself, or take it out");
  });
}

// ── From the command line ───────────────────────────────────────────────────

const people = (authors = []) => (authors.length > 3 ? `${authors[0].family} et al.` : authors.map(({ family }) => family).join(", ")) || "no authors given";
const shortened = (text, most) => (text.length > most ? `${text.slice(0, most).replace(/\s+\S*$/, "")}…` : text);

const line = (paper, index) =>
  [
    `${index === undefined ? "" : `${index + 1}. `}${paper.retracted ? "RETRACTED: " : ""}${paper.title}`,
    `   ${[people(paper.authors), paper.year, paper.venue ?? (paper.arxiv ? "arXiv" : paper.type), paper.cited === undefined ? "" : `cited ${paper.cited}×`].filter(Boolean).join(" · ")}`,
    `   ${[paper.doi ?? paper.url, paper.full ? `read it: ${paper.full}` : ""].filter(Boolean).join("  ")}`,
  ].join("\n");

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { in: { type: "string" }, from: { type: "string" }, to: { type: "string" }, sort: { type: "string" }, limit: { type: "string" }, reviews: { type: "boolean" }, json: { type: "boolean" }, abstracts: { type: "boolean" } },
  });
  const [what, ...given] = positionals;
  const limit = Number(values.limit) || undefined;
  const print = (papers) => papers.forEach((paper, index) => console.log(`${line(paper, index)}${values.abstracts && paper.abstract ? `\n   ${shortened(paper.abstract, 900)}` : ""}\n`));

  if (what === "search" && given.length) {
    const found = await search(given.join(" "), { ...values, limit });
    if (values.json) return console.log(JSON.stringify(found, null, 2));
    console.log(`${found.total.toLocaleString("en")} found in ${values.in ?? "openalex"}, ${found.papers.length} shown.\n`);
    return print(found.papers);
  }
  if ((what === "refs" || what === "cited-by") && given.length === 1) {
    const found = await around(given[0], what, limit);
    if (values.json) return console.log(JSON.stringify(found, null, 2));
    console.log(`${found.of.title} (${found.of.year}) ${what === "refs" ? "cites" : "is cited by"} ${found.total} that OpenAlex knows. The most cited ${found.papers.length}:\n`);
    return print(found.papers);
  }
  if ((what === "get" || what === "bib") && given.length) {
    const papers = await each(given, async (id) => ({ id, paper: await get(id) }));
    const gone = papers.filter(({ paper }) => !paper).map(({ id }) => id);
    const found = papers.flatMap(({ paper }) => paper ?? []);
    if (gone.length) {
      console.error(`Nothing is registered as ${gone.join(", ")}.`);
      process.exitCode = 1;
    }
    if (what === "get") return values.json ? console.log(JSON.stringify(found, null, 2)) : found.forEach((paper) => console.log(`${line(paper)}\n${paper.abstract ? `\n   ${paper.abstract}\n` : "   No abstract is given.\n"}`));
    for (const { title } of found.filter(({ retracted }) => retracted)) console.error(`RETRACTED: ${title}`);
    if (!values.to) return console.log(found.map((paper) => writeBib(paper)).join("\n"));
    if (!values.to.endsWith(".bib")) throw new Error("--to takes a .bib file");
    const text = await readFile(values.to, "utf8").catch((error) => (error.code === "ENOENT" ? "" : Promise.reject(error)));
    const { entries } = readBib(text);
    const keys = new Set(entries.map(({ key }) => key));
    const has = new Map(entries.flatMap(({ key, fields }) => (fields.doi ? [[bare(fields.doi), key]] : [])));
    let more = "";
    for (const paper of found) {
      const there = has.get(paper.doi);
      let key = there ?? keyOf(paper);
      if (!there) {
        for (let letter = 97; keys.has(key); letter += 1) key = `${keyOf(paper)}${String.fromCharCode(letter)}`;
        keys.add(key);
        has.set(paper.doi, key);
        more += `${text || more ? "\n" : ""}${writeBib(paper, key)}`;
      }
      console.log(`${key}${there ? " (it was there)" : ""}: ${paper.title}`);
    }
    if (more) await writeFile(values.to, `${text && !text.endsWith("\n") ? `${text}\n` : text}${more}`);
    return undefined;
  }
  if (what === "check" && given.length === 1) {
    const { entries, problems } = readBib(await readFile(given[0], "utf8"));
    const found = await check(entries);
    if (values.json) console.log(JSON.stringify({ problems, entries: found }, null, 2));
    else {
      for (const problem of problems) console.log(`UNREADABLE  ${problem}`);
      for (const { key, state, about } of found) if (state !== "ok" || about) console.log(`${(state === "ok" ? "note" : state.toUpperCase()).padEnd(11)} ${key}: ${about}`);
      const good = found.filter(({ state }) => state === "ok").length;
      console.log(`${good} of ${found.length} entries are papers there are, as given.`);
    }
    if (problems.length || found.some(({ state }) => state !== "ok")) process.exitCode = 1;
    return undefined;
  }
  console.error((await readFile(fileURLToPath(import.meta.url), "utf8")).split("\n").slice(1, 13).map((text) => text.replace(/^\/\/ ?/, "")).join("\n"));
  process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Node asks through the proxy there is only when it was told to before it began.
  const { HTTPS_PROXY, https_proxy, NODE_USE_ENV_PROXY } = process.env;
  if ((HTTPS_PROXY || https_proxy) && !NODE_USE_ENV_PROXY) {
    process.exitCode = spawnSync(process.execPath, ["--no-warnings", ...process.argv.slice(1)], { stdio: "inherit", env: { ...process.env, NODE_USE_ENV_PROXY: "1" } }).status ?? 1;
  } else {
    await main().catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
  }
}
