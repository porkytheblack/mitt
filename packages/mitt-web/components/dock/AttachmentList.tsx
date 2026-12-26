"use client";

import type { Attachment } from "@/lib/attachments";
import { bytesText } from "@/lib/bytes";
import type { Attachments } from "@/lib/use-attachments";
import { Icon } from "../ui/Icon";
import { Picture } from "../ui/Picture";

const kindOf = (attachment: Attachment) =>
  attachment.kind === "pdf" ? "PDF" : attachment.name.includes(".") ? attachment.name.split(".").pop()!.slice(0, 4).toUpperCase() : "TXT";

function Remove({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="attachment-remove" aria-label={label} onClick={onClick}>
      <Icon name="close" />
    </button>
  );
}

/** The files that go with the next message, over its text. */
export function AttachmentList({ attachments: { list, reading, problems, remove, dismiss } }: { attachments: Attachments }) {
  if (list.length + problems.length + reading === 0) return null;
  return (
    <ul className="attachments" aria-label="Attached files" aria-live="polite">
      {list.map((attachment) => (
        <li key={attachment.id} className="attachment">
          {attachment.preview ? <Picture src={attachment.preview} alt={attachment.name} name={attachment.name} /> : <span className="attachment-kind">{kindOf(attachment)}</span>}
          <span className="attachment-name">{attachment.name}</span>
          <span className="attachment-meta">
            {bytesText(attachment.bytes)}
            {attachment.note ? ` · ${attachment.note}` : ""}
          </span>
          <Remove label={`Remove ${attachment.name}`} onClick={() => remove(attachment.id)} />
        </li>
      ))}
      {reading ? <li className="attachment attachment-reading">Reading {reading === 1 ? "a file" : `${reading} files`}…</li> : null}
      {problems.map((problem) => (
        <li key={problem.id} className="attachment attachment-problem" role="alert">
          <span className="attachment-name">{problem.text}</span>
          <Remove label="Dismiss" onClick={() => dismiss(problem.id)} />
        </li>
      ))}
    </ul>
  );
}
