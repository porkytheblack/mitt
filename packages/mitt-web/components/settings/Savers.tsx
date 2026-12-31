"use client";

import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "@/lib/motion";
import { useGlove, usePreference } from "@/lib/preferences";
import { Field } from "@/lib/savers/field";
import { Reel, SAVERS, type Saver, type SaverChoice, type SaverId } from "@/lib/savers/savers";
import { NO_WORK } from "@/lib/savers/scene";
import type { SaverAfter } from "@/lib/savers/use-saver";
import { MANNERS } from "@/lib/sound/sound";
import { Icon } from "../ui/Icon";
import { Choice, Group } from "./parts";

const AFTER: ReadonlyArray<readonly [SaverAfter, string]> = [
  ["1", "After a minute"],
  ["3", "After 3 minutes"],
  ["10", "After 10 minutes"],
  ["off", "Only when I ask"],
];
const MUSIC: ReadonlyArray<readonly [value: string, name: string]> = [
  ["asked", "When I start it"],
  ["always", "Always"],
  ["never", "Never"],
];

/** The scene as on a small screen, and some work done, or there would be little to see. */
const SMALL = { width: 384, height: 216 } as const;
const DONE = { ...NO_WORK, steps: 26, edits: 11 } as const;
const BEGUN = 30;
const FRAME_MS = 50;

/** A scene in miniature. It moves while the pointer is near. */
function Glimpse({ saver, moves }: { saver: Saver; moves: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const glove = useGlove();
  const still = useReducedMotion();
  const kept = useRef<{ readonly step: (dt: number) => void; readonly show: () => void }>(undefined);
  useEffect(() => {
    // One after the other, so that the page opens at once.
    const timer = setTimeout(() => {
      const context = canvas.current?.getContext("2d");
      if (!context) return;
      const reel = new Reel(SMALL, glove, saver.id, 7);
      const field = new Field(SMALL.width, SMALL.height);
      const image = new ImageData(new Uint8ClampedArray(field.cells.buffer as ArrayBuffer), SMALL.width, SMALL.height);
      const pace = MANNERS[saver.id].tempo / 60;
      let beat = 0;
      const step = (dt: number) => reel.go({ t: 0, dt, work: DONE, beat: (beat += dt * pace), pace, say: () => undefined });
      const show = () => {
        reel.paint(field, false);
        context.putImageData(image, 0, 0);
      };
      for (let t = 0; t < BEGUN; t += 0.15) step(0.15);
      show();
      kept.current = { step, show };
    }, 80 * (1 + SAVERS.indexOf(saver)));
    return () => clearTimeout(timer);
  }, [saver, glove]);
  useEffect(() => {
    if (!moves || still) return;
    const timer = setInterval(() => {
      kept.current?.step(FRAME_MS / 1_000);
      kept.current?.show();
    }, FRAME_MS);
    return () => clearInterval(timer);
  }, [moves, still]);
  return <canvas ref={canvas} className="saver-glimpse" width={SMALL.width} height={SMALL.height} aria-hidden />;
}

function Scene({ saver, chosen, onChoose, onShow }: { saver: Saver; chosen: boolean; onChoose: () => void; onShow: () => void }) {
  const [near, setNear] = useState(false);
  return (
    <div className="saver-choice" onPointerEnter={() => setNear(true)} onPointerLeave={() => setNear(false)} onFocus={() => setNear(true)} onBlur={() => setNear(false)}>
      <button type="button" role="radio" aria-checked={chosen} className="look" onClick={onChoose}>
        <Glimpse saver={saver} moves={near} />
        <span className="look-text">
          <span className="set-label">{saver.name}</span>
          <span className="set-note">{saver.about}</span>
        </span>
        <span className="look-mark" aria-hidden>
          <Icon name="check" />
        </span>
      </button>
      <button type="button" className="icon-button saver-now" onClick={onShow} title="Show it now" aria-label={`Show ${saver.name} now`}>
        <Icon name="expand" />
      </button>
    </div>
  );
}

/** What is on the screen while the agent works and nobody touches the page. */
export function SaverSettings({ onSaver }: { onSaver: (scene?: SaverId) => void }) {
  const [after, setAfter] = usePreference<SaverAfter>("saver");
  const [scene, setScene] = usePreference<SaverChoice>("scene");
  const [music, setMusic] = usePreference<string>("music");
  return (
    <Group
      title="Agent savers"
      about="For work that takes hours: the glove goes off into a scene that fills the screen, and what is done changes it. A question comes to the middle, and it ends when the work does."
      action={
        <button type="button" className="button small" onClick={() => onSaver()}>
          Show one now
        </button>
      }
    >
      <Choice label="Comes on by itself" about="While Mitt works and you leave the page alone. You can start one any time with /saver." value={after} choices={AFTER} onPick={(value) => setAfter(value as SaverAfter)} />
      <Choice label="Music and sounds" about="Slow music that is never twice the same, and what the glove does is part of it. Where one is at work, as behind the bar, the place itself is heard instead. M turns it on and off." value={music} choices={MUSIC} onPick={setMusic} />
      <Choice label="Scene" value={scene} choices={[["any", "All of them, on and on"], ...SAVERS.map(({ id, name }) => [id, name] as const)]} onPick={(value) => setScene(value as SaverChoice)} />
      <div className="looks saver-choices" role="radiogroup" aria-label="Scene">
        {SAVERS.map((saver) => (
          <Scene key={saver.id} saver={saver} chosen={scene === saver.id} onChoose={() => setScene(scene === saver.id ? "any" : saver.id)} onShow={() => onSaver(saver.id)} />
        ))}
      </div>
    </Group>
  );
}
