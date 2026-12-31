"use client";

import { useMemo, type ComponentType } from "react";
import type { Letter } from "@/lib/partner";
import type { ProfileView } from "@/lib/profiles";
import { SessionResults, type CarryOn, type Output } from "@/lib/results";
import type { LetterTrust as Trust } from "@/lib/trust";
import type { Approval, ListedSession } from "@/lib/types";
import { Markdown } from "../chat/Markdown";
import { Note } from "../chat/Note";
import { Said } from "../chat/Said";
import type { Decision } from "../dock/AskCard";
import { Arrive, Smooth } from "../motion";
import { ResultCard } from "../results/ResultCard";
import { SuggestedServerCard } from "../servers/SuggestedServer";
import { Between } from "./Between";
import { LetterQuestion } from "./LetterQuestion";
import { LetterTrust } from "./LetterTrust";
import { SessionCard } from "./SessionCard";

/** The sessions its messages are about, as they stand now, and what can be done with them from here. */
export interface LetterSessions {
  readonly sessions: ReadonlyArray<ListedSession> | undefined;
  readonly waiting: ReadonlySet<string>;
  /** What waits for the person, by the approval's id. */
  readonly asks: ReadonlyMap<string, Approval>;
  readonly onAnswer: (approvalId: string, decision: Decision) => Promise<void>;
  readonly onSession: (projectId: string, sessionId: string) => void;
  readonly onCarryOn?: CarryOn | undefined;
}

/** What came with a message, to look at and to save. */
function Files({ sessionId, files, fresh, onOpen, onCarryOn }: { sessionId: string; files: ReadonlyArray<Output>; fresh: boolean; onOpen: (sessionId: string, file: Output) => void; onCarryOn: CarryOn | undefined }) {
  const results = useMemo(
    () => ({
      sessionId,
      open: (id: string | undefined) => {
        const file = files.find((one) => one.id === id);
        if (file) onOpen(sessionId, file);
      },
      ...(onCarryOn ? { carryOn: onCarryOn } : {}),
    }),
    [sessionId, files, onOpen, onCarryOn],
  );
  return (
    <SessionResults.Provider value={results}>
      <div className="results letter-files">
        {files.map((file) => (
          <ResultCard key={`${file.id}:${file.version}`} output={file} fresh={fresh} />
        ))}
      </div>
    </SessionResults.Provider>
  );
}

/** One message, of either of the two. */
export function LetterView({
  letter,
  isLatest,
  sentFrom,
  onFile,
  Terminal,
  asks,
  onAnswer,
  trust,
  profiles,
  onAgain,
  ...sessions
}: { /** What the profiles of the agents it writes with look like. */ profiles: ReadonlyArray<ProfileView> | undefined; /** Has work that was cut off go on. */ onAgain: () => void; /** What it asks to be allowed. */ trust: Trust; letter: Letter; /** No later card is about its session. */ isLatest: boolean; /** Where the person's own left from. */ sentFrom: DOMRect | undefined; onFile: (sessionId: string, file: Output) => void; /** Draws what it opened for them. */ Terminal: ComponentType<{ url: string }> } & LetterSessions) {
  switch (letter.kind) {
    case "said":
      return (
        <Arrive from={letter.key.startsWith("u:") ? sentFrom : undefined} className="said">
          <Said item={letter.item} />
        </Arrive>
      );
    case "note":
      return <Note item={letter.item} onAgain={onAgain} />;
    case "terminal":
      return (
        <Smooth className={`letter-terminal ${letter.live ? "fresh" : ""}`}>
          <Terminal url={letter.url} />
        </Smooth>
      );
    case "between":
      return <Between letter={letter} profile={profiles?.find(({ id }) => id === letter.other.profile)} />;
    case "server":
      return <SuggestedServerCard suggested={letter.suggested} />;
    case "sent": {
      const { text, session, files, live } = letter;
      return (
        <div className="letter" data-fresh={live ? "" : undefined}>
          <div className="reply" data-fresh={live ? "" : undefined}>
            <Markdown text={text} />
          </div>
          {letter.keptIn && files.length ? <Files sessionId={letter.keptIn} files={files} fresh={live} onOpen={onFile} onCarryOn={sessions.onCarryOn} /> : null}
          {letter.asks.map(({ id, reason }) => (
            <LetterQuestion key={id} approval={asks.get(id)} reason={reason} onAnswer={onAnswer} />
          ))}
          {session ? (
            <LetterTrust
              waiting={trust.of(letter)}
              project={sessions.sessions?.find(({ id }) => id === session.id)?.instance.name}
              onAllow={(keys) => trust.allow(session.projectId, keys)}
              onDismiss={(keys) => trust.dismiss(session.projectId, keys)}
            />
          ) : null}
          {session ? <SessionCard about={session} isLatest={isLatest} {...sessions} /> : null}
        </div>
      );
    }
  }
}
