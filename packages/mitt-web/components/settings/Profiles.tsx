"use client";

import { useState, type FormEvent } from "react";
import { doingIn, gloveIn, type ProfileLook, type ProfileView, type ProfilesHere } from "@/lib/profiles";
import { ProfileFace, ProfileFields } from "../shell/Profiles";
import { Icon } from "../ui/Icon";
import { Menu, type MenuItem } from "../ui/Menu";
import { Tray, useAsItOpens, useTray } from "../ui/Tray";
import { Group, Problem, useSaving } from "./parts";

const lookOf = (profile: ProfileView): Required<ProfileLook> => ({ name: profile.name, color: profile.color, glove: gloveIn(profile).id });

function Row({ profile, profiles }: { profile: ProfileView; profiles: ProfilesHere }) {
  const editing = useTray(`profile-${profile.id}`);
  const removing = useTray(`profile-${profile.id}`);
  const [look, setLook] = useState(lookOf(profile));
  const { busy, problem, setProblem, run } = useSaving();
  useAsItOpens(editing, () => {
    setLook(lookOf(profile));
    setProblem(undefined);
  });
  const isHere = profile.id === profiles.here.id;
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const was = lookOf(profile);
    // The glove it has from this browser stays the browser's until another is chosen.
    const change = { name: look.name.trim(), ...(look.color === was.color ? {} : { color: look.color }), ...(look.glove === was.glove ? {} : { glove: look.glove }) };
    if (change.name && (await run(() => profiles.change(profile.id, change)))) editing.close();
  };
  const items: MenuItem[] = [
    { label: "Name, colour and glove", icon: "pencil", run: () => editing.show() },
    ...(profile.first ? [] : [{ label: "Delete it", icon: "trash", danger: true, run: () => removing.show() } as const]),
  ];
  return (
    <li className="provider" data-set="" data-tray={`profile-${profile.id}`}>
      <ProfileFace profile={profile} large />
      <div className="set-text">
        <span className="set-label">{profile.name}</span>
        <span className="set-note">{isHere ? "You are here" : doingIn(profile)}</span>
      </div>
      {isHere ? (
        <button type="button" className="button small" onClick={(event) => editing.show(event.currentTarget)}>
          Edit
        </button>
      ) : (
        <button type="button" className="button small" onClick={() => profiles.go(profile.id)}>
          Go there
        </button>
      )}
      <Menu label={`More for ${profile.name}`} items={items} width={230} />
      <Tray tray={editing} title={profile.name} width={380}>
        <form className="form tray-pad" onSubmit={(event) => void save(event)} autoComplete="off">
          <ProfileFields look={look} onLook={setLook} />
          <Problem>{problem}</Problem>
          <div className="tray-actions">
            <button type="submit" className="button primary" disabled={busy || !look.name.trim()}>
              {busy ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      </Tray>
      <Tray tray={removing} title={`Delete ${profile.name}?`} width={380}>
        <div className="tray-pad">
          <p className="form-note">Its agent and what it remembers, its sessions, its settings and its keys are deleted for good. The projects on your disk stay as they are.</p>
          <Problem>{problem}</Problem>
          <div className="tray-actions">
            <button type="button" className="button" onClick={removing.close}>
              Keep it
            </button>
            <button type="button" className="button danger" disabled={busy} onClick={() => void run(() => profiles.remove(profile.id))}>
              {busy ? "Deleting…" : "Delete for good"}
            </button>
          </div>
        </div>
      </Tray>
    </li>
  );
}

/** The person's profiles: what each looks like, the way to it, and an end to it. */
export function ProfilesSection({ profiles, onNew }: { profiles: ProfilesHere | undefined; onNew: (from: HTMLElement) => void }) {
  if (!profiles) return <p className="set-empty">Profiles are kept on the computer that Mitt runs on. Open its own page there to see them.</p>;
  return (
    <Group
      title="Yours"
      about="Each is a Mitt of its own, with an agent, a memory, sessions, models and keys. Their agents know of each other: ask one to find something out from another, or to pass work on."
      action={
        <button type="button" className="button small" data-tray="new-profile" onClick={(event) => onNew(event.currentTarget)}>
          <Icon name="plus" />
          New profile
        </button>
      }
    >
      <ul>
        {profiles.profiles.map((profile) => (
          <Row key={profile.id} profile={profile} profiles={profiles} />
        ))}
      </ul>
    </Group>
  );
}
