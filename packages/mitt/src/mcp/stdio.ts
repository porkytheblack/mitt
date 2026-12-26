import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

/** Serves whoever started this program, over its standard streams, until they are gone: their end of the streams closes then. */
export async function serveOnStdio(server: McpServer): Promise<void> {
  const gone = new Promise<void>((resolve) => {
    const done = () => resolve();
    server.server.onclose = done;
    process.stdin.once("end", done).once("close", done);
    process.stdout.once("error", done);
  });
  await server.connect(new StdioServerTransport());
  await gone;
  // Whatever is still being waited for is given up.
  await server.close();
}
