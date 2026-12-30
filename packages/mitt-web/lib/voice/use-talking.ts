import { useCallback, useEffect, useMemo, useRef } from "react";
import { api } from "../api";
import type { EventHub } from "../hub";
import type { Partner } from "../partner";
import { profileHere } from "../profile";
import { gloveIn, goToProfile, type ProfilesHere } from "../profiles";
import { urlOf } from "../routes";
import type { VoiceView } from "../types";
import { callDesk, keepCall, useCallDesk, type Call, type Desk } from "./call";
import type { PastCall } from "./calls";
import { useCalls } from "./use-calls";

/** Talking with the person's own agent, as its conversation shows it. */
export interface Talking {
  readonly desk: Desk;
  /** The call the person is on is one with this conversation, and is shown in full. */
  readonly here: boolean;
  /** Those that are over. */
  readonly past: ReadonlyArray<PastCall>;
  /** Absent where the daemon can't hold one. */
  readonly onCall: (() => void) | undefined;
}

interface Page {
  readonly hub: EventHub;
  readonly partner: Partner;
  readonly profiles: ProfilesHere | undefined;
  /** What there is to talk with; an older daemon doesn't say. */
  readonly voice: VoiceView | undefined;
  /** The agent is at work in the conversation on the page. */
  readonly works: boolean;
  readonly atPartner: boolean;
  readonly openPartner: (threadId?: string) => void;
  /** No service has a key yet: where to give it one. */
  readonly onNoService: () => void;
}

/** What the page does about calls: begins them, shows the one that is on where it belongs, and finds the way back to it. */
export function useTalking({ hub, partner, profiles, voice, works, atPartner, openPartner, onNoService }: Page): { talking: Talking; call: Call | undefined; callOrGo: (() => void) | undefined; goToCall: (call: Call) => void } {
  useEffect(keepCall, []);
  const desk = useCallDesk();
  const { call } = desk;
  const { view, threadId } = partner;
  const inProfile = call?.profile === profileHere();
  const inThread = inProfile && call.threadId === threadId;
  const itWorks = inThread ? works : inProfile && (view?.threads ?? []).some(({ id, running }) => running && id === call.threadId);
  useEffect(() => callDesk.setWorks(itWorks), [itWorks]);

  const latest = useRef({ openPartner, onNoService });
  latest.current = { openPartner, onNoService };
  const can = voice !== undefined;
  const hasKey = voice?.services.some((service) => service.hasKey) ?? false;
  const agent = view?.name;
  const onCall = useMemo(() => {
    if (!can || agent === undefined || !threadId) return undefined;
    const begin = () => {
      const own = profiles?.here;
      latest.current.openPartner();
      void callDesk.begin(threadId, { profile: profileHere(), ...(own && profiles.profiles.length > 1 ? { in: own.name } : {}), color: own?.color ?? "plain", glove: gloveIn(own ?? {}).id, agent });
    };
    if (hasKey) return begin;
    // The daemon has the last word on whether one can be held.
    return () =>
      void api.voice().then(
        ({ ready }) => (ready ? begin() : latest.current.onNoService()),
        () => latest.current.onNoService(),
      );
  }, [can, hasKey, agent, threadId, profiles]);

  const all = profiles?.profiles;
  const goToCall = useCallback(
    (to: Call) => {
      callDesk.size(false);
      if (to.profile === profileHere()) latest.current.openPartner(to.threadId);
      else goToProfile(to.profile, all ?? [], urlOf({ kind: "partner" }, to.profile));
    },
    [all],
  );
  const callOrGo = useMemo(() => (call ? () => goToCall(call) : onCall), [call, goToCall, onCall]);
  const past = useCalls(atPartner ? threadId : undefined, hub, can);
  return { talking: { desk, here: atPartner && inThread && !call.small, past, onCall }, call, callOrGo, goToCall };
}
