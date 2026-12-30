"use client";

import { memo, useMemo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { readChart } from "@/lib/chart/read";
import { ChartView } from "./Chart";
import { CodeBlock } from "./Code";

interface HastNode {
  type: string;
  value?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

interface MdastNode {
  type: string;
  value?: string;
  children?: MdastNode[];
}

/**
 * Markdown joins lines a single newline apart into one; in what Mitt and
 * the person write, that newline is meant. Each becomes a line break.
 * (Code keeps its newlines anyway: its text isn't a `text` node.)
 */
function remarkLineBreaks() {
  const visit = (node: MdastNode): void => {
    if (!node.children) return;
    node.children = node.children.flatMap((child) => {
      if (child.type !== "text" || !child.value?.includes("\n")) {
        visit(child);
        return [child];
      }
      return child.value.split(/\r?\n/).flatMap((line, index) => [
        ...(index > 0 ? [{ type: "break" }] : []),
        ...(line ? [{ type: "text", value: line }] : []),
      ]);
    });
  };
  return visit;
}

function textOf(node: HastNode): string {
  if (node.type === "text") return node.value ?? "";
  return (node.children ?? []).map(textOf).join("");
}

/** What an agent wrote as a chart: drawn once it can be read, and until then, or if it never can, as it was written. */
function Charted({ text }: { text: string }) {
  const chart = useMemo(() => {
    try {
      return readChart(text);
    } catch {
      return undefined;
    }
  }, [text]);
  return chart ? <ChartView chart={chart} /> : <CodeBlock code={text} language="chart" />;
}

const components: Components = {
  pre({ node }) {
    const code = (node as HastNode | undefined)?.children?.find((child) => child.tagName === "code");
    if (!code) return <pre>{node ? textOf(node as HastNode) : null}</pre>;
    const classes = code.properties?.className;
    const language = (Array.isArray(classes) ? classes : [])
      .map(String)
      .find((name) => name.startsWith("language-"))
      ?.slice("language-".length);
    const text = textOf(code).replace(/\n$/, "");
    if (language === "chart") return <Charted text={text} />;
    return <CodeBlock code={text} {...(language ? { language } : {})} />;
  },
  a({ href, children }) {
    return (
      <a href={href} target="_blank" rel="noreferrer">
        {children}
      </a>
    );
  },
  table({ children }) {
    return (
      <div className="table-wrap">
        <table>{children}</table>
      </div>
    );
  },
};

/** A reply, as Markdown. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="prose">
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkLineBreaks]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
