import { connect } from "node:net";

/** An address of this computer in a text, as a person would follow it. */
const HERE = /\bhttps?:\/\/(localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1\])(?::(\d{1,5}))?(?![\w-]|\.\w)/gi;
const ANSWERS_WITHIN_MS = 1_000;

/** What to do about one where nothing answers. */
export const INSTEAD_OF_DEAD = "mitt_look says what a session has running and at which address. If the server is gone, have the session start it again and leave it running; if a page needs none, give them the page itself, in files; and if they are to start it themselves, say how without the address.";

/** The addresses of this computer that a text names and where nothing answers: a link that leads nowhere. */
export async function deadAddresses(text: string): Promise<string[]> {
  const named = new Map([...text.matchAll(HERE)].map(([address, host, port]) => [address, { host: host!, port: Number(port ?? (/^https/i.test(address) ? 443 : 80)) }]));
  const checked = await Promise.all([...named].map(async ([address, place]) => ((await answers(place)) ? [] : [address])));
  return checked.flat();
}

function answers({ host, port }: { readonly host: string; readonly port: number }): Promise<boolean> {
  if (port > 65_535) return Promise.resolve(false);
  return new Promise((resolve) => {
    const socket = connect({ host: host === "0.0.0.0" ? "127.0.0.1" : host.replace(/^\[|\]$/g, ""), port });
    const say = (yes: boolean) => () => {
      socket.destroy();
      resolve(yes);
    };
    socket.setTimeout(ANSWERS_WITHIN_MS, say(false)).once("connect", say(true)).once("error", say(false));
  });
}
