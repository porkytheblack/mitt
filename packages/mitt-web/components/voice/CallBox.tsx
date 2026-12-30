"use client";

import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useNow } from "@/lib/time";
import { callDesk, type Call } from "@/lib/voice/call";
import { clockOf } from "@/lib/voice/calls";
import { SCENE } from "@/lib/voice/scene";
import type { Caption } from "@/lib/voice/talk";
import { statusOf } from "@/lib/voice/words";
import { Swap } from "../motion";
import { Icon } from "../ui/Icon";
import { CallScene } from "./CallScene";

/** How long it has been going on. */
export function CallClock({ since }: { since: number }) {
  const now = useNow(1_000);
  return (
    <time className="call-clock" role="timer" aria-label="Length of the call">
      {clockOf(now - since)}
    </time>
  );
}

export const MuteButton = ({ call }: { call: Call }) =>
  call.ears ? (
    <button type="button" className="round call-mute" aria-pressed={call.muted} aria-label={call.muted ? "Unmute" : "Mute"} title={call.muted ? "Let it hear you again" : "Mute your microphone"} onClick={() => callDesk.mute(!call.muted)}>
      <Icon name={call.muted ? "micOff" : "mic"} />
    </button>
  ) : null;

export const HangUp = () => (
  <button type="button" className="round call-end" aria-label="Hang up" title="Hang up" onClick={() => callDesk.hangUp()}>
    <Icon name="hangUp" />
  </button>
);

/** How many of the latest things said there is room for. */
const SHOWN = 3;

function Captions({ captions, trouble, agent }: { captions: ReadonlyArray<Caption>; trouble: string | undefined; agent: string }) {
  const who = { you: "You", it: "Voice", mitt: agent } as const;
  return (
    <div className="call-captions">
      <ol aria-label="What was said last">
        {captions.slice(-SHOWN).map((caption) => (
          <li key={caption.key} data-who={caption.who} data-open={caption.open ? "" : undefined}>
            <span className="call-who">{who[caption.who]}</span>
            <span className="call-words">
              <span>
                {caption.text}
                {caption.cut ? " …" : ""}
              </span>
            </span>
          </li>
        ))}
        {trouble ? (
          <li className="problem" role="alert">
            {trouble}
          </li>
        ) : null}
      </ol>
    </div>
  );
}

/** For those who would rather write it. */
function WriteLine({ call }: { call: Call }) {
  const [text, setText] = useState("");
  const send = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() && callDesk.say(text.trim())) setText("");
  };
  return (
    <form className="call-line" onSubmit={send}>
      <MuteButton call={call} />
      <input value={text} onChange={(event) => setText(event.target.value)} placeholder="Or write it" aria-label="Say it in writing" autoComplete="off" disabled={call.talk.stage === "over"} />
      {text.trim() ? (
        <button type="submit" className="round send" aria-label="Send" title="Send (⏎)" disabled={call.talk.stage !== "on"}>
          <Icon name="arrowUp" />
        </button>
      ) : null}
      <HangUp />
    </form>
  );
}

/** As large as it fits: whole pixels, and never most of a low window. */
function useSceneScale(): { ref: React.RefObject<HTMLDivElement | null>; scale: number } {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(3);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const fit = () => setScale(Math.max(1.5, Math.min(4, Math.floor(Math.min(box.clientWidth / SCENE.width, (window.innerHeight * 0.36) / SCENE.height) * 2) / 2)));
    fit();
    const watcher = new ResizeObserver(fit);
    watcher.observe(box);
    window.addEventListener("resize", fit);
    return () => {
      watcher.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, []);
  return { ref, scale };
}

/** The call, in the conversation it was begun from: in the place of the box to write in. */
export function CallBox({ call, works }: { call: Call; /** The agent behind it is at something. */ works: boolean }) {
  const { ref, scale } = useSceneScale();
  const box = useRef<HTMLElement>(null);
  const { talk, agent } = call;
  const over = talk.stage === "over";
  const status = statusOf(call);
  // What was pressed to come here is gone: whoever goes by the keyboard goes on from here.
  useEffect(() => box.current?.focus({ preventScroll: true }), []);
  return (
    <section ref={box} className="call" aria-label={`Call with ${agent}`} tabIndex={-1} data-stage={talk.stage}>
      <div className="call-scene" ref={ref}>
        <div className="call-floor">
          <CallScene scale={scale} />
          {(call.playing || talk.state === "speaking") && !over ? <button type="button" className="call-interrupt" aria-label="Interrupt it" title="Interrupt it" onClick={() => callDesk.interrupt()} /> : null}
        </div>
      </div>
      <div className="call-card">
        <header className="call-head">
          <p className="call-status" role="status" data-state={call.muted ? "muted" : talk.state}>
            <Swap>{status}</Swap>
          </p>
          {!over && (talk.asked || works) ? <p className="call-behind">{agent} is working on it</p> : null}
          <span className="spacer" />
          {over ? null : <CallClock since={call.startedAt} />}
          <button type="button" className="icon-button" aria-label="Make the call small" title="Back to the conversation; the call goes on" onClick={() => callDesk.size(true)}>
            <span className="chevron" aria-hidden />
          </button>
        </header>
        <Captions captions={talk.captions} trouble={talk.trouble} agent={agent} />
        <WriteLine call={call} />
      </div>
    </section>
  );
}
