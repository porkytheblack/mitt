"use client";

import { useRef } from "react";
import { useKnownNames } from "@/lib/known";
import { LOOKS, lookOfName } from "@/lib/results";
import { isWaiting, type UserItem } from "@/lib/timeline";
import { tokensOf } from "@/lib/triggers";
import { Unfold } from "../motion";
import { Icon, type IconName } from "../ui/Icon";
import { Picture } from "../ui/Picture";

const MARK: Record<"command" | "file" | "agent", IconName> = { command: "slash", file: "file", agent: "subagent" };

/** A message's text, with the commands, files and agents it names marked as what they are. */
function MarkedText({ text }: { text: string }) {
  const known = useKnownNames();
  return (
    <p>
      {tokensOf(text, known).map((token, index) =>
        token.kind ? (
          <span key={index} className="said-token" data-kind={token.kind}>
            <Icon name={MARK[token.kind]} />
            {token.text.slice(1).replace(/^"|"$/g, "")}
          </span>
        ) : (
          token.text
        ),
      )}
    </p>
  );
}

const waitsFor = ({ queued, left, why = "Queued." }: UserItem): string => {
  if (queued) return `${why} It runs when the current work finishes.`;
  return left === undefined ? "Mitt reads this as soon as it can." : "Not read yet. It goes with your next message.";
};

const isUnread = (item: UserItem): boolean => item.left !== undefined || isWaiting(item);

/** What a message waits for. It folds away with the words it had once Mitt has read the message. */
function Waits({ item }: { item: UserItem }) {
  const waiting = isUnread(item);
  const words = useRef("");
  if (waiting) words.current = waitsFor(item);
  return (
    <Unfold open={waiting} className="said-note">
      {words.current}
    </Unfold>
  );
}

/** What the person sent: the text, then the pictures and files that went with it. */
export function Said({ item }: { item: UserItem }) {
  return (
    <>
      <div className="said-bubble" data-waiting={isUnread(item) ? "" : undefined}>
        {item.text ? <MarkedText text={item.text} /> : null}
        {item.images?.length ? (
          <div className="said-images">
            {item.images.map((src, position) => (
              <Picture key={position} src={src} alt={`Image ${position + 1} sent with this message`} />
            ))}
          </div>
        ) : null}
        {item.attachments?.length ? (
          <ul className="said-files" aria-label="Files sent with this message">
            {item.attachments.map((attachment, position) => (
              <li key={position} title={attachment.about}>
                <Icon name={attachment.elsewhere ? "link" : LOOKS[lookOfName(attachment.name)].icon} />
                {attachment.name}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <Waits item={item} />
    </>
  );
}
