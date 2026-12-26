// Stands in for a daemon process: holds a home's lock, says where it listens,
// and takes its time over stopping.
//   node fake-daemon.mjs <home> <how long it takes to stop, in ms, or "never">
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

const [home, takes] = process.argv.slice(2);
const at = (name) => join(home, name);
try {
  writeFileSync(at("daemon.lock"), String(process.pid), { flag: "wx" });
} catch {
  console.error(`already running (pid ${readFileSync(at("daemon.lock"), "utf8")})`);
  process.exit(1);
}

const server = createServer((request, response) => {
  response.end("{}");
  if (request.url !== "/daemon/stop") return;
  rmSync(at("daemon.json"));
  if (takes === "never") return;
  setTimeout(() => {
    rmSync(at("daemon.lock"));
    process.exit(0);
  }, Number(takes));
});
server.listen(0, "127.0.0.1", () => {
  writeFileSync(at("token"), "a token");
  writeFileSync(at("daemon.json"), JSON.stringify({ pid: process.pid, url: `http://127.0.0.1:${server.address().port}`, app: "Fake", startedAt: "" }));
});
