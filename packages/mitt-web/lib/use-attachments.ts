import { useCallback, useState } from "react";
import { AttachmentError, readAttachment, type Attachment } from "./attachments";
import { useHeldFiles } from "./update";

export interface Attachments {
  readonly list: ReadonlyArray<Attachment>;
  /** How many files are still being read. */
  readonly reading: number;
  readonly problems: ReadonlyArray<{ readonly id: string; readonly text: string }>;
  readonly attach: (files: ReadonlyArray<File>) => void;
  /** Puts back files that were read before, ahead of what was added since. */
  readonly putBack: (list: ReadonlyArray<Attachment>) => void;
  readonly remove: (id: string) => void;
  readonly dismiss: (id: string) => void;
  readonly clear: () => void;
}

const problemWith = (file: File, error: unknown): string =>
  error instanceof AttachmentError ? error.message : `${file.name} couldn't be read: ${error instanceof Error ? error.message : String(error)}`;

/** The files in what is pasted: a screenshot or copied picture is one, copied text stays text. */
export const pastedFiles = ({ files, types }: DataTransfer): File[] => (types.includes("text/plain") ? [] : [...files]);

/** The files waiting to be sent with the next message, read as they are added. `whole`: the daemon can take any file as it is. */
export function useAttachments(whole: boolean): Attachments {
  const [list, setList] = useState<ReadonlyArray<Attachment>>([]);
  const [reading, setReading] = useState(0);
  const [problems, setProblems] = useState<Attachments["problems"]>([]);
  useHeldFiles(list.length > 0 || reading > 0);

  const attach = useCallback(async (files: ReadonlyArray<File>) => {
    setReading((count) => count + files.length);
    // Read side by side, shown in the order they were given.
    const reads = files.map((file) => ({ file, read: Promise.allSettled([readAttachment(file, whole)]) }));
    for (const { file, read } of reads) {
      const [result] = await read;
      if (result.status === "fulfilled") setList((current) => [...current, result.value]);
      else setProblems((current) => [...current, { id: crypto.randomUUID(), text: problemWith(file, result.reason) }]);
      setReading((count) => count - 1);
    }
  }, [whole]);
  const putBack = useCallback((back: ReadonlyArray<Attachment>) => setList((current) => [...back, ...current]), []);
  const remove = useCallback((id: string) => setList((current) => current.filter((item) => item.id !== id)), []);
  const dismiss = useCallback((id: string) => setProblems((current) => current.filter((item) => item.id !== id)), []);
  const clear = useCallback(() => {
    setList([]);
    setProblems([]);
  }, []);
  return { list, reading, problems, attach, putBack, remove, dismiss, clear };
}
