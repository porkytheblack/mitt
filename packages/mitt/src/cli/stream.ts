import type { TurnHandlers, TurnResult } from "../client/turn.js";
import { describeFailure, describeSandbox, dim, print, printChecks, printProgress, printResults, printReview, printToolEnd, printToolStart, red, yellow } from "./terminal.js";

/** Prints a turn as it happens: the reply as it streams, each tool call, and what Mitt itself did. */
export function printingHandlers(onApproval: TurnHandlers["onApproval"]): TurnHandlers {
  let atLineStart = true;
  const newline = () => {
    if (!atLineStart) print("\n");
    atLineStart = true;
  };
  return {
    onText(delta) {
      print(delta);
      atLineStart = delta.endsWith("\n");
    },
    onToolStart(tool) {
      newline();
      printToolStart(tool);
    },
    onToolEnd: printToolEnd,
    onCompaction() {
      newline();
      print(`${dim("(compacting the session to make room)")}\n`);
    },
    onNotice(text) {
      newline();
      print(`${yellow(text)}\n`);
    },
    onChecks(checks) {
      newline();
      printChecks(checks);
    },
    onResults(results) {
      newline();
      printResults(results);
    },
    onRetry(attempt, error) {
      newline();
      print(`${dim(`(the model's request failed${error ? `: ${error}` : ""}; trying again, attempt ${attempt})`)}\n`);
    },
    onSandbox(sandbox) {
      const what = describeSandbox(sandbox);
      if (!what) return;
      newline();
      print(`${dim(`(${what})`)}\n`);
    },
    onProgress(progress) {
      newline();
      printProgress(progress);
    },
    onReview: printReview,
    onApproval,
  };
}

/** How a turn ended, when it didn't simply complete. */
export function printOutcome(result: TurnResult): void {
  print("\n");
  if (result.status === "failed") print(`${red("✗")} ${describeFailure(result.error)}\n`);
  if (result.status === "cancelled") print(`${yellow("■")} stopped\n`);
  if (result.status === "suspended") print(`${yellow("…")} waiting on an approval; answer it and the run picks up where it stopped\n`);
}
