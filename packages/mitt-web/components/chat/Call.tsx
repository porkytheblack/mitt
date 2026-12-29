"use client";

import type { ReactNode } from "react";
import { fileContent, languageOf, numberedLines, plainName, shellOutput } from "@/lib/describe";
import { lineDiff } from "@/lib/diff";
import type { ToolItem } from "@/lib/timeline";
import { CopyButton, DiffView, FileView } from "./Code";
import { Markdown } from "./Markdown";

// What a tool call does, drawn as what it is: a command as a terminal, an
// edit as a diff, a file as a file. Before it runs (to decide on), and after.

const text = (value: unknown): string => (typeof value === "string" ? value : value === undefined ? "" : JSON.stringify(value, null, 2));

export function Terminal({ command, output, exitCode }: { command: string; output?: string; exitCode?: number }) {
  return (
    <div className="terminal">
      <div className="terminal-command">
        <span className="terminal-prompt" aria-hidden>
          $
        </span>
        <span>{command}</span>
        <CopyButton text={command} />
      </div>
      {output ? <pre className="terminal-output">{output}</pre> : null}
      {exitCode !== undefined ? (
        <div className="terminal-exit" data-tone={exitCode === 0 ? "ok" : "bad"}>
          exit {exitCode}
        </div>
      ) : null}
    </div>
  );
}

const Path = ({ children }: { children: string }) => <div className="call-path">{children}</div>;

/** What a call was given, each value by its name, for a tool this page has no drawing of. */
function Given({ input }: { input: Record<string, unknown> }) {
  const values = Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== "");
  if (values.length === 0) return null;
  return (
    <dl className="given">
      {values.map(([name, value]) => (
        <div key={name}>
          <dt>{plainName(name)}</dt>
          <dd>{text(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** JSON that came back as one line reads better laid out. */
function laidOut(data: unknown): string {
  if (typeof data !== "string" || !/^\s*[[{]/.test(data)) return text(data);
  try {
    return JSON.stringify(JSON.parse(data), null, 2);
  } catch {
    return data;
  }
}

/** What a call will do if it is allowed. */
export function CallPreview({ tool: { name, input } }: { tool: ToolItem }) {
  switch (name) {
    case "bash":
      return <Terminal command={text(input.command)} />;
    case "edit_file":
      return (
        <>
          <Path>{text(input.path)}</Path>
          <DiffView lines={lineDiff(text(input.old_string), text(input.new_string))} />
        </>
      );
    case "write_file":
      return (
        <>
          <Path>{text(input.path)}</Path>
          <FileView lines={numberedLines(text(input.content))} language={languageOf(text(input.path))} />
        </>
      );
    case "read_file":
      return <Path>{text(input.path)}</Path>;
    case "browser_navigate":
      return <Path>{text(input.url)}</Path>;
    default:
      return <Given input={input} />;
  }
}

/** Whether there is more to a call than its line says. */
export const hasDetails = ({ name, result }: ToolItem): boolean => name !== "view_image" || (result !== undefined && result.status !== "success");

/** What a call did, and what came back. */
export function CallDetails({ tool: { name, input, result } }: { tool: ToolItem }) {
  const failure = result && result.status !== "success" && result.message ? <p className="tool-error">{result.message}</p> : null;
  const shown = ((): ReactNode => {
    switch (name) {
      case "read_file": {
        if (result?.status !== "success") return null;
        const file = fileContent(result.data);
        return <FileView lines={file.lines} language={languageOf(file.path || text(input.path))} />;
      }
      case "edit_file":
        return <DiffView lines={lineDiff(text(input.old_string), text(input.new_string))} />;
      case "write_file":
        return <FileView lines={numberedLines(text(input.content))} language={languageOf(text(input.path))} />;
      case "bash": {
        const { output, exitCode } = shellOutput(result?.data);
        return <Terminal command={text(input.command)} output={output} {...(exitCode !== undefined ? { exitCode } : {})} />;
      }
      case "run_checks":
      case "glove_invoke_subagent":
        return result?.data ? <Markdown text={text(result.data)} /> : null;
      case "grep":
      case "list":
        return result?.data ? <pre className="plain">{text(result.data)}</pre> : null;
      case "view_image":
        return null;
      default:
        return (
          <>
            <Given input={input} />
            {result?.data !== undefined && result.data !== "" ? <pre className="plain">{laidOut(result.data)}</pre> : null}
          </>
        );
    }
  })();
  return (
    <>
      {failure}
      {shown}
    </>
  );
}
