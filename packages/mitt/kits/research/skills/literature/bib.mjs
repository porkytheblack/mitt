// BibTeX, read and written: what papers.mjs and check-paper.mjs share.

/** A file's entries, in order: `{ type, key, fields }`, with the fields' names in lower case. */
export function readBib(text) {
  const entries = [];
  const problems = [];
  const strings = new Map();
  let at = 0;
  const space = () => {
    while (/[\s,]/.test(text[at] ?? "")) at += 1;
  };
  const word = () => {
    const from = at;
    while (at < text.length && !/[\s{}(),="#]/.test(text[at])) at += 1;
    return text.slice(from, at);
  };
  const braced = (close) => {
    const from = ++at;
    for (let depth = 0; at < text.length; at += 1) {
      if (text[at] === "\\") at += 1;
      else if (!depth && text[at] === close) return text.slice(from, at++);
      else if (text[at] === "{") depth += 1;
      else if (text[at] === "}") depth -= 1;
    }
    throw new Error("it never ends");
  };
  const value = () => {
    let whole = "";
    for (;;) {
      while (/\s/.test(text[at] ?? "")) at += 1;
      if (text[at] === "{") whole += braced("}");
      else if (text[at] === '"') whole += braced('"');
      else {
        const name = word();
        whole += strings.get(name.toLowerCase()) ?? name;
      }
      while (/\s/.test(text[at] ?? "")) at += 1;
      if (text[at] !== "#") return whole;
      at += 1;
    }
  };
  for (const { index, 0: start, 1: kind } of text.matchAll(/@(\w+)\s*[{(]/g)) {
    if (index < at) continue;
    at = index + start.length;
    const type = kind.toLowerCase();
    if (type === "comment" || type === "preamble") {
      at -= 1;
      try {
        braced(start.at(-1) === "(" ? ")" : "}");
      } catch {
        // A comment needn't be closed: what follows it is read.
        at = index + start.length;
      }
      continue;
    }
    let key = "";
    try {
      space();
      if (type !== "string") key = word();
      const fields = {};
      for (space(); at < text.length && !/[})]/.test(text[at]); space()) {
        const name = word().toLowerCase();
        while (/\s/.test(text[at] ?? "")) at += 1;
        if (!name || text[at] !== "=") throw new Error(`it can't be read after "${name || Object.keys(fields).at(-1) || key}"`);
        at += 1;
        fields[name] = value().replace(/\s+/g, " ").trim();
      }
      if (at >= text.length) throw new Error("it never ends");
      at += 1;
      if (type === "string") for (const [name, text] of Object.entries(fields)) strings.set(name, text);
      else entries.push({ type, key, fields });
    } catch (error) {
      problems.push(`${key || `The entry at character ${index}`}: ${error.message}`);
      at = index + start.length;
    }
  }
  return { entries, problems };
}

/** Text as it reads, without LaTeX: for comparing, not for showing. */
export const plain = (text = "") =>
  text
    .replace(/\\(?:emph|textit|textbf|textsc|mathrm|text)\s*\{/g, "{")
    .replace(/\\[`'^"~=.uvHtcdbkr]\s*\{?\\?([A-Za-z])\}?/g, "$1")
    .replace(/\\(ss|ae|AE|oe|OE|aa|AA|o|O|l|L)\b\s*/g, (_, name) => ({ ss: "ss", aa: "a", AA: "A" })[name] ?? name)
    .replace(/\\([&%$#_{}])/g, "$1")
    .replace(/[{}$]/g, "")
    .replace(/~/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Its words, for finding out whether two texts are the same but for how they are written. */
export const words = (text) =>
  plain(text)
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[øØ]/g, "o")
    .replace(/ß/g, "ss")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];

/** From 0 (nothing in common) to 1 (the same words). */
export function alike(a, b) {
  const [one, other] = [words(a), words(b)];
  if (!one.length || !other.length) return 0;
  const left = [...other];
  const shared = one.filter((word) => {
    const found = left.indexOf(word);
    if (found >= 0) left.splice(found, 1);
    return found >= 0;
  }).length;
  return (2 * shared) / (one.length + other.length);
}

const escaped = (text) => text.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim().replace(/(?<!\\)([&%#_$])/g, "\\$1");

/** A key like `kucsko2013nanometre`: the first author, the year and the first word that says something. */
export function keyOf({ authors = [], year, title = "" }) {
  const [author = "anon"] = words(authors[0]?.family ?? "").slice(-1);
  const first = words(title).find((word) => word.length > 3 && !/^(with|from|that|this|what|when|where|does|have|into|over|under|their|using|towards?)$/.test(word));
  return `${author}${year ?? ""}${first ?? ""}`;
}

const TYPES = { "journal-article": "article", article: "article", review: "article", letter: "article", "proceedings-article": "inproceedings", book: "book", monograph: "book", "edited-book": "book", "book-chapter": "incollection", dissertation: "phdthesis", report: "techreport", preprint: "misc", "posted-content": "misc", dataset: "misc" };

/** A paper as papers.mjs finds it, as an entry. */
export function writeBib(paper, key = keyOf(paper)) {
  const type = paper.arxiv && !paper.venue ? "misc" : (TYPES[paper.type] ?? (paper.venue ? "article" : "misc"));
  const venue = { article: "journal", inproceedings: "booktitle", incollection: "booktitle" }[type];
  const fields = {
    author: (paper.authors ?? []).map(({ family, given }) => (family ? (given ? `${family}, ${given}` : `{${family}}`) : "")).filter(Boolean).map(escaped).join(" and "),
    // Braced twice, so that no style changes the case of a name or a formula.
    title: paper.title && `{${escaped(paper.title)}}`,
    ...(venue ? { [venue]: paper.venue && escaped(paper.venue) } : {}),
    ...(type === "phdthesis" ? { school: paper.venue && escaped(paper.venue) } : {}),
    year: paper.year && String(paper.year),
    volume: paper.volume,
    number: paper.issue,
    pages: paper.pages?.replace(/\s*[-–—]+\s*/g, "--"),
    publisher: paper.publisher && type !== "article" ? escaped(paper.publisher) : undefined,
    ...(paper.arxiv ? { eprint: paper.arxiv, archiveprefix: "arXiv" } : {}),
    doi: paper.doi,
    url: paper.doi ? undefined : paper.url,
  };
  return `@${type}{${key},\n${Object.entries(fields).filter(([, text]) => text).map(([name, text]) => `  ${name} = {${text}},`).join("\n")}\n}\n`;
}
