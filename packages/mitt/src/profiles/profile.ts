import { Versioned } from "mitt-daemon/migrations";
import { z } from "zod";
import { FIRST_PROFILE } from "../state/profile.js";

/** The colours a profile's side of the page may have, so the person sees where they are. `plain` is the page's own. */
export const PROFILE_COLORS = ["plain", "sky", "teal", "moss", "clay", "rose", "plum"] as const;
export type ProfileColor = (typeof PROFILE_COLORS)[number];

const Name = z.string().trim().min(1, "A profile needs a name.").max(40, "A profile's name is at most 40 characters.");
/** Which of the page's gloves it wears; the page knows them. */
const GloveName = z.string().regex(/^[a-z]{1,24}$/, "That is no glove.");

/** What is kept of a profile besides its config and its data. */
export const Profile = z.strictObject({
  name: Name,
  color: z.enum(PROFILE_COLORS),
  glove: GloveName.optional(),
  /** They are listed in the order they were made. */
  createdAt: z.iso.datetime(),
});
export type Profile = z.infer<typeof Profile>;

/** A profile's file, `profile.json` beside its config. */
export const ProfileDocument = Versioned.of<Profile>({
  name: "Mitt profile",
  first: { version: 1, note: "the first profiles", schema: Profile },
  describe: (error) => (error instanceof z.ZodError ? z.prettifyError(error) : String(error)),
});

/** How the first goes by until the person says otherwise. It has no file before that. */
export const FIRST: Profile = { name: "Personal", color: "plain", createdAt: new Date(0).toISOString() };

export const ProfileChange = z.strictObject({ id: z.string(), name: Name.optional(), color: z.enum(PROFILE_COLORS).optional(), glove: GloveName.optional() });
export type ProfileChange = z.infer<typeof ProfileChange>;

export const NewProfile = z.strictObject({
  name: Name,
  color: z.enum(PROFILE_COLORS).optional(),
  glove: GloveName.optional(),
  /** The profile whose models and keys it begins with. Without one it begins with none. */
  copy: z.string().optional(),
});
export type NewProfile = z.input<typeof NewProfile>;

/** An id for a name, which none of `taken` has. */
export function idFor(name: string, taken: ReadonlySet<string>): string {
  const plain = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-/, "").replace(/^(.{1,24})(?:-.*|)$|^(.{24}).*$/, "$1$2").replace(/-+$/, "") || "profile";
  const isFree = (id: string) => id !== FIRST_PROFILE && !taken.has(id);
  let id = plain;
  for (let count = 2; !isFree(id); count++) id = `${plain}-${count}`;
  return id;
}
