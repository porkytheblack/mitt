import { NotFoundError, settingsOf, type AppCall, type AppMethod, type ProjectInstance, type Settings } from "mitt-daemon";
import { z } from "zod";
import { priceUsage } from "../../models/cost.js";
import { demoContext } from "../../models/demo.js";
import { DEFAULT_COMPACT_AT } from "../../models/index.js";
import { sessionChoiceOf, sessionModel } from "../../models/session.js";
import { loadConfig } from "../../project/config.js";
import { loadProject } from "../../project/load.js";
import { summarise } from "../../project/plugins.js";
import { trustedKeys } from "../../project/trust.js";
import { KIT_SETTING } from "../../protocol.js";
import { kitSummary } from "../../setup/kits.js";
import type { KitSummary } from "../../setup/types.js";
import { FileStore } from "../../state/file-store.js";
import { readKeptImage } from "../../state/images.js";
import { paramsOf } from "./params.js";

const Session = z.object({ projectId: z.string(), threadId: z.string() });
const SessionImage = Session.extend({ image: z.string() });

export const sessionMethods: Readonly<Record<string, AppMethod>> = {
  /** What a session runs on and what it has spent: `{ projectId, threadId }`. */
  "session.info": (params, call) => sessionInfo(paramsOf(Session, params), call),
  /**
   * An image the session's agent looked at, as it saw it: `{ projectId,
   * threadId, image }`, with `image` the name view_image recorded. Answers
   * `{ mediaType, data }`, the bytes in base64.
   */
  "session.image": async (params, call) => {
    const { projectId, threadId, image } = paramsOf(SessionImage, params);
    const thread = await call.thread(projectId, threadId);
    const kept = await readKeptImage(thread.id, image);
    if (!kept) throw new NotFoundError(`This session has no image ${image}.`);
    return { mediaType: kept.mediaType, data: kept.bytes.toString("base64") };
  },
};

/**
 * The kit a session began with and what `/name` runs in it, when that isn't
 * the project's any more: what its summary says of either is about new ones.
 */
async function ownKit({ root, agent }: ProjectInstance, session: Settings): Promise<{ kit: KitSummary; commands: ReturnType<typeof summarise>["commands"] } | undefined> {
  const kept = session[KIT_SETTING];
  const summary = agent.context.summary as { readonly kit?: Partial<KitSummary> } | undefined;
  if (typeof kept !== "string" || kept === summary?.kit?.id) return undefined;
  const { kit, catalogue } = await loadProject(root, { trusted: trustedKeys(agent.context), settings: settingsOf(agent.context), session });
  return { kit: kitSummary(kit.kit), commands: summarise(catalogue).commands };
}

async function sessionInfo({ projectId, threadId }: z.infer<typeof Session>, call: AppCall): Promise<unknown> {
  const instance = await call.instance(projectId);
  const thread = await call.thread(projectId, threadId);
  const config = await loadConfig(instance.root, trustedKeys(instance.agent.context));
  const store = await FileStore.open(thread.id);
  const usage = await priceUsage(config, store.getUsage(), call.signal);
  const contextTokens = await store.getContextTokens();
  const common = { usage, ...(contextTokens !== undefined ? { contextTokens } : {}), ...(await ownKit(instance, thread.settings)) };
  const { demo } = demoContext();
  if (demo) return { ...common, model: `demo/${demo}`, thinking: "auto", levels: ["auto"], compactAt: DEFAULT_COMPACT_AT };
  try {
    const session = await sessionModel(config, sessionChoiceOf(thread.settings), call.signal);
    return {
      ...common,
      model: session.id,
      chosen: session.chosen,
      thinking: session.thinking,
      levels: session.levels,
      ...session.budget,
      info: session.info,
    };
  } catch (error) {
    return { ...common, modelProblem: error instanceof Error ? error.message : String(error) };
  }
}
