import type { AppMethod } from "mitt-daemon";
import { z } from "zod";
import { modelCatalogue } from "../../models/catalogue.js";
import { thinkingLevels } from "../../models/index.js";
import { readUserConfig } from "../../project/config.js";
import { paramsOf } from "./params.js";

const List = z.object({ provider: z.string().optional(), refresh: z.boolean().optional() });

export const modelsMethods: Readonly<Record<string, AppMethod>> = {
  /** The models of the providers the config can call: `{ provider?, refresh? }`. */
  "models.list": async (params, call) => {
    const { provider, refresh } = paramsOf(List, params);
    const lists = await modelCatalogue(await readUserConfig(), { ...(provider ? { provider } : {}), refresh: refresh === true, signal: call.signal });
    return lists.map((list) => ({ ...list, models: list.models.map((model) => ({ ...model, levels: thinkingLevels(model.provider, model) })) }));
  },
};
