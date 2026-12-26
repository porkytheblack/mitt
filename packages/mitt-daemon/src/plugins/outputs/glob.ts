/**
 * Whether a result's name fits a pattern such as `*.glb`. As in a .gitignore,
 * a pattern without a `/` is about the last part of the name, wherever it is.
 * `*` and `?` stay within a part, `**` goes across them, `{png,jpg}` is
 * either. Capitals don't matter.
 */
export function fitsGlob(name: string, glob: string): boolean {
  const pattern = glob.replace(/^\.?\//, "");
  return regexpOf(pattern).test(pattern.includes("/") ? name : name.slice(name.lastIndexOf("/") + 1));
}

const escaped = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

function regexpOf(glob: string): RegExp {
  const source = glob.replace(/\*\*\/|\*\*|\*+|\?|\{[^{}]*\}|[^*?{]+|\{/g, (part) => {
    if (part === "**/") return "(?:.*/)?";
    if (part === "**") return ".*";
    if (part.startsWith("*")) return "[^/]*";
    if (part === "?") return "[^/]";
    if (part.startsWith("{") && part.endsWith("}")) return `(?:${part.slice(1, -1).split(",").map(escaped).join("|")})`;
    return escaped(part);
  });
  return new RegExp(`^${source}$`, "is");
}
