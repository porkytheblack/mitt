#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { count } from "../src/count.js";
import { formatTable } from "../src/format.js";

const USAGE = "usage: wc [--json] <file>...";

async function main(args) {
  const files = [];
  let json = false;
  for (const arg of args) {
    if (arg === "--help" || arg === "-h") {
      process.stdout.write(`${USAGE}\n`);
      return 0;
    }
    if (arg === "--json") {
      json = true;
      continue;
    }
    if (arg.startsWith("-")) {
      process.stderr.write(`wc: unknown option ${arg}\n${USAGE}\n`);
      return 2;
    }
    files.push(arg);
  }
  if (files.length === 0) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const rows = [];
  for (const path of files) {
    try {
      rows.push({ path, ...count(await readFile(path, "utf8")) });
    } catch (error) {
      process.stderr.write(`wc: ${path}: ${error.code === "ENOENT" ? "no such file" : error.message}\n`);
      return 1;
    }
  }
  process.stdout.write(json ? `${JSON.stringify(rows)}\n` : formatTable(rows));
  return 0;
}

process.exitCode = await main(process.argv.slice(2));
