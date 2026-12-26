import type { WebServer } from "./server.js";

/** How a page's server is started, on this port or the next free one. */
export type Launch = (port: number, dev: boolean) => Promise<PageServer>;
export type PageServer = WebServer & { readonly dev: boolean };

/** One page the daemon serves: started when someone asks for it, one server however many do. */
export class Page {
  private server: PageServer | undefined;
  private starting: Promise<PageServer> | undefined;

  constructor(private readonly launch: Launch) {}

  /** Its server, while it runs. */
  get running(): PageServer | undefined {
    return this.server;
  }

  async open(port: number, dev: boolean): Promise<PageServer> {
    if (this.server) return this.server;
    this.starting ??= this.start(port, dev).finally(() => {
      this.starting = undefined;
    });
    return this.starting;
  }

  private async start(port: number, dev: boolean): Promise<PageServer> {
    const server = await this.launch(port, dev);
    this.server = server;
    void server.exited.then(() => {
      this.server = undefined;
    });
    return server;
  }

  async close(): Promise<void> {
    const server = this.server ?? (await this.starting?.catch(() => undefined));
    server?.stop();
    await server?.exited;
  }
}
