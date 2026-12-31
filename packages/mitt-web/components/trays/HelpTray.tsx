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
      ["↑", "In an empty box: your last message, taken back if Mitt hasn’t read it"],
      ["⌥ ⏎", "Send after the current work"],
    ],
  ],
  [
    "Anywhere",
    [
      ["⌘ K", "Commands and sessions"],
      ["⌘ ⇧ O", "New session"],
      ["⌘ ⇧ K", "Call your agent, or go to the call"],
      ["⌘ B", "Sessions"],
      ["⌘ .", "Session details"],
      ["⌘ \\", "Zen: only the thread"],
      ["⌘ ,", "Settings"],
      ["⌃ ⇧ 1", "Your first profile; 2 for the second"],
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
  [
    "While a scene is on",
    [
      ["←", "The scene before"],
      ["→", "The next scene"],
      ["M", "Music, or quiet"],
      ["Esc", "Back to work, which goes on"],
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
