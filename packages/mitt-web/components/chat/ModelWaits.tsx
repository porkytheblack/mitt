import { useNow } from "@/lib/time";
import { goesOn, inTheWay, type ModelWait } from "@/lib/waits";

/** In the busy line, while the model can't be reached: why, when it goes on, and a way to have it try at once. */
export function ModelWaits({ wait, onTryNow }: { wait: ModelWait; onTryNow: () => void }) {
  const now = useNow(1000);
  return (
    <span className="model-waits">
      <span role="status">{inTheWay(wait)}</span>
      <span className="working-time">{goesOn(wait, now)}</span>
      <button type="button" className="link" onClick={onTryNow}>
        Try now
      </button>
    </span>
  );
}
