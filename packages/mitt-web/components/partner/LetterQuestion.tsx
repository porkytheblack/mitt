"use client";

import { useState } from "react";
import { approvalVerb } from "@/lib/describe";
import { reducedMotion } from "@/lib/motion";
import { callOf } from "@/lib/timeline";
import type { Approval } from "@/lib/types";
import { AskCard, type Decision } from "../dock/AskCard";
import { Unfold } from "../motion";

/** How long the answered card takes to go, as its animation has it. */
const LEAVE_MS = 260;

const sentence = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? "" : "."}`;

/** What a session waits for, under the message that asks for it: answered here, it goes on. */
export function LetterQuestion({ approval, reason, onAnswer }: { /** Undefined once it needs no answer any more. */ approval: Approval | undefined; reason: string | undefined; onAnswer: (id: string, decision: Decision) => Promise<void> }) {
  // Kept while the card folds away.
  const [last, setLast] = useState(approval);
  if (approval && approval !== last) setLast(approval);
  const [answered, setAnswered] = useState<Decision>();
  const [gone, setGone] = useState(false);
  const [problem, setProblem] = useState<string>();
  if (!last) return null;
  const tool = callOf(last);
  const answer = (decision: Decision) => {
    setAnswered(decision);
    setProblem(undefined);
    const leaving = setTimeout(() => setGone(true), reducedMotion() ? 0 : LEAVE_MS);
    onAnswer(last.id, decision).catch((error: unknown) => {
      clearTimeout(leaving);
      setAnswered(undefined);
      setGone(false);
      setProblem(`That didn't get through: ${error instanceof Error ? error.message : String(error)}`);
    });
  };
  return (
    <Unfold open={approval !== undefined && !gone} className="letter-ask">
      <AskCard tool={tool} why={reason ? sentence(reason) : undefined} {...(answered ? { leaving: answered } : {})}>
        <button type="button" className="button sun" onClick={() => answer("approve")}>
          {approvalVerb(tool).allow}
        </button>
        <button type="button" className="button" onClick={() => answer("deny")}>
          Deny
        </button>
      </AskCard>
      {problem ? <p className="problem">{problem}</p> : null}
    </Unfold>
  );
}
