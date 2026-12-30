// The things of a call, in the glove's own inks (lib/mitt/ink.ts). Digits are
// the rows of the microphone that light up with a voice.

export const MICROPHONE = [
  "..KKKKK..",
  ".K00000K.",
  "K0K0K0K0K",
  "K1111111K",
  "K1K1K1K1K",
  "K2222222K",
  "K2K2K2K2K",
  "K3333333K",
  "K3K3K3K3K",
  ".KNNNNNK.",
  "..KKKKK..",
  "...KNK...",
  "...KNK...",
  "...KNK...",
  ".KKKNKKK.",
  "KNNNNNNNK",
  "KKKKKKKKK",
] as const;

/** Off its head, on the floor. */
export const HEADSET = ["...KKKKKK...", "..KAAAAAAK..", ".KNKKKKKKNK.", ".KNK....KNK.", "KppK....KppK", "KpqK....KpqK", ".KKK....KKK."] as const;

export const PLANES = {
  level: ["KK.........", "KQKKK......", ".KQQQKKKK..", ".KQQQQQQQKK", "..KAAAAKKK.", "..KAKKK....", "..KK......."],
  up: ["........KKK", "......KKQK.", "...KKKQQQK.", ".KKQQQQQK..", "KQQQAAQK...", ".KKKKAQK...", "....KAK....", ".....K....."],
  down: [".....KK....", "....KQK....", ".KKKKQQK...", "KQQQQAQK...", ".KKQQQAQK..", "...KKKQQQK.", "......KKQK.", "........KKK"],
} as const;

/** What is passed on: this many lines of it written. */
export const NOTE = (lines: number): string[] => ["KKKKKKKK", "KQQQQQQK", ...[0, 1, 2].flatMap((line) => [line < lines ? (line === 2 ? "KQNNQQQK" : "KQNNNNQK") : "KQQQQQQK", "KQQQQQQK"]), "KKKKKKKK"];

const WORLD = ["....VVV.....VV..", "..VVVVV....VVVV.", ".VVVVV....VVVVVV", "..VVV......VVVV.", "...VV.......VVV.", "....VV.....VV...", "....V.......V..."] as const;
const ROUND = ["..KKKKK..", ".K#####K.", "K#######K", "K#######K", "K#######K", "K#######K", "K#######K", ".K#####K.", "..KKKKK.."] as const;

/** The world, which turns as long as it is looked through. */
export const GLOBE = (turn: number): string[] =>
  ROUND.map((row, y) => [...row].map((ink, x) => (ink === "#" ? (WORLD[y - 1]?.[(x + turn) % 16] === "V" ? "V" : "O") : ink)).join(""));

/** What goes on in the background, on a board: the line it reads is lit. */
export const CLIPBOARD = (beat: number): string[] => {
  const line = (index: number) => (beat % 3 === index ? "KFQVQYYYQFK" : "KFQVQNNNQFK");
  return ["...KKKKK...", "KKKKAAAKKKK", "KFFFKKKFFFK", "KFQQQQQQQFK", line(0), "KFQQQQQQQFK", line(1), "KFQQQQQQQFK", line(2), "KFQQQQQQQFK", "KKKKKKKKKKK"];
};

/** Its thoughts, one after the other: how far each is from the top of its head. */
export const DOTS: ReadonlyArray<readonly [across: number, up: number]> = [[4, -4], [8, -8], [14, -11]];
