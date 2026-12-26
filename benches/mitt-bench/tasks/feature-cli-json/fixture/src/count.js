/** Lines, words and characters in a text, counted as `wc` does: a line is a newline character. */
export function count(text) {
  return {
    lines: (text.match(/\n/g) ?? []).length,
    words: text.split(/\s+/).filter(Boolean).length,
    chars: [...text].length,
  };
}
