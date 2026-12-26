import { useEffect, useRef, useState } from "react";

const carriesFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;

/** Files dragged over the page from anywhere: where they are, and the ones let go. */
export function useDrop({ enabled, onOver, onDrop, onLeave }: { enabled: boolean; onOver: (x: number) => void; onDrop: (files: ReadonlyArray<File>) => void; onLeave: () => void }): boolean {
  const [over, setOver] = useState(false);
  const latest = useRef({ onOver, onDrop, onLeave });
  latest.current = { onOver, onDrop, onLeave };
  useEffect(() => {
    if (!enabled) return;
    const onDragOver = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      setOver(true);
      latest.current.onOver(event.clientX);
    };
    const leave = () => {
      setOver(false);
      latest.current.onLeave();
    };
    // Leaving the window, not one element for another in it.
    const onDragLeave = (event: DragEvent) => {
      if (carriesFiles(event) && event.relatedTarget === null) leave();
    };
    const onLetGo = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      setOver(false);
      latest.current.onDrop([...(event.dataTransfer?.files ?? [])]);
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onLetGo);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onLetGo);
    };
  }, [enabled]);
  return over;
}
