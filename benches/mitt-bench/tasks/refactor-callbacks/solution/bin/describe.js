#!/usr/bin/env node
import { describeServer } from "../src/server.js";

try {
  const server = await describeServer(process.argv[2] ?? "server.json");
  process.stdout.write(`${server.url}${server.verbose ? " (verbose)" : ""}\n`);
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
