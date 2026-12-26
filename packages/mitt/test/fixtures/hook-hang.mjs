// A hook for the tests that never answers: it starts a child, which stays in
// the hook's process group, writes the child's pid to argv[2], and waits.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";

const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
writeFileSync(process.argv[2], String(child.pid));
setInterval(() => {}, 1000);
