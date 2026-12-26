"use client";

import type { NoticeLine } from "@/lib/notices";
import { Tile } from "../ui/Icon";
import { Row } from "./Tool";

/**
 * Something Mitt did or reported in a turn (checks it ran, a hook, a retry, a
 * note it sent the agent), drawn as a call is: a tile and one line, opening to
 * the rest when there is more.
 */
export function NoticeRow({ line, times = 1 }: { line: NoticeLine; times?: number }) {
  const checks = line.verb.startsWith("Check");
  return (
    <Row
      status={line.status}
      tile={<Tile kind={checks ? "check" : "quiet"} icon={checks ? "check" : "bell"} />}
      line={
        <>
          <span className="row-text">
            <span className="row-verb">{line.verb}</span>
            <span className="row-target row-target-plain">{line.target}</span>
          </span>
          {line.detail ? <span className="row-detail">{line.detail}</span> : null}
          {line.word ? <span className="row-word">{line.word}</span> : null}
          {times > 1 ? (
            <span className="row-detail" aria-label={`${times} times`}>
              ×{times}
            </span>
          ) : null}
        </>
      }
    >
      {line.body ? <pre className="plain">{line.body}</pre> : null}
    </Row>
  );
}
