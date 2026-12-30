#!/usr/bin/env node
// What a reader or an editor would send a paper back for, as far as a program can tell.
//
//   node check-paper.mjs paper.md [refs.bib …] [--json]
//
// Reads Markdown as Pandoc has it (.md, .qmd, .Rmd) and LaTeX (.tex, with what it takes in). Whether the references
// exist, and are what they say, is for the literature skill's papers.mjs: this only looks at whether they are there.

import { readFile, stat } from "node:fs/promises";
import { dirname, extname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { readBib } from "../literature/bib.mjs";

const isThere = (path) => stat(path).then(() => true, () => false);

/** A .tex with what its \input and \include take in, where they stand. */
async function whole(path, seen = new Set()) {
  seen.add(path);
  const text = await readFile(path, "utf8");
  if (extname(path) !== ".tex") return text;
  let all = "";
  let from = 0;
  const clean = text.replace(/(?<!\\)%.*$/gm, "");
  for (const { index, 0: said, 1: name } of clean.matchAll(/\\(?:input|include)\{([^}]+)\}/g)) {
    const other = resolve(dirname(path), extname(name) ? name : `${name}.tex`);
    all += clean.slice(from, index);
    if (!seen.has(other) && (await isThere(other))) all += await whole(other, seen);
    from = index + said.length;
  }
  return all + clean.slice(from);
}

/** Without what isn't said to the reader: code, comments, the lines at the top. */
const prose = (text, tex) =>
  tex
    ? text
        .replace(/\\begin\{(equation|align|gather|verbatim|lstlisting|tabular|tikzpicture)\*?\}[^]*?\\end\{\1\*?\}/g, " ")
        .replace(/\\(?:cite\w*|(?:auto|c|C|eq|page)?ref|label|url|bibliography\w*|usepackage|documentclass|includegraphics)\*?(?:\[[^\]]*\])*\{[^}]*\}/g, " ")
        .replace(/\\[a-zA-Z]+\*?(\[[^\]]*\])?/g, " ")
        .replace(/\$[^$]*\$/g, " x ")
        .replace(/[{}~]/g, " ")
    : text
        .replace(/^---\n[^]*?\n(---|\.\.\.)\n/, "")
        .replace(/<!--[^]*?-->/g, "")
        .replace(/^(`{3,}|~{3,})[^]*?^\1\s*$/gm, "")
        .replace(/`[^`\n]*`/g, " ")
        .replace(/\$\$[^]*?\$\$|\$[^$\n]+\$/g, " x ")
        .replace(/!\[([^\]]*)\]\([^)]*\)(\{[^}]*\})?/g, "$1")
        .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/\[[^\]]*@[^\]]*\]/g, " ")
        .replace(/^\|.*\|\s*$/gm, "");

const count = (text) => (text.match(/[\p{L}\p{N}]+(?:[-'’.,][\p{L}\p{N}]+)*/gu) ?? []).length;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function sectionsOf(text, tex) {
  const heads = tex ? [...text.matchAll(/\\(section|chapter)\*?\{([^}]+)\}/g)].map(({ index, 0: said, 2: title }) => ({ index, end: index + said.length, title })) : [...text.matchAll(/^(#{1,6})[ \t]+(.+?)[ \t]*(\{[^}]*\})?[ \t]*#*$/gm)].map(({ index, 0: said, 1: marks, 2: title }) => ({ index, end: index + said.length, title, level: marks.length }));
  const top = tex ? undefined : Math.min(...heads.map(({ level }) => level));
  // One heading at the top is the title: the sections are those below it.
  const at = tex ? undefined : heads.filter(({ level }) => level === top).length === 1 && heads.length > 1 ? Math.min(...heads.filter(({ level }) => level > top).map(({ level }) => level)) : top;
  const kept = tex ? heads : heads.filter(({ level }) => level === at);
  const abstract = tex ? /\\begin\{abstract\}([^]*?)\\end\{abstract\}/.exec(text)?.[1] : /^---\n[^]*?^abstract:\s*[|>]?-?\s*\n((?:[ \t]+.*\n|\n)+)/m.exec(text)?.[1];
  return [...(abstract ? [{ title: "Abstract", text: abstract }] : []), ...kept.map(({ title, end }, index) => ({ title: title.trim(), text: text.slice(end, kept[index + 1]?.index ?? text.length) }))];
}

/** Every key that is cited, as often as it is. */
function citedIn(text, tex) {
  if (tex) return [...text.matchAll(/\\(?!nocite)(?:[a-zA-Z]*cite[a-zA-Z]*)\*?(?:\[[^\]]*\])*\{([^}]+)\}/g)].flatMap(([, keys]) => keys.split(",").map((key) => key.trim())).filter(Boolean);
  const said = text.replace(/^---\n[^]*?\n(---|\.\.\.)\n/, "").replace(/^(`{3,}|~{3,})[^]*?^\1\s*$/gm, "").replace(/`[^`\n]*`/g, "");
  return [...said.matchAll(/(?<![\w.@])-?@(?:\{([^}]+)\}|([\p{L}\p{N}_](?:[\p{L}\p{N}_]|[:.#$%&+?<>~/-](?=[\p{L}\p{N}_]))*))/gu)].map(([, braced, plain]) => braced ?? plain);
}

const CROSS = /^(fig|tbl|tab|eq|sec|lst|thm|def)[:-]/;
const KNOWN = new Set("DNA RNA PDF USA UK EU UN CSV URL HTTP API CPU GPU PhD OK ID IQ HIV AIDS COVID NASA IEEE ISBN DOI MRI LED UV pH SD SE CI ANOVA AI II III IV VI VII VIII IX XI XII AM PM GMT UTC BC AD TODO FIXME XXX IMRAD GB MB KB TB".split(" "));

export async function checkPaper(path, bibs = []) {
  const tex = extname(path) === ".tex";
  const text = (await whole(path)).replace(/\r\n/g, "\n");
  const said = prose(text, tex);
  const here = dirname(path);
  const wrong = [];
  const look = [];

  // ── What is cited ──
  const cited = citedIn(text, tex).filter((key) => tex || !CROSS.test(key));
  const named = tex ? [...text.matchAll(/\\(?:bibliography|addbibresource)(?:\[[^\]]*\])?\{([^}]+)\}/g)].flatMap(([, names]) => names.split(",")).map((name) => (extname(name.trim()) ? name.trim() : `${name.trim()}.bib`)) : [...(/^---\n([^]*?)\n(?:---|\.\.\.)\n/.exec(text)?.[1] ?? "").matchAll(/^bibliography:\s*(.*(?:\n\s*-.*)*)/gm)].flatMap(([, value]) => value.split(/\n\s*-|,/).map((name) => name.replace(/[[\]"'-](?=\s|$)|^\s*[-["']+|["'\]]/g, "").trim()).filter(Boolean));
  const files = bibs.length ? bibs : named.map((name) => resolve(here, name));
  const entries = new Map();
  for (const file of files) {
    if (!(await isThere(file))) {
      wrong.push(`The bibliography ${file} isn't there`);
      continue;
    }
    const read = readBib(await readFile(file, "utf8"));
    wrong.push(...read.problems.map((problem) => `In ${file}, ${problem}`));
    for (const { key, fields } of read.entries) {
      if (entries.has(key)) wrong.push(`Two entries are called ${key}`);
      entries.set(key, fields);
    }
  }
  const bibitems = new Set([...text.matchAll(/\\bibitem(?:\[[^\]]*\])?\{([^}]+)\}/g)].map(([, key]) => key));
  const unknown = [...new Set(cited)].filter((key) => !entries.has(key) && !bibitems.has(key));
  if (unknown.length && (files.length || bibitems.size)) wrong.push(`Cited, but not in the bibliography: ${unknown.join(", ")}`);
  if (cited.length && !files.length && !bibitems.size) wrong.push("It cites papers and names no bibliography");
  const spare = [...entries.keys()].filter((key) => !cited.includes(key));
  if (spare.length && !/\\nocite\{\*\}|nocite:[^]*@\*/.test(text)) look.push(`${plural(spare.length, "entry is", "entries are")} in the bibliography and never cited: ${spare.slice(0, 12).join(", ")}${spare.length > 12 ? " …" : ""}`);
  for (const [key, fields] of entries) {
    const without = ["title", "author", "year"].filter((name) => !fields[name] && !(name === "year" && fields.date) && !(name === "author" && (fields.editor || fields.organization)));
    if (without.length && cited.includes(key)) look.push(`${key} has no ${without.join(" and no ")}`);
  }

  // ── Figures and tables ──
  const pictures = tex ? [...text.matchAll(/\\includegraphics(?:\[[^\]]*\])?\{([^}]+)\}/g)].map(([, name]) => name) : [...text.matchAll(/!\[[^\]]*\]\(\s*<?([^)\s>]+)/g)].map(([, name]) => decodeURI(name));
  const folders = tex ? ["", ...[...(/\\graphicspath\{((?:\{[^}]*\})+)\}/.exec(text)?.[1] ?? "").matchAll(/\{([^}]*)\}/g)].map(([, folder]) => folder)] : [""];
  for (const name of new Set(pictures)) {
    if (/^(https?|data):/.test(name)) continue;
    const tries = folders.flatMap((folder) => (extname(name) ? [name] : [name, ...[".pdf", ".png", ".jpg", ".jpeg", ".eps", ".svg"].map((end) => name + end)]).map((one) => resolve(here, folder, one)));
    if (!(await Promise.all(tries.map(isThere))).some(Boolean)) wrong.push(`The picture ${name} isn't there`);
  }
  if (tex) {
    const labels = [...text.matchAll(/\\label\{([^}]+)\}/g)].map(([, label]) => label);
    const refs = [...text.matchAll(/\\(?:auto|c|C|eq|page|name)?ref\*?\{([^}]+)\}/g)].flatMap(([, names]) => names.split(",").map((name) => name.trim()));
    const lost = [...new Set(refs)].filter((name) => !labels.includes(name));
    if (lost.length) wrong.push(`Referred to, but nothing is labelled so: ${lost.join(", ")}`);
    const unseen = labels.filter((label) => /^(fig|tab|tbl)/i.test(label) && !refs.includes(label));
    if (unseen.length) look.push(`The text never refers to ${unseen.join(", ")}`);
  } else {
    // Named by Quarto or pandoc-crossref, or numbered by hand.
    const labels = [...text.matchAll(/\{[^}\n]*#((?:fig|tbl|tab)[:-][\w-]+)/g)].map(([, label]) => label);
    const refs = citedIn(text, tex).filter((key) => CROSS.test(key));
    const lost = [...new Set(refs)].filter((key) => /^(fig|tbl|tab)/.test(key) && !labels.includes(key));
    if (lost.length) wrong.push(`Referred to, but nothing is labelled so: ${lost.join(", ")}`);
    const unseen = labels.filter((label) => !refs.includes(label));
    if (unseen.length) look.push(`The text never refers to ${unseen.join(", ")}`);
    if (!labels.length) {
      const captions = [...text.matchAll(/!\[\W*(?:Figure|Fig\.?)\s+(\d+)/gi)].map(([, number]) => number);
      const without = text.replace(/!\[[^\]]*\]/g, "");
      const missed = captions.filter((number) => !new RegExp(`\\bFig(?:ure|s?\\.?|ures)\\s*(?:\\d+\\w?\\s*(?:,|and|–|-)\\s*)*${number}(?!\\d)`, "i").test(without));
      if (missed.length) look.push(`The text never refers to Figure ${missed.join(", ")}`);
    }
  }
  const bare = tex ? 0 : [...text.matchAll(/!\[\s*\]\(/g)].length;
  if (bare) look.push(`${plural(bare, "picture has", "pictures have")} no caption`);

  // ── What is left over ──
  const left = [...text.matchAll(/\b(TODO|FIXME|TBD|XXX+|lorem ipsum)\b|\[(citation needed|cite|ref|refs?\?|add [^\]]{1,40}|insert [^\]]{1,40}|\?+)\](?!\()|(?<=\s)\?\?(?=[\s.,])/gi)].map(([one]) => one);
  if (left.length) wrong.push(`Still to be done: ${[...new Set(left)].join(", ")}`);

  // ── Numbers ──
  const impossible = [...said.matchAll(/\bp\s*(?:=|<)\s*0?\.0+(?!\d)/gi)].map(([one]) => one);
  if (impossible.length) wrong.push(`No p-value is nought. Write p < 0.001: ${[...new Set(impossible)].join(", ")}`);
  if (/\bp\s*[<>]\s*0?\.05\b/i.test(said)) look.push("It gives p as above or below 0.05. Give the value itself, with the effect and its interval");
  if (/\bp\s*[=<]\s*0?\.\d/i.test(said) && !/\b(CI|confidence interval|credible interval|effect size|Cohen|odds ratio|hazard ratio|risk ratio|η|eta.squared|R2|R²|d\s*=)/i.test(said)) look.push("It gives p-values, but neither an effect's size nor an interval");
  if (/\bprove[sd]?\b/i.test(said)) look.push('It says "prove". Data support or contradict');
  if (/\b(marginally|approached|trend(?:ed|ing)? towards?|borderline)\s+(?:\w+\s+)?significan/i.test(said)) look.push("Something is nearly significant. It is or it isn't: give the estimate and its interval");

  // ── Abbreviations that are never written out ──
  const uses = new Map();
  for (const [short] of said.matchAll(/\b[A-Z][A-Z0-9]{1,5}s?\b/g)) {
    const one = short.replace(/s$/, "");
    if (/[A-Z].*[A-Z]/.test(one) && !KNOWN.has(one)) uses.set(one, (uses.get(one) ?? 0) + 1);
  }
  const unsaid = [...uses].filter(([one, times]) => times > 1 && !new RegExp(`[([][^()[\\]]*\\b${one}s?\\b[^()[\\]]*[)\\]]|\\b${one}s?\\s*[([]`).test(said)).map(([one]) => one);
  if (unsaid.length) look.push(`Used and never written out: ${unsaid.join(", ")}`);

  // ── Its parts ──
  const sections = sectionsOf(text, tex).map(({ title, text: body }) => ({ title, words: count(prose(body, tex)) }));
  const has = (pattern) => sections.some(({ title }) => pattern.test(title));
  if (has(/method|result/i)) {
    if (!has(/abstract|summary/i)) look.push("It has no abstract");
    if (!/\blimitation/i.test(said)) look.push("It doesn't say what its limitations are");
    if (!/data (?:and (?:code|materials) )?availab|code availab|available (?:at|from|on|upon)|github\.com|zenodo|osf\.io|figshare|dryad/i.test(text)) look.push("It doesn't say where the data and the code are");
  }
  const abstract = sections.find(({ title }) => /^abstract$/i.test(title));
  if (abstract?.words > 300) look.push(`The abstract has ${abstract.words} words. Most journals take 150 to 300`);
  const long = said.split(/(?<=[.!?])\s+(?=[\p{Lu}])|\n{2,}/u).map((sentence) => ({ sentence, words: count(sentence) })).filter(({ words }) => words > 45);
  if (long.length) look.push(`${plural(long.length, "sentence has", "sentences have")} over 45 words, the first: "${long[0].sentence.trim().replace(/\s+/g, " ").slice(0, 90)}…"`);

  return { file: path, words: count(said), sections, citations: { cited: new Set(cited).size, times: cited.length, entries: entries.size }, pictures: new Set(pictures).size, wrong, look };
}

const told = ({ file, words, sections, citations, pictures, wrong, look }) =>
  [
    `${file}: ${words.toLocaleString("en")} words, ${plural(citations.cited, "paper")} cited, ${plural(pictures, "picture")}`,
    ...(sections.length ? [sections.map((section) => `  ${section.title}: ${section.words.toLocaleString("en")}`).join("\n")] : []),
    ...(wrong.length ? [`To fix:\n${wrong.map((one) => `- ${one}.`).join("\n")}`] : []),
    ...(look.length ? [`To look at:\n${look.map((one) => `- ${one}.`).join("\n")}`] : []),
    ...(wrong.length || look.length ? [] : ["Nothing to fix that a program can see. Now read it."]),
  ].join("\n\n");

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { json: { type: "boolean" } } });
  const [paper, ...bibs] = positionals;
  if (!paper) {
    console.error("node check-paper.mjs paper.md [refs.bib …] [--json]");
    process.exitCode = 2;
  } else {
    try {
      const found = await checkPaper(resolve(paper), bibs.map((bib) => resolve(bib)));
      console.log(values.json ? JSON.stringify(found, null, 2) : told({ ...found, file: paper }));
      if (found.wrong.length) process.exitCode = 1;
    } catch (error) {
      console.error(error.code === "ENOENT" ? `${error.path} isn't there` : error.message);
      process.exitCode = 2;
    }
  }
}
