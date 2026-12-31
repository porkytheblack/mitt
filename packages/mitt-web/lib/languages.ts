const ENGLISH = new Intl.DisplayNames(["en"], { type: "language" });

/** "Italian". */
export const languageName = (tag: string): string => ENGLISH.of(tag) ?? tag;

/** "Italian · Italiano": as English calls it, and as its speakers do, where that is another word. */
export function languageLabel(tag: string): string {
  const name = languageName(tag);
  const own = new Intl.DisplayNames([tag], { type: "language" }).of(tag);
  return own && own !== tag && own.toLowerCase() !== name.toLowerCase() ? `${name} · ${own[0]!.toLocaleUpperCase(tag)}${own.slice(1)}` : name;
}

/** The languages to choose from, by their names. */
export const byName = (tags: ReadonlyArray<string>): Array<readonly [tag: string, label: string]> =>
  tags.map((tag) => [tag, languageLabel(tag)] as const).sort(([, one], [, other]) => one.localeCompare(other, "en"));
