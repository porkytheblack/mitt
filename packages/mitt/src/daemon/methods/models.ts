import type { AppMethod } from "mitt-daemon";
import { z } from "zod";
import { modelCatalogue } from "../../models/catalogue.js";
import { thinkingLevels } from "../../models/index.js";
import { choicesFor } from "../../models/media/lists.js";
import { readUserConfig } from "../../project/config.js";
import { ABILITY_IDS } from "../../project/model-roles.js";
import { paramsOf } from "./params.js";

const ForAbility = z.strictObject({ ability: z.enum(ABILITY_IDS), provider: z.string().min(1) });
const List = z.object({ provider: z.string().optional(), refresh: z.boolean().optional() });

export const modelsMethods: Readonly<Record<string, AppMethod>> = {
  /** What can be chosen for an ability at one provider: `{ ability, provider }`. */
  "models.forAbility": async (params) => {
    const { ability, provider } = paramsOf(ForAbility, params);
    return choicesFor(await readUserConfig(), ability, provider);
  },
  /** The models of the providers the config can call: `{ provider?, refresh? }`. */
  "models.list": async (params, call) => {
    const { provider, refresh } = paramsOf(List, params);
    const lists = await modelCatalogue(await readUserConfig(), { ...(provider ? { provider } : {}), refresh: refresh === true, signal: call.signal });
    return lists.map((list) => ({ ...list, models: list.models.map((model) => ({ ...model, levels: thinkingLevels(model.provider, model) })) }));
  },
};
