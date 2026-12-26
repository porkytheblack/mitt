"use client";

import { useEffect, useRef, useState } from "react";
import { drawPage, openPdf } from "@/lib/pdf";

/** Pages drawn at most: a long document is better downloaded. */
const MOST_PAGES = 40;

/** A PDF's pages, one under the other, or only its first. */
export function PdfPages({ src, pages: most = MOST_PAGES }: { src: string; pages?: number }) {
  const paper = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<{ readonly count?: number; readonly problem?: string }>({});
  useEffect(() => {
    const sheet = paper.current;
    if (!sheet) return;
    let live = true;
    void (async () => {
      const response = await fetch(src);
      if (!response.ok) throw new Error("The daemon couldn't read it.");
      const { pages, close } = await openPdf(new Uint8Array(await response.arrayBuffer()));
      try {
        if (live) setState({ count: pages.numPages });
        const width = sheet.clientWidth * Math.min(window.devicePixelRatio || 1, 2);
        for (let number = 1; live && number <= Math.min(pages.numPages, most); number++) {
          const canvas = await drawPage(await pages.getPage(number), { width });
          canvas.setAttribute("role", "img");
          canvas.setAttribute("aria-label", `Page ${number}`);
          if (live) sheet.append(canvas);
        }
      } finally {
        await close();
      }
    })().catch((error: unknown) => live && setState({ problem: error instanceof Error ? error.message : String(error) }));
    return () => {
      live = false;
      sheet.replaceChildren();
    };
  }, [src, most]);
  return (
    <>
      <div className="pdf" ref={paper} />
      {state.problem ? <p className="quiet">It couldn&apos;t be opened as a PDF: {state.problem}</p> : null}
      {most > 1 && (state.count ?? 0) > most ? <p className="quiet">The first {most} of {state.count} pages. Download it for the rest.</p> : null}
    </>
  );
}
