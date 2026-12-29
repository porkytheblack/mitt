"use client";

import { useState } from "react";
import { useUpdates, type Updates } from "@/lib/additions";
import { api } from "@/lib/api";
import { homePath } from "@/lib/describe";
import { useKits } from "@/lib/kits";
import type { HookView, PluginView, Setup, SetupState } from "@/lib/setup";
import type { Project } from "@/lib/types";
import { Icon, NameTile } from "../ui/Icon";
import { Menu } from "../ui/Menu";
import { Switch } from "../ui/Switch";
import { useTray } from "../ui/Tray";
import { From, LookForUpdates, UpdatePill, UpdateTray, whenOf } from "./additions";
import { AddPluginTray } from "./AddPlugin";
import { brings, Group, Nothing, Problem, useSaving } from "./parts";

function PluginRow({ plugin, projectId, updates, onUpdate, onChanged }: { plugin: PluginView; projectId: string | null; updates: Updates; onUpdate: (from: HTMLElement) => void; onChanged: (setup: Setup) => void }) {
  const { problem, run } = useSaving();
  return (
    <li className="thing" data-off={plugin.on ? undefined : ""}>
      <div className="thing-line">
        <div className="thing-main">
          <NameTile name={plugin.name} size="large" />
          <span className="set-text">
            <span className="set-label">
              {plugin.name}
              {plugin.version ? <span className="set-hint">{plugin.version}</span> : null}
              {plugin.author ? <span className="set-hint">by {plugin.author}</span> : null}
            </span>
            {plugin.description ? <span className="set-note">{plugin.description}</span> : null}
            <span className="set-note" title={plugin.path}>
              Brings {brings(plugin.has) || "nothing Mitt can use"}
              {plugin.source ? (
                <>
                  . From <From source={plugin.source} />
                </>
              ) : null}
            </span>
          </span>
        </div>
        <UpdatePill item={plugin} updates={updates} onOpen={onUpdate} />
        {plugin.removable ? (
          <Menu label={`More for ${plugin.name}`} items={[{ label: "Remove it", icon: "trash", danger: true, run: () => void run(async () => onChanged((await api.removePlugin(plugin.id)).setup)) }]} />
        ) : null}
        <Switch on={plugin.on} label={`${plugin.on ? "Switch off" : "Switch on"} ${plugin.name}${projectId ? " in this project" : ""}`} onChange={(on) => void run(async () => onChanged(await api.toggle(projectId, plugin.id, on)))} />
      </div>
      <Problem>{problem}</Problem>
    </li>
  );
}

function HookRow({ hook, kitTitle }: { hook: HookView; kitTitle: (id: string) => string }) {
  const from = hook.plugin ? `from ${hook.plugin}` : hook.kit ? `from the ${kitTitle(hook.kit)} kit` : homePath(hook.path);
  return (
    <li className="hook">
      <div className="hook-when">
        <span title={hook.event}>{whenOf(hook.event)}</span>
        {hook.matcher ? <span className="set-hint">{hook.matcher.split("|").join(", ")}</span> : null}
      </div>
      <div className="hook-what">
        <code>{hook.command}</code>
        <span className="set-note">{from}</span>
      </div>
      {hook.allowed ? null : (
        <span className="pill" data-tone="sun">
          Waiting for you
        </span>
      )}
    </li>
  );
}

/** Plugins, in Claude Code's format, and every hook that runs with the work. */
export function PluginsSection({ state, projectId, project }: { state: SetupState; projectId: string | null; project: Project | undefined }) {
  const { setup, put } = state;
  const tray = useTray("add-plugin");
  const updateTray = useTray("update-plugin");
  const [updating, setUpdating] = useState<PluginView>();
  const updates = useUpdates(null);
  const [hooksOf, setHooksOf] = useState(6);
  const { titleOf } = useKits(projectId);
  const plugins = setup?.plugins ?? [];
  const hooks = setup?.hooks ?? [];
  const own = plugins.filter((plugin) => plugin.origin === "project");
  const yours = plugins.filter((plugin) => plugin.origin === "user");
  const add = (
    <button type="button" className="button small primary" data-tray="add-plugin" onClick={(event) => tray.show(event.currentTarget)}>
      <Icon name="plus" />
      Add a plugin
    </button>
  );
  const listOf = (items: ReadonlyArray<PluginView>) => (
    <ul>
      {items.map((plugin) => (
        <PluginRow
          key={plugin.id}
          plugin={plugin}
          projectId={projectId}
          updates={updates}
          onUpdate={(from) => {
            setUpdating(plugin);
            updateTray.show(from);
          }}
          onChanged={put}
        />
      ))}
    </ul>
  );
  return (
    <>
      {own.length ? <Group title={`${project?.name ?? "This project"}'s own`}>{listOf(own)}</Group> : null}
      <Group {...(plugins.length ? { title: "Yours", action: yours.some((plugin) => plugin.source) ? <span className="updates"><LookForUpdates updates={updates} />{add}</span> : add } : {})}>
        {yours.length ? (
          listOf(yours)
        ) : plugins.length ? (
          <p className="set-empty">You have none of your own yet.</p>
        ) : (
          <Nothing mood="caught" title="No plugins yet" action={add}>
            A plugin made for Claude Code works here too: from a marketplace, a repository or a folder.
          </Nothing>
        )}
      </Group>
      <Group title="Hooks" about="Commands that run with the work, before or after a step. They are written in the files that bring them.">
        {hooks.length ? (
          <ul>
            {hooks.slice(0, hooksOf).map((hook) => (
              <HookRow key={hook.id} hook={hook} kitTitle={titleOf} />
            ))}
          </ul>
        ) : (
          <p className="set-empty">{projectId ? "None run in this project." : "None yet."}</p>
        )}
        {hooks.length > hooksOf ? (
          <button type="button" className="choice choice-more" onClick={() => setHooksOf(hooks.length)}>
            Show all {hooks.length}
          </button>
        ) : null}
      </Group>
      <AddPluginTray tray={tray} onAdded={put} />
      <UpdateTray
        tray={updateTray}
        item={updating}
        projectId={null}
        onTaken={(next, id) => {
          put(next);
          updates.taken(id);
        }}
      />
    </>
  );
}
