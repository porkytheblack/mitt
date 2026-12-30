"use client";

import { useState } from "react";
import { LOOKS, type Expectation } from "@/lib/results";
import { expectationsOf, isSomewhere, PICKS, wishFor, wishOf, type Wish } from "@/lib/wishes";
import { messageOf, Problem, useSaving } from "../settings/parts";
import { Icon, Tile } from "../ui/Icon";
import { Tray, useAsItOpens, type TrayState } from "../ui/Tray";

function WishRow({ wish, onChange, onRemove }: { wish: Wish; onChange: (change: Partial<Wish>) => void; onRemove: () => void }) {
  const { label, kind, icon } = LOOKS[wish.look];
  const data = wish.look === "data";
  return (
    <li className="wish" aria-label={`${label}: ${wish.name}`}>
      <Tile kind={kind} icon={icon} size="large" />
      <div className="wish-fields">
        <input className="wish-name" value={wish.name} onChange={(event) => onChange({ name: event.target.value })} placeholder="Its name" aria-label="Its name" spellCheck={false} />
        <input value={wish.about} onChange={(event) => onChange({ about: event.target.value })} placeholder="What it is, in a few words" aria-label="What it is" />
        {isSomewhere(wish) ? null : (
          <label>
            <span>{data ? "Fields" : "Endings"}</span>
            <input value={wish.detail} onChange={(event) => onChange({ detail: event.target.value })} placeholder={data ? "title, price: number" : "any"} title={data ? "Names, each with its type if it matters, or a whole JSON Schema" : "Such as glb, stl"} spellCheck={false} />
          </label>
        )}
      </div>
      <button type="button" className="icon-button" aria-label={`Don't ask for ${wish.name || "it"}`} title="Take it off the list" onClick={onRemove}>
        <Icon name="close" />
      </button>
    </li>
  );
}

/** What the work should end with: Mitt is sent back until each of these is handed over. */
export function ExpectTray({ tray, expects, onExpect }: { tray: TrayState; expects: ReadonlyArray<Expectation>; onExpect: (expects: ReadonlyArray<Expectation>) => void | Promise<void> }) {
  const [wishes, setWishes] = useState<ReadonlyArray<Wish>>([]);
  const { busy, problem, setProblem, run } = useSaving();
  useAsItOpens(tray, () => {
    setWishes(expects.map(wishOf));
    setProblem(undefined);
  });

  const change = (next: ReadonlyArray<Wish>) => {
    setWishes(next);
    setProblem(undefined);
  };
  const ask = async () => {
    let wanted: Expectation[];
    try {
      wanted = expectationsOf(wishes);
    } catch (error) {
      return setProblem(messageOf(error));
    }
    if (await run(async () => onExpect(wanted))) tray.close();
  };
  return (
    <Tray tray={tray} title="What should it hand back?" width={440}>
      <p className="tray-text">{wishes.length ? "Mitt keeps going until each of these is handed over." : "Pick what the work should end with. Mitt keeps going until it is handed over."}</p>
      {wishes.length ? (
        <ul className="wishes">
          {wishes.map((wish) => (
            <WishRow
              key={wish.key}
              wish={wish}
              onChange={(patch) => change(wishes.map((item) => (item.key === wish.key ? { ...item, ...patch } : item)))}
              onRemove={() => change(wishes.filter((item) => item.key !== wish.key))}
            />
          ))}
        </ul>
      ) : null}
      <div className="picks" role="group" aria-label="Add">
        {PICKS.map((pick) => (
          <button key={pick.look} type="button" className="pick" onClick={() => change([...wishes, wishFor(pick, wishes)])}>
            <Tile kind={LOOKS[pick.look].kind} icon={LOOKS[pick.look].icon} size="large" />
            {LOOKS[pick.look].label}
          </button>
        ))}
      </div>
      <Problem>{problem}</Problem>
      {wishes.length || expects.length ? (
        <div className="tray-actions">
          <button type="button" className="button primary" disabled={busy} onClick={() => void ask()}>
            {wishes.length === 0 ? "Ask for nothing" : wishes.length === 1 ? "Ask for it" : "Ask for these"}
          </button>
        </div>
      ) : null}
    </Tray>
  );
}
