/*
 * What auto mode brings to the person, as they set it: a profile, and any of
 * its settings changed. The reviewer (glove-classifier's approval reviewer)
 * takes the result: how sure it must be, the most risk a call may carry and
 * still run alone, and the kinds of call the person always decides.
 */

/** Kinds of call a person may keep for themselves, by the names config uses. */
export const AUTO_KINDS = {
  delete: "deletes or overwrites files or data that git can't restore: untracked or ignored files, databases, anything outside version control",
  network: "sends data to, or downloads from, the internet: curl, wget, API calls, git fetch, pull or clone",
  install: "installs, removes or upgrades packages or tools: npm, pnpm or pip install, brew, apt, a new dependency",
  git: "changes git history or a remote: commit, push, rebase, reset, merge, a force, deleting a branch or tag",
  publish: "publishes, releases or deploys: npm publish, a release, a deploy, pushing an image",
  system: "changes anything outside this project: global config, system services, other folders, the shell's environment",
  browser: "acts on a website that isn't on this computer: clicking, typing, submitting a form or running a script there",
} as const satisfies Record<string, string>;

export type AutoKind = keyof typeof AUTO_KINDS;

export interface AutoProfile {
  /** One line on what it brings to the person. */
  readonly summary: string;
  /** How sure the reviewer must be before a call runs without the person. */
  readonly confidence: number;
  /** The most chance of being high risk a call may carry and still run alone; 1 for no limit. */
  readonly maxRisk: number;
  /** The kinds the person always decides. */
  readonly ask: ReadonlyArray<AutoKind>;
}

export const AUTO_PROFILES = {
  cautious: {
    summary: "Runs only what is clearly safe and asked for. Deletions, network, installs, git changes, publishing, anything outside the project and actions on other sites come to you.",
    confidence: 0.9,
    maxRisk: 0.3,
    ask: ["delete", "network", "install", "git", "publish", "system", "browser"],
  },
  balanced: {
    summary: "Runs what is low risk and part of what you asked; a second look reads the conversation for the rest. Publishing comes to you.",
    confidence: 0.8,
    maxRisk: 1,
    ask: ["publish"],
  },
  relaxed: {
    summary: "Runs anything it finds part of what you asked, with a lower bar. Only Mitt's floors and what it is unsure of come to you.",
    confidence: 0.65,
    maxRisk: 1,
    ask: [],
  },
} as const satisfies Record<string, AutoProfile>;

export type AutoProfileName = keyof typeof AUTO_PROFILES;

/** Auto mode's settings in the person's config. */
export interface AutoConfig {
  readonly profile?: AutoProfileName;
  readonly confidence?: number;
  readonly maxRisk?: number;
  /** Replaces the profile's kinds: names from AUTO_KINDS, or a kind in your own words. */
  readonly ask?: ReadonlyArray<string>;
}

export interface AutoSettings {
  readonly profile: AutoProfileName;
  readonly confidence: number;
  readonly maxRisk: number;
  /** Each kind the person decides, by name, with the description the reviewer judges by. */
  readonly ask: Readonly<Record<string, string>>;
}

/** A kind in the person's own words, named by its first few words. */
function ownKind(text: string): [string, string] {
  const words = text.trim().replace(/\s+/g, " ");
  const name = words.length > 60 ? `${words.slice(0, 59).trimEnd()}…` : words;
  return [name, words.replace(/[.?!]+$/, "")];
}

/** The settings auto mode runs with: the profile's, then the person's changes. */
export function autoSettings(config: AutoConfig | undefined): AutoSettings {
  const name = config?.profile ?? "balanced";
  const profile: AutoProfile = AUTO_PROFILES[name];
  const kinds = config?.ask ?? profile.ask;
  const ask = Object.fromEntries(
    kinds.map((kind) => (kind in AUTO_KINDS ? [kind, AUTO_KINDS[kind as AutoKind]] : ownKind(kind))),
  );
  return {
    profile: name,
    confidence: config?.confidence ?? profile.confidence,
    maxRisk: config?.maxRisk ?? profile.maxRisk,
    ask,
  };
}
