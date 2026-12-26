import { api } from "./api";
import { allowanceKey, mcpTool } from "./describe";
import type { Item, ToolItem } from "./timeline";
import { ALLOWED_CALLS_SETTING, ALLOWED_COMMANDS_SETTING, stringsOf, type Approval, type Settings } from "./types";

/** The most exact calls a session keeps as always allowed, newest kept: settings are small. */
const MAX_CALLS = 40;

const keyOf = ({ toolName, toolInput }: Approval): string => allowanceKey(toolName, toolInput);

/**
 * What the person allows for good. Patterns Mitt offered go on the project,
 * where Mitt reads them at each call, so other calls waiting on the same
 * command run too; an MCP tool is allowed in the project by its name. What no
 * pattern covers, such as one file's edits, is kept as that exact call on the
 * session, and the page answers the next one like it.
 */
export class Allowances {
  private calls = new Set<string>();

  /** Takes over what the session keeps. */
  read(settings: Settings | undefined): void {
    this.calls = new Set(stringsOf(settings?.[ALLOWED_CALLS_SETTING]));
  }

  /** The calls waiting in a thread that are allowed already. */
  among(items: ReadonlyArray<Item>): ToolItem[] {
    if (this.calls.size === 0) return [];
    return items.filter((item): item is ToolItem => item.kind === "tool" && item.approval?.status === "pending" && this.calls.has(keyOf(item.approval)));
  }

  async add({ allow }: ToolItem, approval: Approval, projectId: string, sessionId: string | null): Promise<void> {
    const mcp = mcpTool(approval.toolName);
    if (mcp && allow?.includes(approval.toolName)) {
      await api.permitTool(projectId, mcp.server, mcp.tool, "allow");
      return;
    }
    if (allow?.length) {
      const project = await api.project(projectId);
      const kept = stringsOf(project.agent.context.settings?.[ALLOWED_COMMANDS_SETTING]);
      await api.configureProject(projectId, { [ALLOWED_COMMANDS_SETTING]: [...new Set([...kept, ...allow])] });
      return;
    }
    this.calls.add(keyOf(approval));
    if (sessionId) await api.configureSession(projectId, sessionId, { [ALLOWED_CALLS_SETTING]: [...this.calls].slice(-MAX_CALLS) });
  }
}
