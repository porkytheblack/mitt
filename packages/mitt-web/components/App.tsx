"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type WebInfo } from "@/lib/api";
import { Computer } from "@/lib/computer";
import { EventHub, type HubStatus } from "@/lib/hub";
import { useEndlessMotion } from "@/lib/motion";
import { placeOf, samePlace, urlOf, type Place } from "@/lib/routes";
import { Updated, useUpdateCheck } from "@/lib/update";
import { Loading, Offline } from "./shell/Splash";
import { Workbench } from "./Workbench";

type Boot = { kind: "loading" } | { kind: "ready" } | { kind: "offline"; reason: string };

/**
 * The page: whether the daemon answers, where the page is, and the one event
 * stream, which covers every project the daemon runs.
 */
export function App() {
  const pathname = usePathname();
  const [boot, setBoot] = useState<Boot>({ kind: "loading" });
  const [web, setWeb] = useState<WebInfo>();
  const [place, setPlace] = useState<Place>({ kind: "home" });
  const [hubStatus, setHubStatus] = useState<HubStatus>("connecting");
  const hub = useMemo(() => new EventHub(), []);
  const updated = useUpdateCheck(hub);
  useEndlessMotion();

  // ── Boot ────────────────────────────────────────────────────────────────
  const load = useCallback(async () => {
    // What the web server itself knows comes first: which computer this is about, whether or not it answers.
    setWeb(await api.web());
    try {
      await api.daemon();
      setBoot({ kind: "ready" });
    } catch (error) {
      setBoot({ kind: "offline", reason: error instanceof Error ? error.message : String(error) });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (boot.kind !== "offline") return;
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [boot.kind, load]);

  // ── The stream ─────────────────────────────────────────────────────────
  useEffect(() => {
    const offStatus = hub.onStatus(setHubStatus);
    void hub.start();
    return () => {
      offStatus();
      hub.stop();
    };
  }, [hub]);

  // ── Where the page is ──────────────────────────────────────────────────
  const navigate = useCallback((next: Place, how: "push" | "replace" = "push") => {
    const url = urlOf(next);
    if (`${window.location.pathname}${window.location.search}` !== url) window.history[how === "push" ? "pushState" : "replaceState"](null, "", url);
    setPlace((current) => (samePlace(current, next) ? current : next));
  }, []);

  // The address on load, and after back and forward: Next reports the path; the query is read with it.
  useEffect(() => {
    const read = () => {
      const next = placeOf(window.location.pathname, window.location.search);
      setPlace((current) => (samePlace(current, next) ? current : next));
    };
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, [pathname]);

  if (boot.kind === "loading") return <Loading />;
  return (
    <Computer.Provider value={web?.remote}>
      <Updated.Provider value={updated}>
        {boot.kind === "offline" ? <Offline reason={boot.reason} onRetry={() => void load()} /> : <Workbench place={place} navigate={navigate} hub={hub} hubStatus={hubStatus} />}
      </Updated.Provider>
    </Computer.Provider>
  );
}
