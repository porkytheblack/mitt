import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { GloveFoldArgs } from "glove-core";
import { z } from "zod";
import type { MittConfig } from "../../../src/project/config.js";
import { editPathDecision } from "../../../src/project/permissions.js";
import type { Places } from "../../../src/project/places.js";
import type { Workspace } from "../../../src/project/workspace.js";
import { fail, guarded, ok, refused } from "./result.js";

const MAX_LINES = 2_000;
const MAX_LINE_CHARS = 2_000;

// ── Reading ────────────────────────────────────────────────────────────────

export const isBinary = (bytes: Uint8Array): boolean => bytes.subarray(0, 8_000).includes(0);

/** A text file as the agent reads it: its lines numbered from `offset` on, and a word on what is left. */
export function numbered(text: string, offset = 1, limit = MAX_LINES): string {
  const lines = text.split("\n");
  const slice = lines.slice(offset - 1, offset - 1 + limit);
  const body = slice
    .map((line, i) => `${offset + i}| ${line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}… (line cut)` : line}`)
    .join("\n");
  const end = offset - 1 + slice.length;
  return end < lines.length ? `${body}\n(lines ${offset}-${end} of ${lines.length}; read on with offset ${end + 1})` : body;
}

export function readFileTool(places: Places): GloveFoldArgs<{ path: string; offset?: number; limit?: number }> {
  return {
    name: "read_file",
    description: `Read a text file in the project. Lines come back numbered ("12| text"), up to ${MAX_LINES} at a time; use offset and limit to page through long files. Paths are relative to the project root; a file you were handed, one in the scratch folder or one of a skill's goes by its absolute path.`,
    inputSchema: z.object({
      path: z.string().describe("File path, relative to the project root"),
      offset: z.number().int().min(1).optional().describe("First line to read, from 1"),
      limit: z.number().int().min(1).max(MAX_LINES).optional().describe(`How many lines, at most ${MAX_LINES}`),
    }),
    // Files that hold credentials (.env, keys), and links to them, are read only when the person says so.
    requiresPermission: ({ path }) => places.asks(path),
    async do({ path, offset, limit }) {
      return guarded(async () => {
        const file = await places.resolve(path);
        const info = await stat(file);
        if (info.isDirectory()) return fail(`${path} is a directory. Use list to see what is in it.`);
        const bytes = await readFile(file);
        if (isBinary(bytes)) return fail(`${path} looks like a binary file (${info.size} bytes); it was not read.`);
        return ok(`${places.display(file)}\n${numbered(bytes.toString("utf8"), offset, limit)}`);
      });
    },
  };
}

// ── Writing ────────────────────────────────────────────────────────────────

export function writeFileTool(ws: Workspace, config: MittConfig): GloveFoldArgs<{ path: string; content: string }> {
  return {
    name: "write_file",
    description: "Create a file, or replace a whole file. To change part of an existing file, use edit_file instead. Creates missing directories.",
    inputSchema: z.object({
      path: z.string().describe("File path, relative to the project root"),
      content: z.string().describe("The complete new contents"),
    }),
    requiresPermission: ({ path }) => editPathDecision(config, resolve(ws.root, path), ws.root) === "ask",
    async do({ path, content }) {
      if (editPathDecision(config, resolve(ws.root, path), ws.root) === "deny") return refused("Writing files");
      return guarded(async () => {
        const file = await ws.resolve(path);
        const existed = await stat(file).then((info) => info.isFile(), () => false);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, content);
        const lines = content === "" ? 0 : content.split("\n").length;
        return ok(`${existed ? "Replaced" : "Created"} ${ws.display(file)} (${lines} lines).`);
      });
    },
  };
}

export function editFileTool(ws: Workspace, config: MittConfig): GloveFoldArgs<{ path: string; old_string: string; new_string: string; replace_all?: boolean }> {
  return {
    name: "edit_file",
    description: "Replace exact text in a file. old_string must match the file exactly, whitespace included, and must be unique unless replace_all is set: include enough surrounding lines to make it so. Read the file first.",
    inputSchema: z.object({
      path: z.string().describe("File path, relative to the project root"),
      old_string: z.string().min(1).describe("The exact text to replace"),
      new_string: z.string().describe("The text to put in its place"),
      replace_all: z.boolean().optional().describe("Replace every occurrence instead of exactly one"),
    }),
    requiresPermission: ({ path }) => editPathDecision(config, resolve(ws.root, path), ws.root) === "ask",
    async do({ path, old_string, new_string, replace_all }) {
      if (editPathDecision(config, resolve(ws.root, path), ws.root) === "deny") return refused("Editing files");
      return guarded(async () => {
        if (old_string === new_string) return fail("old_string and new_string are the same; nothing to change.");
        const file = await ws.resolve(path);
        const text = await readFile(file, "utf8");
        const count = text.split(old_string).length - 1;
        if (count === 0) return fail(`old_string was not found in ${ws.display(file)}. Read the file again and copy the text exactly.`);
        if (count > 1 && !replace_all) return fail(`old_string appears ${count} times in ${ws.display(file)}. Add surrounding lines to make it unique, or set replace_all.`);
        const updated = replace_all ? text.split(old_string).join(new_string) : text.replace(old_string, () => new_string);
        await writeFile(file, updated);
        const firstLine = text.slice(0, text.indexOf(old_string)).split("\n").length;
        return ok(`Edited ${ws.display(file)}: ${replace_all ? `${count} replacements` : `1 replacement at line ${firstLine}`}.`);
      });
    },
  };
}
