import { Icon, type IconName } from "../ui/Icon";
import { Tray, type TrayState } from "../ui/Tray";

/** What "+" opens: the things that go into a message besides words. */
export function AddTray({
  tray,
  anyFile,
  onFiles,
  onType,
  onExpect,
}: {
  tray: TrayState;
  /** Files of any kind can be handed in. */
  anyFile: boolean;
  onFiles: () => void;
  onType: (character: "@" | "/") => void;
  onExpect: (() => void) | undefined;
}) {
  const choices: ReadonlyArray<{ readonly icon: IconName; readonly name: string; readonly about: string; readonly run: () => void }> = [
    { icon: "image", name: "Attach files", about: `${anyFile ? "Of any kind" : "Images, PDFs and text"}. Paste or drop works too.`, run: onFiles },
    { icon: "at", name: "Mention a file or folder", about: "Type @ and part of its name", run: () => onType("@") },
    { icon: "slash", name: "Use a command or skill", about: "Type / and its name", run: () => onType("/") },
    ...(onExpect ? [{ icon: "inbox", name: "Ask for something back", about: "Files or data Mitt has to hand over", run: onExpect } as const] : []),
  ];
  return (
    <Tray tray={tray} title="Add to your message" width={372}>
      {choices.map((choice) => (
        <button
          key={choice.name}
          type="button"
          className="choice"
          onClick={() => {
            tray.close();
            choice.run();
          }}
        >
          <Icon name={choice.icon} />
          <span className="choice-text">
            <span className="choice-name">{choice.name}</span>
            <span className="choice-about">{choice.about}</span>
          </span>
        </button>
      ))}
    </Tray>
  );
}
