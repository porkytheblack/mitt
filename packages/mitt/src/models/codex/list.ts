import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import type { MittConfig } from "../../project/config.js";
import { AppServer, codexEnv } from "./app-server.js";
import { codexProgram } from "./here.js";

/** How long Codex gets to say which models the person has. */
const LIST_MS = 20_000;
/** What it writes of them for its own use comes with their instructions, most of a megabyte. */
const MOST_BYTES = 32 * 1024 * 1024;

export interface CodexModelEntry {
  /** Codex's own name for it, such as `gpt-5.5`. */
  readonly id: string;
  readonly name: string;
  /** The model that is behind the name now. */
  readonly resolved?: string;
  /** What Codex fills of the model's window, where it says so. */
  readonly context_window?: number;
  readonly supported_parameters: ReadonlyArray<string>;
  readonly architecture: { readonly input_modalities: ReadonlyArray<string>; readonly output_modalities: ReadonlyArray<string> };
}

interface Offered {
  readonly model: string;
  readonly displayName: string;
  readonly isDefault: boolean;
  readonly inputModalities?: ReadonlyArray<string>;
  readonly supportedReasoningEfforts?: ReadonlyArray<unknown>;
}

/** What of the person's own settings for Codex bears on its models. */
interface Settings {
  readonly model?: string | null;
  readonly model_context_window?: number | null;
}

/** The models Codex offers the person, the one it takes by itself first. Asking calls none of them. */
export async function codexModels(config: MittConfig, signal?: AbortSignal): Promise<CodexModelEntry[]> {
  const program = await codexProgram(config);
  const until = AbortSignal.any([AbortSignal.timeout(LIST_MS), ...(signal ? [signal] : [])]);
  const [{ offered, settings }, windows] = await Promise.all([askedOf(program, until), windowsOf(program, until)]);
  const entry = (id: string, name: string, model: string, one: Offered | undefined): CodexModelEntry => {
    const window = windows(model, settings.model_context_window);
    return {
      id,
      name,
      ...(id === model ? {} : { resolved: model }),
      ...(window ? { context_window: window } : {}),
      supported_parameters: one?.supportedReasoningEfforts?.length === 0 ? [] : ["reasoning"],
      architecture: { input_modalities: one?.inputModalities ?? ["text", "image"], output_modalities: ["text"] },
    };
  };
  const usual = settings.model ?? offered.find(({ isDefault }) => isDefault)?.model;
  const first = offered.find(({ model }) => model === usual);
  return [
    ...(usual ? [entry("default", `Default (${first?.displayName ?? usual})`, usual, first)] : []),
    ...offered.map((one) => entry(one.model, one.displayName, one.model, one)),
  ];
}

async function askedOf(program: string, until: AbortSignal): Promise<{ readonly offered: Offered[]; readonly settings: Settings }> {
  const server = await AppServer.open(program, {}, until);
  try {
    const { config: settings } = await server.call<{ config: Settings }>("config/read");
    const offered: Offered[] = [];
    let cursor: string | null | undefined;
    do {
      const page: { data: Offered[]; nextCursor?: string | null } = await server.call("model/list", { cursor });
      offered.push(...page.data);
      cursor = page.nextCursor;
    } while (cursor);
    return { offered, settings };
  } catch (error) {
    if (until.aborted) throw new Error("Codex didn't say which models it has.", { cause: error });
    throw error;
  } finally {
    await server.close();
  }
}

type Windows = (model: string, set: number | null | undefined) => number | undefined;

/**
 * How much of each model's window Codex fills, which is often far less than
 * the model takes elsewhere. It says so only to those who look into it, so
 * nothing rests on that: without it, Mitt summarises where it would for any
 * model it doesn't know.
 */
async function windowsOf(program: string, signal: AbortSignal): Promise<Windows> {
  interface Known {
    readonly slug: string;
    readonly context_window?: number | null;
    readonly effective_context_window_percent?: number | null;
  }
  let known: ReadonlyArray<Known> = [];
  try {
    const { stdout } = await promisify(execFile)(program, ["debug", "models"], { env: codexEnv(), cwd: tmpdir(), signal, maxBuffer: MOST_BYTES });
    known = (JSON.parse(stdout) as { models: Known[] }).models;
  } catch {
    // As if it said nothing.
  }
  return (model, set) => {
    const one = known.find(({ slug }) => slug === model);
    const window = set ?? one?.context_window;
    return window ? Math.floor((window * (one?.effective_context_window_percent ?? 100)) / 100) : undefined;
  };
}
