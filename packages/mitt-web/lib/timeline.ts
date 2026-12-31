import { splitAttachments, type Attachment, type ShownAttachment } from "./attachments";
import { noticeOf, type Notice } from "./notices";
import { splitNotes, type MittNote } from "./notes";
import { stringsOf, type Approval, type ContentPart, type MittEvent, type Review, type StoredMessage, type ToolResultValue } from "./types";

// A session as the page draws it: what the person said, what Mitt said,
// and every tool call with its result and any approval it waits on. Built from
// the stored transcript, then extended live from the run's events.

export interface UserItem {
  readonly kind: "user";
  readonly key: string;
  readonly text: string;
  /** Sent while another run was working; Foundry runs it next. */
  readonly queued?: boolean;
  /** Why it waits in line, when it was meant to join the work. */
  readonly why?: string;
  /** Sent into the running work: the id of the event, until Mitt has read it. */
  readonly joining?: string;
  /** The same, once the run that should have read it failed first. The next one does. */
  readonly left?: string;
  /** It is being taken back. */
  readonly leaving?: boolean;
  /** Sent into work already running, so part of the same run as the turns before it. */
  readonly joined?: boolean;
  /** Files sent with the message. */
  readonly attachments?: ReadonlyArray<ShownAttachment>;
  /** Pictures sent with it, as data URLs. */
  readonly images?: ReadonlyArray<string>;
  /** The files themselves, for a message sent from this page: they go back to the composer with it. */
  readonly files?: ReadonlyArray<Attachment>;
  /** Not typed by the person: events Foundry handed the agent (an approval answered late). */
  readonly event?: boolean;
  /** An event that is the person's doing: they answered a terminal, or tapped something on it, or asked for something on a call. */
  readonly tap?: boolean;
  /** How a run says it began, when no message of the person's own began it: what it says may be from anyone. */
  readonly indirect?: boolean;
}
export interface TextItem {
  readonly kind: "text";
  readonly key: string;
  readonly text: string;
  readonly streaming?: boolean;
  /** The model request that wrote it, for text seen live. */
  readonly request?: string;
}
export interface ToolItem {
  readonly kind: "tool";
  readonly key: string;
  readonly id?: string;
  readonly uid?: string;
  readonly name: string;
  readonly input: Record<string, unknown>;
  readonly result?: ToolResultValue;
  readonly approval?: Approval;
  /** Auto mode's decision, when its reviewer judged this call. */
  readonly review?: Review;
  /** Command patterns Mitt offers to always allow in the project, when this call asked (`python3 *`). */
  readonly allow?: ReadonlyArray<string>;
  readonly running?: boolean;
  /** When the call was made, for a call seen live: how long it has been going. */
  readonly startedAt?: string;
}
export interface CompactionItem {
  readonly kind: "compaction";
  readonly key: string;
  readonly text: string;
}
/** How the page's own action went: a run that failed or stopped, a message that couldn't be sent. */
export interface NoteItem {
  readonly kind: "note";
  readonly key: string;
  readonly tone: "error" | "quiet";
  readonly text: string;
  /** Work was cut off that can go on. */
  readonly again?: boolean;
  /** The person's ChatGPT plan is used up, which they can see to there. */
  readonly usage?: boolean;
}
/** Something Mitt reported as it happened (checks, a retry, a hook): only the live stream has these. */
export interface NoticeItem {
  readonly kind: "notice";
  readonly key: string;
  readonly runId?: string;
  readonly notice: Notice;
  /** When it was reported, to find its turn again once the thread is rebuilt from the transcript. */
  readonly at: string;
}
/** What Mitt itself told the agent within a turn, kept in the transcript. */
export interface MittNoteItem {
  readonly kind: "mitt-note";
  readonly key: string;
  readonly note: MittNote;
}
export type Item = UserItem | TextItem | ToolItem | CompactionItem | NoteItem | NoticeItem | MittNoteItem;

/** A message Mitt hasn't read: it waits for the work's next step, or in line behind the work. */
export const isWaiting = (item: Item): item is UserItem => item.kind === "user" && (item.queued === true || item.joining !== undefined);

/** Mitt hasn't read this one: it waits, or is left for the next run. */
export const isUnread = (item: Item): item is UserItem => item.kind === "user" && (item.queued === true || item.joining !== undefined || item.left !== undefined);

/** What waits goes after what happened: first the messages sent into the work, then those in line behind it. */
export function waitingLast(items: ReadonlyArray<Item>): Item[] {
  const place = (item: Item) => (!isWaiting(item) ? 0 : item.queued ? 2 : 1);
  return [...items].sort((a, b) => place(a) - place(b));
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const str = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);

export const unescapeXml = (text: string): string =>
  text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

/** One event, as the person should read it rather than as the agent was told it. */
function eventLine(content: string): string {
  const decided = /^The person (approved|denied) your earlier request to run (\S+)/.exec(content);
  if (decided) return `You ${decided[1]} the earlier request to run ${decided[2]}.`;
  // Of a server they were asked about (mitt/src/setup/suggestions.ts).
  const [, server, tools] = /^The MCP server (\S+) works now, [^:]+: (\d+ tools?)\./.exec(content) ?? [];
  if (server) return `${server} works now: ${tools}.`;
  const [, left] = /^The user doesn't want the MCP server (\S+) now\./.exec(content) ?? [];
  return left ? `You left ${left} out.` : content;
}

/**
 * Foundry hands the agent outside events as a user message wrapped in
 * glove-core's `<events>` envelope. Returns what they say, or undefined for
 * a message the person typed.
 */
function eventsText(text: string): string | undefined {
  if (!text.startsWith("<events ")) return undefined;
  const lines = [...text.matchAll(/<event\b[^>]*>\n?([\s\S]*?)\n?<\/event>/g)].map((match) => eventLine(unescapeXml((match[1] ?? "").trim())));
  return lines.length > 0 ? lines.join("\n") : undefined;
}

/** Whether one of the events is what the person did on a terminal, or asked for on a call. */
const holdsTap = (text: string): boolean => /<event\b[^>]* source="foundry:terminal"/.test(text) || /&lt;from-call [^&]*&quot;[^&]*&quot; kind=&quot;asked&quot;/.test(text);

/** What waited to be told goes along with the person's next message, after their own words. */
const ALONG = /\n\n(<events count="\d+"[^>]*>[\s\S]*<\/events>)\s*$/;

/** Glove keeps `[invoked_extension__skill_name]` where the person typed `/name`. */
function slashText(text: string): string {
  return text.replace(/\[invoked_extension__(?:skill|hook)_([\w:-]+)\]/g, "/$1");
}

/**
 * A message to the agent as the thread shows it: the person's words, files
 * and pictures, or what an event told it. No item for one of only notes:
 * those are Mitt's own, within the turn, and start no new one.
 */
export function messageItem(key: string, message: string, parts: ReadonlyArray<ContentPart> = []): { readonly item?: UserItem; /** What it was told along with it. */ readonly along?: UserItem; readonly notes: ReadonlyArray<MittNote> } {
  const [, told] = message.startsWith("<events ") ? [] : (ALONG.exec(message) ?? []);
  if (told) {
    const { item: along } = messageItem(`${key}.e`, told);
    return { ...messageItem(key, message.replace(ALONG, ""), parts), ...(along ? { along } : {}) };
  }
  const events = eventsText(message);
  if (events !== undefined) return { item: { kind: "user", key, text: events, event: true, ...(holdsTap(message) ? { tap: true } : {}) }, notes: [] };
  const { text: own, notes } = splitNotes(message);
  const { text, attachments } = splitAttachments(slashText(own));
  const images = parts.flatMap((part) => (part.type === "image" && part.source?.type === "base64" && part.source.data ? [`data:${part.source.media_type};base64,${part.source.data}`] : []));
  if (!text && !attachments.length && !images.length && notes.length) return { notes };
  return { item: { kind: "user", key, text, ...(attachments.length ? { attachments } : {}), ...(images.length ? { images } : {}) }, notes };
}

export function fromTranscript(messages: ReadonlyArray<StoredMessage>): Item[] {
  const items: Item[] = [];
  const calls = new Map<string, number>();
  messages.forEach((message, index) => {
    if (message.is_compaction) {
      items.push({ kind: "compaction", key: `m${index}`, text: message.text });
      return;
    }
    // A /command's instructions: what the person sees is the /command they typed.
    if (message.is_skill_injection) return;
    if (message.sender === "user") {
      if (message.tool_results?.length) {
        for (const result of message.tool_results) {
          const at = calls.get(result.call_uid ?? "") ?? calls.get(result.call_id ?? "");
          const tool = at === undefined ? undefined : items[at];
          if (tool?.kind === "tool") items[at!] = { ...tool, result: result.result };
        }
        return;
      }
      const { item, along, notes } = messageItem(`m${index}`, message.text, message.content);
      if (item) items.push(item);
      if (along) items.push(along);
      notes.forEach((note, position) => items.push({ kind: "mitt-note", key: `m${index}.n${position}`, note }));
      return;
    }
    if (message.text?.trim()) items.push({ kind: "text", key: `m${index}`, text: message.text });
    message.tool_calls?.forEach((call, position) => {
      const at = items.length;
      items.push({
        kind: "tool",
        key: call.uid ?? call.id ?? `m${index}.${position}`,
        ...(call.id ? { id: call.id } : {}),
        ...(call.uid ? { uid: call.uid } : {}),
        name: call.tool_name,
        input: record(call.input_args),
      });
      if (call.uid) calls.set(call.uid, at);
      if (call.id) calls.set(call.id, at);
    });
  });
  return items;
}

/**
 * Puts what the events said about calls back on them after the items were
 * rebuilt from the transcript: auto mode's decisions, and the patterns
 * Mitt offered to always allow.
 */
export function withReviews(
  items: ReadonlyArray<Item>,
  reviews: ReadonlyMap<string, Review>,
  asks: ReadonlyMap<string, ReadonlyArray<string>> = new Map(),
): Item[] {
  if (reviews.size === 0 && asks.size === 0) return items.slice();
  return items.map((item) => {
    if (item.kind !== "tool" || item.uid === undefined) return item;
    const review = reviews.get(item.uid);
    const allow = asks.get(item.uid);
    return review || allow ? { ...item, ...(review ? { review } : {}), ...(allow ? { allow } : {}) } : item;
  });
}

/** The call an approval holds, for a page that hasn't got it. */
export const callOf = (approval: Approval): ToolItem => ({
  kind: "tool",
  key: approval.id,
  ...(approval.toolCallId ? { id: approval.toolCallId } : {}),
  name: approval.toolName,
  input: approval.toolInput,
  approval,
});

/**
 * What sessions other than the one these items are of wait for, as calls.
 * One just answered here is known here, though the daemon may not have said so yet.
 */
export function askedElsewhere(approvals: Iterable<Approval>, items: ReadonlyArray<Item>, sessionId: string | null): ToolItem[] {
  const here = new Set(items.map((item) => (item.kind === "tool" ? item.approval?.id : undefined)));
  return [...approvals].filter(({ id, conversationId }) => conversationId !== sessionId && !here.has(id)).map(callOf);
}

/** Puts approvals that are still open on the tool calls they hold (a suspended run's, after a reload). */
export function withApprovals(items: ReadonlyArray<Item>, approvals: ReadonlyArray<Approval>): Item[] {
  const next = items.slice();
  for (const approval of approvals) {
    const at = next.findIndex((item) => item.kind === "tool" && item.id !== undefined && item.id === approval.toolCallId);
    const tool = next[at];
    if (tool?.kind === "tool") next[at] = { ...tool, approval };
    else next.push(callOf(approval));
  }
  return next;
}

function findTool(items: Item[], match: (tool: ToolItem) => boolean): number {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]!;
    if (item.kind === "tool" && match(item)) return index;
  }
  return -1;
}

/** Extends the items with a batch of a run's events. What happens goes above the messages that wait to be read. */
export function applyEvents(items: ReadonlyArray<Item>, events: ReadonlyArray<MittEvent>): Item[] {
  const next = items.filter((item) => !isWaiting(item));
  const closeText = () => {
    const last = next[next.length - 1];
    if (last?.kind === "text" && last.streaming) next[next.length - 1] = { ...last, streaming: false };
  };
  // Glove keeps nothing of a request that failed and is sent again, or of a reply that was declined: nor does the page.
  const dropReply = (request: string | undefined) => {
    for (let at = next.length - 1; at >= 0; at--) {
      const item = next[at]!;
      if (item.kind === "text" && (request === undefined ? item.streaming : item.request === request)) next.splice(at, 1);
    }
  };
  for (const event of events) {
    const type = event.type.startsWith("agent.") ? event.type.slice("agent.".length) : event.type;
    const data = record(event.data);
    switch (type) {
      case "model_request":
      case "model_response_complete":
        closeText();
        break;
      case "text_delta": {
        const text = typeof data.text === "string" ? data.text : "";
        if (!text) break;
        const last = next[next.length - 1];
        if (last?.kind === "text" && last.streaming) next[next.length - 1] = { ...last, text: last.text + text };
        else {
          const request = str(data.request_id);
          next.push({ kind: "text", key: `${event.runId}:${event.sequence}`, text, streaming: true, ...(request ? { request } : {}) });
        }
        break;
      }
      case "tool_use": {
        closeText();
        const uid = str(data.uid);
        const id = str(data.id);
        const at = findTool(next, (tool) => (uid !== undefined && tool.uid === uid) || (id !== undefined && tool.id === id));
        const known = next[at];
        if (known?.kind === "tool") {
          // One the transcript has already, which doesn't say that it is going on.
          if (!known.result && !known.running) next[at] = { ...known, ...(uid ? { uid } : {}), running: true, startedAt: event.timestamp };
          break;
        }
        next.push({
          kind: "tool",
          key: uid ?? id ?? `${event.runId}:${event.sequence}`,
          ...(id ? { id } : {}),
          ...(uid ? { uid } : {}),
          name: String(data.name ?? data.tool_name ?? "tool"),
          input: record(data.input ?? data.input_args),
          running: true,
          startedAt: event.timestamp,
        });
        break;
      }
      case "tool_use_result": {
        const uid = str(data.uid) ?? str(data.call_uid);
        const id = str(data.id) ?? str(data.call_id);
        const at = findTool(next, (tool) => (uid !== undefined && tool.uid === uid) || (id !== undefined && tool.id === id));
        const tool = next[at];
        if (tool?.kind === "tool") next[at] = { ...tool, result: record(data.result) as unknown as ToolResultValue, running: false };
        break;
      }
      case "foundry.approval.requested": {
        const approval = data as unknown as Approval;
        const at = findTool(next, (tool) => tool.id !== undefined && tool.id === approval.toolCallId);
        const tool = next[at];
        if (tool?.kind === "tool") next[at] = { ...tool, approval };
        else next.push({ kind: "tool", key: approval.id, ...(approval.toolCallId ? { id: approval.toolCallId } : {}), name: approval.toolName, input: approval.toolInput ?? {}, approval, running: true });
        break;
      }
      case "approval.resolved": {
        const approvalId = str(data.approvalId);
        const at = findTool(next, (tool) => tool.approval?.id === approvalId);
        const tool = next[at];
        if (tool?.kind === "tool" && tool.approval) {
          const status = (str(data.status) ?? (data.decision === "approve" ? "approved" : "denied")) as Approval["status"];
          // An allowed call starts once allowed: its time so far was the person's.
          next[at] = { ...tool, approval: { ...tool.approval, status }, ...(status === "approved" ? { startedAt: event.timestamp } : {}) };
        }
        break;
      }
      case "mitt.review": {
        const review = data as unknown as Review;
        const at = findTool(next, (tool) => review.uid !== undefined && tool.uid === review.uid);
        const tool = next[at];
        if (tool?.kind === "tool") next[at] = { ...tool, review };
        break;
      }
      case "mitt.ask": {
        const uid = str(data.uid);
        const at = findTool(next, (tool) => uid !== undefined && tool.uid === uid);
        const tool = next[at];
        if (tool?.kind === "tool") next[at] = { ...tool, allow: stringsOf(data.allow) };
        break;
      }
      case "compaction_start":
        closeText();
        next.push({ kind: "note", key: `${event.runId}:${event.sequence}`, tone: "quiet", text: "Compacting the conversation so it fits…" });
        break;
      default: {
        const notice = noticeOf(type, data);
        if (!notice) break;
        if (notice.kind === "retry" || (notice.kind === "unfinished" && notice.dropped)) dropReply(str(data.request_id));
        else closeText();
        next.push({ kind: "notice", key: `${event.runId}:${event.sequence}`, ...(event.runId ? { runId: event.runId } : {}), notice, at: event.timestamp });
      }
    }
  }
  return [...next, ...waitingLast(items.filter(isWaiting))];
}

// ── Reading the timeline ─────────────────────────────────────────────────────

/** Reads that only look around; consecutive ones fold into one "Explored" line. */
const EXPLORE_TOOLS: ReadonlySet<string> = new Set(["read_file", "list", "grep"]);
/** Shown in the task strip above the composer, not in the timeline. */
const TASK_TOOL = "glove_update_tasks";

export type Block =
  | { readonly kind: "item"; readonly key: string; readonly item: Exclude<Item, UserItem> }
  | { readonly kind: "explore"; readonly key: string; readonly tools: ReadonlyArray<ToolItem> };

export interface Turn {
  readonly key: string;
  readonly user?: UserItem;
  readonly blocks: ReadonlyArray<Block>;
}

/** Splits the items into turns (a message and the work that answered it), folding reads. */
export function turns(items: ReadonlyArray<Item>): Turn[] {
  const result: { key: string; user?: UserItem; blocks: Block[] }[] = [];
  let current: { key: string; user?: UserItem; blocks: Block[] } | undefined;
  for (const item of items) {
    if (item.kind === "user") {
      current = { key: item.key, user: item, blocks: [] };
      result.push(current);
      continue;
    }
    if (item.kind === "tool" && item.name === TASK_TOOL) continue;
    if (!current) {
      current = { key: `start:${item.key}`, blocks: [] };
      result.push(current);
    }
    const last = current.blocks[current.blocks.length - 1];
    const explores = item.kind === "tool" && EXPLORE_TOOLS.has(item.name) && !item.approval;
    if (explores && last?.kind === "explore") {
      current.blocks[current.blocks.length - 1] = { ...last, tools: [...last.tools, item] };
    } else if (explores) {
      current.blocks.push({ kind: "explore", key: `x:${item.key}`, tools: [item] });
    } else {
      current.blocks.push({ kind: "item", key: item.key, item });
    }
  }
  return result;
}

export interface Task {
  readonly content: string;
  readonly activeForm?: string;
  readonly status: "pending" | "in_progress" | "completed";
}

/** The latest task list Mitt wrote in this session. */
export function latestTasks(items: ReadonlyArray<Item>): Task[] {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]!;
    if (item.kind !== "tool" || item.name !== TASK_TOOL) continue;
    const fromResult = record(item.result?.data).tasks;
    const list = Array.isArray(fromResult) ? fromResult : Array.isArray(item.input.todos) ? item.input.todos : [];
    return list
      .map((task) => record(task))
      .filter((task) => typeof task.content === "string")
      .map((task) => ({
        content: String(task.content),
        ...(typeof task.activeForm === "string" ? { activeForm: task.activeForm } : {}),
        status: task.status === "completed" || task.status === "in_progress" ? task.status : "pending",
      }));
  }
  return [];
}
