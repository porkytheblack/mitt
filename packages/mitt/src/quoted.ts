import { cut } from "mitt-daemon/client";

/*
 * Names and values from a session in what Mitt tells an agent: in quotes and
 * on one line, so none can pass for a line of Mitt's own.
 */

/** A text from a session. */
export const quoted = (text: unknown, most = 200): string => JSON.stringify(cut(String(text), most));

/** A value from a session. It says so when that isn't all of it. */
export const shown = (value: unknown, most: number): string => upTo(most, JSON.stringify(value) ?? "nothing");

/** As much of a line as fits, and how much there is when that isn't all. */
export const upTo = (most: number, text: string): string => (text.length > most ? `${cut(text, most)} (cut: it has ${text.length} characters)` : text);
