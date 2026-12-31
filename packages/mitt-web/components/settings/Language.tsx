"use client";

import { useMemo } from "react";
import { byName, languageName } from "@/lib/languages";
import type { ConfigChange, ConfigView, LanguageView } from "@/lib/types";
import { Behind, Group, Line, Problem, listed, useConfigChange } from "./parts";

/** The setting itself, wherever it stands. */
export function LanguageLine({ language, about, save }: { language: LanguageView; about?: string; save: (change: ConfigChange) => Promise<boolean> }) {
  const { set, here, known } = language;
  const names = useMemo(() => byName(known), [known]);
  return (
    <Line label="Language" about={about}>
      <select value={set ?? ""} aria-label="Language" onChange={(event) => void save({ language: event.target.value || null })}>
        <option value="">This computer&apos;s ({languageName(here)})</option>
        {names.map(([tag, label]) => (
          <option key={tag} value={tag}>
            {label}
          </option>
        ))}
      </select>
    </Line>
  );
}

/** What a call listens for. */
export const listensFor = ({ tag, others }: LanguageView): string =>
  others.length ? `A call listens for ${listed([tag, ...others].map(languageName))}: the one set here, and those of this computer.` : `A call listens for ${languageName(tag)}. Add others you speak to this computer's languages, and it listens for them too.`;

export function LanguageSection({ config, onConfig }: { config: ConfigView; onConfig: (config: ConfigView) => void }) {
  const { problem, save } = useConfigChange(onConfig);
  const { language } = config;
  if (!language) return <Behind error="it doesn't know of languages yet" />;
  return (
    <>
      <Group>
        <LanguageLine language={language} about="Your agent, calls and sessions use it. Write or speak another one, and they answer in that." save={save} />
        <Problem>{problem}</Problem>
      </Group>
      <p className="set-empty">{listensFor(language)} Code and comments stay in the project&apos;s language, and this page is in English.</p>
    </>
  );
}
