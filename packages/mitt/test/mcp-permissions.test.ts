import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import type { McpServerSpec, McpServerTools } from "mitt-daemon/plugins/mcp";
import type { Host } from "../agents/coder/host.js";
import { LiveSettings } from "../agents/coder/live.js";
import { mcpTools } from "../agents/coder/tools/mcp.js";
import { readConfigLayers, readProjectConfig, type McpRules } from "../src/project/config.js";
import { mcpFloor, mcpRulePlaces, mcpRulesOf, mcpServerDecision, mcpToolDecision, withMcpDecision, withServerRenamed, type McpRulePlaces } from "../src/project/mcp-permissions.js";
import { parseMcpServers } from "../src/project/plugins.js";
import { makeRedactor } from "../src/project/redact.js";
import { settingsTrustItem } from "../src/project/trust.js";
import { mcpToolName, parseMcpToolName, type Mode } from "../src/protocol.js";

const writes = (name: string) => ({ name, readOnly: false });
/** What a tool that writes does, and who said so. */
const decided = (places: McpRulePlaces, tool = "create_issue") => {
  const { decision, from } = mcpToolDecision(places, "linear", writes(tool));
  return from ? `${decision}, ${from}` : decision;
};

describe("what an MCP server's tool may do", () => {
  test("without a rule, what only reads runs and the rest asks", () => {
    assert.deepEqual(mcpToolDecision({}, "linear", { name: "list", readOnly: true }), { decision: "allow" });
    assert.equal(decided({}), "ask");
    assert.equal(decided({ user: { github: "allow" } }), "ask", "another server's rule is not this one's");
  });

  test("the person's choice here comes before the project's mitt.json, and that before their config", () => {
    const [here, project, user]: McpRules[] = [{ linear: "allow" }, { linear: "ask" }, { linear: "allow" }];
    assert.equal(decided({ here, project, user }), "allow, here");
    assert.equal(decided({ project, user }), "ask, project");
    assert.equal(decided({ user }), "allow, user");
    assert.equal(decided({ here: { linear: { delete_issue: "allow" } }, user }), "allow, user", "a place without a rule for the tool says nothing");
  });

  test("in one place its own name beats a pattern, and a pattern the server", () => {
    const rule = { "*": "allow", "create_*": "ask", create_issue: "allow" } as const;
    assert.equal(decided({ user: { linear: rule } }), "allow, user");
    assert.equal(decided({ user: { linear: rule } }, "create_project"), "ask, user");
    assert.equal(decided({ user: { linear: rule } }, "archive"), "allow, user");
    assert.equal(decided({ user: { linear: { "*_issue": "ask", "create_iss*": "allow" } } }), "allow, user", "the pattern that says more of the name");
  });

  test("a refusal as exact as what decides, or more, holds wherever it is", () => {
    assert.equal(decided({ here: { linear: "allow" }, user: { linear: "deny" } }), "deny, user");
    assert.equal(decided({ here: { linear: "allow" }, project: { linear: { create_issue: "deny" } } }), "deny, project");
    assert.equal(decided({ here: { linear: { "create_*": "allow" } }, user: { linear: { "*issue": "deny" } } }), "deny, user");
    // A choice more exact than the refusal stands: "none of it, except this one".
    assert.equal(decided({ here: { linear: { create_issue: "allow" } }, user: { linear: "deny" } }), "allow, here");
    assert.deepEqual(mcpToolDecision({ user: { linear: "deny" } }, "linear", { name: "list", readOnly: true }), { decision: "deny", from: "user" });
  });

  test("a server counts under its name as its tools carry it", () => {
    assert.equal(decided({ user: { "linear ": "allow", " linear": "deny" } }), "deny, user");
    assert.deepEqual(mcpServerDecision({ here: { linear: { "*": "ask" } } }, "linear"), { decision: "ask", from: "here" });
    assert.equal(mcpServerDecision({ here: { linear: { "create_*": "ask" } } }, "linear"), undefined);
  });

  test("auto mode leaves to the person what a rule says to ask about, not what only asks by default", () => {
    const name = mcpToolName({ server: "linear", tool: "create_issue" });
    assert.equal(mcpFloor({}, name), undefined);
    assert.match(mcpFloor({ here: { linear: "ask" } }, name)!, /you chose to be asked/);
    assert.match(mcpFloor({ project: { linear: { create_issue: "ask" } } }, name)!, /mitt\.json/);
    assert.equal(mcpFloor({ here: { linear: "ask" } }, "bash"), undefined);
  });

  test("a tool's full name comes apart the way it was put together", () => {
    for (const named of [{ server: "linear", tool: "create_issue" }, { server: "a-b_c", tool: "x__y" }, { server: "s", tool: "_z" }]) assert.deepEqual(parseMcpToolName(mcpToolName(named)), named);
    for (const other of ["bash", "mcp__", "mcp__linear", "mcp__linear__"]) assert.equal(parseMcpToolName(other), undefined);
  });

  test("one decision at a time, the others staying as they were", () => {
    const first = withMcpDecision(undefined, "linear", "create_issue", "allow");
    assert.deepEqual(first, { linear: { create_issue: "allow" } });
    const before: McpRules = { linear: { create_issue: "allow" }, github: "ask" };
    const both = withMcpDecision(before, "linear", undefined, "deny");
    assert.deepEqual(both, { github: "ask", linear: { create_issue: "allow", "*": "deny" } });
    assert.deepEqual(withMcpDecision(both, "linear", "create_issue", null), { github: "ask", linear: "deny" });
    assert.equal(withMcpDecision(first, "linear", "create_issue", null), undefined);
    assert.deepEqual(withServerRenamed(both, "linear", "issues"), { github: "ask", issues: { create_issue: "allow", "*": "deny" } });
    assert.deepEqual(withServerRenamed(both, "linear", undefined), { github: "ask" });
  });

  test("what a client left in the settings that isn't a rule is passed over, and the refusal beside it kept", () => {
    assert.deepEqual(mcpRulesOf({ linear: { create_issue: "deny", other: "perhaps" }, github: 7, notes: "ask" }), { linear: { create_issue: "deny" }, notes: "ask" });
    for (const value of [undefined, null, "allow", ["allow"], {}, { github: ["allow"] }]) assert.equal(mcpRulesOf(value), undefined);
  });
});

describe("a project's own rules", () => {
  test("an allow waits for the person, with the rest that widens; a refusal counts at once", async (t) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "mitt-rules-")));
    t.after(() => rm(root, { recursive: true, force: true }));
    process.env.XDG_CONFIG_HOME = join(root, "config");
    const mcp: McpRules = { linear: { "create_*": "allow", delete_issue: "deny" }, github: "allow", notes: "ask" };
    await writeFile(join(root, "mitt.json"), JSON.stringify({ permission: { mcp } }));

    const item = settingsTrustItem(await readProjectConfig(root))!;
    assert.match(item.detail, /tools of the MCP server linear matching create_\* run without asking/);
    assert.match(item.detail, /every tool of the MCP server github runs without asking/);
    assert.ok(!item.detail.includes("notes") && !item.detail.includes("delete_issue"));

    const waiting = mcpRulePlaces(await readConfigLayers(root, new Set()), undefined);
    assert.deepEqual(waiting.project, { linear: { delete_issue: "deny" }, notes: "ask" });
    assert.deepEqual(mcpRulePlaces(await readConfigLayers(root, new Set([item.key])), undefined).project, mcp);

    // Something new to allow asks again; a rule that only refuses doesn't.
    await writeFile(join(root, "mitt.json"), JSON.stringify({ permission: { mcp: { ...mcp, notes: "deny" } } }));
    assert.equal(settingsTrustItem(await readProjectConfig(root))!.key, item.key);
    await writeFile(join(root, "mitt.json"), JSON.stringify({ permission: { mcp: { ...mcp, notes: "allow" } } }));
    assert.notEqual(settingsTrustItem(await readProjectConfig(root))!.key, item.key);
  });
});

describe("the MCP tools a run is offered", () => {
  const TOKEN = "tok-0123456789abcdef";
  const servers = parseMcpServers({ mcpServers: { linear: { command: "linear", env: { TOKEN } } } }, "/me/config.json", "user", "/me", []);
  const listed: McpServerTools = {
    key: "any",
    name: "linear",
    tools: [
      { name: "list_issues", inputSchema: {}, annotations: { readOnlyHint: true } },
      { name: "create_issue", inputSchema: {} },
      { name: "delete_issue", inputSchema: {} },
    ],
  };

  /** The tools as a run gets them, with the rules the person has in the project as the test sets them. */
  async function offered({ mode = "build" as Mode, start = {} as McpRulePlaces, here = undefined as McpRules | undefined } = {}) {
    const settings = { thread: {}, project: { mcpPermissions: here } as Record<string, unknown> };
    const called: string[] = [];
    const host = {
      keepsMcp: true,
      mcpAccounts: async () => [],
      mcpTools: async (specs: ReadonlyArray<McpServerSpec>) => specs.map(({ key }) => ({ ...listed, key })),
      mcpCall: async (_key: string, tool: string) => (called.push(tool), { content: [{ type: "text" as const, text: `with ${TOKEN}` }] }),
    } as unknown as Host;
    const live = new LiveSettings({ mode, config: {}, mcp: start }, async () => settings);
    const { tools } = await mcpTools({ servers, trusted: new Set(), live, mode, redact: makeRedactor([TOKEN]), host, emit: () => undefined });
    return {
      called,
      names: tools.map((tool) => tool.name),
      /** What the person decides while the run works. */
      decide: (rules: McpRules | undefined) => {
        settings.project = { mcpPermissions: rules };
        return live.get(true);
      },
      asks: (name: string) => {
        const gate = tools.find((tool) => tool.name === name)!.requiresPermission as (input: unknown) => Promise<boolean>;
        return gate({});
      },
      call: (name: string) => tools.find((tool) => tool.name === name)!.do({}, undefined as never, undefined as never),
    };
  }

  test("under their server's name, asking as the rules say", async () => {
    const run = await offered({ start: { user: { linear: { create_issue: "allow" } } } });
    assert.deepEqual(run.names, ["mcp__linear__list_issues", "mcp__linear__create_issue", "mcp__linear__delete_issue"]);
    assert.deepEqual(await Promise.all(run.names.map(run.asks)), [false, false, true]);
    const result = await run.call("mcp__linear__create_issue");
    assert.equal(result.status, "success");
    assert.ok(!JSON.stringify(result).includes(TOKEN) && JSON.stringify(result).includes("[redacted]"));
  });

  test("a refused one isn't offered at all, whoever refused it", async () => {
    for (const run of [await offered({ start: { user: { linear: { "delete_*": "deny" } } } }), await offered({ start: { project: { linear: { delete_issue: "deny" } } } }), await offered({ here: { linear: { delete_issue: "deny" } } })]) {
      assert.deepEqual(run.names, ["mcp__linear__list_issues", "mcp__linear__create_issue"]);
    }
    assert.deepEqual((await offered({ here: { linear: "deny" } })).names, []);
  });

  test("in plan mode only what reads, whatever is allowed", async () => {
    assert.deepEqual((await offered({ mode: "plan", here: { linear: "allow" } })).names, ["mcp__linear__list_issues"]);
    assert.deepEqual((await offered({ mode: "plan", here: { linear: { list_issues: "deny" } } })).names, []);
  });

  test("what the person decides while it works holds from the next call", async () => {
    const run = await offered();
    assert.equal(await run.asks("mcp__linear__create_issue"), true);
    await run.decide({ linear: { create_issue: "allow" } });
    assert.equal(await run.asks("mcp__linear__create_issue"), false);
    await run.decide({ linear: "deny" });
    // It was offered as the run began, so it is there to call: the call is refused, and nothing reaches the server.
    assert.equal(await run.asks("mcp__linear__create_issue"), false);
    const result = await run.call("mcp__linear__create_issue");
    assert.equal(result.status, "error");
    assert.match(result.message!, /mcp__linear__create_issue is denied by the permission settings/);
    assert.deepEqual(run.called, []);
  });
});
