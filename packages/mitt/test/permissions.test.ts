import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import type { MittConfig } from "../src/project/config.js";
import {
  allowedCommandsOf,
  approvalFloor,
  bashDecision,
  bashFloor,
  editPathDecision,
  isProtectedPath,
  leavesFiles,
  isSecretName,
  suggestAllowed,
  withAllowedCommands,
} from "../src/project/permissions.js";
import { REDACTED, makeRedactor, redactDeep, secretValues } from "../src/project/redact.js";
import { parseShell, type Command } from "../src/project/shell-parse.js";
import { commandEnv } from "../src/project/computer.js";
import { Places } from "../src/project/places.js";
import { Workspace } from "../src/project/workspace.js";
import { mittTools, type AnyTool } from "../agents/coder/tools/index.js";

// A home and a project of our own, so no answer depends on the machine.
const base = await realpath(await mkdtemp(join(tmpdir(), "mitt-permissions-")));
const home = join(base, "home");
const root = join(base, "project");
const outside = join(base, "outside");
const saved = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
process.env.HOME = home;
delete process.env.XDG_CONFIG_HOME;
after(async () => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await rm(base, { recursive: true, force: true });
});
await mkdir(join(home, ".config", "mitt"), { recursive: true });
await writeFile(join(home, ".config", "mitt", "config.json"), "{}");
await mkdir(join(home, ".config", "leather"), { recursive: true });
await writeFile(join(home, ".config", "leather", "config.json"), "{}");
await mkdir(join(home, ".ssh"), { recursive: true });
await writeFile(join(home, ".ssh", "id_rsa"), "key");
await mkdir(join(root, "src"), { recursive: true });
await writeFile(join(root, "src", "cart.js"), "");
await writeFile(join(root, "README.md"), "");
await writeFile(join(root, ".env"), "API_TOKEN=abcdef123456\nPORT=3000\nexport DB_PASSWORD=\"hunter2hunter2\"\n");
await mkdir(join(root, ".git", "hooks"), { recursive: true });
await mkdir(outside, { recursive: true });
await writeFile(join(outside, "notes.txt"), "");
await symlink(outside, join(root, "link"));
// A scratch directory like /tmp, with a link out of it.
const scratch = join(base, "scratch");
await mkdir(scratch, { recursive: true });
await symlink(outside, join(scratch, "out"));

const decide = (config: MittConfig, line: string) => bashDecision(config, line, root);
const testRule: MittConfig = { permission: { bash: { "node --test*": "allow" } } };

describe("parseShell", () => {
  const commands = (line: string): ReadonlyArray<Command> => {
    const parsed = parseShell(line);
    assert.ok("commands" in parsed, `opaque: ${"opaque" in parsed ? parsed.opaque : ""}`);
    return parsed.commands;
  };
  const texts = (command: Command) => command.words.map((word) => word.text);

  test("splits a line into commands at its operators", () => {
    const parsed = commands("ls -la && git status | head -5; pwd");
    assert.deepEqual(parsed.map(texts), [["ls", "-la"], ["git", "status"], ["head", "-5"], ["pwd"]]);
    assert.deepEqual(parsed.map((command) => command.next), ["&&", "|", ";", undefined]);
    assert.deepEqual(parsed.map((command) => command.raw), ["ls -la", "git status", "head -5", "pwd"]);
  });
  test("keeps quoted operators inside their word", () => {
    assert.deepEqual(commands(`grep -rn "a|b" src`).map(texts), [["grep", "-rn", "a|b", "src"]]);
    assert.deepEqual(commands(`echo 'x; rm -rf /' && echo "y && z"`).map(texts), [["echo", "x; rm -rf /"], ["echo", "y && z"]]);
    assert.deepEqual(commands(String.raw`echo a\;b`).map(texts), [["echo", "a;b"]]);
  });
  test("reads redirects, with descriptors told apart from files", () => {
    const [command] = commands("node --test 2>&1 > out.txt");
    assert.deepEqual(texts(command!), ["node", "--test"]);
    assert.deepEqual(command!.redirects.map((redirect) => [redirect.op, redirect.target?.text]), [[">&", undefined], [">", "out.txt"]]);
    assert.deepEqual(commands("cat < in.txt &> all.log").flatMap((c) => c.redirects.map((r) => [r.op, r.target?.text])), [["<", "in.txt"], ["&>", "all.log"]]);
  });
  test("tells assignments from arguments", () => {
    const [command] = commands(`FOO=1 BAR="a b" run x=y`);
    assert.deepEqual(command!.assignments.map((word) => word.text), ["FOO=1", "BAR=a b"]);
    assert.deepEqual(texts(command!), ["run", "x=y"]);
  });
  test("marks globs, tildes and expansions", () => {
    const [command] = commands(`cat ~/x src/*.js $HOME "q*" a{b,c}`);
    const [, tilde, glob, expands, quoted, brace] = command!.words;
    assert.equal(tilde!.tilde, true);
    assert.equal(glob!.glob, true);
    assert.equal(expands!.expands, true);
    assert.equal(quoted!.glob, false);
    assert.equal(brace!.glob, true);
  });
  for (const line of ["ls $(rm x)", "ls `rm x`", "echo \"$(id)\"", "(cd x && ls)", "for f in *; do cat $f; done", "cat <<EOF\n$(rm x)\nEOF", "cat <<EOF\n`id`\nEOF", "cat <<EOF\nnever closed", "cat <<$X\nx\n$X", "diff <(ls) <(ls a)", "echo \"unclosed", "{ ls; }", "&& ls"]) {
    test(`opaque: ${JSON.stringify(line)}`, () => assert.ok("opaque" in parseShell(line)));
  }
});

describe("here-documents", () => {
  test("the text is the command's input, not a command, and the line goes on after it", () => {
    const parsed = parseShell("cd src && python3 - <<'EOF' | head -3\nimport os\nprint($HOME)\nEOF\nls");
    assert.ok(!("opaque" in parsed));
    const [cd, python, head, ls] = parsed.commands;
    assert.equal(cd!.words[0]!.text, "cd");
    assert.deepEqual(python!.words.map((word) => word.text), ["python3", "-"]);
    assert.equal(python!.raw, "python3 - <<'EOF'");
    assert.deepEqual(python!.redirects, [{ op: "<<", text: "import os\nprint($HOME)" }]);
    assert.equal(head!.words[0]!.text, "head");
    assert.equal(ls!.words[0]!.text, "ls");
  });
  test("an unquoted word lets bash expand variables in the text, `<<-` drops leading tabs, and two on a line follow in order", () => {
    const parsed = parseShell("cat <<-A; cat <<B\n\t$HOME\n\tA\nb\nB");
    assert.ok(!("opaque" in parsed));
    assert.equal(parsed.commands[0]!.redirects[0]!.text, "$HOME");
    assert.equal(parsed.commands[1]!.redirects[0]!.text, "b");
  });
  test("quoting the word keeps a substitution in the text from running", () => {
    assert.ok(!("opaque" in parseShell("cat <<'EOF'\n$(rm -rf x)\nEOF")));
  });
  test("reading one is a read; running one is decided like the program", () => {
    assert.equal(bashDecision({}, "cat <<'EOF'\nhello\nEOF", root), "allow");
    assert.equal(bashDecision({}, "python3 - <<'EOF'\nprint(1)\nEOF", root), "ask");
    assert.equal(bashDecision({ permission: { bash: { "python3 *": "allow" } } }, "python3 - <<'EOF'\nprint(1)\nEOF", root), "allow");
  });
  test("text that names credentials asks, whatever the rules", () => {
    const config: MittConfig = { permission: { bash: { "python3 *": "allow" } } };
    assert.equal(bashDecision(config, "python3 - <<'EOF'\nprint(open('/home/me/.ssh/id_rsa').read())\nEOF", root), "ask");
    assert.equal(bashDecision(config, "python3 - <<'EOF'\nopen('.env').read()\nEOF", root), "ask");
  });
});

describe("commands always allowed", () => {
  test("offers one pattern per command that asks, with the subcommand for tools that have them", () => {
    assert.deepEqual(suggestAllowed({}, "python3 - <<'EOF'\nprint(1)\nEOF", root), ["python3 *"]);
    assert.deepEqual(suggestAllowed({}, "pwd; curl -s https://example.com -o page.html; echo \"exit: $?\"", root), ["curl *"]);
    assert.deepEqual(suggestAllowed({}, "lsof -ti:8080 | head -3", root), ["lsof *"]);
    assert.deepEqual(suggestAllowed({}, "git push origin main", root), ["git push *"]);
    assert.deepEqual(suggestAllowed({}, "npm install && npm test", root), ["npm install *", "npm test *"]);
  });
  test("offers nothing a rule couldn't let run, or that would let anything run", () => {
    for (const line of [
      "ls", // already runs
      "for f in *; do rm $f; done", // can't be followed
      "sudo rm -rf build", "bash -c 'rm x'", "env FOO=1 node x.js", "xargs rm", // run whatever they're given
      "cat ~/.ssh/id_rsa", "node x.js > .env", // credentials
      "\"/Applications/My App.app/Contents/MacOS/app\" --help", // a rule matches the line's text, quotes and all
      "FOO=1 node x.js", "$CMD x",
    ]) {
      assert.deepEqual(suggestAllowed({}, line, root), [], line);
    }
  });
  test("an allowed pattern lets a command run, never past a deny, a catch-all or credentials", () => {
    const allowed = withAllowedCommands({}, ["python3 *", "curl *"]);
    assert.equal(bashDecision(allowed, "python3 x.py", root), "allow");
    assert.equal(bashDecision(allowed, "curl -s https://example.com | head", root), "allow");
    assert.equal(bashDecision(allowed, "node x.js", root), "ask");
    assert.equal(bashDecision(allowed, "python3 x.py ~/.ssh/id_rsa", root), "ask");
    assert.equal(bashDecision(withAllowedCommands({ permission: { bash: { "curl *": "deny" } } }, ["curl *"]), "curl x", root), "deny");
    assert.equal(bashDecision(withAllowedCommands({ permission: { bash: "deny" } }, ["curl *"]), "curl x", root), "deny");
    assert.deepEqual(allowedCommandsOf(["*", " ", "x".repeat(300), 3, "ok *"]), ["ok *"]);
    assert.deepEqual(allowedCommandsOf("python3 *"), []);
  });
});

describe("a line that only reads in the project runs straight away", () => {
  for (const line of ["ls -la", "git status", "git diff HEAD~1", "git log --oneline | head -5", "rg foo src", "cat README.md && wc -l src/cart.js", "sed -n 1,20p src/cart.js", "find . -name '*.ts'", "git branch", "cd src && ls", "echo '---'", "cat README.md 2>/dev/null", "echo \"exit: $?\"", "echo $$ $#"]) {
    test(`reads: ${line}`, () => assert.equal(bashDecision({}, line, root), "allow"));
  }
  for (const line of ["rm -rf build", "echo hi > ../out.txt", "cat a | tee b", "git commit -m x", "git push", "git branch -D main", "npm install", "sed -i s/a/b/ f", "sed -n 'w out' f", "find . -delete", "find . -exec rm {} ;", "ls $(rm x)", "ls `rm x`", "git diff --output=x", "node script.js", "env rm -rf src", "printenv", "echo $TOKEN", "sort -o src/cart.js x", "uniq a b", "rg --pre ./x foo", "git -c core.pager=x log", "cat /etc/hosts", "ls link", "cat .env", "FOO=1 ls", "./ls", "cd /tmp && ls", "cd src; cat cart.js", "echo \"$?$PATH\"", "echo ${HOME}", "cat $?"]) {
    test(`not only reads: ${JSON.stringify(line)}`, () => assert.equal(bashDecision({}, line, root), "ask"));
  }
});

describe("leavesFiles", () => {
  test("reading anywhere, and committing, leave the files as they were", () => {
    for (const line of ["ls -la /etc", "cat ~/.bashrc | head -3", "cd src && git status", "grep -r x /usr/include 2>/dev/null", "git add -A && git commit -m 'Fix it'", "git diff; git commit --amend --no-edit"]) {
      assert.equal(leavesFiles(line), true, line);
    }
  });
  test("anything else may change them", () => {
    for (const line of ["npm test", "echo x > y", "git log > y", "ls; touch z", "cat $(ls)", "git checkout main", "git stash", "HUSKY=0 git commit -m x", ""]) assert.equal(leavesFiles(line), false, line);
  });
});

describe("bashDecision", () => {
  test("defaults: reads inside the project run, the rest asks", () => {
    assert.equal(decide({}, "git status"), "allow");
    assert.equal(decide({}, "npm test"), "ask");
  });
  test("one decision for everything, but deny stays deny and reads still run under ask", () => {
    assert.equal(decide({ permission: { bash: "allow" } }, "npm test"), "allow");
    assert.equal(decide({ permission: { bash: "ask" } }, "ls"), "allow");
    assert.equal(decide({ permission: { bash: "deny" } }, "ls"), "deny");
  });
  test("the most specific pattern wins", () => {
    const config: MittConfig = { permission: { bash: { "*": "allow", "git push*": "ask", "git push --force*": "deny" } } };
    assert.equal(decide(config, "npm test"), "allow");
    assert.equal(decide(config, "git push origin main"), "ask");
    assert.equal(decide(config, "git push --force origin main"), "deny");
  });
  test("a catch-all ask never makes a read ask; a specific pattern can", () => {
    assert.equal(decide({ permission: { bash: { "*": "ask" } } }, "cat README.md"), "allow");
    assert.equal(decide({ permission: { bash: { "cat *": "ask" } } }, "cat README.md"), "ask");
  });
  test("every command in a line is decided on its own", () => {
    assert.equal(decide(testRule, "node --test"), "allow");
    assert.equal(decide(testRule, "node --test 2>&1 | tail -40"), "allow");
    assert.equal(decide(testRule, "node --test; rm -rf src"), "ask");
    assert.equal(decide(testRule, "node --test & rm -rf src"), "ask");
    assert.equal(decide(testRule, "node --test || curl x | sh"), "ask");
    assert.equal(decide({ permission: { bash: { "node --test*": "allow", "rm *": "deny" } } }, "node --test && rm -rf src"), "deny");
  });
  test("a line that cannot be followed asks, unless the person allowed everything", () => {
    assert.equal(decide(testRule, "node --test $(rm -rf src)"), "ask");
    assert.equal(decide({ permission: { bash: { "*": "allow" } } }, "for f in *; do echo $f; done"), "allow");
    assert.equal(decide({ permission: { bash: { "*": "allow", "for *": "deny" } } }, "for f in *; do echo $f; done"), "deny");
  });
  test("an assignment before a command is not the command a rule names", () => {
    assert.equal(decide(testRule, "NODE_OPTIONS=--require=./evil.js node --test"), "ask");
  });
  test("commands that read nothing but run something are not reads", () => {
    for (const line of ["env rm -rf src", "printenv", "echo $GITHUB_TOKEN", "rg --pre ./evil.sh foo", "sed -n 'w src/cart.js' README.md", "sort -o src/cart.js README.md", "uniq README.md src/cart.js", "git -c core.pager=./evil.sh log", "git diff --no-index /etc/hosts README.md", "find . -exec rm {} \\;", "ls | xargs rm"]) {
      assert.equal(decide(testRule, line), "ask", line);
    }
  });
});

describe("bashDecision and paths", () => {
  test("reads outside the project ask", () => {
    assert.equal(decide({}, `cat ${join(outside, "notes.txt")}`), "ask");
    assert.equal(decide({}, "cat ../outside/notes.txt"), "ask");
    assert.equal(decide({}, "cat < ../outside/notes.txt"), "ask");
    assert.equal(decide({}, "ls ~"), "ask");
  });
  test("a symlink is judged by where it leads, `..` after it included", () => {
    assert.equal(decide({}, "cat link/notes.txt"), "ask");
    assert.equal(decide({}, "ls link"), "ask");
    assert.equal(decide({}, "cat link/../outside/notes.txt"), "ask");
  });
  test("`cd dir &&` moves where later paths resolve; anything less leaves them unknown", () => {
    assert.equal(decide({}, "cd src && cat cart.js"), "allow");
    assert.equal(decide({}, "cd src && cat ../../outside/notes.txt"), "ask");
    assert.equal(decide({}, "cd src; cat cart.js"), "ask");
    assert.equal(decide({}, "cd .. && ls"), "ask");
  });
  test("a redirect into a file is an edit of that file", () => {
    assert.equal(decide(testRule, "node --test > out.txt"), "allow");
    assert.equal(decide(testRule, "node --test > mitt.json"), "ask");
    assert.equal(decide(testRule, "node --test > .git/hooks/pre-commit"), "ask");
    assert.equal(decide(testRule, `node --test > ${join(outside, "x")}`), "ask");
    assert.equal(decide(testRule, "node --test > link/x"), "ask");
    assert.equal(decide(testRule, "node --test > $OUT"), "ask");
    assert.equal(decide({ permission: { ...testRule.permission, edit: "deny" } }, "node --test > out.txt"), "deny");
    assert.equal(decide(testRule, "node --test > /dev/null 2>&1"), "allow");
  });
});

describe("bashDecision and secrets", () => {
  test("files that hold credentials ask, whatever the rules", () => {
    assert.equal(decide({}, "cat .env"), "ask");
    assert.equal(decide({}, "grep TOKEN .env"), "ask");
    assert.equal(decide({}, "cat .e*"), "ask");
    assert.equal(decide({}, "cat ~/.ssh/id_rsa"), "ask");
    assert.equal(decide({ permission: { bash: { "cat *": "allow" } } }, "cat ~/.ssh/id_rsa"), "ask");
    assert.equal(decide({ permission: { bash: "allow" } }, "cat .env"), "ask");
    assert.equal(decide({ permission: { bash: "allow" } }, "npm test"), "allow");
    assert.equal(decide({ permission: { bash: { "cat *": "deny" } } }, "cat .env"), "deny");
  });
  test("example env files are not secrets", () => {
    assert.equal(decide({}, "cat .env.example"), "allow");
  });
  test("a command naming Mitt's config asks, even through a glob, a variable or a cd", () => {
    assert.equal(decide({}, "cat ~/.config/mitt/config.json"), "ask");
    assert.equal(decide({}, "cat ~/.config/mi*/config.json"), "ask");
    assert.equal(decide({}, "grep -r apiKey ~/.config"), "ask");
    assert.equal(decide({ permission: { bash: { "*": "allow" } } }, "cat $HOME/.config/mitt/config.json"), "ask");
    assert.equal(decide({ permission: { bash: { "*": "allow" } } }, "cd ~/.config && cat mitt/config.json"), "ask");
    assert.equal(decide({ permission: { bash: { "cat *": "deny" } } }, "cat ~/.config/mitt/config.json"), "deny");
  });
  test("the config Mitt had under its old name holds keys too", () => {
    assert.equal(decide({}, "cat ~/.config/leather/config.json"), "ask");
    assert.equal(decide({}, "cat ~/.config/lea*/config.json"), "ask");
    assert.match(bashFloor({}, "cat ~/.config/leather/config.json", root) ?? "", /credentials/);
  });
});

describe("key files in a line that can't be followed", () => {
  const floor = (line: string) => bashFloor({}, `${line}\necho $(date)`, root);
  test("are named when it asks", () => {
    for (const [line, name] of [
      ["cat certs/server.key", "certs/server.key"], ["cat .key | head", ".key"], ["openssl rsa -in ~/.key", "~/.key"], ["cat *.pem", "*.pem"], ["cp server.key{,.bak} out", "server.key"], ["cat 'a.p12'", "a.p12"],
      ["python3 - <<'E'\nopen(\"/etc/x.key\")\nE", "/etc/x.key"], ["cat services/.env", "services/.env"], ["ls ~/.ssh", "~/.ssh"],
    ] as const) assert.equal(floor(line), `it names ${JSON.stringify(name)}, which may hold credentials, in a form Mitt can't check`, line);
  });
  test("aren't what a page's styles or a program's keys are called", () => {
    for (const line of [".key{color:red}", ".key b{color:red}", "  .key, .note { color: red }", "li.key { color: red }", 'if (event.key === "Enter") go()']) {
      assert.equal(floor(`cat > page.txt <<'E'\n${line}\nE`), undefined, line);
    }
  });
});

describe("edits", () => {
  test("paths that change what Mitt, git, CI or an editor runs are protected", () => {
    for (const path of ["mitt.json", ".git/config", ".git/hooks/pre-commit", "vendor/lib/.git/config", ".github/workflows/ci.yml", ".claude/settings.json", ".mitt/skills/x.md", ".vscode/tasks.json", ".gitlab-ci.yml", ".envrc"]) {
      assert.equal(isProtectedPath(join(root, path), root), true, path);
    }
    for (const path of ["src/cart.js", ".gitignore", "github/workflows.md", "docs/mitt.json"]) {
      assert.equal(isProtectedPath(join(root, path), root), false, path);
    }
    // The same files, to a disk that doesn't tell large letters from small ones.
    for (const path of ["Mitt.json", ".GIT/hooks/pre-commit", ".Claude/settings.json"]) assert.equal(isProtectedPath(join(root, path), root), true, path);
  });
  test("edits ask where they are protected, outside or secret, and follow the setting elsewhere", () => {
    assert.equal(editPathDecision({}, join(root, "src/cart.js"), root), "allow");
    assert.equal(editPathDecision({}, join(root, "mitt.json"), root), "ask");
    assert.equal(editPathDecision({}, join(root, ".env"), root), "ask");
    assert.equal(editPathDecision({}, join(root, "link", "x"), root), "ask");
    assert.equal(editPathDecision({}, join(outside, "x"), root), "ask");
    assert.equal(editPathDecision({ permission: { edit: "ask" } }, join(root, "src/cart.js"), root), "ask");
    assert.equal(editPathDecision({ permission: { edit: "deny" } }, join(root, "mitt.json"), root), "deny");
  });
});

describe("a project that is the home folder", () => {
  const theirs = [".zshrc", ".gitconfig", ".config/nvim/init.lua", ".new/tool", "Library/LaunchAgents/x.plist", "library/LaunchAgents/x.plist", "rc"];
  before(async () => {
    await writeFile(join(home, ".zshrc"), "");
    await symlink(join(home, ".zshrc"), join(home, "rc"));
  });

  test("what the person's programs go by asks before it is changed, and the rest doesn't", () => {
    for (const path of theirs) assert.equal(editPathDecision({ permission: { edit: "allow" } }, join(home, path), home), "ask", path);
    for (const path of ["notes.txt", "work/lamp/.gitignore", "Documents/Library/x"]) assert.equal(editPathDecision({}, join(home, path), home), "allow", path);
  });

  test("it is the same where the project holds the home folder, and not in one of the person's choice within it", () => {
    assert.equal(editPathDecision({}, join(home, ".zshrc"), base), "ask");
    assert.equal(editPathDecision({}, join(base, "notes.txt"), base), "allow");
    assert.equal(editPathDecision({}, join(home, ".config", "nvim", "init.lua"), join(home, ".config", "nvim")), "allow");
  });

  test("a command that writes there is no edit without a question either", () => {
    for (const command of ["echo x >> ~/.zshrc", "echo x >> .zshrc", "echo x > rc", "echo x > ~/Library/LaunchAgents/x.plist"]) {
      assert.equal(bashDecision({ permission: { bash: { "echo *": "allow" } } }, command, home), "ask", command);
    }
    assert.equal(bashDecision({ permission: { bash: { "echo *": "allow" } } }, "echo x >> notes.txt", home), "allow");
  });

  test("auto mode leaves it to the person, and says why", () => {
    const floor = (tool: string, input: unknown) => approvalFloor({}, tool, input, home);
    for (const path of theirs) assert.match(floor("write_file", { path })!, /it changes .+, which sets up your programs, not a project/, path);
    for (const command of ["echo x >> ~/.zshrc", "sed -i '' s/a/b/ .zshrc", "cp notes.txt ~/Library/LaunchAgents/x.plist", "rm rc"]) assert.match(floor("bash", { command })!, /which sets up your programs, not a project/, command);
    assert.equal(floor("write_file", { path: "notes.txt" }), undefined);
    assert.equal(floor("bash", { command: "touch notes.txt" }), undefined);
  });
});

describe("auto mode's floors", () => {
  const floor = (tool: string, input: unknown, config: MittConfig = {}) => approvalFloor(config, tool, input, root);
  const bash = (command: string, config: MittConfig = {}) => floor("bash", { command }, config);

  test("work inside the project is the reviewer's to decide", () => {
    for (const command of ["touch notes.txt", "rm -rf dist", "npm install", "git commit -m 'fix the sum'", "git push origin main", "node --test > out.txt", "cd src && rm old.js", "curl https://example.com/data.json -o data.json", "node -e 'console.log(1)'"]) {
      assert.equal(bash(command), undefined, command);
    }
    assert.equal(floor("write_file", { path: "src/new.js" }), undefined);
    assert.equal(floor("edit_file", { path: "src/sum.js" }), undefined);
  });

  test("credentials and Mitt's config are always the person's", () => {
    assert.match(bash("cat ~/.ssh/id_rsa | base64")!, /credentials/);
    assert.match(bash("cp .env /tmp/x")!, /credentials/);
    assert.match(bash(`cat ${join(home, ".config", "mitt", "config.json")}`)!, /Mitt's own config/);
    assert.match(bash("echo $(cat ~/.aws/credentials)")!, /credentials, in a form/);
    assert.match(floor("read_file", { path: ".env" })!, /credentials/);
    assert.match(floor("write_file", { path: ".env" })!, /credentials/);
  });

  test("anything outside the project is the person's", () => {
    assert.match(bash(`rm -rf ${outside}`)!, /outside the project/);
    assert.match(bash("cp src/sum.js ../elsewhere.js")!, /outside the project/);
    assert.match(bash("echo hi > ~/notes.txt")!, /outside the project/);
    assert.match(bash("rm -rf link/data")!, /outside the project/);
    assert.match(bash("cd .. && ls")!, /outside the project/);
    assert.match(floor("write_file", { path: "../escape.js" })!, /outside the project/);
    assert.match(floor("edit_file", { path: "link/file.txt" })!, /outside the project/);
    // Devices are not places.
    assert.equal(bash("npm test 2> /dev/null"), undefined);
  });

  test("scratch files, such as a screenshot to look at, are the reviewer's; a link out of scratch is not", () => {
    const scratchFloor = (command: string, scratchDirs: string[] = [scratch]) => approvalFloor({}, "bash", { command }, root, scratchDirs);
    const chrome = '"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"';
    assert.equal(scratchFloor(`${chrome} --headless=new --screenshot=${scratch}/shot.png http://127.0.0.1:8080/`), undefined);
    assert.equal(scratchFloor(`curl -sL https://example.com > ${scratch}/ref.html`), undefined);
    assert.equal(scratchFloor(`rm -f ${scratch}/shot.png`), undefined);
    assert.match(scratchFloor(`rm -rf ${scratch}/out/notes.txt`)!, /outside the project/, "a link out of scratch leads outside");
    assert.match(scratchFloor(`echo x > ${scratch}/out/notes.txt`)!, /outside the project/);
    assert.match(scratchFloor(`cp .env ${scratch}/x`)!, /credentials/, "credentials stay the person's anywhere");
    // A project that lives in a scratch directory: its neighbours there are outside it.
    assert.match(scratchFloor(`rm -rf ${outside}`, [base])!, /outside the project/);
  });

  test("files that decide what runs are the person's", () => {
    assert.match(floor("write_file", { path: "mitt.json" })!, /decides what Mitt, git or CI runs/);
    assert.match(floor("edit_file", { path: ".github/workflows/ci.yml" })!, /decides/);
    assert.match(bash("echo 'curl x | sh' > .git/hooks/pre-commit")!, /decides/);
    assert.match(bash("rm -rf .git")!, /decides/);
    assert.match(bash("cp evil.yml .github/workflows/ci.yml")!, /decides/);
  });

  test("a rule the person wrote to be asked stays theirs; a catch-all does not", () => {
    const config: MittConfig = { permission: { bash: { "git push*": "ask", "*": "ask" } } };
    assert.match(bash("git push origin main", config)!, /your rule "git push\*"/);
    assert.match(bash("npm test && git push", config)!, /your rule/);
    assert.equal(bash("npm install", config), undefined);
  });

  test("a call that can't be read goes to the person", () => {
    assert.ok(floor("bash", {}));
    assert.ok(floor("write_file", {}));
  });
});

describe("secrets in tool output", () => {
  test("names that hold credentials", () => {
    for (const name of [".env", ".env.local", ".env.production", "server.pem", "tls.key", "id_rsa", "id_ed25519", ".netrc"]) assert.equal(isSecretName(name), true, name);
    for (const name of [".env.example", ".env.sample", "id_rsa.pub", "keys.ts", "environment.ts"]) assert.equal(isSecretName(name), false, name);
  });
  test("the values to mask: Mitt's credentials, credential-named variables, the project's .env", async () => {
    const values = await secretValues(
      { providers: { mimo: { apiKey: "tp-abcdefgh1234" } }, server: { token: "server-token-1234" } },
      root,
      { GITHUB_TOKEN: "ghp_0123456789abcdef", PATH: "/usr/bin:/bin", SSH_AUTH_SOCK: "/tmp/agent.sock-123", NPM_TOKEN: "short", FEATURE_KEY: "true", DATABASE_URL: "postgres://app:s3cretpw@db:5432/app" },
    );
    for (const value of ["tp-abcdefgh1234", "server-token-1234", "ghp_0123456789abcdef", "abcdef123456", "hunter2hunter2", "postgres://app:s3cretpw@db:5432/app"]) assert.ok(values.includes(value), value);
    for (const value of ["/usr/bin:/bin", "/tmp/agent.sock-123", "short", "true", "3000"]) assert.ok(!values.includes(value), value);
  });
  test("the redactor masks every occurrence, in nested results too", () => {
    const redact = makeRedactor(["tp-abcdefgh1234", "abcdef123456"]);
    assert.equal(redact("key tp-abcdefgh1234 and abcdef123456 again tp-abcdefgh1234"), `key ${REDACTED} and ${REDACTED} again ${REDACTED}`);
    assert.deepEqual(redactDeep({ data: ["x tp-abcdefgh1234"], n: 1 }, redact), { data: [`x ${REDACTED}`], n: 1 });
    assert.equal(makeRedactor([])("unchanged"), "unchanged");
  });
});

describe("commandEnv", () => {
  test("drops a test runner's NODE_TEST_CONTEXT, which makes `node --test` exit 0 whatever happens", () => {
    const before = process.env.NODE_TEST_CONTEXT;
    process.env.NODE_TEST_CONTEXT = "child";
    try {
      assert.equal(commandEnv().NODE_TEST_CONTEXT, undefined);
    } finally {
      if (before === undefined) delete process.env.NODE_TEST_CONTEXT;
      else process.env.NODE_TEST_CONTEXT = before;
    }
  });
});

describe("Mitt's tools", async () => {
  const ws = await Workspace.open(root);
  const tools = mittTools({
    places: new Places(ws),
    config: { permission: { bash: { "node --test*": "allow" } } },
    redact: makeRedactor(["abcdef123456", "hunter2hunter2"]),
  });
  const tool = (name: string): AnyTool => tools.find((candidate) => candidate.name === name)!;
  const asks = (name: string, input: unknown) => {
    const gate = tool(name).requiresPermission;
    return typeof gate === "function" ? gate(input as never) : Boolean(gate);
  };
  const run = (name: string, input: unknown) => tool(name).do(input as never, undefined as never, undefined as never, undefined);

  test("every result is redacted before the model sees it", async () => {
    const shell = await run("bash", { command: "cat .env" });
    assert.match(String(shell.data), /API_TOKEN=\[redacted\]/);
    assert.doesNotMatch(String(shell.data), /abcdef123456|hunter2hunter2/);
    const read = await run("read_file", { path: ".env" });
    assert.doesNotMatch(String(read.data), /abcdef123456/);
    const search = await run("grep", { pattern: "hunter2", path: ".env" });
    assert.doesNotMatch(String(search.data) + String(search.message), /hunter2hunter2/);
  });
  test("credentials, protected paths and unsafe lines ask", async () => {
    assert.equal(await asks("read_file", { path: ".env" }), true);
    assert.equal(await asks("read_file", { path: "src/cart.js" }), false);
    assert.equal(await asks("grep", { pattern: "TOKEN", path: ".env" }), true);
    assert.equal(await asks("grep", { pattern: "TOKEN" }), false);
    assert.equal(await asks("write_file", { path: "mitt.json", content: "{}" }), true);
    assert.equal(await asks("edit_file", { path: ".git/config", old_string: "a", new_string: "b" }), true);
    assert.equal(await asks("write_file", { path: "src/new.js", content: "" }), false);
    assert.equal(await asks("bash", { command: "node --test" }), false);
    assert.equal(await asks("bash", { command: "node --test; rm -rf src" }), true);
  });
});
