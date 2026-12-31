import type { AppMethod } from "mitt-daemon";
import { z } from "zod";
import { signOut, useAccount } from "../../models/chatgpt/accounts.js";
import { ChatGptSignIns } from "../../models/chatgpt/sign-in.js";
import { configView } from "../../project/user-config.js";
import { paramsOf } from "./params.js";

/** Less than what stands between a client and the daemon waits for an answer. */
const LONGEST_WAIT_MS = 25_000;

const Account = z.strictObject({ account: z.string().min(1) });
const SignOut = Account.extend({ forget: z.boolean().optional() });
const Id = z.strictObject({ id: z.string().min(1) });
const Start = z.strictObject({
  account: z.string().min(1).optional(),
  /** As the browser writes it, so that nothing in it means something else in the page that leads there. */
  returnTo: z.url({ protocol: /^https?$/, error: "returnTo is the whole address of a page, starting with http:// or https://." }).transform((address) => new URL(address).href).optional(),
});
const State = Id.extend({ waitMs: z.number().min(0).default(0) });
const Finish = Id.extend({ url: z.string().min(1) });

const signIns = new ChatGptSignIns();

/** Signing in with ChatGPT. None of it ever answers with a token; who is signed in is in `config.get`. */
export const chatGptMethods: Readonly<Record<string, AppMethod>> = {
  /**
   * Begins a sign-in: `{ account?, returnTo? }`, where `account` is one that signs in again, and `returnTo` the
   * page to take the browser back to. Answers with the page to open, and the id `chatgpt.signInState` tells of.
   */
  "chatgpt.signIn": (params) => signIns.start(paramsOf(Start, params)),
  /** How a sign-in stands, at once or when that changes: `{ id, waitMs? }`. */
  "chatgpt.signInState": (params, { signal }) => {
    const { id, waitMs } = paramsOf(State, params);
    return signIns.state(id, Math.min(waitMs, LONGEST_WAIT_MS), signal);
  },
  /** Finishes a sign-in with the address the browser ended at, for one that can't reach this computer: `{ id, url }`. */
  "chatgpt.finishSignIn": (params) => {
    const { id, url } = paramsOf(Finish, params);
    return signIns.finish(id, url);
  },
  /** Gives a sign-in up: `{ id }`. */
  "chatgpt.cancelSignIn": async (params) => {
    await signIns.cancel(paramsOf(Id, params).id);
    return { cancelled: true };
  },
  /** Uses another account's plan: `{ account }`. Answers the config as it is then. */
  "chatgpt.use": async (params) => {
    await useAccount(paramsOf(Account, params).account);
    return configView();
  },
  /** Signs an account out, and forgets it if asked: `{ account, forget? }`. `ended` is false when OpenAI couldn't be told. */
  "chatgpt.signOut": async (params) => {
    const { account, forget = false } = paramsOf(SignOut, params);
    const { ended } = await signOut(account, { forget });
    return { ended, config: await configView() };
  },
};
