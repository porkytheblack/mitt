import { NotFoundError, type AppMethod } from "mitt-daemon";
import { DaemonClient } from "mitt-daemon/client";
import { z } from "zod";
import { identify, type Identity } from "../../client/link.js";
import { readUserConfig } from "../../project/config.js";
import { RemoteName } from "../../project/remotes.js";
import { paramsOf, readable } from "./params.js";

/** Whether another computer's Mitt answers; `problem` says for the person why it doesn't. */
export type RemoteCheck = ({ readonly ok: true } & Identity) | { readonly ok: false; readonly problem: string };

const Named = z.object({ name: RemoteName }).strict();

/** Mitt on other computers. */
export const remotesMethods: Readonly<Record<string, AppMethod>> = {
  /** Asks one of the remotes in the person's config whether it is there: `{ name }`. One that isn't is an answer, not an error. */
  "remotes.check": async (params): Promise<RemoteCheck> => {
    const { name } = paramsOf(Named, params);
    const { remotes = {} } = await readable(readUserConfig);
    const remote = Object.hasOwn(remotes, name) ? remotes[name] : undefined;
    if (!remote) throw new NotFoundError(`Your config has no remote called ${name}.`);
    if (remote.token === undefined) return { ok: false, problem: "Your config has no token for it." };
    try {
      return { ok: true, ...(await identify(new DaemonClient(remote.url, remote.token))) };
    } catch (error) {
      return { ok: false, problem: (error as Error).message };
    }
  },
};
