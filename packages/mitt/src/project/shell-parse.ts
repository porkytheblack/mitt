/**
 * Enough of bash's grammar to decide a command line by what it runs and
 * touches: words with their quoting, commands and the operators between them,
 * redirects, and here-documents whose text bash won't run. Anything this does
 * not follow (substitutions, subshells, control structures) makes the line
 * opaque, and an opaque line is never decided as safe.
 */

/** A word written so that a shell takes it as it is. */
export const shellQuote = (word: string): string => `'${word.replace(/'/g, `'\\''`)}'`;

/** The same, left as it is where a shell takes it for one word anyway. */
export const shellWord = (word: string): string => (/^[\w@%+=:,./-]+$/.test(word) ? word : shellQuote(word));

export interface Word {
  /** The word after quote removal. */
  readonly text: string;
  /** Has an unquoted `*`, `?`, `[` or `{a,b}`: bash may expand it to several paths. */
  readonly glob: boolean;
  /** Starts with an unquoted `~`. */
  readonly tilde: boolean;
  /** Has a parameter expansion (`$VAR`, `${…}`) or ANSI-C quoting: its value is not known here. */
  readonly expands: boolean;
}

export interface Redirect {
  /** `>`, `>>`, `>|`, `&>`, `&>>`, `>&`, `<`, `<>`, `<&`, `<<<`, or `<<` for a here-document. */
  readonly op: string;
  /** The file it opens; undefined when it duplicates or closes a descriptor (`2>&1`, `>&-`), and for a here-document. */
  readonly target?: Word;
  /** A here-document's text: what the command reads on its input. */
  readonly text?: string;
}

export interface Command {
  /** The command's own text in the line, for matching permission patterns. */
  readonly raw: string;
  /** `NAME=value` words before the program. */
  readonly assignments: ReadonlyArray<Word>;
  /** The program and its arguments. */
  readonly words: ReadonlyArray<Word>;
  readonly redirects: ReadonlyArray<Redirect>;
  /** The operator after this command: `&&`, `||`, `;`, `|`, `&` or end of line. */
  readonly next?: string;
}

export type ParsedLine =
  | { readonly commands: ReadonlyArray<Command> }
  | { readonly opaque: string };

class Opaque extends Error {}

const RESERVED = new Set([
  "if", "then", "else", "elif", "fi", "for", "while", "until", "do", "done", "case", "esac",
  "function", "select", "coproc", "time", "!", "[[", "]]", "{", "}",
]);

const NAME_START = /[A-Za-z_]/;
const NAME_CHAR = /[A-Za-z0-9_]/;
const SPECIAL_PARAM = /[0-9?$!#*@-]/;

export function parseShell(source: string): ParsedLine {
  try {
    return { commands: parse(source) };
  } catch (error) {
    if (error instanceof Opaque) return { opaque: error.message };
    throw error;
  }
}

function parse(source: string): Command[] {
  const commands: Command[] = [];
  let assignments: Word[] = [];
  let words: Word[] = [];
  let redirects: Redirect[] = [];
  let commandStart = -1;
  let commandEnd = 0;
  let pendingRedirect: string | undefined;
  /** Here-documents opened on this line, whose text starts on the next. */
  let heredocs: Array<{ delimiter: string; quoted: boolean; tabs: boolean; redirect: { op: string; text?: string } }> = [];

  // The word being read.
  let text = "";
  let inWord = false;
  let glob = false;
  let tilde = false;
  let expands = false;
  let quotedAt = -1; // length of `text` when the first quote opened

  const startWord = (at: number) => {
    if (!inWord) {
      inWord = true;
      if (commandStart < 0) commandStart = at;
    }
  };

  const endWord = () => {
    if (!inWord) return;
    const word: Word = { text, glob, tilde, expands };
    const quoted = quotedAt >= 0;
    if (pendingRedirect) {
      const op = pendingRedirect;
      pendingRedirect = undefined;
      // `>&2`, `2>&1`, `<&0`, `>&-`: a descriptor, not a file.
      if ((op === ">&" || op === "<&") && !quoted && /^(\d+|-)$/.test(text)) redirects.push({ op });
      else redirects.push({ op, target: word });
    } else if (words.length === 0) {
      const eq = text.indexOf("=");
      const isAssignment = eq > 0 && (quotedAt < 0 || quotedAt > eq) && NAME_START.test(text[0]!) && [...text.slice(0, eq)].every((c) => NAME_CHAR.test(c));
      if (isAssignment) assignments.push(word);
      else if (!quoted && assignments.length === 0 && RESERVED.has(text)) throw new Opaque(`it uses \`${text}\`, which this check does not follow`);
      else words.push(word);
    } else {
      words.push(word);
    }
    text = "";
    inWord = false;
    glob = tilde = expands = false;
    quotedAt = -1;
  };

  const endCommand = (next?: string) => {
    endWord();
    if (pendingRedirect) throw new Opaque("a redirect has no target");
    if (words.length || assignments.length || redirects.length) {
      commands.push({ raw: source.slice(commandStart, commandEnd).trim(), assignments, words, redirects, ...(next ? { next } : {}) });
    } else if (next && next !== "\n" && next !== ";") {
      throw new Opaque(`\`${next}\` has no command before it`);
    }
    assignments = [];
    words = [];
    redirects = [];
    commandStart = -1;
  };

  const startRedirect = (op: string, at: number) => {
    // `2>`: digits right before the operator name the descriptor, not a word.
    if (inWord && quotedAt < 0 && /^\d+$/.test(text)) {
      text = "";
      inWord = false;
    } else {
      endWord();
    }
    if (pendingRedirect) throw new Opaque("a redirect has no target");
    if (commandStart < 0) commandStart = at;
    pendingRedirect = op;
  };

  /**
   * `<<word` or `<<-word` at `i`. The text follows on the next line, up to a
   * line that is the word alone. With the word unquoted bash expands the text,
   * so a substitution in it makes the line opaque.
   */
  const hereDocument = (i: number): number => {
    const tabs = source[i + 2] === "-";
    startRedirect("<<", i);
    pendingRedirect = undefined;
    let j = i + (tabs ? 3 : 2);
    while (source[j] === " " || source[j] === "\t") j++;
    let delimiter = "";
    let quoted = false;
    while (j < source.length && !" \t\n;&|<>()".includes(source[j]!)) {
      const d = source[j]!;
      if (d === "'" || d === '"') {
        const close = source.indexOf(d, j + 1);
        if (close < 0) throw new Opaque("a quote is not closed");
        delimiter += source.slice(j + 1, close);
        quoted = true;
        j = close + 1;
      } else if (d === "\\") {
        delimiter += source[j + 1] ?? "";
        quoted = true;
        j += 2;
      } else if (d === "$" || d === "`") {
        throw new Opaque("a here-document's word expands");
      } else {
        delimiter += d;
        j++;
      }
    }
    if (!delimiter) throw new Opaque("a here-document has no word to end it");
    const redirect: { op: string; text?: string } = { op: "<<" };
    redirects.push(redirect);
    heredocs.push({ delimiter, quoted, tabs, redirect });
    commandEnd = j;
    return j;
  };

  /** The text of the line's here-documents, from `start`. Returns the index after the last one's closing line. */
  const hereText = (start: number): number => {
    let at = start;
    for (const doc of heredocs) {
      const lines: string[] = [];
      for (;;) {
        if (at >= source.length) throw new Opaque("a here-document is not closed");
        const newline = source.indexOf("\n", at);
        const end = newline < 0 ? source.length : newline;
        let line = source.slice(at, end);
        at = end + 1;
        if (doc.tabs) line = line.replace(/^\t+/, "");
        if (line === doc.delimiter) break;
        lines.push(line);
      }
      const text = lines.join("\n");
      if (!doc.quoted && /\$\(|`/.test(text)) throw new Opaque("it uses command substitution in a here-document");
      doc.redirect.text = text;
    }
    heredocs = [];
    return at;
  };

  /** `$…` at `i`, inside or outside double quotes. Returns the index after it. */
  const dollar = (i: number, inDouble: boolean): number => {
    const next = source[i + 1];
    if (next === "(") throw new Opaque("it uses command substitution `$(…)`");
    if (next === "{") {
      const close = source.indexOf("}", i + 2);
      if (close < 0) throw new Opaque("a `${` is not closed");
      const inner = source.slice(i + 2, close);
      if (inner.includes("$(") || inner.includes("`")) throw new Opaque("it uses command substitution `$(…)`");
      expands = true;
      text += source.slice(i, close + 1);
      return close + 1;
    }
    if (!inDouble && (next === "'" || next === '"')) {
      // $'…' (ANSI-C) and $"…" (locale): the value is not worth reproducing here.
      expands = true;
      return i + 1;
    }
    if (next !== undefined && (NAME_START.test(next) || SPECIAL_PARAM.test(next))) {
      expands = true;
      let end = i + 2;
      if (NAME_START.test(next)) while (end < source.length && NAME_CHAR.test(source[end]!)) end++;
      text += source.slice(i, end);
      return end;
    }
    text += "$";
    return i + 1;
  };

  let i = 0;
  while (i < source.length) {
    const c = source[i]!;

    if (c === "\\") {
      if (source[i + 1] === "\n") { i += 2; continue; }
      startWord(i);
      if (i + 1 < source.length) text += source[i + 1];
      i += 2;
      commandEnd = i;
      continue;
    }

    if (c === "'") {
      startWord(i);
      if (quotedAt < 0) quotedAt = text.length;
      const close = source.indexOf("'", i + 1);
      if (close < 0) throw new Opaque("a quote is not closed");
      text += source.slice(i + 1, close);
      i = close + 1;
      commandEnd = i;
      continue;
    }

    if (c === '"') {
      startWord(i);
      if (quotedAt < 0) quotedAt = text.length;
      let j = i + 1;
      for (;;) {
        if (j >= source.length) throw new Opaque("a quote is not closed");
        const d = source[j]!;
        if (d === '"') break;
        if (d === "`") throw new Opaque("it uses command substitution with backquotes");
        if (d === "\\" && j + 1 < source.length && '$`"\\\n'.includes(source[j + 1]!)) {
          if (source[j + 1] !== "\n") text += source[j + 1];
          j += 2;
          continue;
        }
        if (d === "$") { j = dollar(j, true); continue; }
        text += d;
        j++;
      }
      i = j + 1;
      commandEnd = i;
      continue;
    }

    if (c === "`") throw new Opaque("it uses command substitution with backquotes");

    if (c === "$") {
      startWord(i);
      i = dollar(i, false);
      commandEnd = i;
      continue;
    }

    if (c === " " || c === "\t") { endWord(); i++; continue; }

    if (c === "#" && !inWord) {
      const newline = source.indexOf("\n", i);
      i = newline < 0 ? source.length : newline;
      continue;
    }

    if (c === "\n" || c === ";") {
      if (c === ";" && source[i + 1] === ";") throw new Opaque("it uses `;;`, which this check does not follow");
      endCommand(c);
      i = c === "\n" && heredocs.length ? hereText(i + 1) : i + 1;
      continue;
    }

    if (c === "&") {
      if (source[i + 1] === "&") { endCommand("&&"); i += 2; continue; }
      if (source[i + 1] === ">") {
        const op = source[i + 2] === ">" ? "&>>" : "&>";
        startRedirect(op, i);
        i += op.length;
        continue;
      }
      endCommand("&");
      i++;
      continue;
    }

    if (c === "|") {
      if (source[i + 1] === "|") { endCommand("||"); i += 2; continue; }
      endCommand("|");
      i += source[i + 1] === "&" ? 2 : 1;
      continue;
    }

    if (c === "(" || c === ")") throw new Opaque("it uses a subshell or grouping");

    if (c === ">") {
      const op = source[i + 1] === ">" ? ">>" : source[i + 1] === "|" ? ">|" : source[i + 1] === "&" ? ">&" : source[i + 1] === "(" ? ">(" : ">";
      if (op === ">(") throw new Opaque("it uses process substitution");
      startRedirect(op, i);
      i += op.length;
      continue;
    }

    if (c === "<") {
      if (source[i + 1] === "<" && source[i + 2] === "<") { startRedirect("<<<", i); i += 3; continue; }
      if (source[i + 1] === "<") { i = hereDocument(i); continue; }
      if (source[i + 1] === "(") throw new Opaque("it uses process substitution");
      const op = source[i + 1] === "&" ? "<&" : source[i + 1] === ">" ? "<>" : "<";
      startRedirect(op, i);
      i += op.length;
      continue;
    }

    // An ordinary character.
    startWord(i);
    if (c === "~" && text === "") tilde = true;
    if (c === "*" || c === "?" || c === "[") glob = true;
    if (c === "{" && /^\{[^{}]*(,|\.\.)[^{}]*\}/.test(source.slice(i))) glob = true;
    text += c;
    i++;
    commandEnd = i;
  }
  endCommand();
  if (heredocs.length) throw new Opaque("a here-document is not closed");
  return commands;
}
