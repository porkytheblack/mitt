import { isHostPattern } from "mitt-daemon/hosts";
import type { MachineLimits } from "mitt-daemon/plugins/machines";
import { z } from "zod";

/*
 * Sandboxes: machines of their own that sessions work in, which the Docker on
 * this computer makes. How many are awake, how long they stay, what each may
 * use and what they reach is the person's to set, since it is their computer
 * and their network that they are on.
 */

/** Every host that is public. */
const WEB = "*";

const Reached = z.string().trim().refine((entry) => entry === WEB || isHostPattern(entry), {
  error: (issue) => `${JSON.stringify(issue.input)} is not a host: write "registry.npmjs.org", "*.debian.org", or "*" for the whole web, without scheme, port or path`,
});

const fields = {
  /** How many may be awake at once. When all of them work, the next session waits its turn. Default 2. */
  atOnce: z.number().int().min(1).max(64),
  /** Minutes without work after which one goes to sleep, and takes no memory or processor any more. Default 10. */
  idleMinutes: z.number().int().min(1).max(24 * 60),
  /** Days after which one that nobody used is removed. The session stays, with what it did to the code. Default 7. */
  keepDays: z.number().int().min(1).max(365),
  /** What they are made from, in place of the image Mitt builds. It needs Node 22, git and a shell. */
  image: z.string().trim().min(1),
  /** Processors each may use. Default: half of those Docker has. */
  cpus: z.number().min(0.5).max(1_024),
  /** Memory each may use, in GB. Default: 4, or half of what Docker has when that is less. */
  memoryGb: z.number().min(0.5).max(4_096),
  /**
   * The hosts that programs in them reach, for all of them at once: by name,
   * `"*.debian.org"` for every host under one, `"*"` for the whole web, which
   * is the default. Only a host listed by name may be on this computer or its
   * networks.
   */
  network: z.array(Reached).max(500),
};

/** The person's settings, by where the machines come from. */
export const Sandboxes = z.object({ docker: z.object(fields).partial().strict().optional() }).strict();
export type Sandboxes = z.infer<typeof Sandboxes>;

/** A change to them; `null` puts a setting back to its default. */
export const SandboxChanges = z.object({
  docker: z
    .object({
      atOnce: fields.atOnce.nullable(),
      idleMinutes: fields.idleMinutes.nullable(),
      keepDays: fields.keepDays.nullable(),
      image: fields.image.nullable(),
      cpus: fields.cpus.nullable(),
      memoryGb: fields.memoryGb.nullable(),
      network: fields.network.nullable(),
    })
    .partial()
    .strict()
    .optional(),
}).strict();

const DEFAULTS = { atOnce: 2, idleMinutes: 10, keepDays: 7, network: [WEB] };

/** The settings as they hold. What Docker's defaults for `cpus` and `memoryGb` come to depends on what it has. */
export interface SandboxesView {
  readonly docker: typeof DEFAULTS & Pick<NonNullable<Sandboxes["docker"]>, "image" | "cpus" | "memoryGb">;
}

export const sandboxesView = ({ docker }: Sandboxes = {}): SandboxesView => ({ docker: { ...DEFAULTS, ...docker } });

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** What holds for the machines of one provider, as the daemon's plugin takes it. */
export function machineLimits(sandboxes: Sandboxes = {}, provider: string): MachineLimits {
  const { atOnce, idleMinutes, keepDays } = { ...DEFAULTS, ...sandboxes[provider as keyof Sandboxes] };
  return { atOnce, idleMs: idleMinutes * MINUTE_MS, keepMs: keepDays * DAY_MS };
}
