"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { curve, reducedMotion, useDismiss, usePresence } from "@/lib/motion";

const ROUND = 14;

/**
 * The look of the full picture while it lies exactly over its small frame.
 * A frame shows the picture's full width or its top, never squeezed, so the
 * rest is cut off here the way the frame cuts it.
 */
function asSmall(big: HTMLImageElement, frame: HTMLElement): Keyframe {
  const [to, from] = [big.getBoundingClientRect(), frame.getBoundingClientRect()];
  const ratio = to.width / to.height;
  const width = Math.max(from.width, from.height * ratio);
  const scale = width / to.width;
  const side = (width - from.width) / 2;
  const cut = { side: `${(side / width) * 100}%`, bottom: `${(1 - from.height / (width / ratio)) * 100}%` };
  const round = parseFloat(getComputedStyle(frame).borderTopLeftRadius) / scale;
  return {
    transform: `translate(${from.left - side - to.left}px, ${from.top - to.top}px) scale(${scale})`,
    clipPath: `inset(0% ${cut.side} ${cut.bottom} ${cut.side} round ${round}px)`,
  };
}

const asBig: Keyframe = { transform: "none", clipPath: `inset(0% 0% 0% 0% round ${ROUND}px)` };

interface PictureProps {
  readonly src: string;
  readonly alt: string;
  /** What to call the file when it is saved. */
  readonly name?: string;
}

/** The whole picture over the page. It comes out of `frame`, and goes back into it. */
function FullPicture({ src, alt, name, frame, open, onClose, onGone }: PictureProps & { frame: HTMLElement | null; open: boolean; onClose: () => void; onGone: () => void }) {
  const { ref, present, state } = usePresence<HTMLDivElement>(open);
  const big = useRef<HTMLImageElement>(null);
  useDismiss(ref, onClose, { enabled: open });

  useLayoutEffect(() => {
    if (open) ref.current?.focus({ preventScroll: true });
    if (!present || !big.current || !frame?.isConnected || reducedMotion()) return;
    const small = asSmall(big.current, frame);
    big.current.animate(open ? [small, asBig] : [asBig, small], {
      duration: open ? 480 : 300,
      easing: curve(open ? "spring" : "glide"),
      fill: "both",
    });
  }, [open, present, frame, ref]);

  useEffect(() => {
    if (!present) onGone();
  }, [present, onGone]);

  if (!present) return null;
  return createPortal(
    <div className="full-picture" ref={ref} role="dialog" aria-modal aria-label={alt} tabIndex={-1} data-state={state} onClick={onClose}>
      <img ref={big} src={src} alt={alt} />
      <p className="full-picture-foot">
        {name ? <span>{name}</span> : null}
        <a className="button" href={src} download={name ?? "picture"} onClick={(event) => event.stopPropagation()}>
          Save
        </a>
      </p>
    </div>,
    document.body,
  );
}

/** A picture that opens to its full size from where it is. */
export function Picture(props: PictureProps) {
  const { src, alt } = props;
  const frame = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  // It is in one place at a time: its frame is empty until it is back.
  const [away, setAway] = useState(false);
  return (
    <>
      <button
        ref={frame}
        type="button"
        className="picture"
        data-away={away ? "" : undefined}
        aria-label={`${alt}: open full size`}
        onClick={() => {
          setAway(true);
          setOpen(true);
        }}
      >
        <img src={src} alt="" />
      </button>
      {away ? (
        <FullPicture
          {...props}
          frame={frame.current}
          open={open}
          onClose={() => {
            setOpen(false);
            frame.current?.focus({ preventScroll: true });
          }}
          onGone={() => setAway(false)}
        />
      ) : null}
    </>
  );
}
