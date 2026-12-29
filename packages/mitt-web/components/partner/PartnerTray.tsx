"use client";

import { useMemo, useState, type FormEvent } from "react";
import type { PartnerChange, PartnerView } from "@/lib/partner";
import { Problem, useSaving } from "../settings/parts";
import { Switch } from "../ui/Switch";
import { Tray, useAsItOpens, type TrayState } from "../ui/Tray";

type Fields = Pick<PartnerView, "name" | "timeZone" | "brief" | "briefOn"> & { readonly person: string };

const fieldsOf = ({ name, person = "", timeZone, brief, briefOn }: PartnerView): Fields => ({ name, person, timeZone, brief, briefOn });

/** Only what the person changed: what they leave alone goes on following its default. */
function changeBetween(before: Fields, { person, ...now }: Fields): PartnerChange {
  const changed = Object.entries(now).filter(([key, value]) => before[key as keyof Fields] !== value);
  return { ...Object.fromEntries(changed), ...(person.trim() === before.person ? {} : { person: person.trim() || null }) };
}

/** What the person's own agent goes by: its name, theirs, and when the morning brief comes. */
export function PartnerTray({ tray, view, onChange }: { tray: TrayState; view: PartnerView; onChange: (change: PartnerChange) => Promise<void> }) {
  const [fields, setFields] = useState(() => fieldsOf(view));
  const { busy, problem, setProblem, run } = useSaving();
  useAsItOpens(tray, () => {
    setFields(fieldsOf(view));
    setProblem(undefined);
  });
  const zones = useMemo(() => [...new Set([view.timeZone, ...Intl.supportedValuesOf("timeZone")])].sort(), [view.timeZone]);
  const write = (change: Partial<Fields>) => setFields((now) => ({ ...now, ...change }));
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const change = changeBetween(fieldsOf(view), fields);
    if (Object.keys(change).length === 0 || (await run(() => onChange(change)))) tray.close();
  };
  return (
    <Tray tray={tray} title="Your own agent">
      <form className="form tray-pad" onSubmit={(event) => void save(event)}>
        <label className="field">
          <span>Its name</span>
          <input value={fields.name} maxLength={40} spellCheck={false} onChange={(event) => write({ name: event.target.value })} />
        </label>
        <label className="field">
          <span>What it calls you</span>
          <input value={fields.person} maxLength={80} placeholder="Nothing in particular" spellCheck={false} onChange={(event) => write({ person: event.target.value })} />
        </label>
        <label className="field">
          <span>Your time zone</span>
          <select value={fields.timeZone} onChange={(event) => write({ timeZone: event.target.value })}>
            {zones.map((zone) => (
              <option key={zone} value={zone}>
                {zone.replaceAll("_", " ")}
              </option>
            ))}
          </select>
        </label>
        <div className="form-switch">
          <span>
            A morning brief
            <span className="form-note">What needs you, then what is new. Nothing when there is nothing.</span>
          </span>
          <Switch on={fields.briefOn} onChange={(briefOn) => write({ briefOn })} label="A morning brief" />
        </div>
        {fields.briefOn ? (
          <label className="field">
            <span>It comes at</span>
            <input type="time" required value={fields.brief} onChange={(event) => write({ brief: event.target.value })} />
          </label>
        ) : null}
        <Problem>{problem}</Problem>
        <div className="tray-actions">
          <button type="submit" className="button primary" disabled={busy || !fields.name.trim()}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </Tray>
  );
}
