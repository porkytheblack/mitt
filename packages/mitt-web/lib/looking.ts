import { useEffect, useState } from "react";

/**
 * What `read` answers, for as long as someone looks. It is asked again when
 * they come back to the window: what is missing they may have put right
 * elsewhere, such as in a terminal. `read` must stay the same function.
 */
export function useWhileLooking<T>(looking: boolean, read: () => Promise<T>): T | undefined {
  const [found, setFound] = useState<T>();
  useEffect(() => {
    if (!looking) return;
    let live = true;
    const look = () => void read().then((answer) => live && setFound(answer), () => undefined);
    look();
    window.addEventListener("focus", look);
    return () => {
      live = false;
      window.removeEventListener("focus", look);
    };
  }, [looking, read]);
  return found;
}
