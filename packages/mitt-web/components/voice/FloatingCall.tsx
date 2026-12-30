"use client";

import { useRef } from "react";
import { usePresence } from "@/lib/motion";
import { profileHere } from "@/lib/profile";
import type { Call, Desk } from "@/lib/voice/call";
import { statusOf } from "@/lib/voice/words";
import { CallClock, HangUp, MuteButton } from "./CallBox";
import { CallScene } from "./CallScene";
import { CallStrip } from "./CallStrip";

/**
 * The call while the person is anywhere else: the glove on a small card, with
 * what has to be in reach. It says whose call it is, since it stays when they
 * go to another profile.
 */
export function FloatingCall({ desk, shown, atPartner, onOpen }: { desk: Desk; /** The call isn't on the page in full. */ shown: boolean; /** What went wrong is said over the box to write in there. */ atPartner: boolean; onOpen: (call: Call) => void }) {
  const { ref, present, state } = usePresence<HTMLElement>(shown && desk.call !== undefined);
  const last = useRef(desk.call);
  if (desk.call) last.current = desk.call;
  const call = last.current;
  if (!present || !call)
    return desk.trouble && !atPartner ? (
      <div className="call-word">
        <CallStrip desk={desk} />
      </div>
    ) : null;
  const over = call.talk.stage === "over";
  const elsewhere = call.profile !== profileHere();
  return (
    <section ref={ref} className="call-small" data-state={state} data-profile={elsewhere ? call.color : undefined} aria-label={`Call with ${call.agent}${call.in ? ` in ${call.in}` : ""}`}>
      <button type="button" className="call-back" onClick={() => onOpen(call)} title="Go to the call">
        <span className="call-perch">
          <CallScene scale={1.5} near />
        </span>
        <span className="call-names">
          <span className="call-name">
            {call.agent}
            {call.in && elsewhere ? ` in ${call.in}` : ""}
          </span>
          <span className="call-doing">{statusOf(call)}</span>
        </span>
      </button>
      {over ? null : (
        <>
          <CallClock since={call.startedAt} />
          <MuteButton call={call} />
          <HangUp />
        </>
      )}
    </section>
  );
}
