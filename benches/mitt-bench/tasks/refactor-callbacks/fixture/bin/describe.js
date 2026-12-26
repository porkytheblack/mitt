#!/usr/bin/env node
import { describeServer } from "../src/server.js";

describeServer(process.argv[2] ?? "server.json", (error, server) => {
  if (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`${server.url}${server.verbose ? " (verbose)" : ""}\n`);
});
