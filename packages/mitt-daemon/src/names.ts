import { createHash } from "node:crypto";
import { extname } from "node:path";
import { InvalidRequestError } from "./errors.js";

/*
 * Names for files that come from somewhere else (a browser, a model): what
 * they may hold, and how two that would be the same are told apart.
 */

/** The most bytes in one name. Disks stop at 255, and a number or an ending may be added. */
const MAX_NAME_BYTES = 200;
const MAX_PATH_CHARS = 400;

/** Control characters, those that turn a name's letters around to look like another's, and what some disk doesn't take in a name. */
const UNSAFE = /[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069<>:"|?*]/g;

/** One part of a path as every disk takes it. The same letters are always the same name, however they were composed. */
function safePart(part: string): string {
  const clean = Buffer.from(part, "utf8").toString("utf8").normalize("NFC").replace(UNSAFE, "_").trim();
  return shorten(clean);
}

/** `name` cut to what a disk takes, its ending kept. */
function shorten(name: string): string {
  if (Buffer.byteLength(name) <= MAX_NAME_BYTES) return name;
  const { stem, ending } = splitEnding(name);
  const kept = Buffer.byteLength(ending) <= 20 ? ending : "";
  let cut = kept ? stem : name;
  while (Buffer.byteLength(cut + kept) > MAX_NAME_BYTES) cut = [...cut].slice(0, -1).join("");
  return cut + kept;
}

function splitEnding(name: string): { stem: string; ending: string } {
  const [ending = ""] = /\.tar\.[a-z0-9]+$/i.exec(name) ?? [extname(name)];
  return { stem: name.slice(0, name.length - ending.length), ending };
}

/** A file's own name for a file sent as `given`: a browser may send a path, and a path must never choose the folder. */
export function fileName(given: string): string {
  const last = given.split(/[/\\]/).filter(Boolean).at(-1) ?? "";
  const name = safePart(last);
  return name === "" || /^\.+$/.test(name) ? "file" : name;
}

/** The nth of a name: `lamp (2).glb`. */
export function nthName(name: string, n: number): string {
  if (n < 2) return name;
  const { stem, ending } = splitEnding(name);
  return `${stem} (${n})${ending}`;
}

/**
 * A relative path to call something by, such as `renders/front.png`, so a
 * client can save it under that name in a folder it chose. One that would
 * lead out of the folder is refused.
 */
export function relativeName(given: string): string {
  const parts = given.split(/[/\\]/).map(safePart).filter(Boolean);
  if (parts.length === 0) throw new InvalidRequestError("A name can't be empty.");
  if (parts.some((part) => part === "." || part === "..")) throw new InvalidRequestError(`"${given}" can't be a name: it is saved under it, so it can't hold "." or "..".`);
  const name = parts.join("/");
  if (name.length > MAX_PATH_CHARS) throw new InvalidRequestError(`A name has at most ${MAX_PATH_CHARS} characters.`);
  return name;
}

/** A short, stable name for a path, under which a plugin keeps that project's or work tree's data in its home. */
export function pathKey(path: string): string {
  return createHash("sha256").update(path).digest("hex").slice(0, 16);
}

/** Whether two names are one. Many disks don't tell `Lamp.glb` from `lamp.glb`. */
export const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
