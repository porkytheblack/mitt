import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** Stands in for the MCP registry, on this computer: it has one server, `example.lamp/lamp`. */
export async function fakeRegistry(server: object) {
  const listed = { server: { name: "example.lamp/lamp", title: "Lamp", description: "Lights", version: "1.0.0", ...server } };
  const http = createServer((request, response) => {
    const { pathname } = new URL(request.url!, "http://registry");
    const one = pathname === "/v0.1/servers/example.lamp%2Flamp/versions/latest";
    response.writeHead(one || pathname === "/v0.1/servers" ? 200 : 404, { "content-type": "application/json" });
    response.end(JSON.stringify(one ? listed : { servers: [listed] }));
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(http.address() as AddressInfo).port}`,
    close: () => new Promise<void>((resolve) => {
      http.close(() => resolve());
      http.closeAllConnections();
    }),
  };
}
