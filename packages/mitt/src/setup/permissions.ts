import { InvalidRequestError, type AppCall } from "mitt-daemon";
import { editUserConfig } from "../project/config-file.js";
import { mergeConfigs, readProjectConfig, type Decision, type MittConfig } from "../project/config.js";
import { isCatchAll } from "../project/patterns.js";
import { MAX_ALLOWED_COMMANDS, allowedCommandsOf, editDecision } from "../project/permissions.js";
import { ALLOWED_COMMANDS_SETTING } from "../protocol.js";
import { changeSetting, type Scope } from "./scope.js";
import type { CommandRuleView, PermissionsView } from "./types.js";

type Permission = NonNullable<MittConfig["permission"]>;

/** A config's command rules, one by one: a decision for every command is the pattern `*`. */
const rulesOf = (bash: Permission["bash"]): Array<[string, Decision]> => (typeof bash === "string" ? [["*", bash]] : Object.entries(bash ?? {}));

/** What edits and commands do in a scope, and where each rule was written. */
export async function permissionsOf(scope: Scope): Promise<PermissionsView> {
  const { user, project, kit } = scope.layers;
  const set = project.permission?.edit ? "project" : user.permission?.edit ? "user" : undefined;
  return {
    edit: { decision: editDecision(scope.config), ...(set ? { set } : {}) },
    commands: [
      ...allowedCommandsOf(scope.settings[ALLOWED_COMMANDS_SETTING]).map((pattern): CommandRuleView => ({ pattern, decision: "allow", from: "here", removable: true })),
      ...(await projectRules(scope)),
      ...rulesOf(user.permission?.bash).map(([pattern, decision]): CommandRuleView => ({ pattern, decision, from: "user", removable: scope.projectId === undefined })),
      // One decision for every command leaves the kit's nothing to decide.
      ...(typeof scope.config.permission?.bash === "string" ? [] : rulesOf(kit?.defaults.permission?.bash)).map(([pattern, decision]): CommandRuleView => ({ pattern, decision, from: "kit", removable: false })),
    ],
  };
}

/** The rules of the project's mitt.json, the ones that wait for the person among them. */
async function projectRules({ root, layers }: Scope): Promise<CommandRuleView[]> {
  if (root === undefined) return [];
  // One that can't be read is among the setup's problems, and none of its rules count.
  const written = await readProjectConfig(root).catch((): MittConfig => ({}));
  const counting = new Set(rulesOf(layers.project.permission?.bash).map(([pattern]) => pattern));
  return rulesOf(written.permission?.bash).map(([pattern, decision]) => ({
    pattern,
    decision,
    from: "mitt.json",
    removable: false,
    ...(counting.has(pattern) ? {} : { waiting: true }),
  }));
}

export interface PermissionChange {
  readonly edit?: Decision | null;
  readonly command?: { readonly pattern: string; readonly decision: Decision | null };
}

/**
 * Changes what edits and commands do. With a project, an "allow" is for that
 * project alone, and `null` takes one of those away again; everything else is
 * the person's own rule, for every project.
 */
export async function setPermissions(call: AppCall, scope: Scope, { edit, command }: PermissionChange): Promise<void> {
  const { projectId } = scope;
  if (command && projectId !== undefined && (command.decision === "allow" || command.decision === null)) {
    await setAllowedHere(call, scope, projectId, command.pattern, command.decision === "allow");
  } else if (command) {
    await editUserConfig((config) => editPermission(config, { bash: withRule(config.permission?.bash, command.pattern, command.decision) }));
  }
  if (edit !== undefined) await editUserConfig((config) => editPermission(config, { edit: edit ?? undefined }));
}

function editPermission(config: MittConfig, change: Partial<Permission>): void {
  const permission = { ...config.permission, ...change };
  config.permission = Object.values(permission).some((value) => value !== undefined) ? permission : undefined;
}

function withRule(bash: Permission["bash"], pattern: string, decision: Decision | null): Permission["bash"] {
  const rules = [...rulesOf(bash).filter(([other]) => other !== pattern), ...(decision ? [[pattern, decision] as const] : [])];
  return rules.length ? Object.fromEntries(rules) : undefined;
}

/** Adds a pattern to the commands always allowed in a project, or takes it out. */
async function setAllowedHere(call: AppCall, scope: Scope, projectId: string, pattern: string, allowed: boolean): Promise<void> {
  if (allowed) {
    if (isCatchAll(pattern)) throw new InvalidRequestError(`${pattern} would allow every command here. Name the ones you mean, like "pnpm test *".`);
    const { bash } = mergeConfigs(scope.layers).permission ?? {};
    const refused = bash === "deny" || rulesOf(bash).some(([other, decision]) => other === pattern && decision === "deny");
    if (refused) throw new InvalidRequestError(`${pattern} is refused by your config or this project's mitt.json, and that holds here too. Change it there.`);
  }
  await changeSetting(call, projectId, ALLOWED_COMMANDS_SETTING, (value) => {
    const kept = allowedCommandsOf(value).filter((other) => other !== pattern);
    if (allowed && kept.length >= MAX_ALLOWED_COMMANDS) throw new InvalidRequestError(`A project keeps at most ${MAX_ALLOWED_COMMANDS} commands that always run. Take one away first.`);
    const next = allowed ? [...kept, pattern] : kept;
    return next.length ? next : undefined;
  });
}
