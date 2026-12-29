import { useEffect, useState } from "react";

export function ago(iso: string | undefined, now: number): string {
  if (!iso) return "";
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return "now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  return days < 7 ? `${days}d` : new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const RELATIVE = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** The same in words, for a sentence: "3 minutes ago", "yesterday". */
export function agoInWords(iso: string, now = Date.now()): string {
  const minutes = Math.round((new Date(iso).getTime() - now) / 60_000);
  if (minutes > -1) return "just now";
  if (minutes > -60) return RELATIVE.format(minutes, "minute");
  if (minutes > -24 * 60) return RELATIVE.format(Math.round(minutes / 60), "hour");
  return RELATIVE.format(Math.round(minutes / 60 / 24), "day");
}

/** The time now, ticking at this interval: for "3m ago" and elapsed times. */
export function useNow(interval: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), interval);
    return () => clearInterval(timer);
  }, [interval]);
  return now;
}

/** Whether it is so, or was until just now: for what goes on after a pause shorter than this. */
export function useLasting(on: boolean, ms: number): boolean {
  const [lasting, setLasting] = useState(on);
  if (on && !lasting) setLasting(true);
  useEffect(() => {
    if (on) return;
    const timer = setTimeout(() => setLasting(false), ms);
    return () => clearTimeout(timer);
  }, [on, ms]);
  return on || lasting;
}
