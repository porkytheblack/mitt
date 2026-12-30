"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type WebInfo } from "@/lib/api";
import { Computer } from "@/lib/computer";
import { EventHub, type HubStatus } from "@/lib/hub";
import { useEndlessMotion } from "@/lib/motion";
import { FIRST_PROFILE, profileHere } from "@/lib/profile";
import { firstPage, leaveAt } from "@/lib/profiles";
import { placeOf, samePlace, urlOf, type Place } from "@/lib/routes";
import { Updated, useUpdateCheck } from "@/lib/update";
import { Waking } from "./shell/Profiles";
import { Loading, Offline } from "./shell/Splash";
import { Workbench } from "./Workbench";

type Boot = { kind: "loading" } | { kind: "waking" } | { kind: "ready" } | { kind: "offline"; reason: string };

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
    const attempt = async () => {
      await api.daemon();
      setBoot({ kind: "ready" });
    };
    const here = profileHere();
    try {
      await attempt().catch(async (cause: unknown) => {
        if (here === FIRST_PROFILE) throw cause;
        // Each profile has a daemon of its own, which the first one's starts.
        setBoot((was) => (was.kind === "loading" ? { kind: "waking" } : was));
        await api.openProfile(here);
        await attempt();
      });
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

  // Where they are back at when they come from another profile.
  useEffect(() => {
    if (boot.kind === "ready") leaveAt(urlOf(place));
  }, [boot.kind, place]);

  if (boot.kind === "loading") return <Loading />;
  if (boot.kind === "waking") return <Waking />;
  return (
    <Computer.Provider value={web?.remote}>
      <Updated.Provider value={updated}>
        {boot.kind === "offline" ? <Offline reason={boot.reason} onRetry={() => void load()} {...(profileHere() === FIRST_PROFILE ? {} : { onFirst: () => window.location.assign(firstPage()) })} /> : <Workbench place={place} navigate={navigate} hub={hub} hubStatus={hubStatus} hasProfiles={web?.profiles ?? false} />}
      </Updated.Provider>
    </Computer.Provider>
  );
}
