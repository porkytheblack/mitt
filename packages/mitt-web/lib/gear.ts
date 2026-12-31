/** The size of a tooth: gears mesh when they share it. */
export const TOOTH = 2.2;

/** How far from its middle a gear meets another. */
export const reachOf = (teeth: number): number => (TOOTH * teeth) / 2;

/** The outline of a gear around 0,0 with a hole in it, one tooth pointing right. */
export function gearPath(teeth: number, hole: number): string {
  const [tip, root] = [reachOf(teeth) + 0.85 * TOOTH, reachOf(teeth) - 1.05 * TOOTH];
  const at = (radius: number, turn: number) => {
    const angle = (turn * 2 * Math.PI) / teeth;
    return `${(radius * Math.cos(angle)).toFixed(2)} ${(radius * Math.sin(angle)).toFixed(2)}`;
  };
  const corners = Array.from({ length: teeth }, (_, tooth) => [at(root, tooth - 0.3), at(tip, tooth - 0.14), at(tip, tooth + 0.14), at(root, tooth + 0.3)]).flat();
  return `M${corners.join("L")}ZM${hole} 0A${hole} ${hole} 0 1 0 ${-hole} 0A${hole} ${hole} 0 1 0 ${hole} 0Z`;
}
