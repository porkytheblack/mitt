"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { ConfigView } from "@/lib/types";
import { GLOVES } from "@/lib/mitt/gloves";
import { useDirection } from "@/lib/motion";
import { PROFILE_COLORS, doingIn, gloveIn, type ProfileColor, type ProfileLook, type ProfileView, type ProfilesHere } from "@/lib/profiles";
import { useSwipe } from "@/lib/swipe";
import { Mitt, MittMark } from "../mitt/Mitt";
import { KeyNote, Problem, useSaving } from "../settings/parts";
import { Icon } from "../ui/Icon";
import { Switch } from "../ui/Switch";
import { Tray, useAsItOpens, type TrayState } from "../ui/Tray";

/** A profile's glove on its colour, and whether something goes on there. */
export function ProfileFace({ profile, large = false }: { profile: Pick<ProfileView, "color" | "glove" | "working" | "waiting">; large?: boolean }) {
  return (
    <span className="profile-face" data-profile={profile.color} data-large={large ? "" : undefined} data-does={profile.waiting ? "waits" : profile.working ? "works" : undefined} aria-hidden>
      <MittMark glove={gloveIn(profile)} />
    </span>
  );
}

const COLOR_NAMES: Readonly<Record<ProfileColor, string>> = { plain: "Plain", sky: "Sky", teal: "Teal", moss: "Moss", clay: "Clay", rose: "Rose", plum: "Plum" };

/** What it is called and what it looks like: the same for a new one and for one that is there. */
export function ProfileFields({ look, onLook, children }: { look: Required<ProfileLook>; onLook: (look: Required<ProfileLook>) => void; children?: ReactNode }) {
  return (
    <>
      <label className="field">
        <span>Name</span>
        <input value={look.name} maxLength={40} data-autofocus placeholder="Work" spellCheck={false} onChange={(event) => onLook({ ...look, name: event.target.value })} />
      </label>
      {children}
      <div className="field">
        <span id="profile-color">Colour</span>
        <div className="swatches" role="radiogroup" aria-labelledby="profile-color">
          {PROFILE_COLORS.map((color) => (
            <button key={color} type="button" role="radio" className="swatch" data-profile={color} aria-checked={color === look.color} aria-label={COLOR_NAMES[color]} title={COLOR_NAMES[color]} onClick={() => onLook({ ...look, color })} />
          ))}
        </div>
      </div>
      <div className="field">
        <span id="profile-glove">Its glove</span>
        <div className="glove-row" role="radiogroup" aria-labelledby="profile-glove" data-profile={look.color}>
          {GLOVES.map((glove) => (
            <button key={glove.id} type="button" role="radio" className="glove-pick" aria-checked={glove.id === look.glove} aria-label={glove.name} title={glove.name} onClick={() => onLook({ ...look, glove: glove.id })}>
              <MittMark glove={glove} />
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

/** The first of `all` that no profile has yet, so a new one is told from the others. */
const unused = <T extends string>(all: ReadonlyArray<T>, used: ReadonlyArray<string | undefined>): T => all.find((one) => !used.includes(one)) ?? all[0]!;

/** A profile that isn't there yet: what it looks like, who its agent is, and what it begins with. */
function NewProfile({ profiles, config }: { profiles: ProfilesHere; config: ConfigView | undefined }) {
  const [look, setLook] = useState<Required<ProfileLook>>(() => ({
    name: "",
    color: unused(PROFILE_COLORS.slice(1), profiles.profiles.map(({ color }) => color)),
    glove: unused(GLOVES.map(({ id }) => id), profiles.profiles.map((profile) => gloveIn(profile).id)),
  }));
  const [agent, setAgent] = useState("");
  const [bring, setBring] = useState(true);
  const { busy, problem, run } = useSaving();
  const canBring = config?.chosen !== undefined || (config?.providers.some(({ keySet }) => keySet) ?? false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!look.name.trim()) return;
    void run(() => profiles.create({ ...look, name: look.name.trim(), ...(bring && canBring ? { copy: profiles.here.id } : {}) }, agent.trim()));
  };
  return (
    <form className="form tray-pad" onSubmit={submit} autoComplete="off">
      <ProfileFields look={look} onLook={setLook}>
        <label className="field">
          <span>What its agent is called</span>
          <input value={agent} maxLength={40} placeholder="Mitt" spellCheck={false} onChange={(event) => setAgent(event.target.value)} />
        </label>
      </ProfileFields>
      {canBring ? (
        <div className="profile-bring">
          <span className="set-text">
            <span className="set-label">Bring the models and keys along</span>
            <span className="set-note">Copied from {profiles.here.name}. Each goes its own way after that.</span>
          </span>
          <Switch on={bring} label="Bring the models and keys along" onChange={setBring} />
        </div>
      ) : null}
      <KeyNote>A profile is a Mitt of its own: an agent, its memory, its sessions and its settings. The agents of your profiles know of each other and can ask each other.</KeyNote>
      <Problem>{problem}</Problem>
      <div className="tray-actions">
        <button type="submit" className="button primary" disabled={busy || !look.name.trim()}>
          {busy ? "Making it…" : "Make the profile"}
        </button>
      </div>
    </form>
  );
}

const STEPS = ["all", "new"] as const;
export type ProfilesStep = (typeof STEPS)[number];

/** Every profile and how it gets on, and the way to a new one. */
export function ProfilesTray({ tray, step, onStep, profiles, config, onSettings }: { tray: TrayState; step: ProfilesStep; onStep: (step: ProfilesStep) => void; profiles: ProfilesHere; config: ConfigView | undefined; onSettings: () => void }) {
  const direction = useDirection(step, STEPS);
  // Where it opened at the form there is nothing to go back to.
  const [first, setFirst] = useState(step);
  useAsItOpens(tray, () => setFirst(step));
  return (
    <Tray tray={tray} title={step === "new" ? "New profile" : "Profiles"} step={step} direction={direction} width={380} {...(step === "new" && first === "all" ? { onBack: () => onStep("all") } : {})}>
      {step === "new" ? (
        <NewProfile profiles={profiles} config={config} />
      ) : (
        <>
          <ul>
            {profiles.profiles.map((profile, index) => (
              <li key={profile.id}>
                <button type="button" className="choice" aria-current={profile.id === profiles.here.id ? "true" : undefined} onClick={() => (profile.id === profiles.here.id ? tray.close() : profiles.go(profile.id))}>
                  <ProfileFace profile={profile} />
                  <span className="choice-text">
                    <span className="choice-name">{profile.name}</span>
                    <span className="choice-about">{profile.id === profiles.here.id ? "You are here" : doingIn(profile)}</span>
                  </span>
                  {profile.id === profiles.here.id ? (
                    <span className="choice-mark">
                      <Icon name="check" />
                    </span>
                  ) : index < 9 ? (
                    <kbd>⌃⇧{index + 1}</kbd>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
          <div className="tray-actions profile-actions">
            <button type="button" className="button" onClick={onSettings}>
              Edit profiles
            </button>
            <button type="button" className="button primary" onClick={() => onStep("new")}>
              <Icon name="plus" />
              New profile
            </button>
          </div>
        </>
      )}
    </Tray>
  );
}

/** With so many the row is theirs: a new one is made from the list of them. */
const MANY = 4;

/** The profile the page is in, and the others beside it, at the foot of the sidebar. Two fingers sideways over the sidebar go to the next one. */
export function ProfileSwitcher({ profiles, onAll, onNew }: { profiles: ProfilesHere; onAll: (from: HTMLElement) => void; onNew: (from: HTMLElement) => void }) {
  const row = useRef<HTMLDivElement>(null);
  const { here, profiles: all, go } = profiles;
  const at = all.findIndex(({ id }) => id === here.id);
  useSwipe(row, ".sidebar", { before: all[at - 1] && (() => go(all[at - 1]!.id)), after: all[at + 1] && (() => go(all[at + 1]!.id)) });
  return (
    <div className="profiles" data-rows={all.length > MANY || undefined} ref={row} role="group" aria-label="Profiles">
      {all.map((profile, index) =>
        profile.id === here.id ? (
          <button key={profile.id} type="button" className="profile-here" data-tray="profiles" aria-haspopup="dialog" title="Your profiles" onClick={(event) => onAll(event.currentTarget)}>
            <ProfileFace profile={{ ...profile, working: 0, waiting: 0 }} />
            <span className="profile-name">{profile.name}</span>
          </button>
        ) : (
          <button key={profile.id} type="button" className="profile-other" title={`${profile.name} · ${doingIn(profile)}${index < 9 ? ` (⌃⇧${index + 1})` : ""}`} aria-label={`Go to ${profile.name}: ${doingIn(profile)}`} onClick={() => go(profile.id)}>
            <ProfileFace profile={profile} />
          </button>
        ),
      )}
      {all.length < MANY ? (
        <button type="button" className="icon-button profile-new" data-tray="new-profile" aria-label="New profile" title="New profile" onClick={(event) => onNew(event.currentTarget)}>
          <Icon name="plus" />
        </button>
      ) : null}
    </div>
  );
}

/** While another profile's daemon is started for the page that needs it. */
export function Waking() {
  const [long, setLong] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLong(true), 900);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="splash" aria-busy="true">
      <Mitt mood="walk" scale={3} />
      {long ? <p className="waking">Waking this profile…</p> : null}
    </div>
  );
}
