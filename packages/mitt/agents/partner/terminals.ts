import type { AgentEvent, IGloveRunnable, Tool, ToolResultData } from "glove-core";
import { ChartProblem, chartsIn, readChart } from "mitt-web/charts";
import { OPEN_TERMINAL_TOOL } from "../../src/protocol.js";
import { fail, type AnyTool } from "../../src/tools/result.js";
import { Pictures, withPictures, type PictureSource } from "./pictures.js";
import type { PartnerContext } from "./run-context.js";

/*
 * What it shows the person besides words: what it found, as facts, pictures
 * and charts, options to choose from, a form, a list to go through. Foundry
 * gives it the tools and tells it of the answer, the daemon serves what it
 * opened, and clients draw it where it was opened.
 */

const UPDATE_TERMINAL_TOOL = "glove_terminal_update";

/** The tools for them, all of which its model has. */
export const TERMINAL_TOOLS = [OPEN_TERMINAL_TOOL, UPDATE_TERMINAL_TOOL, "glove_terminal_check", "glove_terminal_answer"] as const;

/** The person answered one, or tapped something on it: their word as much as a message is. */
export const isTap = ({ source }: AgentEvent): boolean => source === "foundry:terminal";

/** One that is open is in front of the person, as a message is. */
export function countOpened(agent: IGloveRunnable, run: PartnerContext): void {
  agent.addSubscriber({
    async record(type, data) {
      const { tool_name: tool, result } = data as { readonly tool_name?: string; readonly result?: { readonly status?: string } };
      if (type === "tool_use_result" && tool === OPEN_TERMINAL_TOOL && result?.status === "success") run.untold = false;
    },
  });
}

/** What the model is told of what Mitt adds to them. Glove's own words say the rest. */
const CONTENT = [
  "Markdown, without HTML. A ```chart block in it is drawn as a chart: lines such as type: line (or area, bar, scatter), title: …, unit: € and, for bars or areas that add up, stacked: yes;",
  "then the numbers as CSV, first a row of names, then a row for each point. The first column goes along the axis (2025-01, a year, a name), and each other column is a series.",
  "One chart has one unit. For a scatter chart both columns are numbers, and a name for each point may stand before them.",
].join(" ");
const IMAGES = "Pictures: url, exactly as you found it on the web, or file and session for one that a session made (PNG, JPEG, GIF or WebP). In alt, what it shows.";

type Schema = { properties?: Record<string, Schema>; items?: Schema; description?: string } & Record<string, unknown>;

/**
 * Has this run's terminals show what Glove leaves to the application: the
 * pictures the agent found or a session made, and charts. Foundry makes the
 * tools itself, so each is taken from the agent as it is there, and put back
 * under its name with this before it.
 */
export function showMore(agent: IGloveRunnable, source: Omit<PictureSource, "messages" | "signal">): void {
  const { tools = [] } = (agent as unknown as { readonly executor?: { readonly tools?: ReadonlyArray<Tool<unknown>> } }).executor ?? {};
  const own = tools.filter(({ name }) => name === OPEN_TERMINAL_TOOL || name === UPDATE_TERMINAL_TOOL);
  if (own.length) agent.replaceTools(own.map(({ name }) => name), own.map((tool) => showing(tool, { ...source, messages: () => agent.store.getMessages() })));
}

/** One of those tools, for what it opens or changes. */
export function showing(tool: Pick<Tool<unknown>, "name" | "description" | "jsonSchema" | "run">, source: Omit<PictureSource, "signal">): AnyTool {
  return {
    name: tool.name,
    description: tool.description,
    ...(tool.jsonSchema ? { jsonSchema: described(tool.jsonSchema as Schema) } : {}),
    async do(input: unknown, _display, _glove, signal, selection, call) {
      const wrong = chartProblems(input);
      if (wrong.length) return fail(`Nothing was ${tool.name === OPEN_TERMINAL_TOOL ? "opened" : "changed"}. What is wrong with ${wrong.length > 1 ? "the charts" : "the chart"}:\n${wrong.map((problem) => `- ${problem}`).join("\n")}`);
      const pictures = new Pictures({ ...source, ...(signal ? { signal } : {}) });
      const result = await tool.run(await withPictures(input, pictures), undefined, signal, selection, call);
      return pictures.missing.length ? withNote(result, `Without these pictures:\n${pictures.missing.map((one) => `- ${one}`).join("\n")}`) : result;
    },
  };
}

const withNote = (result: ToolResultData, note: string): ToolResultData =>
  result.status === "success" && typeof result.data === "string" ? { ...result, data: `${result.data}\n${note}` } : { ...result, message: [result.message, note].filter(Boolean).join("\n") };

function described(schema: Schema): Schema {
  const own = structuredClone(schema);
  const { content, images, list } = own.properties?.tabs?.items?.properties ?? {};
  if (content) content.description = CONTENT;
  if (images) {
    images.description = IMAGES;
    if (images.items?.properties) images.items.properties = { url: { type: "string" }, file: { type: "string" }, session: { type: "string" }, alt: { type: "string" } };
  }
  const { items } = list?.properties ?? {};
  if (items) items.description = "Each with an id. They can hold title, detail, value, badge, image, icon and facts. An image is a url as you found it, or {file, session}.";
  return own;
}

/** What is wrong with the charts in it, wherever its Markdown is. */
function chartProblems(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(chartProblems);
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([name, field]) => (name === "content" && typeof field === "string" ? chartsIn(field).flatMap(problemOf) : chartProblems(field)));
}

function problemOf(chart: string): string[] {
  // What fills the holes isn't known yet.
  if (chart.includes("{{")) return [];
  try {
    readChart(chart);
    return [];
  } catch (error) {
    if (error instanceof ChartProblem) return [error.message];
    throw error;
  }
}
