#!/usr/bin/env node
// Mitt's agent files are TypeScript, loaded by Foundry at run time through
// tsx; the CLI loads the same way.
import { register } from "tsx/esm/api";

register();
const { main } = await import("../src/cli/main.ts");
process.exitCode = await main(process.argv.slice(2));
