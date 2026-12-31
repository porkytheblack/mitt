/** Mitt's two agents on Codex (see fixtures/thinker.ts). Run with `pnpm test`. */
import { codexAgainst, newEnough } from "./fixtures/codex-api.js";
import { checkTurnsIn } from "./fixtures/thinker.js";

const { findCodex } = await import("../src/models/codex/here.js");

await checkTurnsIn({
  id: "codex",
  name: "Codex",
  found: newEnough(await findCodex({})),
  against: codexAgainst,
  prefix: "",
  models: { main: "gpt-5.5", light: "gpt-5.6-luna" },
});
