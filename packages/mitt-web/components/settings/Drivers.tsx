"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { elapsed } from "@/lib/activity";
import { api } from "@/lib/api";
import { useComputer } from "@/lib/computer";
import { DRIVERS, serverFor, shellLine, type Driver, type RemoteCheck, type RemoteView } from "@/lib/drivers";
import { useNow } from "@/lib/time";
import type { ConfigView } from "@/lib/types";
import { CopyButton } from "../chat/Code";
import { Segmented, Unfold } from "../motion";
import { Icon, NameTile } from "../ui/Icon";
import { Menu } from "../ui/Menu";
import { Switch } from "../ui/Switch";
import { useTray } from "../ui/Tray";
import { Behind, Group, Line, messageOf, Nothing, Problem, useSaving } from "./parts";
import { RemoteTray } from "./RemoteTray";

const HERE = "";

/** What to give another agent so that it can hand Mitt work. */
function HandOver({ cli, remotes }: { cli: ReadonlyArray<string>; remotes: ReadonlyArray<RemoteView> }) {
  const [driver, setDriver] = useState<Driver["id"]>("claude");
  const [where, setWhere] = useState(HERE);
  const [approve, setApprove] = useState(false);
  const { name, add, how } = DRIVERS.find(({ id }) => id === driver)!;
  const remote = remotes.find((item) => item.name === where);
  const answers = approve || (remote?.approve ?? false);
  const command = add(serverFor(cli, { remote: remote?.name, approve }));
  return (
    <Group title="Let another agent hand Mitt work" about="It starts sessions, follows them and collects what they hand back. Each shows up here, marked with its name.">
      <Line label="Which agent">
        <Segmented segments={DRIVERS.map(({ id, name: label }) => ({ value: id, label }))} value={driver} onChange={setDriver} label="Which agent hands Mitt work" />
      </Line>
      {remotes.length ? (
        <Line label="Where Mitt works" about={remote ? "On that computer, in its own folders." : "On this computer."}>
          <select value={remote?.name ?? HERE} onChange={(event) => setWhere(event.target.value)} aria-label="Where Mitt works">
            <option value={HERE}>This computer</option>
            {remotes.map((item) => (
              <option key={item.name} value={item.name}>
                {item.name}
              </option>
            ))}
          </select>
        </Line>
      ) : null}
      <Line
        label="It may answer approvals"
        about={remote?.approve ? `As you set for ${remote.name} below.` : answers ? "It decides for you, and may start Mitt in any folder. Some things stay yours to allow." : "They wait for you here, and it is told so. It starts Mitt only in your projects and where it works itself."}
      >
        <Switch on={answers} label="It may answer approvals" disabled={remote?.approve ?? false} onChange={setApprove} />
      </Line>
      <div className="snippet">
        <pre key={command}>{command}</pre>
        <CopyButton text={command} />
        <p className="set-note">
          {how} Then ask {name === "Another" ? "it" : name} to have Mitt do something.
        </p>
      </div>
    </Group>
  );
}

function State({ check, now }: { check: RemoteCheck | undefined; now: number }) {
  if (!check) return <span className="pill">Checking…</span>;
  if (!check.ok) {
    return (
      <span className="pill" data-tone="bad">
        No answer
      </span>
    );
  }
  return (
    <span className="pill" data-tone="ok">
      {check.startedAt ? `Up for ${elapsed(check.startedAt, now)}` : "Up"}
    </span>
  );
}

/** Another computer, whether it answers, and what to type to use it. */
function RemoteCard({ remote, cli, onEdit, onConfig }: { remote: RemoteView; cli: ReadonlyArray<string>; onEdit: (from?: HTMLElement) => void; onConfig: (config: ConfigView) => void }) {
  const now = useNow(1000);
  const [open, setOpen] = useState(false);
  const [check, setCheck] = useState<RemoteCheck>();
  const { problem, run } = useSaving();
  const { name, url, approve } = remote;
  const look = useCallback(() => {
    setCheck(undefined);
    api.checkRemote(name).then(setCheck, (cause: unknown) => setCheck({ ok: false, problem: messageOf(cause) }));
  }, [name]);
  useEffect(look, [look, url]);
  const commands: ReadonlyArray<readonly [words: ReadonlyArray<string>, about: string]> = [
    [["web", "--remote", name], "This page, for that computer"],
    [["ps", "--remote", name], "What it is working on"],
    [["run", "--remote", name, "--project", "~/work/lamp", "…"], "One piece of work, from a script or by hand"],
  ];
  return (
    <li className="thing" data-row={name} data-open={open ? "" : undefined}>
      <div className="thing-line">
        <button type="button" className="thing-main" aria-expanded={open} onClick={() => setOpen(!open)}>
          <NameTile name={name} size="large" />
          <span className="set-text">
            <span className="set-label">
              {name}
              <State check={check} now={now} />
              {approve ? <span className="pill">Its driver answers approvals</span> : null}
            </span>
            <span className="set-note mono">{url}</span>
          </span>
          <span className="chevron" aria-hidden />
        </button>
        <Menu
          label={`More for ${name}`}
          items={[
            { label: "Check again", icon: "refresh", run: look },
            { label: "Change it", icon: "pencil", run: () => onEdit() },
            { label: "Remove it", icon: "trash", danger: true, run: () => void run(async () => onConfig(await api.setConfig({ remotes: { [name]: null } }))) },
          ]}
        />
      </div>
      <Problem>{problem}</Problem>
      {check?.problem ? <p className="thing-note">{check.problem}</p> : null}
      <Unfold open={open}>
        <ul className="thing-more">
          {commands.map(([words, about]) => (
            <li key={about} className="command-line">
              <code>{["mitt", ...words].join(" ")}</code>
              <span className="set-note">{about}</span>
              <CopyButton text={shellLine([...cli, ...words])} />
            </li>
          ))}
        </ul>
      </Unfold>
    </li>
  );
}

const SETUP: ReadonlyArray<ReactNode> = [
  <>
    There, put a model&apos;s key and a server token of your own in <code>~/.config/mitt/config.json</code>: <code>{`"server": { "token": "…" }`}</code>
  </>,
  <>
    Start it with <code>mitt serve --host 0.0.0.0</code>, behind https if it is on the internet.
  </>,
  <>Add its address and that token here.</>,
];

function Computers({ cli, remotes, onConfig }: { cli: ReadonlyArray<string>; remotes: ReadonlyArray<RemoteView>; onConfig: (config: ConfigView) => void }) {
  const tray = useTray("remote");
  const [editing, setEditing] = useState<RemoteView>();
  const [explained, setExplained] = useState(false);
  const edit = (remote: RemoteView | undefined, from?: HTMLElement) => {
    setEditing(remote);
    tray.show(from);
  };
  const button = (
    <button type="button" className="button small primary" data-tray="remote" onClick={(event) => edit(undefined, event.currentTarget)}>
      <Icon name="plus" />
      Add a computer
    </button>
  );
  return (
    <>
      <Group {...(remotes.length ? { title: "Other computers", about: "Mitt working somewhere else, such as a sandbox machine. It goes on while this computer sleeps.", action: button } : {})}>
        {remotes.length ? (
          <ul>
            {remotes.map((remote) => (
              <RemoteCard key={remote.name} remote={remote} cli={cli} onEdit={(from) => edit(remote, from)} onConfig={onConfig} />
            ))}
          </ul>
        ) : (
          <Nothing mood="walk" title="Mitt can work somewhere else too" action={button}>
            On a sandbox machine it can&apos;t touch anything of yours, and it goes on while this computer sleeps.
          </Nothing>
        )}
        <button type="button" className="set-more" aria-expanded={explained} onClick={() => setExplained(!explained)}>
          How to set up the other computer
          <span className="chevron" aria-hidden />
        </button>
        <Unfold open={explained}>
          <ol className="steps">
            {SETUP.map((step, index) => (
              <li key={index}>{step}</li>
            ))}
          </ol>
        </Unfold>
      </Group>
      <RemoteTray tray={tray} editing={editing} taken={remotes.map(({ name }) => name)} onSaved={onConfig} />
    </>
  );
}

/** Who else may give Mitt work, and where else it runs. */
export function DriversSection({ config, onConfig }: { config: ConfigView | undefined; onConfig: (config: ConfigView) => void }) {
  const computer = useComputer();
  if (!config) return null;
  if (computer) {
    return (
      <Nothing title={`This page shows ${computer}`}>
        Other agents and other computers are set up where you work: open Mitt on your own computer with <code>mitt web</code>.
      </Nothing>
    );
  }
  if (!config.remotes) return <Behind error="it can't be driven by other agents yet" />;
  const cli = config.command ?? ["mitt"];
  return (
    <>
      <HandOver cli={cli} remotes={config.remotes} />
      <Computers cli={cli} remotes={config.remotes} onConfig={onConfig} />
    </>
  );
}
