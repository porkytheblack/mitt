import type { Whereabouts } from "./place.js";

/** A file (a folder is one, as a zip), a JSON value, or something that is somewhere, such as a site. */
export type Kind = "file" | "json" | "place";

/** Something a thread handed back. */
export interface Output {
  /** The same for every version. */
  readonly id: string;
  /** One of its kind in the thread: "lamp.glb", "renders/front.png", "stats". */
  readonly name: string;
  readonly kind: Kind;
  /** What it is, in a few words. */
  readonly title?: string;
  /** One line whoever gets it should know. */
  readonly note?: string;
  readonly mediaType: string;
  readonly bytes: number;
  /** A picture's. */
  readonly size?: { readonly width: number; readonly height: number };
  /** A folder, handed over as a zip: how many files are in it. */
  readonly entries?: number;
  /** A folder that is a web page with all it needs: the page it opens with. `page` serves each of its files. */
  readonly page?: string;
  /** A JSON value of up to 64 KB. A larger one is read as a file. */
  readonly value?: unknown;
  /** Something that is somewhere: where, and what to know of it. */
  readonly where?: Whereabouts;
  /** 1, and one more each time the same name is handed over again. */
  readonly version: number;
  /** Newest first, in a list. */
  readonly versions?: ReadonlyArray<OutputVersion>;
  readonly at: string;
  readonly runId: string;
  /** The tool call that handed it over. */
  readonly callUid?: string;
  /** The expected result it is, by name. */
  readonly meets?: string;
  /** Where it was: relative to the workspace, when it was in there. */
  readonly source?: string;
}

export interface OutputVersion {
  readonly version: number;
  readonly at: string;
  readonly bytes: number;
  readonly runId: string;
}

/** A value longer than this stays out of events and transcripts, which are kept and sent many times. */
const BRIEF_BYTES = 4 * 1024;

/** The result without a long value: enough to say what it is, wherever it goes. Its file has the value. */
export function brief(output: Output): Output {
  if (output.value === undefined || output.bytes <= BRIEF_BYTES) return output;
  return { ...output, value: undefined };
}
