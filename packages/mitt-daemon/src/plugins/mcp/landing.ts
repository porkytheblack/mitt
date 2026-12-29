import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { InvalidRequestError } from "../../errors.js";

export const LANDING_PATH = "/callback";

/** What a service sent the browser back with, and what the page there is to say. */
export type Landed = (answer: URLSearchParams) => Promise<{ readonly title: string; readonly text: string; readonly ok: boolean }>;

const escaped = (text: string) => text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

const page = (title: string, text: string) => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${escaped(title)}</title>
<style>
  :root { color-scheme: light dark; font: 16px/1.5 system-ui, sans-serif; }
  body { display: grid; place-content: center; min-height: 100vh; margin: 0; padding: 0 24px; box-sizing: border-box; text-align: center; }
  h1 { margin: 0 0 4px; font-size: 22px; font-weight: 600; }
  p { margin: 0; max-width: 42ch; opacity: 0.7; }
</style>
<h1>${escaped(title)}</h1>
<p>${escaped(text)}</p>
`;

/**
 * The page on this computer a service sends the browser back to once somebody
 * has signed in there. It is open only while somebody does.
 */
export class Landing {
  private servers: Server[] = [];
  private port = 0;
  /** Opening and closing, one after another. */
  private last: Promise<unknown> = Promise.resolve();

  constructor(private readonly wanted: number, private readonly landed: Landed) {}

  /** The address to have the browser sent to. `exact`: the service knows it already, so it can be no other. */
  open(exact: boolean): Promise<string> {
    return this.inTurn(async () => {
      if (!this.servers.length) await this.listen(exact);
      if (exact && this.port !== this.wanted) throw taken(this.wanted);
      return this.address(this.port);
    });
  }

  /** The address it is at unless another program is there. */
  get usual(): string {
    return this.address(this.wanted);
  }

  close(): Promise<void> {
    return this.inTurn(() => this.shut());
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.last.then(work);
    this.last = next.catch(() => undefined);
    return next;
  }

  private async shut(): Promise<void> {
    const { servers } = this;
    this.servers = [];
    await Promise.all(servers.map((server) => new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeIdleConnections();
    })));
  }

  private address(port: number): string {
    return `http://localhost:${port}${LANDING_PATH}`;
  }

  private async listen(exact: boolean): Promise<void> {
    try {
      await this.at(this.wanted);
    } catch (error) {
      if (!inUse(error)) throw error;
      if (exact) throw taken(this.wanted);
      await this.at(0);
    }
  }

  /** On both addresses `localhost` may stand for, so that no other program can be there instead. */
  private async at(port: number): Promise<void> {
    const first = await this.serve("127.0.0.1", port);
    this.servers = [first];
    this.port = (first.address() as AddressInfo).port;
    try {
      this.servers.push(await this.serve("::1", this.port));
    } catch (error) {
      if (!inUse(error)) return; // This computer has no IPv6.
      await this.shut();
      throw error;
    }
  }

  private serve(host: string, port: number): Promise<Server> {
    const server = createServer((request, response) => {
      const { pathname, searchParams } = new URL(request.url ?? "/", "http://localhost");
      const answer = (status: number, title: string, text: string) => {
        response.writeHead(status, {
          "content-type": "text/html; charset=utf-8",
          "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
          "referrer-policy": "no-referrer",
          "cache-control": "no-store",
          connection: "close",
        });
        response.end(page(title, text));
      };
      if (request.method !== "GET" || pathname !== LANDING_PATH) return answer(404, "Nothing here", "This page is only for coming back from a sign-in.");
      this.landed(searchParams).then(
        ({ title, text, ok }) => answer(ok ? 200 : 400, title, text),
        () => answer(500, "That didn't work", "Go back and try again."),
      );
    });
    return new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen({ host, port, ipv6Only: host === "::1" }, () => {
        server.off("error", reject);
        server.unref();
        resolve(server);
      });
    });
  }
}

const inUse = (error: unknown): boolean => (error as NodeJS.ErrnoException | null)?.code === "EADDRINUSE";
const taken = (port: number) => new InvalidRequestError(`Another program on this computer uses port ${port}, where the service would send you back to. Stop that program and try again.`);
