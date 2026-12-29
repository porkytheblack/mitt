import type { Field, Paint } from "./field";

// Letters for signs, three cells wide and five high.

const ROWS: Readonly<Record<string, string>> = {
  A: "010101111101101", B: "110101110101110", C: "011100100100011", D: "110101101101110", E: "111100110100111", F: "111100110100100", G: "011100101101011", H: "101101111101101", I: "111010010010111",
  J: "001001001101010", K: "101101110101101", L: "100100100100111", M: "101111111101101", N: "110101101101101", O: "010101101101010", P: "110101110100100", Q: "010101101110011", R: "110101110101101",
  S: "011100010001110", T: "111010010010010", U: "101101101101111", V: "101101101101010", W: "101101111111101", X: "101101010101101", Y: "101101010010010", Z: "111001010100111",
  "0": "111101101101111", "1": "010110010010111", "2": "110001010100111", "3": "110001010001110", "4": "101101111001001", "5": "111100110001110", "6": "011100111101111", "7": "111001010010010", "8": "111101111101111", "9": "111101111001110",
  " ": "000000000000000",
};

/** Writes on the field. `size` is how many cells a dot is. */
export function letters(field: Field, text: string, x: number, y: number, colour: Paint, size = 1, down = false): void {
  [...text].forEach((letter, index) => {
    const dots = ROWS[letter];
    if (!dots) return;
    const [left, top] = down ? [x, y + index * 6 * size] : [x + index * 4 * size, y];
    for (let dot = 0; dot < 15; dot++) if (dots[dot] === "1") field.rect(left + (dot % 3) * size, top + Math.floor(dot / 3) * size, size, size, colour);
  });
}
