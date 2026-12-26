import { useEffect, useState } from "react";

export interface TextFile {
  /** Undefined while it is read. */
  readonly text?: string;
  /** There is more of it than was asked for. */
  readonly cut?: boolean;
  readonly problem?: string;
}

/** The start of a text file, at most `most` bytes of it. */
export function useTextFile(src: string | undefined, most: number): TextFile {
  const [read, setRead] = useState<{ readonly key: string; readonly file: TextFile }>();
  const key = `${most} ${src}`;
  useEffect(() => {
    if (!src) return;
    let live = true;
    const done = (file: TextFile) => live && setRead({ key, file });
    fetch(src, { headers: { range: `bytes=0-${most - 1}` } })
      .then(async (response) => {
        // An empty file has no first byte to ask for.
        if (response.status === 416) return done({ text: "" });
        if (!response.ok) return done({ problem: "The daemon couldn't read it." });
        const whole = Number(response.headers.get("content-range")?.split("/")[1]);
        const text = await response.text();
        // Cut in the middle of a line, and maybe of a character: back to the last whole line.
        const cut = whole > most;
        done({ text: cut ? text.slice(0, text.lastIndexOf("\n") + 1) || text : text, cut });
      })
      .catch(() => done({ problem: "The web server isn't answering." }));
    return () => {
      live = false;
    };
  }, [src, most, key]);
  return read?.key === key ? read.file : {};
}
