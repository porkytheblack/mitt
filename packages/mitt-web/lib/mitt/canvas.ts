import { FRAME, paint, type Pose } from "./draw";
import { INK, type Ink } from "./ink";
import { MITT, wayOf, type Glove } from "./gloves";
import { stillOf, type Mood } from "./moods";

// A pose on a canvas, one canvas pixel to each of the glove's own.

type Colour = readonly [number, number, number, number];

const bytes = (value: string): Colour => {
  if (value.startsWith("#")) return [parseInt(value.slice(1, 3), 16), parseInt(value.slice(3, 5), 16), parseInt(value.slice(5, 7), 16), 255];
  const [red = 0, green = 0, blue = 0, alpha = 1] = value.slice(value.indexOf("(") + 1, -1).split(",").map(Number);
  return [red, green, blue, Math.round(alpha * 255)];
};
/** Each glove's own paint, worked out once. */
const PAINTS = new Map<Glove, ReadonlyMap<Ink, Colour>>();
const paintOf = (glove: Glove): ReadonlyMap<Ink, Colour> => {
  let paints = PAINTS.get(glove);
  if (!paints) PAINTS.set(glove, (paints = new Map(Object.entries({ ...INK, ...glove.inks }).flatMap(([ink, value]) => (value ? [[ink as Ink, bytes(value)] as const] : [])))));
  return paints;
};

/** `thread`: the colour of its cuff's stitches, for one that isn't its own. */
export function draw(canvas: HTMLCanvasElement, pose: Pose, grounded: boolean, thread?: string, glove: Glove = MITT): void {
  const context = canvas.getContext("2d");
  if (!context) return;
  const picture = paint(pose, grounded, glove.dress);
  const image = context.createImageData(picture.width, picture.height);
  const paints = paintOf(glove);
  const stitches = thread ? bytes(thread) : undefined;
  for (let y = 0; y < picture.height; y++) {
    for (let x = 0; x < picture.width; x++) {
      const ink = picture.at(x, y);
      const colour = ink === "X" && stitches ? stitches : paints.get(ink);
      if (colour) image.data.set(colour, (y * picture.width + x) * 4);
    }
  }
  context.putImageData(image, 0, 0);
}

/** A mood's still picture as a PNG in an address, `scale` pixels to each of the glove's own: for where there is no canvas. */
export function pictureOf(mood: Mood, scale: number, glove: Glove = MITT): string {
  const canvas = (size: number) => Object.assign(document.createElement("canvas"), { width: FRAME.width * size, height: FRAME.height * size });
  const [small, large] = [canvas(1), canvas(scale)];
  draw(small, stillOf(wayOf(glove, mood)), false, undefined, glove);
  const context = large.getContext("2d");
  if (context) {
    context.imageSmoothingEnabled = false;
    context.drawImage(small, 0, 0, large.width, large.height);
  }
  return large.toDataURL("image/png");
}
