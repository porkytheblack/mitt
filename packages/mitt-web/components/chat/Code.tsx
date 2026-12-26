"use client";

import { useEffect, useState } from "react";
import type { DiffLine } from "@/lib/diff";
import { highlight } from "@/lib/highlight";
import { Icon } from "../ui/Icon";

/** Highlighted HTML for the code, waiting briefly while it is still streaming in. */
function useHighlighted(code: string, language: string | undefined): string | undefined {
  const [html, setHtml] = useState<string>();
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      void highlight(code, language).then((result) => {
        if (live) setHtml(result);
      });
    }, 80);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [code, language]);
  return html;
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="copy"
      onClick={async (event) => {
        event.stopPropagation();
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
      }}
    >
      <span className="swap" key={String(copied)}>
        {copied ? (
          <>
            <Icon name="check" />
            Copied
          </>
        ) : (
          label
        )}
      </span>
    </button>
  );
}

/** A fenced block in a reply. */
export function CodeBlock({ code, language }: { code: string; language?: string }) {
  const html = useHighlighted(code, language);
  return (
    <div className="code">
      <div className="code-head">
        <span>{language ?? "text"}</span>
        <CopyButton text={code} />
      </div>
      {html ? (
        <div className="code-body" dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <pre className="code-body">
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
}

/** A file, or part of one, with its line numbers. */
export function FileView({ lines, language }: { lines: ReadonlyArray<{ n: number; text: string }>; language?: string }) {
  const code = lines.map((line) => line.text).join("\n");
  const html = useHighlighted(code, language);
  const start = lines[0]?.n ?? 1;
  return (
    <div className="file" style={{ counterReset: `line ${start - 1}` }}>
      {html ? (
        <div className="file-body numbered" dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <pre className="file-body numbered">
          <code>
            {lines.map((line) => (
              <span className="line" key={line.n}>
                {line.text}
                {"\n"}
              </span>
            ))}
          </code>
        </pre>
      )}
    </div>
  );
}

const DIFF_MARK: Record<DiffLine["kind"], string> = { add: "+", del: "−", same: " ", hunk: " " };

/** Changed lines with their context: an edit's, or a turn's from its checkpoint. */
export function DiffView({ lines }: { lines: ReadonlyArray<DiffLine> }) {
  return (
    <pre className="diff">
      {lines.map((line, index) => (
        <span key={index} className={`diff-line diff-${line.kind}`}>
          <span className="diff-mark" aria-hidden>
            {DIFF_MARK[line.kind]}
          </span>
          {line.text || " "}
          {"\n"}
        </span>
      ))}
    </pre>
  );
}
