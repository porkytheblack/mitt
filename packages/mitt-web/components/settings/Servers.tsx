"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { homePath, plural } from "@/lib/describe";
import { useKits } from "@/lib/kits";
import { joinCommand } from "@/lib/servers";
import { goesOn, useSignIn } from "@/lib/sign-in";
import type { AccountView, Decision, ServerView, Setup, SetupState, ToolView } from "@/lib/setup";
import type { Project } from "@/lib/types";
import { Mitt } from "../mitt/Mitt";
import { Segmented, Unfold, type Segment } from "../motion";
import { Icon, NameTile } from "../ui/Icon";
import { Menu, type MenuItem } from "../ui/Menu";
import { Switch } from "../ui/Switch";
import { useTray } from "../ui/Tray";
import { Accounts, UnusedAccounts, type AccountActions } from "./Accounts";
import { DecisionChoice, Group, Line, listed, Nothing, Problem, useSaving } from "./parts";
import { ServerTray } from "./ServerTray";
import { SignInTray } from "./SignInTray";

const targetOf = (server: ServerView) => server.url ?? joinCommand([server.command ?? "", ...(server.args ?? [])].map(homePath));

/** Not all of its accounts work: some want to be signed in again. */
const someRunOut = ({ state, accounts = [] }: ServerView): boolean => state !== "sign-in" && accounts.some((account) => account.state === "sign-in");

function StateOf({ server, busy }: { server: ServerView; busy: boolean }) {
  const tools = server.tools ? `${plural(server.tools.filter((tool) => tool.decision !== "deny").length, "tool")}` : undefined;
  if (!server.on) return <span className="pill">{server.offIn === "project" ? "Off here" : "Off"}</span>;
  if (server.shadowed) return <span className="pill" title="Mitt uses another of the same name">Not used</span>;
  if (busy) return <span className="pill">Connecting…</span>;
  switch (server.state) {
    case "waiting":
      return <span className="pill" data-tone="sun">Waiting for you</span>;
    case "lacking":
      return <span className="pill">Not set up</span>;
    case "sign-in":
      return <span className="pill" data-tone="sun">{server.accounts?.length ? "Sign in again" : "Wants a sign-in"}</span>;
    case "failed":
      return <span className="pill" data-tone="bad">{server.transport === "http" ? "Can't connect" : "Didn't start"}</span>;
    case "connected":
      return <span className="pill" data-tone="ok">{tools ?? "Connected"}</span>;
    default:
      return <span className="pill">{tools ?? "Ready"}</span>;
  }
}

const WHOLE: ReadonlyArray<Segment<Decision | "each">> = [
  { value: "each", label: "Each its own", title: "What only reads runs; the rest ask, unless you set it below" },
  { value: "allow", label: "Allow", title: "Every tool runs without asking" },
  { value: "ask", label: "Ask", title: "Every tool asks you each time" },
  { value: "deny", label: "Never", title: "Mitt isn't offered any of them" },
];

function ToolRow({ tool, onDecide }: { tool: ToolView; onDecide: (decision: Decision | null) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="tool-row" data-off={tool.decision === "deny" ? "" : undefined}>
      <button type="button" className="tool-text" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="tool-name">
          {tool.name}
          {tool.readOnly ? <span className="pill">only reads</span> : null}
          {tool.destructive ? <span className="pill" data-tone="bad">can delete</span> : null}
        </span>
        <span className="tool-about">{tool.description}</span>
      </button>
      <div className="tool-decision">
        <DecisionChoice value={tool.decision} onChange={onDecide} label={`What ${tool.name} may do`} />
        <button type="button" className="icon-button" data-there={tool.set ? "" : undefined} disabled={!tool.set} aria-label={`Put ${tool.name} back to its default`} title="Back to the default" onClick={() => onDecide(null)}>
          <Icon name="undo" />
        </button>
      </div>
    </li>
  );
}

/** More tools than this get a box to find one. */
const SEARCH_AFTER = 10;

function Tools({ server, onPermit }: { server: ServerView; onPermit: (tool: string | undefined, decision: Decision | null) => void }) {
  const [query, setQuery] = useState("");
  const tools = server.tools ?? [];
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = tools.filter((tool) => words.every((word) => `${tool.name} ${tool.title ?? ""} ${tool.description}`.toLowerCase().includes(word)));
  return (
    <>
      <Line label="All its tools" about={server.decision ? "One answer for every tool; one set below still wins." : "Tools that only read run by themselves, the rest ask."}>
        <Segmented segments={WHOLE} value={server.decision ?? "each"} onChange={(value) => onPermit(undefined, value === "each" ? null : value)} label={`What every tool of ${server.name} may do`} className="decision" />
      </Line>
      {tools.length > SEARCH_AFTER ? (
        <label className="tray-search">
          <Icon name="search" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Find one of ${tools.length} tools`} aria-label="Find a tool" spellCheck={false} />
        </label>
      ) : null}
      <ul className="tools">
        {shown.map((tool) => (
          <ToolRow key={tool.name} tool={tool} onDecide={(decision) => onPermit(tool.name, decision)} />
        ))}
      </ul>
      {tools.length === 0 ? <p className="set-empty">It has no tools.</p> : shown.length === 0 ? <p className="set-empty">No tool matches “{query}”.</p> : null}
    </>
  );
}

interface ServerActions {
  readonly accounts: AccountActions;
  readonly kitTitle: (id: string) => string;
  /** The one that is used of those with this name. */
  readonly usedFor: (name: string) => ServerView | undefined;
  readonly put: (setup: Setup) => void;
  /** One server as it now is. */
  readonly putServer: (server: ServerView) => void;
  readonly edit: (server: ServerView, from?: HTMLElement) => void;
  readonly reload: () => void;
}

function ServerCard({ server, projectId, open, onOpen, actions }: { server: ServerView; projectId: string | null; open: boolean; onOpen: (open: boolean) => void; actions: ServerActions }) {
  const [connecting, setConnecting] = useState(false);
  const { problem, run } = useSaving();
  const connect = useCallback(() => {
    setConnecting(true);
    void run(async () => actions.putServer(await api.checkServer(projectId, server.name))).then(() => setConnecting(false));
  }, [actions, projectId, server.name, run]);
  const toggleOpen = () => {
    onOpen(!open);
    // Its tools are known once it has been connected.
    if (!open && server.on && !server.shadowed && server.allowed && !server.tools && server.state !== "failed" && server.state !== "sign-in" && server.state !== "lacking" && !connecting) connect();
  };
  const permit = (tool: string | undefined, decision: Decision | null) => void run(async () => actions.putServer(await api.permitTool(projectId, server.name, tool, decision)));
  const allow = () =>
    void run(async () => {
      if (projectId && server.trustKey) await api.allow(projectId, [server.trustKey]);
      actions.reload();
    });
  const items: MenuItem[] = [
    ...(server.on && !server.shadowed && server.allowed && server.state !== "lacking" ? [{ label: server.tools ? "Connect again" : "Connect now", icon: "refresh", run: connect } as const] : []),
    // Most say that they want one. The rest work without, and may have more to give with one.
    ...(server.takesAccounts && server.on && !server.shadowed && server.allowed && !server.accounts?.length ? [{ label: "Sign in", icon: "plug", run: () => actions.accounts.signIn(server) } as const] : []),
    ...(server.editable
      ? ([
          { label: "Change it", icon: "pencil", run: () => actions.edit(server) },
          { label: "Remove it", icon: "trash", danger: true, run: () => void run(async () => actions.put(await api.removeServer(projectId, server.name))) },
        ] as const)
      : []),
  ];
  const names = server.env ?? server.headers ?? [];
  const usable = server.on && !server.shadowed && server.allowed;
  const signedIn = usable && Boolean(server.accounts?.length);
  const plugins = [...(server.plugin ? [server.plugin] : []), ...(server.alsoFrom ?? [])];
  const instead = server.shadowed ? actions.usedFor(server.name) : undefined;
  return (
    <li className="thing" data-row={server.id} data-open={open ? "" : undefined} data-off={server.on ? undefined : ""}>
      <div className="thing-line">
        <button type="button" className="thing-main" aria-expanded={open} onClick={toggleOpen}>
          <NameTile name={server.name} size="large" />
          <span className="set-text">
            <span className="set-label">
              {server.name}
              <StateOf server={server} busy={connecting} />
              {usable && someRunOut(server) ? <span className="pill" data-tone="sun">Sign in again</span> : null}
            </span>
            <span className="set-note mono">{targetOf(server)}</span>
          </span>
          <span className="chevron" aria-hidden />
        </button>
        {items.length ? <Menu label={`More for ${server.name}`} items={items} /> : null}
        <Switch on={server.on} label={`${server.on ? "Switch off" : "Switch on"} ${server.name}${projectId ? " in this project" : ""}`} onChange={(on) => void run(async () => actions.put(await api.toggle(projectId, server.id, on)))} />
      </div>
      <Problem>{problem}</Problem>
      <Unfold open={open}>
        <div className="thing-more">
          {signedIn ? <Accounts server={server} projectId={projectId} actions={actions.accounts} onServer={actions.putServer} /> : null}
          {server.shadowed ? (
            <p className="set-empty">
              Mitt uses another server called {server.name}
              {instead?.editable ? ", your own" : instead?.plugin ? `, from the plugin ${instead.plugin}` : ""}. To use this one as well, add it as a server of your own with another name.
            </p>
          ) : !server.on ? (
            <p className="set-empty">It is switched off{server.offIn === "project" ? " in this project" : ""}: Mitt doesn&apos;t start it.</p>
          ) : !server.allowed ? (
            <div className="thing-ask">
              <p>This project brings it, and it runs a program on your computer. It doesn&apos;t start until you allow it.</p>
              <button type="button" className="button small primary" onClick={allow}>
                Allow in this project
              </button>
            </div>
          ) : connecting ? (
            <div className="thing-wait">
              <Mitt mood="run" scale={2} />
              <span>Starting it to see its tools…</span>
            </div>
          ) : server.state === "lacking" ? (
            <p className="set-empty">{server.problem}{server.editable ? "" : " Add a server of your own with the same name to use it."}</p>
          ) : server.state === "sign-in" ? (
            signedIn ? null : (
              <div className="thing-ask">
                <p>{server.problem}</p>
                {server.takesAccounts ? (
                  <button type="button" className="button small primary" onClick={() => actions.accounts.signIn(server)}>
                    Sign in
                  </button>
                ) : (
                  <button type="button" className="button small" onClick={connect}>
                    Try again
                  </button>
                )}
              </div>
            )
          ) : server.state === "failed" ? (
            <div className="thing-ask">
              <pre className="thing-problem">{server.problem ?? "It stopped before it answered."}</pre>
              <button type="button" className="button small" onClick={connect}>
                Try again
              </button>
            </div>
          ) : server.tools ? (
            <Tools server={server} onPermit={permit} />
          ) : null}
          <p className="thing-from">
            {plugins.length ? `From the ${plugins.length === 1 ? "plugin" : "plugins"} ${listed(plugins)}. ` : server.kit ? `From the ${actions.kitTitle(server.kit)} kit. ` : ""}
            Defined in <code>{homePath(server.path)}</code>
            {names.length ? <>, with {names.join(", ")}</> : null}.
          </p>
        </div>
      </Unfold>
    </li>
  );
}

/** A server's line in the list, where its trays open from. */
const rowOf = (id: string) => document.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"] .thing-main`);

/** Every MCP server Mitt can use, its tools, and what each may do. */
export function ServersSection({ state, projectId, project }: { state: SetupState; projectId: string | null; project: Project | undefined }) {
  const { setup, put, reload } = state;
  const [open, setOpen] = useState<string>();
  const [editing, setEditing] = useState<ServerView>();
  const tray = useTray("server");
  const { titleOf } = useKits(projectId);
  const servers = setup?.servers ?? [];
  // What came in while a sign-in was open stays.
  const latest = useRef(setup);
  latest.current = setup;
  const putServer = useCallback((server: ServerView) => void (latest.current && put({ ...latest.current, servers: latest.current.servers.map((item) => (item.id === server.id ? server : item)) })), [put]);
  const signIn = useSignIn(
    `servers:${projectId ?? ""}`,
    projectId,
    useCallback(
      async (name: string) => {
        const server = await api.checkServer(projectId, name);
        putServer(server);
        return server;
      },
      [projectId, putServer],
    ),
  );
  const signInTray = useTray("sign-in");
  const accounts: AccountActions = {
    signIn: (server: ServerView, account?: AccountView) => {
      const { now } = signIn;
      // One that waits for the person is still open.
      if (!(now?.server === server.id && now.account?.id === account?.id && goesOn(now.step))) void signIn.begin(server, account);
      signInTray.show(rowOf(server.id));
    },
    name: (server) => {
      signIn.name(server);
      signInTray.show(rowOf(server.id));
    },
  };
  // Back from a service's page, they are where they left: at that server, which is open to show what it has now.
  const backAt = signIn.now?.back ? servers.find(({ id }) => id === signIn.now?.server)?.id : undefined;
  const { show } = signInTray;
  useEffect(() => {
    if (backAt === undefined) return;
    setOpen(backAt);
    const row = rowOf(backAt);
    row?.scrollIntoView({ block: "center" });
    show(row);
  }, [backAt, show]);
  const actions: ServerActions = {
    accounts,
    kitTitle: titleOf,
    usedFor: (name) => servers.find((server) => server.name === name && server.on && !server.shadowed),
    put,
    putServer,
    edit: (server, from) => {
      setEditing(server);
      tray.show(from);
    },
    reload,
  };
  const add = (from: HTMLElement) => {
    setEditing(undefined);
    tray.show(from);
  };
  const saved = (next: Setup, name: string) => {
    put(next);
    const server = next.servers.find((item) => item.name === name && item.editable);
    if (!server) return;
    setOpen(server.id);
    // Straight on to its tools, so the person sees that it works.
    void api.checkServer(projectId, name).then(
      (checked) => put({ ...next, servers: next.servers.map((item) => (item.id === checked.id ? checked : item)) }),
      reload,
    );
  };
  const button = (
    <button type="button" className="button small primary" data-tray="server" onClick={(event) => add(event.currentTarget)}>
      <Icon name="plus" />
      Add a server
    </button>
  );
  const listOf = (items: ReadonlyArray<ServerView>) => (
    <ul>
      {items.map((server) => (
        <ServerCard key={server.id} server={server} projectId={projectId} open={open === server.id} onOpen={(next) => setOpen(next ? server.id : undefined)} actions={actions} />
      ))}
    </ul>
  );
  const own = servers.filter((server) => server.origin === "project" && !server.kit);
  const ofKit = servers.filter((server) => server.kit);
  const yours = servers.filter((server) => server.origin === "user" && !server.kit);
  return (
    <>
      {projectId && own.length ? (
        <Group title={`${project?.name ?? "This project"}'s own`} about="From its .mcp.json and its plugins, and what you added only here.">
          {listOf(own)}
        </Group>
      ) : null}
      <Group {...(servers.length ? { title: projectId ? "Yours, in this project" : "Yours, in every project", about: projectId ? "Switching one off here leaves it on in your other projects." : undefined, action: button } : {})}>
        {yours.length ? (
          listOf(yours)
        ) : servers.length ? (
          <p className="set-empty">You have none of your own yet.</p>
        ) : (
          <Nothing mood="glance" title="No servers yet" action={button}>
            An MCP server gives Mitt tools for something else: a browser, your issue tracker, a 3D editor.
          </Nothing>
        )}
      </Group>
      {ofKit.length ? (
        <Group title={`From the ${titleOf(ofKit[0]!.kit!)} kit`} about="Here while the kit is in use.">
          {listOf(ofKit)}
        </Group>
      ) : null}
      <UnusedAccounts accounts={setup?.unusedAccounts ?? []} projectId={projectId} onSetup={put} />
      <SignInTray tray={signInTray} signIn={signIn} server={servers.find(({ id }) => id === signIn.now?.server)} projectId={projectId} onServer={putServer} />
      <ServerTray tray={tray} editing={editing} projectId={projectId} project={projectId ? project?.name : undefined} onSaved={saved} />
    </>
  );
}
