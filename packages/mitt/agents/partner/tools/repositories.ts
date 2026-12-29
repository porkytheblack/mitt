import type { OpenedRepository, RepositoryChoice } from "mitt-daemon/plugins/repositories";
import { z } from "zod";
import { quoted } from "../../../src/mcp/say.js";
import type { PartnerContext } from "../run-context.js";
import { spoken, type AnyTool } from "./tool.js";

/** The most of them in one answer. */
const MOST = 30;

/** Finding a repository of the person's and making it a project. Sending anything back there isn't among them. */
export function repositoryTools({ daemon }: PartnerContext): AnyTool[] {
  return [
    spoken({
      name: "repositories",
      description: "The repositories your user works on at GitHub, last changed first, and which of them are on this computer.",
      takes: { search: z.string().trim().optional().describe("Part of its name") },
      async run({ search = "" }, signal) {
        const found = await daemon.call<RepositoryChoice[]>("repositories.list", { search }, signal);
        if (!found.length) return search ? `None of theirs has ${quoted(search)} in its name.` : "They have none there.";
        const lines = found.slice(0, MOST).map(({ id, description, root }) => `- ${quoted(id)}${description ? `: ${quoted(description)}` : ""}${root ? `, here in ${quoted(root, 500)}` : ""}`);
        return [...lines, ...(found.length > MOST ? [`- ${found.length - MOST} more: search for the one you mean`] : [])].join("\n");
      },
    }),
    spoken({
      name: "open_repository",
      description: "Makes one of your user's repositories a project to work in. One that isn't on this computer is copied here first, which may take a while.",
      takes: { repository: z.string().min(1).describe('Its name, as repositories gave it: "acme/shop"') },
      async run({ repository }, signal) {
        const { root, copied } = await daemon.call<OpenedRepository>("repositories.open", { id: repository }, signal);
        await daemon.open(root);
        return `It is ${copied ? "copied here, and " : ""}a project now: ${quoted(root, 500)}.`;
      },
    }),
  ];
}
