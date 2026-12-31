import { TOOTH, gearPath, reachOf } from "@/lib/gear";

const [LARGE, SMALL] = [10, 7];
/** The small one stands up and to the right of the large one. */
const SLOPE = -Math.PI / 5;
const LARGE_AT = reachOf(LARGE) + TOOTH;
const APART = reachOf(LARGE) + reachOf(SMALL);
const SMALL_AT = LARGE_AT + APART * Math.cos(SLOPE);
const SMALL_DOWN = reachOf(SMALL) + TOOTH;
const LARGE_DOWN = SMALL_DOWN - APART * Math.sin(SLOPE);
const degrees = (angle: number) => (angle * 180) / Math.PI;
/** The large one has a tooth where they meet, and the small one a gap. */
const LARGE_TURN = degrees(SLOPE);
const SMALL_TURN = degrees(SLOPE) + 180 + 180 / SMALL;

/** Two gears that turn each other: work goes on. */
export function Gears() {
  return (
    <svg className="gears" viewBox={`0 0 ${(SMALL_AT + reachOf(SMALL) + TOOTH).toFixed(1)} ${(LARGE_DOWN + LARGE_AT).toFixed(1)}`} aria-hidden>
      <g transform={`translate(${LARGE_AT} ${LARGE_DOWN}) rotate(${LARGE_TURN})`}>
        <path className="gear" d={gearPath(LARGE, 4.6)} fillRule="evenodd" />
      </g>
      <g transform={`translate(${SMALL_AT} ${SMALL_DOWN}) rotate(${SMALL_TURN})`}>
        <path className="gear" data-small="" d={gearPath(SMALL, 2.8)} fillRule="evenodd" />
      </g>
    </svg>
  );
}
