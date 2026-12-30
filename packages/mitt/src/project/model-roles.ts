import { z } from "zod";

/*
 * Models besides the main one: tiers, which the person's own agent chooses
 * from when it hands work out, and abilities, which stand in for what the
 * main model can't do itself. Both are the person's to set, and any provider
 * may serve one.
 */

/** `provider/model`. */
export const ModelName = z.string().trim().regex(/^[^/\s]+\/\S+$/, "A model looks like provider/model.");

// ── Tiers ──────────────────────────────────────────────────────────────────

/** The tiers there usually are, the cheapest first, and what each is for unless the person says otherwise. */
export const USUAL_TIERS = {
  light: "small, plain work: looking something up, sorting, renaming, a short text",
  standard: "everyday work: a feature, a fix, a document",
  strong: "what is hard or matters much: design, a stubborn bug, long work with many parts",
} as const;
export type UsualTier = keyof typeof USUAL_TIERS;

export const TierName = z.string().regex(/^[a-z][a-z0-9-]{0,23}$/, "A tier's name is one short word in small letters, such as light.");

const MOST_ABOUT = 200;
const MOST_TIERS = 8;

/** The levels as the config has them. Listed here as config.ts builds on this file. */
const Thinks = z.enum(["auto", "off", "low", "medium", "high"]);

const Tier = z.strictObject({
  model: ModelName,
  /** How much it thinks. Default: the config's `thinking`. */
  thinking: Thinks.optional(),
  /** What work it is for, in the person's words. */
  about: z.string().trim().min(1).max(MOST_ABOUT).optional(),
});

export const Tiers = z.record(TierName, Tier).refine((tiers) => Object.keys(tiers).length <= MOST_TIERS, `There can be ${MOST_TIERS} tiers.`);
export type Tiers = z.infer<typeof Tiers>;

/** The usual ones in their order, then the person's own in theirs. */
export const tierNames = (tiers: Tiers = {}): string[] => [
  ...Object.keys(USUAL_TIERS).filter((name) => tiers[name]),
  ...Object.keys(tiers).filter((name) => !(name in USUAL_TIERS)),
];

export const aboutTier = (name: string, tiers: Tiers = {}): string => tiers[name]?.about ?? (USUAL_TIERS as Readonly<Record<string, string>>)[name] ?? "";

// ── Abilities ──────────────────────────────────────────────────────────────

/** What a model besides the main one can be there for, and the providers Mitt can ask for it. */
export const ABILITIES = {
  vision: { name: "Seeing", what: "looks at pictures and screenshots, for a main model that can't", providers: undefined },
  images: { name: "Pictures", what: "makes pictures", providers: ["openrouter", "openai", "gemini", "fal"] },
  video: { name: "Video", what: "makes short videos", providers: ["openrouter", "fal"] },
  speech: { name: "Speaking", what: "reads a text aloud", providers: ["openrouter", "openai", "elevenlabs"] },
  transcription: { name: "Listening", what: "writes down what is said in a recording", providers: ["openrouter", "openai", "gemini", "elevenlabs"] },
} as const satisfies Readonly<Record<string, { readonly name: string; readonly what: string; /** Undefined: every provider with models that chat. */ readonly providers: ReadonlyArray<string> | undefined }>>;
export type AbilityId = keyof typeof ABILITIES;
export const ABILITY_IDS = Object.keys(ABILITIES) as [AbilityId, ...AbilityId[]];

/** The abilities that make something, which costs by the piece. */
export const MAKING = ["images", "video", "speech"] as const;
export const isMaking = (id: AbilityId): boolean => (MAKING as ReadonlyArray<AbilityId>).includes(id);

/** Whether each is asked about first when the person hasn't said. A video costs as much as a day's work of a small model. */
export const ASKS: Readonly<Record<(typeof MAKING)[number], boolean>> = { images: false, video: true, speech: false };

/** Which provider a model is of, and whether that one can be asked for the ability. */
export const serves = (id: AbilityId, provider: string): boolean => {
  const { providers } = ABILITIES[id];
  return providers === undefined ? !(provider in MEDIA_PROVIDERS) : (providers as ReadonlyArray<string>).includes(provider);
};

const served = (id: AbilityId) =>
  ModelName.refine((model) => serves(id, model.slice(0, model.indexOf("/"))), { error: ({ input }) => `${ABILITIES[id].name} can't be done by ${JSON.stringify(input)}: Mitt asks ${ABILITIES[id].providers?.join(", ") ?? "a provider with models that chat"} for it.` });

const maker = (id: AbilityId) => z.strictObject({
  model: served(id),
  /** Whether the person is asked before each. */
  ask: z.boolean().optional(),
});

const voice = z.string().trim().min(1).max(100);

export const Abilities = z.strictObject({
  vision: z.strictObject({ model: served("vision") }).optional(),
  images: maker("images").optional(),
  video: maker("video").optional(),
  /** `voice`: one of the model's, by its name or id. */
  speech: maker("speech").extend({ voice: voice.optional() }).optional(),
  transcription: z.strictObject({ model: served("transcription") }).optional(),
});
export type Abilities = z.infer<typeof Abilities>;

/** Providers of pictures, video and sound whose models don't chat: no main model is theirs. */
export const MEDIA_PROVIDERS = {
  fal: { name: "fal", baseURL: "https://queue.fal.run" },
  elevenlabs: { name: "ElevenLabs", baseURL: "https://api.elevenlabs.io" },
} as const;

// ── Changes ────────────────────────────────────────────────────────────────

/** By name; `null` drops a tier. What isn't said of one stays, and `null` takes a setting back. */
export const TierChanges = z.record(TierName, z.strictObject({
  model: ModelName.optional(),
  thinking: Thinks.nullable().optional(),
  about: z.string().trim().min(1).max(MOST_ABOUT).nullable().optional(),
}).nullable());
export type TierChanges = z.infer<typeof TierChanges>;

/** By id; `null` drops an ability. */
export const AbilityChanges = z.partialRecord(z.enum(ABILITY_IDS), z.strictObject({
  model: ModelName.optional(),
  ask: z.boolean().nullable().optional(),
  voice: voice.nullable().optional(),
}).nullable());
export type AbilityChanges = z.infer<typeof AbilityChanges>;

const merged = (current: object | undefined, change: object): Record<string, unknown> => {
  const next: Record<string, unknown> = { ...current };
  for (const [key, value] of Object.entries(change)) {
    if (value === null) delete next[key];
    else if (value !== undefined) next[key] = value;
  }
  return next;
};

function changedEach<T extends object>(current: T | undefined, changes: Readonly<Record<string, object | null | undefined>>, called: (name: string) => string): Record<string, unknown> {
  const next: Record<string, unknown> = { ...current };
  for (const [name, change] of Object.entries(changes)) {
    if (change === undefined) continue;
    if (change === null) {
      delete next[name];
      continue;
    }
    const settings = merged(next[name] as object | undefined, change);
    if (settings.model === undefined) throw new Error(`Say which model is ${called(name)}.`);
    next[name] = settings;
  }
  return next;
}

/** The tiers with a client's changes made; undefined when none are left. */
export function changedTiers(tiers: Tiers | undefined, changes: TierChanges): Tiers | undefined {
  return checked(Tiers, changedEach(tiers, changes, (name) => `the tier ${name}`));
}

/** The same for abilities. A voice is a model's own, so it goes with the model. */
export function changedAbilities(abilities: Abilities | undefined, changes: AbilityChanges): Abilities | undefined {
  const { speech } = changes;
  const other = speech?.model !== undefined && speech.model !== abilities?.speech?.model && speech.voice === undefined;
  return checked(Abilities, changedEach(abilities, other ? { ...changes, speech: { ...speech, voice: null } } : changes, (id) => `for ${id}`));
}

function checked<T extends object>(schema: z.ZodType<T>, value: unknown): T | undefined {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error(parsed.error.issues.map(({ message }) => message).join("\n"));
  return Object.keys(parsed.data).length ? parsed.data : undefined;
}
