"use client";

import { useRef, useState } from "react";
import { api } from "@/lib/api";
import { matching, type SkillLook, type SkillOffer } from "@/lib/additions";
import { plural } from "@/lib/describe";
import { useDirection } from "@/lib/motion";
import type { Setup } from "@/lib/setup";
import { Icon } from "../ui/Icon";
import { Tray, useAsItOpens, type TrayState } from "../ui/Tray";
import { From, someOf, WhereForm } from "./additions";
import { listed, Problem, useSaving } from "./parts";

const STEPS = ["where", "choose", "read"] as const;
type Step = (typeof STEPS)[number];

const EXAMPLES: ReadonlyArray<readonly [what: string, example: string]> = [
  ["From GitHub", "owner/repo"],
  ["From skills.sh", "npx skills add owner/repo --skill name"],
  ["Any address", "https://github.com/owner/repo/tree/main/skills/name"],
  ["A folder here", "/Users/you/skills"],
];

function OfferRow({ skill, chosen, onChoose, onRead }: { skill: SkillOffer; chosen: boolean; onChoose: (chosen: boolean) => void; onRead: () => void }) {
  return (
    <li className="offer" data-off={skill.problem ? "" : undefined}>
      <label className="offer-main">
        <input type="checkbox" checked={chosen} disabled={skill.problem !== undefined} onChange={(event) => onChoose(event.target.checked)} />
        <span className="offer-text">
          <span className="offer-name">
            {skill.name}
            {skill.scripts.length ? (
              <span className="pill" data-tone="sun" title={someOf(skill.scripts, 8)}>
                {plural(skill.scripts.length, "script")}
              </span>
            ) : null}
          </span>
          <span className="offer-about">{skill.problem ?? (skill.description || "No description")}</span>
        </span>
      </label>
      <button type="button" className="icon-button" aria-label={`Read ${skill.name}`} title="Read it" onClick={onRead}>
        <Icon name="book" />
      </button>
    </li>
  );
}

/** Skills from a repository or a folder: which there are, what each says, and which to take. */
export function AddSkillsTray({ tray, projectId, project, onAdded }: { tray: TrayState; projectId: string | null; project: string | undefined; onAdded: (setup: Setup) => void }) {
  const [step, setStep] = useState<Step>("where");
  const direction = useDirection(step, STEPS);
  const [text, setText] = useState("");
  const [look, setLook] = useState<SkillLook>();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");
  const [reading, setReading] = useState<{ readonly name: string; readonly text?: string; readonly files?: ReadonlyArray<string> }>();
  const { busy, problem, setProblem, run } = useSaving();
  /** What was asked for last: an answer to anything before it comes too late. */
  const asked = useRef(0);
  useAsItOpens(tray, () => {
    asked.current++;
    setStep("where");
    setText("");
    setLook(undefined);
    setQuery("");
    setProblem(undefined);
  });

  const find = (where: string) => {
    const ask = ++asked.current;
    void run(async () => {
      const found = await api.lookForSkills(projectId, where);
      if (ask !== asked.current) return;
      const free = found.skills.filter((skill) => !skill.problem).map((skill) => skill.name);
      setLook(found);
      // One by itself is what they mean; of several, those they named.
      setChosen(new Set(found.asked.length ? found.asked.filter((name) => free.includes(name)) : free.length === 1 ? free : []));
      setStep("choose");
    });
  };
  const read = (name: string) => {
    if (!look) return;
    const ask = ++asked.current;
    setReading({ name });
    setStep("read");
    void run(async () => {
      const opened = await api.readOffered(look.from, name);
      if (ask === asked.current) setReading({ name, ...opened });
    });
  };
  const add = async () => {
    if (look && (await run(async () => onAdded((await api.addSkills(projectId, look.from, [...chosen])).setup)))) tray.close();
  };
  const back = () => {
    setProblem(undefined);
    setStep(step === "read" ? "choose" : "where");
  };

  const shown = look ? matching(look.skills, query) : [];
  const choose = (name: string, on: boolean) => setChosen((was) => (on ? new Set([...was, name]) : new Set([...was].filter((other) => other !== name))));
  return (
    <Tray tray={tray} title={step === "read" && reading ? reading.name : step === "choose" ? "Choose what to add" : "Add a skill"} step={step} direction={direction} width={520} {...(step === "where" ? {} : { onBack: back })}>
      {step === "where" ? <WhereForm examples={EXAMPLES} busy={busy} problem={problem} text={text} onText={setText} onLook={find} /> : null}
      {step === "choose" && look ? (
        <>
          <div className="tray-pad offers-head">
            <p className="form-note">
              {look.source ? <From source={look.source} /> : <code>{"folder" in look.from ? look.from.folder : ""}</code>}
              {look.missing.length ? <>. There is no {listed(look.missing)} there</> : null}
              {look.more ? <>. There are {look.more} more: give the folder they are in to see them</> : null}
              {look.plugins ? <>. It has {plural(look.plugins, "plugin")} too, which are added under Plugins</> : null}.
            </p>
          </div>
          {look.skills.length > 8 ? (
            <label className="tray-search">
              <Icon name="search" />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Find one of ${look.skills.length}`} aria-label="Find a skill" spellCheck={false} />
            </label>
          ) : null}
          <ul className="offers">
            {shown.map((skill) => (
              <OfferRow key={skill.name} skill={skill} chosen={chosen.has(skill.name)} onChoose={(on) => choose(skill.name, on)} onRead={() => read(skill.name)} />
            ))}
          </ul>
          <div className="tray-pad form">
            <p className="form-note">{project ? `Added to ${project}, in its .mitt folder.` : "Added to your own, for every project."} A skill is text the agent follows, and it may run the scripts that come with it.</p>
            <Problem>{problem}</Problem>
            <div className="tray-actions">
              <span className="spacer" />
              <button type="button" className="button primary" disabled={busy || chosen.size === 0} onClick={() => void add()}>
                {busy ? "Adding…" : chosen.size > 1 ? `Add ${chosen.size} skills` : "Add it"}
              </button>
            </div>
          </div>
        </>
      ) : null}
      {step === "read" && reading ? (
        <div className="tray-pad form">
          {reading.text === undefined && !problem ? <p className="form-note">Reading it…</p> : null}
          {reading.text === undefined ? null : <textarea className="mono written" value={reading.text} readOnly spellCheck={false} aria-label={`The text of ${reading.name}`} />}
          {reading.files && reading.files.length > 1 ? <p className="form-note">Its files: {someOf(reading.files, 12)}.</p> : null}
          <Problem>{problem}</Problem>
        </div>
      ) : null}
    </Tray>
  );
}
