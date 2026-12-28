import { CopyButton } from "../chat/Code";

/** A command for the person to run themselves, ready to be copied. */
export function RunThis({ command }: { command: string }) {
  return (
    <div className="run-this">
      <code>{command}</code>
      <CopyButton text={command} />
    </div>
  );
}
