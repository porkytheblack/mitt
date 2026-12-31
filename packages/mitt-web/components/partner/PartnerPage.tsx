"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { useFollow } from "@/lib/follow";
import type { HubStatus } from "@/lib/hub";
import { useMoments, useMood } from "@/lib/moments";
import { doingOf, lastAbout, workingFor, type Letter, type Partner, type PartnerView } from "@/lib/partner";
import type { ProfileView } from "@/lib/profiles";
import { titleOf, type Output } from "@/lib/results";
import type { LetterTrust } from "@/lib/trust";
import { useDrop } from "@/lib/use-drop";
import type { PageAction } from "@/lib/suggestions";
import { firstAfterCalls, withCalls } from "@/lib/voice/calls";
import type { Talking } from "@/lib/voice/use-talking";
import { WithdrawingHere } from "@/lib/withdrawing";
import type { Spot } from "@/lib/writing";
import { ModelWaits } from "../chat/ModelWaits";
import { Latest } from "../dock/Latest";
import { MITT_IN_SESSION, MittStage, mittScale, type MittHandle } from "../mitt/MittStage";
import { Swap, Unfold } from "../motion";
import { ResultWhole } from "../panel/ResultsApp";
import { Nothing } from "../settings/parts";
import { Connection } from "../shell/Connection";
import { Icon } from "../ui/Icon";
import { Tray, useTray } from "../ui/Tray";
import { CallBox } from "../voice/CallBox";
import { CallStrip } from "../voice/CallStrip";
import { PastCall } from "../voice/PastCall";
import { Conversations, NewConversation } from "./Conversations";
import { LetterBox, type LetterBoxHandle } from "./LetterBox";
import { LetterView, type LetterSessions } from "./LetterView";
import { SessionCard } from "./SessionCard";
import { terminalView } from "./Terminal";

const STARTERS = ["What is still open in my projects?", "Remind me tomorrow at 9:00 to ", "Remember that "];

interface PartnerPageProps extends LetterSessions {
  readonly partner: Partner;
  /** The person's profiles, whose agents it writes with. */
  readonly profiles: ReadonlyArray<ProfileView> | undefined;
  /** The way to the sessions, for while the sidebar is away. */
  readonly sides: ReactNode;
  readonly box: RefObject<LetterBoxHandle | null>;
  /** What its messages ask the person to allow in a project. */
  readonly trust: LetterTrust;
  readonly hub: HubStatus;
  /** It is at work, or a session it gave work to is. */
  readonly works: boolean;
  /** Whether the glove is on the page. */
  readonly glove: boolean;
  /** What a `/name` does here. */
  readonly actions: ReadonlyArray<PageAction>;
  /** The daemon can take any file as it is. */
  readonly anyFile: boolean;
  readonly onMenu: () => void;
  readonly onSettings: () => void;
  /** Talking with it, besides writing. */
  readonly talking: Talking;
}

/** The conversation with the person's own agent, once it is there. */
export function PartnerPage(props: PartnerPageProps) {
  const { view } = props.partner;
  return view ? <Conversation {...props} view={view} /> : null;
}

/** As with anybody they write to. */
function Conversation({ partner, profiles, view, sides, box, trust, hub, works, glove, actions, anyFile, onMenu, onSettings, talking, ...sessions }: PartnerPageProps & { view: PartnerView }) {
  const { threadId = "", letters, state, loading, open, send, recall, withdrawing, stop, again, terminals } = partner;
  const { running, items, error } = state;
  const follow = useFollow(threadId);
  const dock = useRef<HTMLDivElement>(null);
  const sentFrom = useRef<DOMRect>(undefined);

  // ── The glove ──────────────────────────────────────────────────────────
  const mitt = useRef<MittHandle>(null);
  const [writing, setWriting] = useState(false);
  const { asks } = sessions;
  const asking = useMemo(() => letters.some((letter) => letter.kind === "sent" && (trust.of(letter).length > 0 || letter.asks.some(({ id }) => asks.has(id)))), [letters, asks, trust]);
  // What its sessions do for it is its work too.
  const work = useMemo(() => ({ ...state, running: works }), [state, works]);
  const itself = useMood(work, writing);
  const mood = running ? itself : writing ? "watch" : asking ? "ask" : works && itself === "think" ? "help" : itself;
  useMoments(work, mitt);
  const onWriting = useCallback((spot: Spot | undefined) => {
    setWriting(spot !== undefined);
    mitt.current?.watch(spot);
  }, []);
  const dropping = useDrop({
    enabled: true,
    onOver: (x) => mitt.current?.chase(x),
    onLeave: () => mitt.current?.play("glance"),
    onDrop: (files) => {
      box.current?.attach(files);
      mitt.current?.play("caught");
    },
  });

  // Kept while they fold away.
  const working = workingFor(view, threadId, sessions.sessions ?? [], letters);
  const [lastWorking, setLastWorking] = useState(working);
  if (working.length && (working.length !== lastWorking.length || working.some((session, index) => session !== lastWorking[index]))) setLastWorking(working);

  const last = useMemo(() => lastAbout(letters), [letters]);
  // Those at work without a message about them have a card below all messages.
  const isLatest = (letter: Letter) => letter.kind === "sent" && letter.session !== undefined && last.get(letter.session.id) === letter.key && !working.some(({ id }) => id === letter.session!.id);

  // ── A file it sent, whole ──────────────────────────────────────────────
  const whole = useTray("letter-file");
  const [file, setFile] = useState<{ readonly sessionId: string; readonly output: Output }>();
  const { show } = whole;
  const onFile = useCallback(
    (sessionId: string, output: Output) => {
      setFile({ sessionId, output });
      show();
    },
    [show],
  );

  // ── Talking with it ────────────────────────────────────────────────────
  const { desk, past } = talking;
  const call = talking.here ? desk.call : undefined;
  const all = useMemo(() => withCalls(letters, state.marks, past, firstAfterCalls(state.items, letters)), [letters, state.items, state.marks, past]);
  // The call takes room from the messages: the latest stay in sight.
  const { jump } = follow;
  const onCall = call !== undefined;
  const wasOnCall = useRef(onCall);
  useEffect(() => {
    if (onCall) jump("instant");
    // What had the focus went with the call: whoever goes by the keyboard goes on in the box.
    else if (wasOnCall.current && document.activeElement === document.body && matchMedia("(pointer: fine)").matches) box.current?.focus();
    wasOnCall.current = onCall;
  }, [onCall, jump, box]);

  const Terminal = useMemo(() => terminalView(terminals), [terminals]);

  const isNew = !loading && !all.length;
  return (
    <div className="bench">
      <header className="topbar">
        <button type="button" className="icon-button" onClick={onMenu} title="Sessions (⌘B)" aria-label="Show or hide sessions">
          <Icon name="sidebar" />
        </button>
        {sides}
        <Conversations partner={partner} view={view} />
        <span className="spacer" />
        <Connection hub={hub} />
        {/* One in which nothing was said yet is as new as it gets. An older daemon has no others. */}
        {view.threads && letters.length > 0 ? (
          <NewConversation
            onNew={() => {
              open();
              box.current?.focus();
            }}
          />
        ) : null}
        <button type="button" className="icon-button" aria-label={`Settings for ${view.name}`} title="How it works for you, and what it remembers" onClick={onSettings}>
          <Icon name="sliders" />
        </button>
      </header>
      <div className="stage" data-at="session">
        <div className="above scroller" ref={follow.scroller} onScroll={follow.onScroll}>
          <div className="column letters" ref={follow.content} role="log" aria-label={`Messages with ${view.name}`}>
            {error ? <p className="problem">{error}</p> : null}
            {isNew && !running ? (
              <Nothing title={`This is ${view.name}, an agent of your own`}>Ask for something to be done, remembered or looked after. Work on a project goes to a session, and you hear here what came of it.</Nothing>
            ) : null}
            <WithdrawingHere.Provider value={withdrawing}>
              {all.map((letter) =>
                letter.kind === "call" ? (
                  <PastCall key={letter.key} call={letter.call} agent={view.name} />
                ) : (
                  <LetterView key={letter.key} letter={letter} isLatest={isLatest(letter)} sentFrom={sentFrom.current} onFile={onFile} Terminal={Terminal} trust={trust} profiles={profiles} onAgain={again} {...sessions} />
                ),
              )}
            </WithdrawingHere.Provider>
            <Unfold open={working.length > 0} className="letter-working">
              {(working.length ? working : lastWorking).map(({ id, instance, title }) => (
                <SessionCard key={id} about={{ projectId: instance.id, id, ...(title ? { title } : {}) }} isLatest {...sessions} />
              ))}
            </Unfold>
            <Unfold open={running}>
              <p className="letter-doing" role={state.wait ? undefined : "status"}>
                <span className="working-dots" aria-hidden>
                  <i />
                  <i />
                  <i />
                </span>
                {state.wait ? <ModelWaits wait={state.wait} onTryNow={again} /> : <Swap>{doingOf(items)}</Swap>}
              </p>
            </Unfold>
          </div>
        </div>
        <div className="dock" ref={dock}>
          <Latest away={follow.away} running={running} onJump={() => follow.jump()} />
          {isNew && !call ? (
            <div className="letter-starters">
              {STARTERS.map((text) => (
                <button key={text} type="button" className="button small" onClick={() => box.current?.fill(text)}>
                  {text.trim()}
                  {text.endsWith(" ") ? "…" : ""}
                </button>
              ))}
            </div>
          ) : null}
          <div className="dock-stack" data-dropping={dropping ? "" : undefined}>
            {call ? <CallBox call={call} works={works} /> : null}
            {glove && !call ? <MittStage ref={mitt} mood={mood} scale={mittScale(MITT_IN_SESSION)} thread={undefined} /> : null}
            <CallStrip desk={desk} />
            {/* What was begun in it is still there after the call. */}
            <div hidden={onCall}>
              <LetterBox
                ref={box}
                draft={threadId}
                name={view.name}
                busy={running}
                actions={actions}
                anyFile={anyFile}
                onSend={(text, attachments) => {
                  sentFrom.current = dock.current?.getBoundingClientRect();
                  follow.jump("instant");
                  send(text, attachments);
                }}
                onRecall={recall}
                onStop={stop}
                onWriting={onWriting}
                onCall={desk.call ? undefined : talking.onCall}
              />
            </div>
          </div>
        </div>
      </div>
      <Tray tray={whole} title={file ? titleOf(file.output) : ""} width={720}>
        {file ? <ResultWhole key={`${file.output.id}:${file.output.version}`} sessionId={file.sessionId} output={file.output} onCarryOn={sessions.onCarryOn} /> : null}
      </Tray>
    </div>
  );
}
