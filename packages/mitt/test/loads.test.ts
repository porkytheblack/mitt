import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { promisify } from "node:util";

/** What loading a module of Mitt's loads with it. */
async function loads(entry: string): Promise<string[]> {
  const script = `
    import { registerHooks } from "node:module";
    const seen = new Set();
    registerHooks({ resolve(name, context, next) { const found = next(name, context); seen.add(found.url); return found; } });
    await import(${JSON.stringify(new URL(`../${entry}`, import.meta.url).href)});
    process.stdout.write(JSON.stringify([...seen]));
  `;
  const { stdout } = await promisify(execFile)(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], { cwd: fileURLToPath(new URL("..", import.meta.url)), maxBuffer: 10_000_000 });
  return JSON.parse(stdout) as string[];
}

/** The daemon itself and what an agent runs on: most of a second to load, and memory for as long as a program is there. */
const HEAVY = [
  /\/mitt-daemon\/src\/(index|daemon|http)\.ts/,
  /\/glove-foundry\/(?!dist\/(client|chunk-))/,
  // glove-core is in packages/glove, or comes from npm under its name.
  /\/(packages\/glove|glove-core)\//,
  /\/glove-mcp\//,
  /\/effect\//,
  /\/mitt\/(agents\/|src\/(models\/index|setup\/kits|project\/shell)\.ts)/,
];

for (const [what, entry] of [["a program that uses the client", "src/client/index.ts"], ["mitt mcp", "src/cli/mcp.ts"], ["mitt run", "src/cli/run.ts"]] as const) {
  test(`${what} loads neither the daemon nor what an agent runs on`, async () => {
    const loaded = await loads(entry);
    assert.ok(loaded.some((url) => url.endsWith("/mitt-daemon/src/client/index.ts")), "it is a client of the daemon's");
    assert.deepEqual(loaded.filter((url) => HEAVY.some((part) => part.test(url))), []);
  });
}

test("which the daemon's own command does", async () => {
  const loaded = await loads("src/cli/daemon.ts");
  for (const part of HEAVY) assert.ok(loaded.some((url) => part.test(url)), `${part}`);
});
