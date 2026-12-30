#!/usr/bin/env node
// Mitt's web front. Next.js serves the pages; /api/mitt/* goes through
// to Mitt's daemon (gate.mjs), the one background process that runs every
// project. One page covers all of the daemon's projects and sessions. Each of
// the person's profiles has a daemon of its own, and its pages under /p/<id>/.
//
//   node server.mjs [--daemon-home <dir> [--profiles <dir> | --remote <name>]] [--port 4151] [--dev]
//
// Without --daemon-home it uses Mitt's default ($MITT_HOME/daemon, else
// ~/.local/share/mitt/daemon), so `pnpm dev` here reaches a running daemon.
// --profiles is the folder that the other profiles' homes are in, as
// profiles/<id>/daemon. --remote says that the home is another computer's, and what it is called.
//
// (--demo <script> is for Mitt's tests: messages ask for that scripted model.)
//
// The daemon starts this, one for all its projects; `mitt web` opens it.

import { homedir } from "node:os";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import next from "next";
import { daemonIn, FIRST_PROFILE, forDaemon, isForPage, joinOn, lineFor, lineRefusal, PAGE_HEADERS, pageFile, pageProfile, passOn, refusal, running, turnDown } from "./gate.mjs";

const HOST = "127.0.0.1";
const dir = dirname(fileURLToPath(import.meta.url));

const { values } = parseArgs({
  options: {
    dev: { type: "boolean" },
    port: { type: "string" },
    "daemon-home": { type: "string" },
    profiles: { type: "string" },
    remote: { type: "string" },
    demo: { type: "string" },
  },
});
// Without a home of its own, a page called after another computer would show this one's sessions.
if (values.remote && !values["daemon-home"]) {
  console.error("--remote needs --daemon-home, the folder that says how to reach that computer. `mitt web --remote <name>` gives both.");
  process.exit(2);
}
// The daemon passes its home. Run by hand (pnpm dev), this finds the one
// Mitt uses by default, as mitt's own src/state/profile.ts does.
const mittHome = process.env.MITT_HOME || join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "mitt");
const daemonHome = values["daemon-home"] ?? join(mittHome, "daemon");
// Of another computer, or another home, only that one is known.
const profiles = values.profiles ?? (values["daemon-home"] ? undefined : mittHome);
/** The home of a profile's daemon. Its id is a plain word (see forDaemon), so this leads nowhere else. */
const homeOf = (profile) => (profile === FIRST_PROFILE ? daemonHome : profiles && join(profiles, "profiles", profile, "daemon"));
const dev = values.dev ?? false;
const { demo, remote } = values;
/** Which build of the page this serves: a page of another one is from before an update. There is none while it is worked on. */
const build = dev ? undefined : await readFile(join(dir, ".next", "BUILD_ID"), "utf8").then((id) => id.trim(), () => undefined);
const info = { ...(demo ? { demo } : {}), ...(remote ? { remote } : {}), ...(profiles ? { profiles: true } : {}), ...(build ? { build } : {}) };
let port = Number(values.port ?? 4151);

function sendJson(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

/** For a person to read. daemon.json can outlive a daemon that crashed: then nothing answers at its address. */
const unreachable = (error) =>
  remote ? `${remote} doesn't answer${error ? `: ${error.message}` : ""}.` : "Mitt's daemon isn't running. Start it with `mitt daemon start`, then try again.";

async function toDaemon(req, res, profile, path, marked) {
  try {
    const home = homeOf(profile);
    const target = home && (await daemonIn(home));
    if (!target) return sendJson(res, 502, { error: unreachable() });
    await passOn(req, res, target, path, marked);
  } catch (error) {
    sendJson(res, 502, { error: unreachable(error) });
  }
}

/** The same for a connection that stays open both ways. */
async function toLine(req, socket, head, { profile, path }) {
  const refused = lineRefusal(req, port);
  if (refused) return turnDown(socket, 403, refused);
  try {
    const home = homeOf(profile);
    const target = home && (await daemonIn(home));
    if (!target) return turnDown(socket, 502, unreachable());
    await joinOn(req, socket, head, target, path);
  } catch (error) {
    if (!socket.destroyed) turnDown(socket, 502, unreachable(error));
  }
}

/** A web page a session handed over, at its own address. */
function toPage(req, res) {
  const path = req.method === "GET" || req.method === "HEAD" ? pageFile(req, port) : undefined;
  if (!path) return sendJson(res, 404, { error: "There is nothing here." });
  void toDaemon(req, res, pageProfile(req, port), path, running(port));
}

let handle;
let upgrade;
const server = createServer((req, res) => {
  if (isForPage(req, port)) return toPage(req, res);
  const url = req.url ?? "/";
  const asked = forDaemon(url);
  if (asked || url === "/api/web") {
    const refused = refusal(req, port);
    if (refused) return sendJson(res, 403, { error: refused });
    return asked ? void toDaemon(req, res, asked.profile, asked.path) : sendJson(res, 200, info);
  }
  if (!handle) {
    res.writeHead(503, { "content-type": "text/plain; charset=utf-8", "retry-after": "1" });
    return res.end("Starting…");
  }
  for (const [name, value] of Object.entries(PAGE_HEADERS)) res.setHeader(name, value);
  handle(req, res);
});
// A large file on its way to another computer's daemon takes as long as the line needs.
server.requestTimeout = 0;
server.on("upgrade", (req, socket, head) => {
  // Whoever is at the other end may go away at any time.
  socket.on("error", () => {});
  const asked = lineFor(req.url ?? "/");
  if (asked) return void toLine(req, socket, head, asked);
  if (upgrade) upgrade(req, socket, head);
  else socket.destroy();
});

/** Listens on the port asked for, or the next free one. */
async function listen() {
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, HOST, () => {
          server.off("error", reject);
          resolve();
        });
      });
      return;
    } catch (error) {
      if (error.code !== "EADDRINUSE") throw error;
      port += 1;
    }
  }
  throw new Error("No free port for the web UI.");
}

await listen();
// With its first page Next listens for `upgrade` by itself too, and ends every such connection at an address it has a page for,
// which is any. It gets a server for that which nobody reaches: what is Next's own is handed to it above.
const app = next({ dev, dir, hostname: HOST, port, quiet: true, httpServer: createServer(), ...(dev ? { turbopack: true } : {}) });
await app.prepare();
handle = app.getRequestHandler();
upgrade = app.getUpgradeHandler();
// Whoever started this reads this line; keep its shape.
process.stdout.write(`mitt-web ready http://${HOST}:${port}\n`);

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    server.close();
    void app.close?.();
    process.exit(0);
  });
}
