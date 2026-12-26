"use client";

import { Tray, type TrayState } from "../ui/Tray";

const KEYS: ReadonlyArray<readonly [group: string, keys: ReadonlyArray<readonly [key: string, does: string]>]> = [
  [
    "While you write",
    [
      ["/", "Commands and skills"],
      ["@", "Files, folders and agents"],
      ["⇧ ⇥", "Plan, build or auto"],
      ["⇧ ⏎", "A new line"],
      ["↑", "Your last message, in an empty box"],
      ["⌥ ⏎", "Send after the current work"],
    ],
  ],
  [
    "Anywhere",
    [
      ["⌘ K", "Commands and sessions"],
      ["⌘ ⇧ O", "New session"],
      ["⌘ B", "Sessions"],
      ["⌘ .", "Session details"],
      ["⌘ \\", "Zen: only the thread"],
      ["⌘ ,", "Settings"],
      ["?", "These keys"],
      ["Esc", "Stop the work"],
    ],
  ],
  [
    "When Mitt asks",
    [
      ["Y", "Allow it"],
      ["N", "Deny it"],
      ["A", "Allow it from now on"],
    ],
  ],
];

/** The page's keys, for whoever asks. */
export function HelpTray({ tray }: { tray: TrayState }) {
  return (
    <Tray tray={tray} title="Keys" width={380}>
      {KEYS.map(([group, keys]) => (
        <section key={group} className="keys">
          <h3 className="palette-group">{group}</h3>
          <dl>
            {keys.map(([key, does]) => (
              <div key={key}>
                <dt>{does}</dt>
                <dd>
                  {key.split(" ").map((part) => (
                    <kbd key={part}>{part}</kbd>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </Tray>
  );
}
