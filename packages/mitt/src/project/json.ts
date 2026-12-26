/**
 * What a file's JSON holds. When it can't be read, the reason leaves out the
 * piece of the text the engine quotes: in a config, that may be part of a key.
 */
export function parseJson(text: string, file: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${file} isn't valid JSON: ${message.replace(/, (?:\.\.\.)?".*$/s, "")}`);
  }
}
