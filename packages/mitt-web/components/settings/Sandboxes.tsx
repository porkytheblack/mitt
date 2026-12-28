"use client";

import { api } from "@/lib/api";
import type { EventHub } from "@/lib/hub";
import { STATE_WORD, useSandboxes, useSandboxSources, type Sandbox } from "@/lib/sandbox";
import { agoInWords } from "@/lib/time";
import type { ConfigView, ListedSession, SandboxesView } from "@/lib/types";
import { RemoveSandboxTray } from "../trays/SandboxTray";
import { Menu, type MenuItem } from "../ui/Menu";
import { Switch } from "../ui/Switch";
import { useTray } from "../ui/Tray";
import { Group, Hosts, Line, minutes, Pick, Problem, useConfigChange, useSaving } from "./parts";

const AT_ONCE = [1, 2, 3, 4, 6, 8];
const IDLE = [5, 10, 30, 60, 180];
const KEPT = [1, 3, 7, 14, 30];
const MEMORY = [1, 2, 4, 8, 16];
const PROCESSORS = [1, 2, 4, 8];
/** Among the hosts that they reach: every public one. */
const WEB = "*";

const days = (count: number) => (count === 1 ? "1 day" : `${count} days`);
const gigabytes = (count: number) => `${count} GB`;

interface DockerProps {
  readonly docker: SandboxesView["docker"];
  readonly onConfig: (config: ConfigView) => void;
}

/** Whether Docker is there to make them, and how many it may have. */
function HowMany({ docker, onConfig }: DockerProps) {
  const { problem, save } = useConfigChange(onConfig);
  const source = useSandboxSources(true)?.find(({ name }) => name === "docker");
  const set = (change: Partial<Record<"atOnce" | "idleMinutes" | "keepDays", number | null>>) => void save({ sandboxes: { docker: change } });
  return (
    <Group title="How many" about="A sandbox is a container with a copy of the project. Each session that asks for one has its own.">
      <Line label="Docker" about={source ? source.whyNot ?? "It runs, and makes one when a session needs it." : "Looking for it…"}>
        {source ? (
          <span className="pill" data-tone={source.whyNot ? "sun" : "ok"}>
            {source.whyNot ? "Not there" : "Ready"}
          </span>
        ) : null}
      </Line>
      <Pick label="Awake at once" about="Another session waits until one of these is done." value={docker.atOnce} choices={AT_ONCE} onPick={(atOnce) => set({ atOnce })} />
      <Pick label="Put one to sleep after" about="Without work. Asleep it only takes room on the disk, and it wakes in a moment." value={docker.idleMinutes} choices={IDLE} say={minutes} onPick={(idleMinutes) => set({ idleMinutes })} />
      <Pick label="Remove one after" about="Without use. The session and its branch stay." value={docker.keepDays} choices={KEPT} say={days} onPick={(keepDays) => set({ keepDays })} />
      <Problem>{problem}</Problem>
    </Group>
  );
}

function WhatEachHas({ docker, onConfig }: DockerProps) {
  const { problem, save } = useConfigChange(onConfig);
  return (
    <Group title="What each may use" about="For sandboxes that are made from now on.">
      <Pick label="Memory" value={docker.memoryGb} choices={MEMORY} say={gigabytes} usual="4 GB, or half of Docker's" onPick={(memoryGb) => void save({ sandboxes: { docker: { memoryGb } } })} />
      <Pick label="Processors" value={docker.cpus} choices={PROCESSORS} usual="Half of Docker's" onPick={(cpus) => void save({ sandboxes: { docker: { cpus } } })} />
      <Line label="Made from" about="Mitt's own image has Node, Python, git and the usual tools. One of yours needs Node 22, git and a shell." stacked>
        <form
          className="add-line"
          key={docker.image}
          onSubmit={(event) => {
            event.preventDefault();
            void save({ sandboxes: { docker: { image: String(new FormData(event.currentTarget).get("image") ?? "").trim() || null } } });
          }}
        >
          <input className="mono" name="image" defaultValue={docker.image ?? ""} placeholder="Mitt's own" aria-label="The image they are made from" spellCheck={false} />
          <button type="submit" className="button small">
            Use it
          </button>
        </form>
      </Line>
      <Problem>{problem}</Problem>
    </Group>
  );
}

function WhatTheyReach({ network, onConfig }: { network: ReadonlyArray<string>; onConfig: DockerProps["onConfig"] }) {
  const { problem, save } = useConfigChange(onConfig);
  const all = network.includes(WEB);
  const named = network.filter((host) => host !== WEB);
  const set = (web: boolean, hosts: ReadonlyArray<string>) => save({ sandboxes: { docker: { network: web && !hosts.length ? null : [...(web ? [WEB] : []), ...hosts] } } });
  return (
    <Group title="What they reach" about="For all sandboxes at once. This computer and your network are out of their reach, except for hosts you name.">
      <Line label="The whole web" about={all ? "Programs in them reach every public address." : named.length ? "Programs in them reach only the hosts below." : "Programs in them reach nothing, so they can't install anything either."}>
        <Switch on={all} label="Let sandboxes reach the whole web" onChange={(web) => void set(web, named)} />
      </Line>
      <Line label="Hosts by name" about="Reached in any case. One written in full may even be on this computer or your network." stacked>
        <Hosts
          hosts={named}
          label="A host that sandboxes may reach"
          placeholder="registry.npmjs.org or *.debian.org"
          takingOff={(name) => `Take ${name} off the hosts that sandboxes may reach`}
          onChange={(hosts) => set(all, hosts)}
        />
      </Line>
      <Problem>{problem}</Problem>
    </Group>
  );
}

/** One that there is: whose, what it is at, and putting it to sleep or away. */
function SandboxLine({ sandbox, session, onOpen }: { sandbox: Sandbox; session: ListedSession | undefined; onOpen: (session: ListedSession) => void }) {
  const removing = useTray("remove-sandbox");
  const { problem, run } = useSaving();
  const { threadId, state, step, unsaved, usedAt } = sandbox;
  const title = session?.title || "Untitled session";
  const items: MenuItem[] = [
    ...(session ? [{ label: "Open the session", icon: "forward", run: () => onOpen(session) } as const] : []),
    ...(state === "awake" ? [{ label: "Put it to sleep", icon: "moon", run: () => void run(() => api.sleepSandbox(threadId)) } as const] : []),
    ...(state === "awake" || state === "asleep" ? [{ label: "Remove it", icon: "trash", danger: true, run: () => removing.show() } as const] : []),
  ];
  return (
    <li>
      <Line
        label={
          <>
            {title}
            <span className="pill" data-tone={unsaved ? "sun" : state === "asleep" ? undefined : "ok"}>
              {unsaved ? "Holds unsaved work" : STATE_WORD[state]}
            </span>
          </>
        }
        about={unsaved ?? step ?? [session?.instance.name, `used ${agoInWords(usedAt)}`].filter(Boolean).join(", ")}
      >
        {items.length ? <Menu label={`More for the sandbox of ${title}`} items={items} /> : null}
      </Line>
      <Problem>{problem}</Problem>
      <RemoveSandboxTray tray={removing} sandbox={sandbox} />
    </li>
  );
}

export interface SandboxesSectionProps {
  readonly config: ConfigView;
  readonly onConfig: (config: ConfigView) => void;
  readonly events: EventHub;
  readonly sessions: ReadonlyArray<ListedSession> | undefined;
  readonly onOpen: (session: ListedSession) => void;
}

/** The machines that sessions can have of their own. */
export function SandboxesSection({ config: { sandboxes }, onConfig, events, sessions, onOpen }: SandboxesSectionProps) {
  const there = useSandboxes(events);
  if (!sandboxes) return <p className="set-empty">This daemon is from before sandboxes. Restart it to have them: mitt daemon stop, then mitt daemon start.</p>;
  const { docker } = sandboxes;
  return (
    <>
      <HowMany docker={docker} onConfig={onConfig} />
      <WhatEachHas docker={docker} onConfig={onConfig} />
      {docker.network ? <WhatTheyReach network={docker.network} onConfig={onConfig} /> : null}
      <Group title="There now">
        {there?.length ? (
          <ul>
            {there.map((sandbox) => (
              <SandboxLine key={sandbox.threadId} sandbox={sandbox} session={sessions?.find(({ id }) => id === sandbox.threadId)} onOpen={onOpen} />
            ))}
          </ul>
        ) : (
          <p className="set-empty">{there ? "None. A session gets one when you choose a sandbox as you start it." : "Looking…"}</p>
        )}
      </Group>
      <p className="set-foot">Not in a sandbox yet: hooks, language servers, Mitt&apos;s browser, and MCP servers that a project starts itself.</p>
    </>
  );
}
