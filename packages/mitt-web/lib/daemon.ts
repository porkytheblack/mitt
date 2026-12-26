import { useEffect, useState } from "react";
import { api } from "./api";
import type { EventHub } from "./hub";
import type { DaemonInfo } from "./types";

/** Whether the daemon has a part of its own by this name. An older one lacks the newer ones. */
export const hasPart = (daemon: DaemonInfo | undefined, name: string): boolean => daemon?.plugins.includes(name) ?? false;

/** The daemon itself: read at the start and whenever it started again. */
export function useDaemon(hub: EventHub): DaemonInfo | undefined {
  const [daemon, setDaemon] = useState<DaemonInfo>();
  useEffect(() => {
    const read = () => api.daemon().then(setDaemon, () => setDaemon(undefined));
    read();
    return hub.onReset(read);
  }, [hub]);
  return daemon;
}
