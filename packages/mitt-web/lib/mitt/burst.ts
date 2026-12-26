import { INK, type Ink } from "./ink";

// Confetti out of the glove's cuff, for work that took a while. Squares on
// its own pixel grid, thrown up and out, tumbling as they fall.

export const BURST = { width: 132, height: 96, ms: 1_900 } as const;

interface Piece {
  readonly angle: number;
  readonly speed: number;
  readonly drag: number;
  readonly ink: Ink;
  readonly turn: number;
}

const INKS: ReadonlyArray<Ink> = ["Y", "O", "R", "V", "J", "C"];

export function pieces(count = 54, random: () => number = Math.random): Piece[] {
  return Array.from({ length: count }, (_, index) => ({
    angle: -Math.PI / 2 + (random() - 0.5) * 1.9,
    speed: 62 + random() * 88,
    drag: 0.9 + random() * 1.1,
    ink: INKS[index % INKS.length]!,
    turn: random() * 6,
  }));
}

/** Draws the burst `elapsed` ms after it began, thrown from the bottom middle of the canvas. */
export function drawBurst(context: CanvasRenderingContext2D, burst: ReadonlyArray<Piece>, elapsed: number): void {
  const { width, height, ms } = BURST;
  context.clearRect(0, 0, width, height);
  const t = elapsed / 1000;
  context.globalAlpha = Math.min(1, Math.max(0, (ms - elapsed) / 420));
  for (const piece of burst) {
    const reach = (1 - Math.exp(-piece.drag * t)) / piece.drag;
    const x = Math.round(width / 2 + Math.cos(piece.angle) * piece.speed * reach);
    const y = Math.round(height - 4 + Math.sin(piece.angle) * piece.speed * reach + 46 * t * t);
    // Seen flat, then edge on, as it turns.
    const flat = Math.floor(piece.turn + t * 11) % 3;
    context.fillStyle = INK[piece.ink]!;
    context.fillRect(x, y, flat === 1 ? 1 : 2, flat === 2 ? 1 : 2);
  }
  context.globalAlpha = 1;
}
