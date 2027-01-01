import { AnotherVisit, BrowserSignIns, codeIn, type BeginVisit, type SignInNow } from "mitt-daemon/sign-in";
import { editUserConfig } from "../../project/config-file.js";
import { readUserConfig } from "../../project/config.js";
import { APP_NAME } from "../../protocol.js";
import { modelCatalogue } from "../catalogue.js";
import { chooseModel } from "../index.js";
import { CHATGPT } from "../providers.js";
import { beginning, noteUnfinished, signedIn, type Beginning, type ChatGptAccount } from "./accounts.js";
import { NOBODY_YET, exchangeCode, issuer, newSecrets, personIn, refusedCode, signInPage } from "./openai.js";

/** Who signed in. `first`: their plan is used for the first time, which they are to be told. */
export interface SignedIn {
  readonly account: ChatGptAccount;
  readonly first: boolean;
}
export type ChatGptSignInState = SignInNow<SignedIn>;

export interface ChatGptSignInRequest {
  /** The account that signs in again; none for one that is new here. */
  readonly account?: string | undefined;
  /** The page they come from. */
  readonly returnTo?: string | undefined;
}

/** How long somebody has to sign in. */
const OPEN_MS = 15 * 60_000;

/**
 * Has the person sign in with ChatGPT in their browser. OpenAI then lets
 * Mitt ask its models on the plan they have there, if they allow it.
 */
export class ChatGptSignIns {
  /** OpenAI takes this very host and path, and any port. This is the one in its documents. */
  private readonly browser = new BrowserSignIns<SignedIn>({ appName: APP_NAME, landing: { port: 1455, host: "127.0.0.1", path: "/auth/callback" }, openMs: OPEN_MS });

  /** Where the person signs in, and the id to ask how that goes. */
  async start({ account, returnTo }: ChatGptSignInRequest): Promise<{ readonly id: string; readonly url: string }> {
    return this.browser.begin({ name: "ChatGPT", returnTo }, visitOf(await beginning(account)));
  }

  state(id: string, waitMs: number, signal: AbortSignal): Promise<ChatGptSignInState> {
    return this.browser.state(id, waitMs, signal);
  }

  /** For a browser that is on another computer: takes the address it ended at. */
  finish(id: string, address: string): Promise<ChatGptSignInState> {
    return this.browser.finish(id, address);
  }

  cancel(id: string): Promise<void> {
    return this.browser.cancel(id);
  }

  stop(): Promise<void> {
    return this.browser.stop();
  }
}

/**
 * One visit to OpenAI's page. It now and then refuses the very code it gave.
 * Another sign-in then gets another code, so the person is sent there once
 * more, in the same tab: as the app that Mitt has just become there, or as a
 * new one if it was one from before that was refused.
 */
const visitOf =
  ({ host, clientId = NOBODY_YET, person, refused = false }: Beginning, last = false): BeginVisit<SignedIn> =>
  async ({ redirectUrl, secret }) => {
    const secrets = newSecrets();
    return {
      url: signInPage({ clientId, appName: APP_NAME, host, redirectUrl, state: secret, secrets, email: person?.email, askAgain: refused }),
      async take(answer) {
        const issued = await clientIn(answer, clientId);
        const code = codeIn(answer, issuer);
        let tokens;
        try {
          tokens = await exchangeCode(issued, code, secrets, redirectUrl);
        } catch (error) {
          if (!refusedCode(error)) throw error;
          const problem = `OpenAI took back the sign-in it had just given (${error.message}). Start again.`;
          const next = person || clientId === NOBODY_YET ? issued : undefined;
          if (last) {
            await noteUnfinished(undefined);
            throw new Error(problem);
          }
          return new AnotherVisit(visitOf({ host, ...(next ? { clientId: next } : {}), ...(person ? { person } : {}), refused }, true), problem);
        }
        const who = await personIn(tokens.id_token, issued, secrets);
        if (person && person.subject !== who.subject) throw new Error(`That is another ChatGPT account than ${person.email ?? "the one that was to sign in again"}. Sign in there as that one, or add this one as another account.`);
        const done = await signedIn(issued, who, tokens);
        if (done.account.usesPlan) await beginWithIt();
        return done;
      },
    };
  };

/** Somebody who has no model yet signed in to have one: Mitt's sessions use the first that OpenAI recommends them. */
async function beginWithIt(): Promise<void> {
  const config = await readUserConfig();
  try {
    chooseModel(config);
    return;
  } catch {
    // There is none to be asked.
  }
  const [offered] = await modelCatalogue(config, { provider: CHATGPT });
  const first = offered?.models[0];
  if (first) await editUserConfig((now) => void (now.model ??= first.id));
}

/**
 * What Mitt is to OpenAI from here on. A new one is written down at once: if
 * the rest fails, the next sign-in goes on with it. One that was refused has
 * no use for it.
 */
async function clientIn(answer: URLSearchParams, asked: string): Promise<string> {
  const issued = answer.get("client_id");
  if (answer.has("error")) {
    await noteUnfinished(undefined);
    return asked;
  }
  if (asked !== NOBODY_YET) {
    if (issued !== null && issued !== asked) throw new Error("OpenAI's answer is for another app than was asked for. Start again.");
    return asked;
  }
  if (!issued || issued === NOBODY_YET) throw new Error("OpenAI didn't finish letting Mitt in. Start again.");
  await noteUnfinished(issued);
  return issued;
}
