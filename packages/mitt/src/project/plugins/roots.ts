/** The folder something came with: a plugin's, or a kit's. */
export interface Root {
  readonly root: string;
  /** Set for a kit: its id. */
  readonly kit?: string;
}

const PLUGIN_ROOT = /\$\{(?:CLAUDE|MITT)_PLUGIN_ROOT\}/g;
const KIT_ROOT = /\$\{KIT_ROOT\}/g;

/**
 * `${CLAUDE_PLUGIN_ROOT}` (or `${MITT_PLUGIN_ROOT}`) in what a plugin
 * brings is its folder, and in what a kit brings so is `${KIT_ROOT}`. Nothing
 * else is filled in, and nothing is read from the environment. What came with
 * neither stays as it is.
 */
export function fillRoot(text: string, from: Root | undefined): string {
  if (!from) return text;
  // Given as a function, so a `$` in the folder's name stays as it is.
  const filled = text.replace(PLUGIN_ROOT, () => from.root);
  return from.kit === undefined ? filled : filled.replace(KIT_ROOT, () => from.root);
}
