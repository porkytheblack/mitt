import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "./api";
import { gloveOf, type Glove } from "./mitt/gloves";
import { glovesHere } from "./preferences";
import { FIRST_PROFILE, LOOKS_KEPT, WENT, baseOf, keptIn, profileHere, profileOf } from "./profile";
import { urlOf } from "./routes";

/** The colours a profile's page may have (mitt/src/profiles/profile.ts, styles/profiles.css). `plain` is the page's own. */
export const PROFILE_COLORS = ["plain", "sky", "teal", "moss", "clay", "rose", "plum"] as const;
export type ProfileColor = (typeof PROFILE_COLORS)[number];

export interface ProfileLook {
  readonly name?: string;
  readonly color?: ProfileColor;
  readonly glove?: string;
}

export interface NewProfile extends ProfileLook {
  readonly name: string;
  /** The profile whose models and keys it begins with. */
  readonly copy?: string;
}

export interface ProfileView {
  readonly id: string;
  readonly name: string;
  readonly color: ProfileColor;
  /** Which glove it wears. Without one, the one chosen for this browser. */
  readonly glove?: string;
  /** The one there is from the start, which stays. */
  readonly first: boolean;
  /** Its daemon is up, so its agent hears and does what is on its clock. */
  readonly running: boolean;
  /** How many of its threads are at work, and how many of those wait for the person. */
  readonly working: number;
  readonly waiting: number;
}

export interface Profiles {
  readonly here: string;
  readonly profiles: ReadonlyArray<ProfileView>;
}

/** How it gets on, in a few words. */
export function doingIn({ running, working, waiting }: Pick<ProfileView, "running" | "working" | "waiting">): string {
  if (waiting) return waiting === 1 ? "Something waits for you" : `${waiting} things wait for you`;
  if (working) return working === 1 ? "At work" : `${working} at work`;
  return running ? "Nothing going on" : "Asleep";
}

/** The glove a profile wears. */
export const gloveIn = ({ glove }: { readonly glove?: string | undefined }): Glove => (glove === undefined ? glovesHere() : gloveOf(glove));

// ── From one to another ────────────────────────────────────────────────────

const LEFT = "mitt:left";

/** Where the person is now, to be back there when they come to this profile again. */
export function leaveAt(url: string): void {
  try {
    localStorage.setItem(keptIn(LEFT), url);
  } catch {
    // They begin at its agent then.
  }
}

/** Where they were last in a profile, or its agent, who is who they come for. */
export function lastPlaceIn(id: string): string {
  const agent = urlOf({ kind: "partner" }, id);
  try {
    const left = localStorage.getItem(keptIn(LEFT, id));
    return left && /^\/(?!\/)/.test(left) && profileOf(left) === id ? left : agent;
  } catch {
    return agent;
  }
}

/** Loads another profile's page. The page slides the way the profiles stand. */
export function goToProfile(id: string, profiles: ReadonlyArray<Pick<ProfileView, "id">>, url = lastPlaceIn(id)): void {
  const at = (which: string) => profiles.findIndex((profile) => profile.id === which);
  const to = at(id);
  try {
    sessionStorage.setItem(WENT, to === -1 || to > at(profileHere()) ? "right" : "left");
  } catch {
    // It just appears.
  }
  window.location.assign(url);
}

/** The page of one that is gone leads to the first. */
export const firstPage = (): string => `${baseOf(FIRST_PROFILE)}/`;

// ── What there is ──────────────────────────────────────────────────────────

/** The page's looks go by the profile's, now and when it next opens. */
function wear({ here, profiles }: Profiles): void {
  const page = document.documentElement;
  const own = profiles.find(({ id }) => id === here);
  page.setAttribute("data-profile", own?.color ?? "plain");
  if (own?.glove) page.setAttribute("data-glove", own.glove);
  try {
    localStorage.setItem(LOOKS_KEPT, JSON.stringify(Object.fromEntries(profiles.map(({ id, color, glove }) => [id, { color, glove }]))));
  } catch {
    // It has them once the daemon answered.
  }
}

/** Each of the others is asked how it gets on, so not too often. */
const LOOK_MS = 8_000;
const AWAY_MS = 30_000;

export interface ProfilesHere {
  readonly here: ProfileView;
  readonly profiles: ReadonlyArray<ProfileView>;
  readonly go: (id: string) => void;
  /** Makes one, with an agent called `agent`, and goes there. */
  readonly create: (profile: NewProfile, agent?: string) => Promise<void>;
  readonly change: (id: string, look: ProfileLook) => Promise<void>;
  readonly remove: (id: string) => Promise<void>;
}

/** The person's profiles and how each gets on. Undefined while `on` is false, and with a daemon that has none. */
export function useProfiles(on: boolean): ProfilesHere | undefined {
  const [known, setKnown] = useState<Profiles>();
  const read = useCallback(async () => {
    const next = await api.profiles();
    wear(next);
    setKnown(next);
  }, []);
  useEffect(() => {
    if (!on) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    const look = () => {
      clearTimeout(timer);
      read()
        .catch(() => undefined)
        .finally(() => {
          if (!gone) timer = setTimeout(look, document.hidden ? AWAY_MS : LOOK_MS);
        });
    };
    look();
    const onSeen = () => document.hidden || look();
    document.addEventListener("visibilitychange", onSeen);
    return () => {
      gone = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onSeen);
    };
  }, [on, read]);

  return useMemo(() => {
    const here = known?.profiles.find(({ id }) => id === known.here);
    if (!known || !here) return undefined;
    const { profiles } = known;
    return {
      here,
      profiles,
      go: (id) => goToProfile(id, profiles),
      create: async (profile, agent) => {
        const { id } = await api.createProfile(profile);
        // It goes by Mitt until it is told otherwise.
        if (agent) await api.nameAgentOf(id, agent).catch(() => undefined);
        goToProfile(id, [...profiles, { id }], urlOf({ kind: "partner" }, id));
      },
      change: async (id, look) => {
        await api.setProfile(id, look);
        await read();
      },
      remove: async (id) => {
        await api.removeProfile(id);
        if (id === known.here) window.location.assign(firstPage());
        else await read();
      },
    };
  }, [known, read]);
}

/** The glove to wear here: the profile's, or where there is only this browser to keep it, the browser's. */
export const glovesOwner = (profiles: ProfilesHere | undefined): ProfilesHere | undefined => (profiles && (profiles.here.glove !== undefined || !profiles.here.first) ? profiles : undefined);
