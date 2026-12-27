"use client";

import type { HubStatus } from "@/lib/hub";
import { elapsed } from "@/lib/activity";
import { useComputer } from "@/lib/computer";
import { homePath } from "@/lib/describe";
import { shellLine } from "@/lib/drivers";
import { useNow } from "@/lib/time";
import type { ConfigView, DaemonInfo } from "@/lib/types";
import { CopyButton } from "../chat/Code";
import { Group, Line } from "./parts";

/** What the daemon's own plugins do, for the ones that come with it. */
const PLUGIN_ABOUT: Readonly<Record<string, string>> = {
  worktrees: "Gives a session a git worktree of its own",
  machines: "Gives a session a sandbox: a machine of its own",
  checkpoints: "Keeps what each turn changed, so it can be undone",
  git: "Reads branches and what isn't committed",
  lsp: "Checks edits with language servers",
  browser: "Runs the browser Mitt drives",
  files: "Finds files for the @ menu",
  mcp: "Keeps MCP servers running between turns",
  outputs: "Keeps the files and results Mitt hands you",
  uploads: "Keeps the files you hand Mitt",
  web: "Serves this page",
};

const COMMANDS: ReadonlyArray<readonly [words: ReadonlyArray<string>, about: string]> = [
  [["daemon", "status"], "Whether it runs, where, and with what"],
  [["daemon", "stop"], "Stop it. It names the work it would interrupt and asks first"],
  [["daemon", "start"], "Start it. Any mitt command does, when it is needed"],
  [["ps"], "What it is working on"],
];

/** The background program behind the page. */
export function DaemonSection({ daemon, hub, config }: { daemon: DaemonInfo | undefined; hub: HubStatus; config: ConfigView | undefined }) {
  const now = useNow(1000);
  const computer = useComputer();
  const cli = config?.command ?? ["mitt"];
  const server = computer ? undefined : config?.server;
  return (
    <>
      <Group>
        <Line
          label={
            <>
              <span className="dot" data-tone={hub === "retrying" ? "sun" : daemon ? "ok" : undefined} aria-hidden />
              {hub === "retrying" ? "Reconnecting" : daemon ? "Running" : "Not answering"}
            </>
          }
          about={daemon ? `For ${elapsed(daemon.startedAt, now)}, as process ${daemon.pid} on ${computer ?? "this computer"}.` : "The page tries again every few seconds."}
        />
        {server ? (
          <Line
            label="Who can reach it"
            about={
              server.host && !/^(localhost$|127\.|::1$)/.test(server.host)
                ? `Other computers, at ${server.host}${server.port ? `:${server.port}` : ""}, with your server token.`
                : "Only programs on this computer."
            }
          />
        ) : null}
        {config ? (
          <Line label="Your config" about="Keys, servers and rules, readable only by you." stacked>
            <code className="set-path">{homePath(config.file)}</code>
          </Line>
        ) : null}
      </Group>
      {daemon?.plugins.length ? (
        <Group title="What it is made of" about="Parts that work for every session, whatever the agent.">
          <ul>
            {daemon.plugins.map((name) => (
              <li key={name}>
                <Line label={name} about={PLUGIN_ABOUT[name]} />
              </li>
            ))}
          </ul>
        </Group>
      ) : null}
      {computer ? null : (
        <Group title="In a terminal" about={`It runs on its own, so closing this page stops nothing.${cli.length > 1 ? " Copy gives the whole path: mitt isn't on your PATH." : ""}`}>
          <ul>
            {COMMANDS.map(([words, about]) => (
              <li key={about} className="command-line">
                <code>{["mitt", ...words].join(" ")}</code>
                <span className="set-note">{about}</span>
                <CopyButton text={shellLine([...cli, ...words])} />
              </li>
            ))}
          </ul>
        </Group>
      )}
    </>
  );
}
