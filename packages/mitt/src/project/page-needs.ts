import { dirname, join, relative } from "node:path";
import type { Workspace } from "./workspace.js";

/** What a page names in its tags: `src="app.js"`, `href='css/site.css'`. */
const NAMED = /<(?:script|link|img|source|video|audio|iframe|a|image|use)\b[^>]*?\s(?:src|href|poster|data-src)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi;
/** An address of its own (`https:`, `//cdn…`, `data:`), a place in the page, or nothing. */
const ELSEWHERE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\?|$)/i;
const MOST = 200;

/**
 * The files beside a web page that it uses: handed over alone, it would
 * arrive without its styles, scripts or pictures. Only those that are there
 * count; a file that is no web page needs none.
 */
export async function neededBy(files: Pick<Workspace["files"], "readFile" | "stat">, page: string): Promise<string[]> {
  if (!/\.html?$/i.test(page)) return [];
  const folder = dirname(page);
  const text = await files.readFile(page, "utf8");
  const named = [...text.matchAll(NAMED)].map(([, double, single]) => (double ?? single ?? "").trim()).filter((name) => !ELSEWHERE.test(name));
  const found = new Set<string>();
  for (const name of new Set(named.slice(0, MOST))) {
    const path = join(folder, pathOf(name));
    if (path !== page && (await files.stat(path).catch(() => undefined))?.isFile()) found.add(relative(folder, path));
  }
  return [...found];
}

/** The path in an address: without what follows `?` or `#`, and with its `%20` read. */
function pathOf(address: string): string {
  const path = address.split(/[?#]/, 1)[0]!;
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}
