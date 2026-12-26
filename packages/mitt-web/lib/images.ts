"use client";

import { createContext, useContext, useEffect, useState, type RefObject } from "react";
import { api } from "./api";
import { useNear } from "./near";

/**
 * The images a session's agent looked at with view_image. The daemon keeps a
 * copy of each, as the agent saw it, named by its content; the transcript
 * holds only that name. A copy is fetched when its row comes near the screen,
 * once per page: the same name is the same picture.
 */

/** Which session's images the rows below ask for. */
export const SessionImages = createContext<{ projectId: string; sessionId: string } | null>(null);

const loaded = new Map<string, Promise<string>>();

function blobUrl(projectId: string, sessionId: string, image: string): Promise<string> {
  const key = `${projectId}/${sessionId}/${image}`;
  let url = loaded.get(key);
  if (!url) {
    url = api.sessionImage(projectId, sessionId, image).then(({ mediaType, data }) => {
      const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
      return URL.createObjectURL(new Blob([bytes], { type: mediaType }));
    });
    // A failure isn't kept: the row asks again next time it is drawn.
    url.catch(() => loaded.delete(key));
    loaded.set(key, url);
  }
  return url;
}

export type KeptImage = { state: "waiting" } | { state: "shown"; url: string } | { state: "gone" };

/** The kept image `image`, fetched once `near` has come within a screen of the viewport. */
export function useKeptImage(image: string | undefined, near: RefObject<Element | null>): KeptImage {
  const session = useContext(SessionImages);
  const seen = useNear(near);
  const [kept, setKept] = useState<KeptImage>({ state: "waiting" });

  useEffect(() => {
    if (!seen || !image || !session) return;
    let live = true;
    blobUrl(session.projectId, session.sessionId, image).then(
      (url) => live && setKept({ state: "shown", url }),
      () => live && setKept({ state: "gone" }),
    );
    return () => {
      live = false;
    };
  }, [seen, image, session]);

  return image && session ? kept : { state: "gone" };
}
