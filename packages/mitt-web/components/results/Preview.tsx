"use client";

import { useMemo, useRef, type CSSProperties, type ReactNode } from "react";
import { languageOf, numberedLines } from "@/lib/describe";
import { useNear } from "@/lib/near";
import { lookOf, LOOKS, pageUrl, resultUrl, titleOf, type Look, type Output } from "@/lib/results";
import { parseTable } from "@/lib/table";
import { useTextFile, type TextFile } from "@/lib/text-file";
import { FileView } from "../chat/Code";
import { Markdown } from "../chat/Markdown";
import { Tile } from "../ui/Icon";
import { Picture } from "../ui/Picture";
import { DataView, TableView } from "./Data";
import { ModelView } from "./ModelView";
import { PdfPages } from "./PdfPages";

/** How much of a text file is read: to give an idea of it, and to read it whole. */
const GLIMPSE_BYTES = 12_000;
const WHOLE_BYTES = 600_000;
const GLIMPSE_ROWS = 7;
const WHOLE_ROWS = 1000;

interface Seen {
  readonly sessionId: string;
  readonly src: string;
  readonly output: Output;
  /** All of it, in the panel; otherwise a glimpse, in the thread. */
  readonly whole: boolean;
}

/** What needs the file's text first. */
function Text({ src, whole, children }: Seen & { children: (text: string, file: TextFile) => ReactNode }) {
  const file = useTextFile(src, whole ? WHOLE_BYTES : GLIMPSE_BYTES);
  if (file.problem) return <p className="quiet">{file.problem}</p>;
  if (file.text === undefined) return <p className="quiet">Reading it…</p>;
  if (!file.text) return <p className="quiet">It is empty.</p>;
  return (
    <>
      {children(file.text, file)}
      {whole && file.cut ? <p className="quiet">The first part of it. Download it for the rest.</p> : null}
    </>
  );
}

function Table({ text, whole }: { text: string; whole: boolean }) {
  const rows = useMemo(() => parseTable(text), [text]);
  return <TableView rows={rows} most={whole ? WHOLE_ROWS : GLIMPSE_ROWS} />;
}

function Data({ text, whole }: { text: string; whole: boolean }) {
  const value = useMemo(() => {
    try {
      return { of: JSON.parse(text) as unknown };
    } catch {
      return undefined;
    }
  }, [text]);
  return value ? <DataView value={value.of} {...(whole ? {} : { most: GLIMPSE_ROWS })} /> : <FileView lines={numberedLines(text)} language="json" />;
}

const VIEWS: Readonly<Partial<Record<Look, (seen: Seen) => ReactNode>>> = {
  image: ({ src, output }) => <Picture src={src} alt={titleOf(output)} name={output.name.split("/").pop()!} />,
  model: ({ src, output, whole }) => <ModelView src={src} name={output.name} whole={whole} />,
  video: ({ src }) => <video src={src} controls playsInline preload="metadata" />,
  audio: ({ src }) => <audio src={src} controls preload="metadata" />,
  pdf: ({ src, whole }) => <PdfPages src={src} {...(whole ? {} : { pages: 1 })} />,
  // It runs at an address of its own, which is another site to the browser: "same-origin" is that one.
  page: ({ sessionId, output }) => <iframe src={pageUrl(sessionId, output)} title={titleOf(output)} sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox" loading="lazy" />,
  writing: (seen) => <Text {...seen}>{(text) => <Markdown text={text} />}</Text>,
  table: (seen) => <Text {...seen}>{(text) => <Table text={text} whole={seen.whole} />}</Text>,
  text: (seen) => <Text {...seen}>{(text) => <FileView lines={numberedLines(text)} language={languageOf(seen.output.name)} />}</Text>,
  data: (seen) =>
    seen.output.value !== undefined ? (
      <DataView value={seen.output.value} {...(seen.whole ? {} : { most: GLIMPSE_ROWS })} />
    ) : (
      <Text {...seen}>{(text) => <Data text={text} whole={seen.whole} />}</Text>
    ),
};

export const canPreview = (output: Output): boolean => VIEWS[lookOf(output)] !== undefined;

/** A result, drawn as what it is. Read once it comes near the screen. */
export function Preview({ sessionId, output, whole = false }: { sessionId: string; output: Output; whole?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const near = useNear(box);
  const look = lookOf(output);
  const view = VIEWS[look];
  const { size } = output;
  return (
    <div className="preview" ref={box} data-look={look} data-whole={whole ? "" : undefined} style={size ? ({ "--ratio": size.width / size.height } as CSSProperties) : undefined}>
      {!view ? (
        <div className="preview-none">
          <Tile kind={LOOKS[look].kind} icon={LOOKS[look].icon} size="large" />
          <p>There is nothing to show for this kind of file here. Download it to open it.</p>
        </div>
      ) : near || whole ? (
        view({ sessionId, src: resultUrl(sessionId, output), output, whole })
      ) : null}
    </div>
  );
}
