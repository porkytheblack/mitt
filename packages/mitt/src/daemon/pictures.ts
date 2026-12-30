import { InvalidRequestError, type DaemonPlugin } from "mitt-daemon";
import { keptImageFile } from "../state/images.js";

/**
 * The pictures on what the person's own agent opens for them, as files a page
 * shows: `pictures.kept?threadId=…&name=…`, with the conversation and the name
 * of their address (PICTURES_HOST in src/protocol.ts). They were got before
 * they were shown, and only what was kept is there to be had.
 */
export function picturesPlugin(): DaemonPlugin {
  return {
    name: "pictures",
    files: {
      async kept({ threadId = "", name = "" }) {
        const file = keptImageFile(threadId, name);
        if (!file) throw new InvalidRequestError("Give the threadId of a conversation and the name of a picture in it.");
        // Its name is its content.
        return { ...file, name, lasting: true };
      },
    },
  };
}
