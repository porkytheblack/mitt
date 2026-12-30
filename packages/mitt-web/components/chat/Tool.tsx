"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { elapsed } from "@/lib/activity";
import { describe, exploreSummary } from "@/lib/describe";
import { useKeptImage } from "@/lib/images";
import { useNow } from "@/lib/time";
import type { ToolItem } from "@/lib/timeline";
import type { Approval } from "@/lib/types";
import { tileOf } from "@/lib/work";
import { Unfold } from "../motion";
import { Tile } from "../ui/Icon";
import { Picture } from "../ui/Picture";
import { CallDetails, hasDetails } from "./Call";

export type ToolStatus = "asking" | "running" | "done" | "error" | "denied" | "stopped";

/** A call that needed the person's answer and wasn't allowed. */
const HELD: Partial<Record<Approval["status"], ToolStatus>> = { pending: "asking", denied: "denied", expired: "denied", cancelled: "stopped" };

/** Where a call stands, given whether its session still has a run going. */
export function toolStatus(tool: ToolItem, sessionRunning: boolean): ToolStatus {
  const held = tool.approval && HELD[tool.approval.status];
  if (held) return held;
  if (tool.result) {
    if (tool.result.status === "aborted") return "stopped";
    if (tool.result.status !== "error") return "done";
    // A saved transcript keeps only the refusal, as glove-core words it.
    return /^Permission denied for tool/.test(tool.result.message ?? "") ? "denied" : "error";
  }
  return sessionRunning ? "running" : "stopped";
}

const STATUS_WORD: Partial<Record<ToolStatus, string>> = { asking: "Waiting for you", denied: "Denied", stopped: "Stopped", error: "Failed" };
/** A call that takes longer than this shows how long. */
const LONG_MS = 3_000;

/** A command's exit code reads as how it went; any other detail is plain. */
function detailTone(tool: ToolItem, detail: string): "ok" | "bad" | undefined {
  if (tool.name !== "bash" || !detail.startsWith("exit ")) return undefined;
  return detail === "exit 0" ? "ok" : "bad";
}

/** One line of work that opens to the rest: a call, a run of reads, something reported. */
export function Row({ status, tile, line, children, fresh = false }: { status: string; tile: ReactNode; line: ReactNode; children?: ReactNode; fresh?: boolean }) {
  const [open, setOpen] = useState(false);
  const content = (
    <>
      <span className="row-tile">
        {tile}
        <span className="row-mark" aria-hidden />
      </span>
      {line}
    </>
  );
  return (
    <div className="row" data-status={status} data-fresh={fresh ? "" : undefined}>
      {children ? (
        <>
          <button type="button" className="row-line" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
            {content}
            <span className="chevron" aria-hidden />
          </button>
          <Unfold open={open}>
            <div className="row-body">{children}</div>
          </Unfold>
        </>
      ) : (
        <div className="row-line">{content}</div>
      )}
    </div>
  );
}

/** How long a call has been going, once that is worth knowing. */
function Going({ since }: { since: string }) {
  const now = useNow(1000);
  return now - Date.parse(since) > LONG_MS ? <span className="row-detail">{elapsed(since, now)}</span> : null;
}

export function ToolRow({ tool, sessionRunning, nested = false }: { tool: ToolItem; sessionRunning: boolean; nested?: boolean }) {
  const status = toolStatus(tool, sessionRunning);
  const { verb, target, detail } = describe(tool, status !== "running" && status !== "asking");
  const tone = detail ? detailTone(tool, detail) : undefined;
  // A command's exit code already says that it failed.
  const word = status === "error" && tone === "bad" ? undefined : STATUS_WORD[status];
  const review = tool.review;
  // Rows that arrive while it works rise into place; a thread read back is just there.
  const [fresh] = useState(Boolean(tool.running));
  return (
    <>
      <Row
        status={status}
        fresh={fresh}
        tile={<Tile {...tileOf(tool.name)} {...(nested ? { size: "small" } : {})} />}
        line={
          <>
            <span className="row-text">
              <span className="row-verb" key={verb}>
                {verb}
              </span>
              {target ? <span className="row-target">{target}</span> : null}
            </span>
            {status === "running" && tool.startedAt ? <Going since={tool.startedAt} /> : null}
            {detail ? (
              <span className="row-detail" data-tone={tone}>
                {detail}
              </span>
            ) : null}
            {word ? <span className="row-word">{word}</span> : null}
            {review?.verdict === "continue" ? (
              <span className="row-auto" title={`Auto mode ran this: ${review.reason}`}>
                Auto
              </span>
            ) : null}
          </>
        }
      >
        {review || hasDetails(tool) ? (
          <>
            {review ? (
              <p className="row-review">
                {review.verdict === "continue" ? "Auto mode ran this" : "Auto mode brought this to you"}: {review.reason}
              </p>
            ) : null}
            <CallDetails tool={tool} />
          </>
        ) : null}
      </Row>
      {typeof (tool.result?.renderData as { image?: unknown } | undefined)?.image === "string" ? <SeenImage tool={tool} /> : null}
    </>
  );
}

/** What the agent looked at, or made: the daemon's copy, as it saw it. */
function SeenImage({ tool }: { tool: ToolItem }) {
  const shown = (tool.result?.renderData ?? {}) as { image?: unknown; width?: number; height?: number; path?: string };
  const name = typeof shown.image === "string" ? shown.image : undefined;
  const box = useRef<HTMLDivElement>(null);
  const kept = useKeptImage(name, box);
  if (!name || kept.state === "gone") return null;
  const label = shown.path ?? (typeof tool.input.path === "string" ? tool.input.path : "image");
  const size = shown.width && shown.height ? { "--wide": `${shown.width}px`, "--ratio": shown.width / shown.height } : {};
  return (
    <div className="seen" ref={box} style={size as CSSProperties}>
      {kept.state === "shown" ? <Picture src={kept.url} alt={`What Mitt ${tool.name === "make_picture" ? "made" : "looked at"}: ${label}`} name={label.split("/").pop()!} /> : null}
    </div>
  );
}

/** A run of reads and searches, folded into one line that counts up as it goes. */
export function ExploreRow({ tools, sessionRunning }: { tools: ReadonlyArray<ToolItem>; sessionRunning: boolean }) {
  const working = tools.some((tool) => toolStatus(tool, sessionRunning) === "running");
  const [fresh, setFresh] = useState(working);
  useEffect(() => {
    if (working) setFresh(true);
  }, [working]);
  if (tools.length === 1) return <ToolRow tool={tools[0]!} sessionRunning={sessionRunning} />;
  const failed = tools.filter((tool) => toolStatus(tool, sessionRunning) === "error").length;
  return (
    <Row
      status={working ? "running" : "done"}
      fresh={fresh}
      tile={<Tile kind="read" icon="folder" />}
      line={
        <>
          <span className="row-text">
            <span className="row-verb" key={String(working)}>
              {working ? "Exploring" : "Explored"}
            </span>
            <span className="row-target row-target-plain">{exploreSummary(tools)}</span>
          </span>
          {failed ? <span className="row-word">{failed} failed</span> : null}
        </>
      }
    >
      <div className="row-group">
        {tools.map((tool) => (
          <ToolRow key={tool.key} tool={tool} sessionRunning={sessionRunning} nested />
        ))}
      </div>
    </Row>
  );
}
