// Stands in for mitt-web's server.mjs: says it is ready on the port it was
// given, or fails like a taken port when that port is 1, and records its arguments.
import { writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const flag = (name) => args[args.indexOf(name) + 1];
if (process.env.FAKE_WEB_ARGS) writeFileSync(process.env.FAKE_WEB_ARGS, JSON.stringify(args));
if (flag("--port") === "1") {
  console.error("Error: listen EADDRINUSE: address already in use 127.0.0.1:1");
  process.exit(1);
}
console.log("compiling…");
console.log(`mitt-web ready http://127.0.0.1:${flag("--port")}`);
setInterval(() => {}, 1000);
