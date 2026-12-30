import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { gzipSync } from "node:zlib";

/** The research kit's scripts, as an agent runs them. Nothing here asks the web: the sites' answers are written below, as they give them. */
const skills = new URL("../kits/research/skills/", import.meta.url);
const run = promisify(execFile);
const node = (script: string, ...args: string[]) =>
  run(process.execPath, [fileURLToPath(new URL(script, skills)), ...args], { cwd: dir }).then(({ stdout }) => ({ code: 0, stdout }), ({ code, stdout, stderr }: { code: number; stdout: string; stderr: string }) => ({ code, stdout: stdout + stderr }));

const { readBib, writeBib, alike, keyOf } = await import(new URL("literature/bib.mjs", skills).href);
const papers = await import(new URL("literature/papers.mjs", skills).href);
const { profile, summary } = await import(new URL("data-analysis/profile.mjs", skills).href);
const { checkPaper } = await import(new URL("scientific-writing/check-paper.mjs", skills).href);

let dir: string;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "mitt-research-"));
});
after(() => rm(dir, { recursive: true, force: true }));
const file = async (name: string, text: string | Buffer) => {
  await mkdir(join(dir, name, ".."), { recursive: true });
  await writeFile(join(dir, name), text);
  return join(dir, name);
};

describe("BibTeX", () => {
  test("is read however it is written", () => {
    const { entries, problems } = readBib(`
% a note
@string{nat = "Nature"}
@Article{one, title = {The {DNA} of {M{\\"u}ller}}, journal = nat # { Physics}, year = 2015, author = "Le Cun, Yann and {A Group}",}
@comment{ @article{no, title={x}} }
@book(two, title = "Nested {"}quotes{"}",
  year = {1999})
@misc{three, title = {Never ends, year = 2020}`);
    assert.deepEqual(entries, [
      { type: "article", key: "one", fields: { title: 'The {DNA} of {M{\\"u}ller}', journal: "Nature Physics", year: "2015", author: "Le Cun, Yann and {A Group}" } },
      { type: "book", key: "two", fields: { title: 'Nested {"}quotes{"}', year: "1999" } },
    ]);
    assert.deepEqual(problems, ["three: it never ends"]);
  });

  test("is written so that it reads the same", () => {
    const paper = { title: "Costs & benefits of 5% CO2", authors: [{ family: "Müller", given: "A. B." }, { family: "The WHO" }], year: 2020, venue: "J. Air", type: "journal-article", pages: "1-9", doi: "10.1/x_y" };
    assert.equal(keyOf(paper), "muller2020costs");
    const { entries: [entry], problems } = readBib(writeBib(paper));
    assert.deepEqual(problems, []);
    assert.deepEqual(entry, { type: "article", key: "muller2020costs", fields: { author: "Müller, A. B. and {The WHO}", title: "{Costs \\& benefits of 5\\% CO2}", journal: "J. Air", year: "2020", pages: "1--9", doi: "10.1/x_y" } });
    assert.equal(alike(entry.fields.title, paper.title), 1);
    assert.ok(alike("Deep learning", "Shallow water waves") < 0.1);
  });
});

describe("papers", () => {
  const registered = (doi: string, title: string, family: string, year: number, more = {}) => ({ message: { DOI: doi, title: [title], author: [{ family, given: "G." }], published: { "date-parts": [[year]] }, type: "journal-article", "container-title": ["Nature"], ...more } });
  /** The sites, with what they answer by part of the address asked. */
  function sites(t: TestContext, answers: Record<string, unknown>): string[] {
    const asked: string[] = [];
    t.mock.method(globalThis, "fetch", async (input: string) => {
      const url = decodeURIComponent(input);
      asked.push(url);
      const [, answer] = Object.entries(answers).find(([part]) => url.includes(part)) ?? [];
      if (answer === undefined) return new Response("Resource not found.", { status: 404 });
      return new Response(typeof answer === "string" ? answer : JSON.stringify(answer));
    });
    return asked;
  }

  test("are known by any of their numbers, in an address or not", () => {
    for (const [given, id] of [
      ["https://doi.org/10.1038/NATURE12373.", { doi: "10.1038/nature12373" }],
      ["10.1016/s0140-6736(97)11096-0", { doi: "10.1016/s0140-6736(97)11096-0" }],
      ["(doi:10.1/x)", undefined],
      ["(see 10.1234/abc)", { doi: "10.1234/abc" }],
      ["https://arxiv.org/pdf/1706.03762v5", { arxiv: "1706.03762" }],
      ["arXiv:hep-th/9901001", { arxiv: "hep-th/9901001" }],
      ["PMID: 12345678", { pmid: "12345678" }],
      ["Attention is all you need", undefined],
    ] as const) assert.deepEqual(papers.idOf(given), id, given);
  });

  test("are looked for by what is asked, and told in one form", async (t) => {
    const asked = sites(t, {
      "api.openalex.org/works?": { meta: { count: 1 }, results: [{ id: "https://openalex.org/W1", doi: "https://doi.org/10.1/A", title: "Sleep &amp; memory", publication_year: 2020, cited_by_count: 3, open_access: { oa_url: "https://a.example/x.pdf" }, authorships: [{ author: { display_name: "Ludwig van der Berg" } }], abstract_inverted_index: { sleep: [1], We: [0] } }] },
      "export.arxiv.org": "<feed><opensearch:totalResults>9</opensearch:totalResults><entry><id>http://arxiv.org/abs/2405.03150v2</id><title>Video\n  Diffusion &amp; more</title><summary>A survey.</summary><published>2024-05-06T04:01:42Z</published><author><name>Cong Lu</name></author></entry></feed>",
    });
    const { total, papers: [found] } = await papers.search("sleep, memory", { from: "2015", sort: "cited", reviews: true });
    assert.equal(total, 1);
    assert.deepEqual([found.title, found.authors, found.doi, found.full, found.abstract], ["Sleep & memory", [{ family: "van der Berg", given: "Ludwig" }], "10.1/a", "https://a.example/x.pdf", "We sleep"]);
    assert.match(asked[0]!, /filter=title_and_abstract\.search:sleep\+memory,from_publication_date:2015-01-01,type:review,.*sort=cited_by_count:desc/);
    const { papers: [preprint] } = await papers.search('"video diffusion" survey', { in: "arxiv" });
    assert.deepEqual([preprint.title, preprint.arxiv, preprint.year, preprint.doi], ["Video Diffusion & more", "2405.03150", 2024, "10.48550/arxiv.2405.03150"]);
    assert.match(asked[1]!, /search_query=\(all:"video\+diffusion"\+AND\+all:survey\)/);
    await assert.rejects(papers.search("x", { in: "scholar" }), /There is no "scholar"/);
  });

  test("in a .bib are checked: there, another one, made up, retracted", async (t) => {
    sites(t, {
      "crossref.org/works/10.1000/real": registered("10.1000/real", "Thermometry in a living cell", "Kucsko", 2013),
      "crossref.org/works/10.1000/gone": registered("10.1000/gone", "RETRACTED: A bad idea", "Mann", 1998, { "updated-by": [{ type: "retraction" }] }),
      "query.bibliographic": { message: { "total-results": 1, items: [registered("10.1000/deep", "Deep learning", "LeCun", 2015).message] } },
    });
    const { entries } = readBib(`
@article{real, title={{Thermometry} in a Living Cell}, author={Kucsko, G.}, year=2013, doi={10.1000/real}}
@article{other, title={Deep residual learning}, author={He, K.}, year=2016, doi={10.1000/real}}
@article{none, title={A thing}, year=2020, doi={10.9999/none}}
@article{gone, title={A bad idea}, author={Mann, A.}, year=1998, doi={10.1000/gone}}
@article{bydeed, title={Deep Learning}, author={LeCun, Yann}, year=2015}
@article{madeup, title={Chamomile and rodent chess}, author={Smith, J.}, year=2019}`);
    const found = (await papers.check(entries)) as Array<{ key: string; state: string; about?: string }>;
    assert.deepEqual(found.map(({ key, state }) => [key, state]), [["real", "ok"], ["other", "wrong"], ["none", "wrong"], ["gone", "retracted"], ["bydeed", "ok"], ["madeup", "unknown"]]);
    assert.match(found[1]!.about!, /the title there is "Thermometry in a living cell"; the year there is 2013; the first author there is Kucsko/);
    assert.match(found[4]!.about!, /10\.1000\/deep/);
  });

  test("asked for wrongly say how", async () => {
    const { code, stdout } = await node("literature/papers.mjs");
    assert.equal(code, 2);
    assert.match(stdout, /papers\.mjs search/);
    assert.doesNotMatch(await readFile(new URL("literature/papers.mjs", skills), "utf8"), /mailto|@[\w-]+\.\w+/, "it gives nobody's address");
  });
});

describe("a data file", () => {
  type Column = { name: string; kind: string; missing: number; distinct: number; notes: string[]; numeric?: { mean: number }; from?: string };
  const column = ({ columns }: { columns: Column[] }, name: string) => columns.find((one) => one.name === name)!;

  test("is told by its columns and what is wrong in them", async () => {
    const found = await profile(await file("messy.csv", '\uFEFFid;site;value;when;note\r\n1;Porto;1,200;03/04/2024;ok\r\n2;porto ;-999;04/04/2024;"a;b ""q""\ntwo lines"\r\n3;Lisbon;12;05/04/2024;\r\n4;Lisbon;11;05/04/2024;NA\r\n4;Lisbon;11;05/04/2024;NA\r\n5;Braga;high;05/04/2024\r\n6;Braga;13;05/04/2024;x'));
    assert.deepEqual([found.rows, found.twice, found.odd], [7, 1, [{ row: 7, cells: 4, of: 5 }]]);
    const notes = (name: string) => column(found, name).notes.join("; ");
    assert.match(notes("value"), /mixed: 6 numbers, 1 text, such as "high".*commas.*-999 may stand for missing/);
    assert.match(notes("site"), /"Porto" \/ "porto"/);
    assert.match(notes("when"), /day or the month/);
    assert.match(notes("note"), /57% missing/);
    assert.match(notes("id"), /1 of these came before/);
  });

  test("gives the numbers that others give", async () => {
    const { mean, sd, q1, median, q3 } = summary([2, 4, 4, 5, 7, 9]);
    assert.deepEqual([mean, sd, q1, median, q3].map((value) => Number(value.toFixed(4))), [5.1667, 2.4833, 4, 4.5, 6.5]);
    const found = await profile(await file("g.tsv.gz", gzipSync("group\tx\nb\t1\na\t2\na\t4\n")), { by: "group" });
    assert.deepEqual(found.groups.map(({ group, rows, numbers }: { group: string; rows: number; numbers: { x: { mean: number } } }) => [group, rows, numbers.x.mean]), [["b", 1, 1], ["a", 2, 3]]);
    await assert.rejects(profile(join(dir, "g.tsv.gz"), { by: "y" }), /There are: group, x/);
  });

  test("can be JSON, whose records needn't be alike", async () => {
    const found = await profile(await file("r.jsonl", '{"a":1,"b":{"c":"2024-01-02"}}\n{"a":2}\n{"a":null,"d":[1]}\n'));
    assert.deepEqual(found.columns.map(({ name, kind, missing }: Column) => [name, kind, missing]), [["a", "number", 1], ["b.c", "date", 2], ["d", "text", 2]]);
  });

  test("that can't be read says so and the others are read", async () => {
    await file("ok.csv", "a,b\n1,2\n");
    const { code, stdout } = await node("data-analysis/profile.mjs", "ok.csv", "gone.csv", "x.xlsx");
    assert.equal(code, 1);
    assert.match(stdout, /# ok\.csv: 1 rows?, 2 columns[^]*gone\.csv: it isn't there[^]*\.xlsx isn't read here: use pandas/);
  });
});

describe("a paper", () => {
  test("with nothing to fix passes", async () => {
    await file("refs.bib", "@article{real2013, title={T}, author={A, B}, year=2013}");
    await file("figures/mass.png", "");
    const found = await checkPaper(await file("good.md", `---
title: Good
bibliography: refs.bib
abstract: |
  Short.
---

# Methods

As before [see @real2013, p. 3]; mail a@b.example. A principal component analysis (PCA) was run. PCA is usual.

# Results

It was heavier by 1.4 g (95% CI 0.6 to 2.2, p < 0.001), as Figure 1 shows.

![Figure 1. Mass.](figures/mass.png)

# Discussion

A limitation is its size. Data are at https://osf.io/x.
`));
    assert.deepEqual([found.wrong, found.look], [[], []]);
    assert.deepEqual(found.sections.map(({ title }: { title: string }) => title), ["Abstract", "Methods", "Results", "Discussion"]);
  });

  test("is told what an editor would send it back for", async () => {
    await file("bad.md", "---\nbibliography: [refs.bib]\n---\n\n## Methods\n\n@nobody2020 did. ABC. ABC. TODO [citation needed]\n\n## Results\n\nIt was marginally significant (p = 0.000), see @fig-lost. `@code`\n\n![](figures/none.png)\n");
    const { code, stdout } = await node("scientific-writing/check-paper.mjs", "bad.md");
    assert.equal(code, 1);
    for (const said of ["not in the bibliography: nobody2020.", "figures/none.png isn't there", "Still to be done: TODO, [citation needed]", "No p-value is nought", "nothing is labelled so: fig-lost", "never cited: real2013", "nearly significant", "never written out: ABC", "no caption", "no abstract"]) assert.ok(stdout.includes(said), `${said}\n${stdout}`);
  });

  test("can be LaTeX in several files", async () => {
    await file("more.tex", "\\section{Results}\\begin{figure}\\includegraphics{mass}\\label{fig:g}\\end{figure} \\autoref{fig:h}");
    const { wrong, look, citations, sections } = await checkPaper(await file("p.tex", "\\graphicspath{{figures/}}\\section{Methods} As \\citep[see][]{real2013,nope}. % \\cite{hidden}\n\\input{more}\\bibliography{refs}"));
    assert.deepEqual(wrong, ["Cited, but not in the bibliography: nope", "Referred to, but nothing is labelled so: fig:h"]);
    assert.ok(look.includes("The text never refers to fig:g"));
    assert.deepEqual([citations.cited, sections.map(({ title }: { title: string }) => title)], [2, ["Methods", "Results"]]);
  });
});
