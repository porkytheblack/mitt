import { accounts, signOut, useAccount, type ChatGptAccount } from "../models/chatgpt/accounts.js";
import { ChatGptSignIns } from "../models/chatgpt/sign-in.js";
import { USAGE_PAGE } from "../models/chatgpt/openai.js";
import { readUserConfig } from "../project/config.js";
import { LineReader } from "./line-reader.js";
import { dim, green, print, red } from "./terminal.js";

export const CHATGPT_HELP_TEXT = `  mitt config sign-in chatgpt [account]
                               sign in with ChatGPT, and use its models on your plan there; an account you
                               signed in with before is used at once, or signs in again
  mitt config sign-out chatgpt [account]
                               sign out, here and at OpenAI`;

/** Asks how a sign-in stands this often, so that Ctrl-C is heard and an address that was typed is taken. */
const WAIT_MS = 60_000;

/** An account by what the person knows it by. */
async function accountCalled(name: string): Promise<ChatGptAccount> {
  const all = await accounts();
  const found = all.find((one) => one.name.toLowerCase() === name.toLowerCase());
  if (!found) throw new Error(all.length ? `No ChatGPT account ${name} here. There ${all.length === 1 ? "is" : "are"}: ${all.map((one) => one.name).join(", ")}.` : "Nobody has signed in with ChatGPT here.");
  return found;
}

/** What to sign in as: a new account, or the one that is there and can't be used as it is. */
async function wanted(name: string | undefined): Promise<ChatGptAccount | undefined> {
  if (name !== undefined) return accountCalled(name);
  const active = (await accounts()).find((one) => one.active);
  return active && !(active.signedIn && active.usesPlan) ? active : undefined;
}

/** `mitt config sign-in chatgpt`: gives the page to open, and waits until the person has signed in there. */
export async function signInCommand(name: string | undefined): Promise<number> {
  const account = await wanted(name);
  if (account?.signedIn && account.usesPlan) {
    await useAccount(account.id);
    print(`Mitt uses the ChatGPT plan of ${account.name}\n`);
    return 0;
  }
  const signIns = new ChatGptSignIns();
  const { id, url } = await signIns.start({ account: account?.id });
  print(`Open this page in your browser and continue with ChatGPT${account ? ` as ${account.name}` : ""}:\n\n${url}\n\n`);
  const lines = process.stdin.isTTY ? new LineReader() : undefined;
  const over = new AbortController();
  lines?.rl.once("SIGINT", () => over.abort());
  if (lines) void takeAddress(lines, (address) => signIns.finish(id, address), over.signal);
  else print(dim("Waiting for you to sign in there…\n"));
  try {
    let now = await signIns.state(id, WAIT_MS, over.signal);
    while (now.state === "waiting" && !over.signal.aborted) now = await signIns.state(id, WAIT_MS, over.signal);
    if (now.state === "waiting") throw new Error("Given up. You aren't signed in.");
    if (now.state === "failed") throw new Error(now.problem);
    if (!now.account.usesPlan) {
      print(`\n${red(`You are signed in as ${now.account.name}, and didn't let Mitt use your ChatGPT plan.`)} Run this again to allow it.\n`);
      return 1;
    }
    const { model } = await readUserConfig();
    print(`\n${green(now.first ? "You're using your ChatGPT plan" : "Signed in")} as ${now.account.name}\n`);
    print(`${dim(`  what you used: ${USAGE_PAGE}`)}\n`);
    if (!model?.startsWith("chatgpt/")) print(`  mitt models chatgpt lists its models; mitt config model chatgpt/<model> has new sessions use one\n`);
    return 0;
  } finally {
    over.abort();
    lines?.close();
    await signIns.stop();
  }
}

/** For a browser on another computer, which the page it ends at isn't on. */
async function takeAddress(lines: LineReader, finish: (address: string) => Promise<unknown>, over: AbortSignal): Promise<void> {
  print(dim("Mitt waits for you to sign in there. If your browser is on another computer, it ends at a page it can't open: paste that page's address here.\n"));
  while (!over.aborted) {
    const address = await lines.ask("> ");
    if (address === null || over.aborted) return;
    if (address.trim()) await finish(address).catch((error: unknown) => print(red(`${error instanceof Error ? error.message : String(error)}\n`)));
  }
}

/** `mitt config sign-out chatgpt`. */
export async function signOutCommand(name: string | undefined): Promise<number> {
  const all = await accounts();
  const account = name === undefined ? all.find((one) => one.active && one.signedIn) : await accountCalled(name);
  if (!account?.signedIn) throw new Error(name === undefined ? "Nobody is signed in with ChatGPT here." : `${account!.name} isn't signed in.`);
  const { ended } = await signOut(account.id);
  print(`${account.name} signed out\n`);
  if (!ended) print(`OpenAI couldn't be told, so the sign-in may still be good there. End it in ChatGPT's settings, where Mitt is among your apps.\n`);
  return 0;
}
