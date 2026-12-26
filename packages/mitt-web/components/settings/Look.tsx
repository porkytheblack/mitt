"use client";

import { useRef, useState } from "react";
import type { Alerts } from "@/lib/alerts";
import type { Mood } from "@/lib/mitt/moods";
import type { Theme } from "@/lib/preferences";
import { Mitt } from "../mitt/Mitt";
import { Icon } from "../ui/Icon";
import { Switch } from "../ui/Switch";
import { Group, Line } from "./parts";

const THEMES: ReadonlyArray<{ readonly value: Theme; readonly label: string; readonly about: string }> = [
  { value: "light", label: "Light", about: "A clear day" },
  { value: "dark", label: "Dark", about: "The same bench at dusk" },
  { value: "system", label: "Auto", about: "As your computer does" },
];

/** The page in miniature, in one theme's colours. */
function Preview({ theme }: { theme: "light" | "dark" }) {
  return (
    <span className="mini" data-theme={theme} aria-hidden>
      <span className="mini-side">
        <i />
        <i />
        <i />
      </span>
      <span className="mini-main">
        <i className="mini-you" />
        <i />
        <i />
        <i className="mini-box" />
      </span>
    </span>
  );
}

const NO_ALERTS: Readonly<Record<NonNullable<Alerts["problem"]>, string>> = {
  none: "This browser has no notifications to show.",
  blocked: "Your browser doesn't let this page notify you. Allow it in the browser's settings for this site, then turn this on.",
};

/** How the page looks, and when it notifies the person: kept in this browser. */
export function LookSection({
  theme,
  onTheme,
  glove,
  onGlove,
  alerts,
}: {
  theme: Theme;
  onTheme: (theme: Theme) => void;
  glove: "on" | "off";
  onGlove: (glove: "on" | "off") => void;
  alerts: Alerts;
}) {
  // It says hello when it is let in, and goes to sleep when it isn't wanted.
  const [mood, setMood] = useState<Mood>(glove === "on" ? "idle" : "sleep");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const turn = (on: boolean) => {
    onGlove(on ? "on" : "off");
    clearTimeout(timer.current);
    setMood(on ? "hello" : "nap");
    timer.current = setTimeout(() => setMood(on ? "idle" : "sleep"), 2_400);
  };
  return (
    <>
      <Group title="Day or night">
        <div className="looks" role="radiogroup" aria-label="Appearance">
          {THEMES.map(({ value, label, about }) => (
            <button key={value} type="button" role="radio" aria-checked={value === theme} className="look" onClick={() => onTheme(value)}>
              {value === "system" ? (
                <span className="mini-pair">
                  <Preview theme="light" />
                  <Preview theme="dark" />
                </span>
              ) : (
                <Preview theme={value} />
              )}
              <span className="look-text">
                <span className="set-label">{label}</span>
                <span className="set-note">{about}</span>
              </span>
              <span className="look-mark" aria-hidden>
                <Icon name="check" />
              </span>
            </button>
          ))}
        </div>
      </Group>
      <Group title="The glove">
        <div className="set-glove">
          <button type="button" className="set-glove-seat" aria-label="Tickle it" onClick={() => glove === "on" && setMood((was) => (was === "giggle" ? "five" : "giggle"))}>
            <Mitt mood={mood} scale={3} />
          </button>
          <Line label="Mitt keeps you company" about="It walks along the message box, shows what the work is at, and plays if you press it. Drag it to put it somewhere else.">
            <Switch on={glove === "on"} label="Show the glove" onChange={turn} />
          </Line>
        </div>
      </Group>
      <Group title="When you're elsewhere">
        <Line label="Tell me when Mitt needs me" about={alerts.problem ? NO_ALERTS[alerts.problem] : "A notification when a session waits for your answer or is done, while you're in another window."}>
          <Switch on={alerts.on} label="Tell me when Mitt needs me" onChange={alerts.turn} disabled={alerts.problem === "none"} />
        </Line>
      </Group>
    </>
  );
}
