// Stands in for `gh`, GitHub's own command line, before a GitHub that is a JSON file: `node gh.mjs <file> <what gh is told…>`.
// It says and ends as the real one does. What it was told goes in `<file>.log`, a line for each time.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [file, ...args] = process.argv.slice(2);
const site = JSON.parse(readFileSync(file, "utf8"));
const input = args.includes("--input") || args[1] === "git-credential" ? readFileSync(0, "utf8") : undefined;
appendFileSync(`${file}.log`, `${JSON.stringify({ args, ...(input ? { input } : {}), alone: process.env.GH_PROMPT_DISABLED === "1" })}\n`);

function end(code, said, complaint = "") {
  process.stdout.write(typeof said === "string" ? said : JSON.stringify(said));
  process.stderr.write(complaint);
  process.exit(code);
}

const answer = (body) => end(0, body);
const refuse = (status, body) => end(1, body, `gh: ${body.message} (HTTP ${status})\n`);

function api(path, body) {
  if (site.offline) end(1, "", "error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com\n");
  if (!site.account) end(4, "", "To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the GH_TOKEN environment variable with a GitHub API authentication token.\n");
  const problem = site.problems?.[`${body ? "POST" : "GET"} ${path.split("?")[0]}`];
  if (problem) refuse(problem.status, problem.body);
  const { pathname, searchParams: query } = new URL(path, "https://api.github.test/");
  if (pathname === "/user") answer({ login: site.account });
  if (pathname === "/user/repos") {
    const [size, page] = [Number(query.get("per_page")), Number(query.get("page"))];
    answer(site.repositories.slice((page - 1) * size, page * size));
  }
  const [, id, rest = ""] = /^\/repos\/([^/]+\/[^/]+)(\/.*)?$/.exec(pathname) ?? [];
  const repository = site.repositories.find(({ full_name: name }) => name.toLowerCase() === id?.toLowerCase());
  if (!repository) refuse(404, { message: "Not Found", status: "404" });
  if (!rest) answer(repository);
  const branch = /^\/branches\/(.+)$/.exec(rest)?.[1];
  if (branch) {
    if (hasBranch(repository.full_name, decodeURIComponent(branch))) answer({ name: decodeURIComponent(branch) });
    refuse(404, { message: "Branch not found", status: "404" });
  }
  if (rest === "/pulls" && !body) {
    const head = query.get("head")?.split(":").slice(1).join(":");
    answer(site.pulls.filter((pull) => pull.head.ref === head).slice(-1));
  }
  if (rest === "/pulls") {
    const number = site.pulls.length + 1;
    const made = { number, html_url: `${repository.html_url}/pull/${number}`, title: body.title, state: "open", draft: body.draft, merged_at: null, head: { ref: body.head } };
    writeFileSync(file, JSON.stringify({ ...site, pulls: [...site.pulls, made] }));
    answer(made);
  }
  refuse(404, { message: "Not Found", status: "404" });
}

function hasBranch(id, branch) {
  if (site.branches) return site.branches.includes(branch);
  return execFileSync("git", ["branch", "--list", branch], { cwd: join(site.folder, `${id}.git`), encoding: "utf8" }).trim() !== "";
}

if (args[0] === "api") api(args[3], input && JSON.parse(input));
if (args.join(" ") === "config get git_protocol --host github.com") answer(`${site.protocol}\n`);
if (args.join(" ") === "auth git-credential get") answer(`username=${site.account}\npassword=${site.token}\n`);
if (args.slice(0, 2).join(" ") === "auth git-credential") answer("");
end(1, "", `unknown command "${args.join(" ")}"\n`);
