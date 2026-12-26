// How long a text is and how it reads: node measure.mjs <file>
import { readFile } from "node:fs/promises";

const WORDS_PER_MINUTE = 230;

const file = process.argv[2];
if (!file) {
  console.error("node measure.mjs <file>");
  process.exit(2);
}

const written = await readFile(file, "utf8").catch((error) => {
  console.error(`${file} can't be read: ${error.message}`);
  process.exit(1);
});
const text = written
  // Blank lines take a code block's place, so the lines after it keep their numbers.
  .replace(/^```[\s\S]*?^```/gm, (block) => block.replace(/[^\n]/g, ""))
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
  .replace(/[*_`#>|]/g, "");

const words = (part) => part.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)?.length ?? 0;
const count = (number, what) => `${number} ${what}${number === 1 ? "" : "s"}`;
const lineAt = (index) => text.slice(0, index).split("\n").length;
// A sentence ends at its mark, or with its paragraph, heading or list item.
const sentences = [...text.matchAll(/\S(?:(?!\n\s*(?:\n|[-+\d]))[^.!?])*[.!?]*/g)]
  .map(({ 0: sentence, index }) => ({ line: lineAt(index), words: words(sentence), text: sentence.replace(/^([-+]|\d+[.)])\s+/, "").replace(/\s+/g, " ") }))
  .filter((sentence) => sentence.words > 0);

const total = words(text);
console.log(`${count(total, "word")} in ${count(sentences.length, "sentence")}, ${(total / Math.max(sentences.length, 1)).toFixed(1)} each. About ${Math.max(1, Math.round(total / WORDS_PER_MINUTE))} min to read.`);
for (const { line, words: long, text: sentence } of sentences.sort((a, b) => b.words - a.words).slice(0, 5)) {
  console.log(`line ${line}: ${count(long, "word")}: ${sentence.length > 110 ? `${sentence.slice(0, 109)}…` : sentence}`);
}
