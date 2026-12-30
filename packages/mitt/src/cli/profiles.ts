import { connectDaemon } from "../client/local.js";
import { openProfile, removeProfile, stateOfProfile } from "../profiles/daemons.js";
import { changeProfile, createProfile, listProfiles, profileNamed } from "../profiles/store.js";
import { FIRST_PROFILE, configDir, profileNow } from "../state/profile.js";
import { LineReader } from "./line-reader.js";
import { bold, cyan, dim, green, print, yellow } from "./terminal.js";

export const PROFILES_HELP = `  mitt profiles             your profiles: each a Mitt of its own, with its models and keys,
                               its projects and sessions, and an agent with its own memory
  mitt profiles add <name> [--empty]
                               another one, with the models and keys of the one you are in
                               (--empty: with none)
  mitt profiles rename <profile> <name>
  mitt profiles remove <profile> [--force]
                               for good, with its sessions and what its agent remembers
  mitt … --profile <profile>
                               any command, in that profile; MITT_PROFILE says it for a shell`;

export interface ProfilesOptions {
  readonly empty: boolean;
  readonly force: boolean;
}

/** `mitt profiles …`. */
export async function profilesCommand([action, ...words]: ReadonlyArray<string>, { empty, force }: ProfilesOptions): Promise<number> {
  switch (action) {
    case undefined:
      return list();
    case "add": {
      const name = words.join(" ");
      if (!name.trim()) throw new Error("mitt profiles add <name>");
      const { id } = await createProfile({ name, ...(empty ? {} : { copy: profileNow() }) });
      await openProfile(id);
      print(`${green("made")} ${bold(name)} ${dim(`(${id})`)}\n  a session in it:   ${cyan(`mitt --profile ${id}`)}\n  its page:          ${cyan(`mitt web --profile ${id}`)}\n${dim(`  its config is in ${configDir(id)}\n`)}`);
      return 0;
    }
    case "rename": {
      const [which, ...name] = words;
      if (!which || !name.length) throw new Error("mitt profiles rename <profile> <name>");
      const { id } = await profileNamed(which);
      print(`${id} is called ${bold((await changeProfile({ id, name: name.join(" ") })).name)} now\n`);
      return 0;
    }
    case "remove": {
      const profile = await profileNamed(words.join(" "));
      if (!force && !(await isSure(`Remove ${profile.name}, its sessions, its keys and what its agent remembers, for good? Your folders stay. [y/N] `))) {
        print(dim("not removed\n"));
        return 1;
      }
      await removeProfile(profile.id);
      print(`${profile.name} is removed\n`);
      return 0;
    }
    default:
      process.stderr.write(`Unknown profiles command "${action}".\n\n${PROFILES_HELP}\n`);
      return 2;
  }
}

async function list(): Promise<number> {
  const all = await listProfiles();
  const states = await Promise.all(all.map(({ id }) => stateOfProfile(id)));
  const [names, ids] = [all.map(({ name }) => name), all.map(({ id }) => id)].map((words) => Math.max(...words.map(({ length }) => length)));
  for (const [index, { id, name }] of all.entries()) {
    const { running, working, waiting } = states[index]!;
    const doing = !running ? dim("not running") : waiting ? yellow(`${waiting} waiting for you`) : working ? green(`${working} at work`) : dim("running");
    print(`${id === profileNow() ? green("●") : " "} ${name.padEnd(names!)}  ${dim(id.padEnd(ids!))}  ${doing}\n`);
  }
  if (all.length === 1) print(dim(`mitt profiles add <name> makes another, apart from this one.\n`));
  return 0;
}

async function isSure(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) throw new Error("mitt profiles remove asks first. --force removes it without asking.");
  const input = new LineReader();
  const answer = await input.read(question).finally(() => input.close());
  return /^y(es)?$/i.test(answer?.trim() ?? "");
}

/** The daemon that serves the page of every profile, and where in it this one is. */
export async function pageOfProfile(): Promise<{ readonly daemon: Awaited<ReturnType<typeof connectDaemon>>; readonly path: string }> {
  const here = profileNow();
  return { daemon: await connectDaemon(FIRST_PROFILE), path: here === FIRST_PROFILE ? "" : `/p/${here}` };
}
