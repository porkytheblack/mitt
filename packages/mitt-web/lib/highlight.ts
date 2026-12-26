import type { HighlighterGeneric } from "shiki";

// Syntax colour through CSS variables (--sh-*), so the same markup follows the
// theme. Shiki and each grammar load on first use.

type Highlighter = HighlighterGeneric<string, string>;
let highlighter: Promise<Highlighter> | undefined;

const ALIASES: Record<string, string> = {
  ts: "typescript", js: "javascript", sh: "bash", shell: "bash", zsh: "bash", console: "bash", py: "python",
  rs: "rust", yml: "yaml", md: "markdown", golang: "go", "c++": "cpp", rb: "ruby", kt: "kotlin",
};

async function load(): Promise<Highlighter> {
  const [{ createHighlighter }, { createCssVariablesTheme }] = await Promise.all([import("shiki"), import("shiki/core")]);
  const theme = createCssVariablesTheme({ name: "mitt", variablePrefix: "--sh-", fontStyle: true });
  return createHighlighter({ themes: [theme], langs: [] }) as Promise<Highlighter>;
}

const cache = new Map<string, string>();

/** HTML for the code, or undefined when the language is unknown. */
export async function highlight(code: string, language: string | undefined): Promise<string | undefined> {
  if (!language) return undefined;
  const lang = ALIASES[language.toLowerCase()] ?? language.toLowerCase();
  const key = `${lang}\u0000${code}`;
  const hit = cache.get(key);
  if (hit) return hit;
  highlighter ??= load();
  const shiki = await highlighter;
  if (!shiki.getLoadedLanguages().includes(lang)) {
    try {
      await shiki.loadLanguage(lang as Parameters<Highlighter["loadLanguage"]>[0]);
    } catch {
      return undefined;
    }
  }
  const html = shiki.codeToHtml(code, { lang, theme: "mitt" });
  if (cache.size > 300) cache.clear();
  cache.set(key, html);
  return html;
}
