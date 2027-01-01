# Mitt

An agent that works in your project, built on [Glove Foundry](https://glove.dterminal.net/foundry/docs). Run `mitt` in a folder and it reads, edits and runs commands in your working tree, asking before anything you haven't allowed. Out of the box it is a coding agent. A [kit](#kits) sets it up for other work, such as research and data analysis, or 3D modelling.

Mitt is early. It runs on Linux and macOS, works in place on your files (or, if you ask, in a git worktree or [a sandbox](#a-sandbox) of the session's own), and keeps every session on disk. One background daemon runs every project's sessions, the way Docker's daemon runs containers: the first command that needs it starts it, and every terminal and web page after that is a client of the same daemon. [An agent of your own](#an-agent-of-your-own) can hand it work and tell you what came of it. Programs and other agents can [give it work](#work-from-programs-and-other-agents) too, also on [another computer](#on-another-computer).

## Use it

```sh
mitt                      # a session in the project you are in
mitt -c                   # continue the latest session
mitt -w                   # a session in a git worktree of its own
mitt -x                   # a session in a sandbox of its own: a container, by Docker
mitt run "fix the failing test"            # one message, then exit
mitt run --plan "how would you add retries to the client?"
mitt --auto               # a session in auto mode: a reviewer answers approvals
mitt --kit 3d-modelling   # a session set up for other work than coding
mitt kits                 # what Mitt can be set up for, and what it is set up for here
mitt skills add owner/repo   # skills from GitHub, skills.sh or a folder; see "Adding skills and plugins"
mitt plugins add owner/repo  # plugins, from a marketplace or alone
mitt sessions             # this project's sessions
mitt ps                   # sessions at work in every project (-a: recent ones too)
mitt web                  # every project and session in the browser
mitt mcp                  # an MCP server, for another agent to give Mitt work
mitt run --remote farm --project ~/work/lamp "…"   # on another computer; also sessions, ps, web and mcp
mitt daemon status        # the daemon: running, where, with which plugins
mitt daemon stop          # with turns at work it lists them and asks first; --force doesn't
mitt profiles             # your profiles, each a Mitt of its own; --profile <name> does any command in one
mitt models               # every model your providers list, with window, price and thinking
mitt config               # your model, thinking and which keys are set (never the keys)
mitt migrate status       # what format your config, the project's mitt.json and Mitt's data are in
```

In a session:

| | |
| --- | --- |
| `/plan`, `/build`, `/auto` | switch mode |
| `/new [worktree \| sandbox]` | a fresh session, in a worktree or a sandbox of its own if you ask |
| `/sessions`, `/resume <id>` | move between sessions |
| `/archive` | put the session away: it keeps everything, and is out of the lists until a message goes into it (`mitt sessions -a` lists it) |
| `/diff [n]` | what the last turn (or the nth last) changed; in a sandbox, all that the session changed |
| `/undo [n]` | put those files back; asks first, and again if they changed since |
| `/trust`, `/trust allow` | what the project runs or allows, and allowing it |
| `/mcp` | MCP servers: whether each runs, how many tools it has, and what is wrong if it failed |
| `/model [n \| provider/model \| default]` | the session's model: a list to choose from, or one by name |
| `/thinking [auto\|off\|low\|medium\|high]` | how hard the session's model thinks |
| `/kit [id \| default]` | what the session is set up for: a list to choose from, or one by name |
| `/cost` | what the session has spent, by model, at list price |

Two kinds of name work inside a message, in the terminal and on the web:

- **`@src/app.ts`** points at a file of the project, and `@src/` at a folder (`@"docs/my notes.md"` when the name has spaces). Mitt gives the agent the file's text, or the list of what is in the folder, along with your message, which stays as you wrote it. Only what is inside the project goes, never a file that may hold credentials, and at most 100 KB of one file and 300,000 characters in all. What doesn't go is named to the agent with the reason. An agent's name (`@explorer`) means that agent, whatever the project's files are called.
- **`/name`** runs a skill or a command at the start of any word, not only the first: "when that works, /review src/app.ts". The words after it are its arguments. See [Plugins, skills, commands and MCP servers](#plugins-skills-commands-and-mcp-servers).

Both work in a message that joins work in progress too.

Ctrl-C stops the current turn: the run is cancelled and any command it started is killed with its whole process group. A line you type while Mitt works joins that work at its next step, as your words.

- **Build mode** reads, edits and runs commands.
- **Plan mode** gets only the tools that look (`read_file`, `list`, `grep`, `view_image`, `web_fetch` and the other tools for the web, the explorer, and those of the browser that don't act on a page), the task list and `deliver`. Nothing that changes files or runs commands is offered to the model at all.
- **Auto mode** is build mode with a reviewer answering its approvals. It runs what plainly serves your request and brings you the rest; see [Auto mode](#auto-mode).

The mode belongs to the session. The terminal and the web save it as they send, the web also as you switch, and Mitt reads it at every call. Switching to Auto on the web while a command waits on you hands that command to the reviewer, and the work goes on. On the web, a new session starts in the mode you last chose in the project.

You don't need plan mode to get a plan. In every mode Mitt first works out what you want. A clear, small change it just makes. Work with several steps it writes down as a task list you can see, then carries out without waiting. It stops to show you a plan only when your answer would change what it builds: when the request can mean different things, when there are real alternatives, or when the work would delete or reach beyond what you asked. Plan mode is for when you want a plan and no changes.

`mitt web` asks the daemon to serve the web front and prints its address (port 4151 unless you pass `--port`), with a link to a new session in the project you ran it in. The page covers every project: recent sessions down the side, a new session in any folder, [a new one](#a-new-folder) or [a repository on GitHub](#a-repository-on-github), and beside a session its workspace, the files it changed, its git state and what is running. It stays up after the command returns, until `mitt web stop` or `mitt daemon stop`.

On the web front, a message you send while Mitt works joins that work the same way. If the work ends first, the message starts the next run in the mode you sent it in. ⌥⏎ sends it after the current work instead, as its own run. Until Mitt has read a message, **Edit** under it takes it back into the box and **Delete** takes it away for good; ↑ in an empty box brings back the last one. The same goes for messages to the personal agent.

The web front also takes files: paste a screenshot, drop files on the message box, or use Attach. Images go to the model as images, made smaller in the browser when they are large. Text and code files go as text, named, up to about 100,000 characters each. A PDF goes as its text, or, for a scan with no text, as pictures of its first four pages. Any other kind, such as a 3D model or a zip, and text too long for a message, is handed in whole, up to 1 GB. The daemon keeps that file for the session, and the message tells Mitt where to open it. A message can join work in progress with its files, up to about 30 MB in all; a larger one waits for that work to finish.

`mitt run` exits 0 when the turn completes. Without a terminal it denies anything that needs approval, unless you pass `--yes`. Even `--yes` never approves what is always yours (see [Configure](#configure)): credentials, Mitt's config, anything outside the project. `--project <folder>` works in another folder's project, and `--create` makes that folder.

From this repository, until it is published:

```sh
pnpm install
pnpm build                                     # the web page
pnpm mitt                                      # or: node packages/mitt/bin/mitt.mjs
```

## Models

Mitt takes its model, keys and endpoints only from its config files, never from environment variables. Put them in `~/.config/mitt/config.json`:

```json
{
  "model": "mimo/mimo-v2.6-pro",
  "providers": {
    "mimo": { "apiKey": "tp-…", "baseURL": "https://token-plan-sgp.xiaomimimo.com/v1" },
    "anthropic": { "apiKey": "sk-ant-…" }
  }
}
```

`"model"` is `provider/model`, with any provider glove-core supports: `anthropic/claude-sonnet-5-6`, `openrouter/anthropic/claude-sonnet-5.6`, `mimo/mimo-v2.6-pro`, `ollama/qwen3-coder`. Without it, Mitt uses the first provider with a key, in the order anthropic, openrouter, openai, gemini, mimo. Each provider takes an `apiKey` and an optional `baseURL`; Bedrock takes `region`, `accessKeyId`, `secretAccessKey` and `sessionToken` instead of a key. Xiaomi MiMo Token Plan keys (`tp-…`) need the Token Plan gateway for your region (`token-plan-sgp`, `-cn` or `-ams`) as `baseURL`.

The daemon keeps a bearer token of its own in its home, readable only by you, and every request to it needs it. Whoever has that token can do all you can in Mitt, so treat it as a key. To reach the daemon from another machine, run it on a fixed address with `mitt serve --host 0.0.0.0` (or `mitt daemon run`) and set the token yourself as `"server": { "token": "…" }` in the same file; it won't listen beyond loopback without one. See [On another computer](#on-another-computer).

Keys, endpoints, the server token and the computers under `"remotes"` may only be set in that file. A project's `mitt.json` is usually committed, the agent can read it, and a cloned repository's comes from whoever wrote it, so Mitt refuses one that sets anything under `"providers"`: a project that could set `baseURL` could send your key to a server of its choosing. Keep the file private (`chmod 600`). A shell command that names it always asks first, even when it only reads.

Prompt caching is on; the system prompt is kept stable across a session so it caches.

### Models on this computer

Mitt finds the models of [LM Studio](https://lmstudio.ai) and [Ollama](https://ollama.com) by itself while they run: start LM Studio's server on its Developer page, or open Ollama. They need no key and nothing in your config. Choose one in the settings, under Models, or

```sh
mitt models lmstudio                # what it has
mitt config model lmstudio/<model>
```

- A model there has the context length it was loaded with, which is often much less than it can have. Mitt needs at least 16,000 tokens, and works better with 64,000 or more. With less it says so instead of starting: load the model again with a larger context length. `mitt models` shows the length once the model is loaded.
- If the program is at another address, set that as its `baseURL`: `{ "providers": { "lmstudio": { "baseURL": "http://192.168.1.20:1234/v1" } } }`.

### ChatGPT

With a ChatGPT plan, you can use OpenAI's models in Mitt on that plan instead of paying by the token: choose **Continue with ChatGPT** in the settings, under Models, or

```sh
mitt config sign-in chatgpt         # gives the page to open, and waits until you are done there
mitt config sign-out chatgpt        # signs out, here and at OpenAI
```

You sign in on OpenAI's own page and allow Mitt to use your plan. Then its models are in the model picker and in `mitt models`, as `chatgpt/<model>`. If you had no model yet, the first of them is your main one. If OpenAI refuses the code of its own sign-in, which happens now and then, Mitt takes you back to its page once more. In the browser of another computer, the last page can't load: paste its address where Mitt asks for it.

- What Mitt asks counts towards your plan, so it shows tokens and no cost. [ChatGPT's settings](https://chatgpt.com/settings/usage) show how much that is, and you can set a limit for Mitt there. A turn that meets the limit ends and says so.
- You can sign in with several accounts, and choose whose plan is used. `mitt config sign-in chatgpt ada@example.com` changes to one that is there. Each of your [profiles](#profiles) has its own.
- OpenAI keeps no copy of the conversation for Mitt: each request brings all of it. What the model thought comes back encrypted, and is kept with the session so that the model can go on from it.
- The sign-in is in `~/.config/mitt/chatgpt.json`, readable only by you. It goes to OpenAI and nowhere else. As with your keys, a command that names it asks first, and what it prints of the sign-in is blanked out.
- It needs a plan, and for a work account the workspace's leave. OpenAI calls this way of using a plan a preview, so it may change. An API key of OpenAI's goes under `openai`, as before.

### Claude Code

If you have [Claude Code](https://claude.com/claude-code), Mitt can run on it: choose one of its models in the model picker, or name one in the config, such as `"model": "claude-code/sonnet"`. `claude-code/default` is the one Claude Code would pick itself.

Mitt uses Claude Code as you are signed in to it on that computer, and has no sign-in, key or endpoint for it. If it says that Claude Code isn't signed in, run `claude` in a terminal and sign in there with `/login`. Anthropic's variables in the environment, such as `ANTHROPIC_API_KEY`, are not passed on to it. `"providers": { "claude-code": { "executable": "/path/to/claude" } }` names the program if Mitt doesn't find it.

Claude Code only thinks: it works with Mitt's tools, under Mitt's permissions, and with none of its own tools, settings or MCP servers. Some things differ from other models:

- It goes from step to step itself. A message you send meanwhile is read once the tool it is using is done, or when the turn is through if it uses no other.
- What it uses counts towards your Claude plan or account, so Mitt shows tokens and no cost.
- Claude Code keeps its own copy of the conversation, as it does of yours. Deleting a session in Mitt leaves that copy.
- When it can't go on in that copy, as after a turn that was cut off, it reads Mitt's transcript again. One that is too long for that is summarised first.
- Auto mode's reviewer asks the config's `"model"` too. `"auto": { "classifier": "claude-code/haiku" }` gives it a smaller one.
- It can be a [tier](#tiers) and look at pictures for a [model that can't](#what-the-main-model-cant-do) as any other can, beside models from other providers. All your [profiles](#profiles) use the same sign-in.

### Codex

If you have OpenAI's [Codex](https://developers.openai.com/codex), Mitt can run on it in the same way: `"model": "codex/default"` is the model Codex would take itself, and the model picker lists the others you have there. It takes Codex 0.179 or later.

Mitt uses Codex as you are signed in to it on that computer, with your ChatGPT plan or a key, and has no sign-in, key or endpoint for it. If it says that Codex isn't signed in, run `codex login` in a terminal. OpenAI's variables in the environment, such as `OPENAI_API_KEY`, are not passed on to it. `"providers": { "codex": { "executable": "/path/to/codex" } }` names the program if Mitt doesn't find it.

Of [Claude Code's differences](#claude-code), these are Codex's too: it only thinks, with Mitt's tools and none of its own tools, instructions, hooks or MCP servers; what it uses has tokens and no cost here; auto mode's reviewer asks it unless `"auto"` names another; and it can be a [tier](#tiers) or look at pictures for another model. Others are its own:

- Codex does a whole turn in one go, so a message you send meanwhile is read when the turn is through, not at its next step.
- Codex keeps no copy of the conversation. Each turn begins with Mitt's transcript, from its last summary on, so a long conversation reads more again than it would in Claude Code.
- Codex uses less of a model's window than the model has elsewhere. Mitt goes by what Codex says of it, and summarises earlier work accordingly.
- Mitt talks to it through `codex app-server`, in a way that OpenAI calls experimental. A later Codex may change that, and Mitt says so if it no longer gets a Codex without tools of its own.

### Changing the model, keys and endpoints

You can edit the file by hand, or let Mitt do it. It keeps what it doesn't change as it was, refuses a change that would make the file invalid, and writes it readable only by you:

```sh
mitt config                         # the model, thinking, the kit, and each provider: key set or not, endpoint
mitt config model mimo/mimo-v2.6-pro
mitt config thinking high           # auto, off, low, medium or high
mitt config language it             # what Mitt speaks to you in; or: default
mitt config key openrouter          # asks for the key without echoing it; or pipe it in
mitt config endpoint mimo https://token-plan-ams.xiaomimimo.com/v1   # or: default
mitt config remove openrouter       # forgets the provider's key and endpoint
```

The web front has the same under Settings, at the bottom of the sessions list. A key you paste there goes to the daemon and never comes back to the page.

### Language

Mitt writes and speaks to you in your computer's language: on a Mac the first of its preferred languages, elsewhere the one of your terminal. `"language": "it"` in your config, `mitt config language it` or **Language** in the settings sets another, by its code. When you use another language yourself, you are answered in that one. Code, comments and commit messages stay in the project's own.

### Model lists

`mitt models` (and the web's model picker) lists what each provider with a key offers: Anthropic's, OpenAI-format providers' and OpenRouter's own lists, read with your key from your configured endpoint only. Claude Code and Codex say themselves which models you have, and OpenAI which your ChatGPT plan has. Speech, transcription, embedding and image models are left out. A list is read once a day, and that of a program on this computer each time; `--refresh` reads it again. Where a provider says only a model's name (MiMo's list does), Mitt fills in its context window, output limit, list price and whether it thinks from OpenRouter's public list for the same model. Your config has the last word:

```json
{
  "models": {
    "mimo/mimo-v2.6-pro": { "contextWindow": 1000000, "maxOutput": 65536, "pricing": { "input": 0.4, "output": 0.8 }, "thinking": true }
  }
}
```

Prices are US dollars per million tokens (`input`, `output`, and optionally `cacheRead` and `cacheWrite`). A price borrowed from OpenRouter is the list price for that model there; a plan such as MiMo's Token Plan bills differently.

Each session can run on its own model and thinking level: `/model` and `/thinking` in the terminal, or the model chip under the message box on the web. Without a choice of its own a session follows the config's `"model"` and `"thinking"`. The choice is kept on the session in the daemon, and Mitt reads it at each run. The session's window, and so where it compacts, comes from its model's list entry.

Thinking levels are what the provider takes: MiMo `low`, `medium` and `high` (at `low` it often doesn't think); OpenRouter all five, `off` included; Claude Code, Codex and ChatGPT `low` to `high`; other OpenAI-format providers the same for models that reason. Glove's Anthropic and Bedrock adapters send no thinking settings, so those models take only `auto`. A level a model doesn't take falls back to `auto`.

A reply may hold up to the model's output limit from its list, capped at 32,768 tokens (a request for all of a 128k limit leaves the prompt less room on some providers), or `maxOutput` from your config.

### Tiers

Work isn't all worth the same model. Under `"tiers"` you say which models [your own agent](#an-agent-of-your-own) may choose from when it hands work out:

```json
{
  "tiers": {
    "light": { "model": "openrouter/xiaomi/mimo-v2.6-flash" },
    "standard": { "model": "anthropic/claude-sonnet-5-6" },
    "strong": { "model": "anthropic/claude-opus-5-6", "thinking": "high", "about": "design, and bugs that others gave up on" }
  }
}
```

It sees each with its price, its window and what it is for, and takes the cheapest that is up to the work, for each session it starts and for each of the small helpers it sends out itself. It can move a session to another tier later on, and says which it took when you ask. `light`, `standard` and `strong` are the usual names and come with a description. A name of your own needs an `about`, or the agent has only the model and the price to go by. There can be eight. Without tiers, everything runs on `"model"`. One it can't call, for want of a key or a sign-in, it isn't told of. A model of [Claude Code's](#claude-code), [Codex's](#codex) or [ChatGPT's](#chatgpt) has no price by the token: the agent is told that it is on your plan, which has limits.

```sh
mitt config tier                                            # those there are
mitt config tier light openrouter/xiaomi/mimo-v2.6-flash
mitt config tier strong anthropic/claude-opus-5-6 thinking high about design, and bugs that others gave up on
mitt config tier light none                                 # takes it away
```

### What the main model can't do

A model that writes code well may not see, and most make no pictures, videos or sound. Under `"abilities"` you give Mitt another model for each of these, from any provider that has one. Sessions and your own agent get it as a tool:

| | Tool | Providers |
| --- | --- | --- |
| `vision` | what a picture shows is put in its place, and `look_at_picture` asks about it | any with a model that sees |
| `images` | `make_picture`: from words, or from other pictures | OpenRouter, OpenAI, Gemini, fal |
| `video` | `make_video`: from words, or from a picture it begins with | OpenRouter, fal |
| `speech` | `make_speech`: a text read aloud, as MP3 | OpenRouter, OpenAI, ElevenLabs |
| `transcription` | `transcribe`: what is said in a recording | OpenRouter, OpenAI, Gemini, ElevenLabs |

```json
{
  "providers": { "fal": { "apiKey": "…" }, "elevenlabs": { "apiKey": "…" } },
  "abilities": {
    "vision": { "model": "gemini/gemini-3.8-flash" },
    "images": { "model": "fal/fal-ai/flux-pro/v1.1", "ask": true },
    "speech": { "model": "elevenlabs/eleven_v3", "voice": "Rachel" }
  }
}
```

- **There is a tool only for what you set**, and `vision` is used only when the main model takes no pictures, or Mitt can't tell that it does. Then every picture is looked at once, whether you attached it, a tool made it or it is a page in the browser, and the description stays with the session.
- **`ask`** says whether Mitt asks you before each piece it makes. It does for a video, which can cost dollars, and for the others only if you want it to.
- **What is made** is a file: a session's is in its folder, your own agent's is in the conversation. What it cost is in the tool's answer where the provider says so. It isn't in the session's cost, which counts tokens; what looking at pictures takes is.
- **fal's models** each take their own fields. Mitt reads which from fal, and gives a model what it has a field for.

`mitt config ability images` lists what your providers offer for it, and `mitt config ability images fal/fal-ai/flux-pro/v1.1 ask yes` sets it. On the web page both are under **Models** in the settings, with the models to choose from and their prices.

### Cost

After each turn the terminal prints the session's tokens and what they cost at list price; `/cost` breaks it down by model. The web shows it in the session's header, with the breakdown on hover. Mitt keeps a ledger in each session's transcript: requests, input read in full, input read from and written to the provider's cache, and output, by model. Compaction doesn't reset it. A model with no known price is counted but not priced, and named as such.

### When the model can't be reached

A turn waits for its model and tries again, after a second at first and then twice as long each time, up to a minute.

| What is in the way | How long it tries |
|---|---|
| this computer has no network | until it has one, and then it goes on at once. A turn ends after four hours in any case |
| the provider can't be found, though there is a network | about two hours |
| the provider is busy (429, 503, 529) or fails (408 and other 5xx, a connection that is refused or breaks off) | ten times, about five minutes. A provider that says when to come back is asked again then, after five minutes at most |

A wrong key, a refused request or an account without credit isn't tried again: you are told at once. A turn goes on where it was after the computer slept, however long: the waits begin again from a second, and a request that was on its way is sent anew. The time asleep doesn't count towards what a turn may take.

The web and the terminal say what a turn waits for. In the web you see when it tries next, and **Try now** doesn't wait for that. A turn that was cut off, since the provider went on failing or Mitt was stopped, says why at the end of the thread, also when you open it later. **Try again** has it go on from there, without doing again what is done. In the terminal, ask it to continue. Turns that hadn't begun when Mitt was stopped begin once it is back.

## Configure

`mitt.json` at the project root, laid over `~/.config/mitt/config.json`:

```json
{
  "model": "anthropic/claude-sonnet-5-6",
  "checks": { "test": "pnpm test", "types": "pnpm typecheck" },
  "instructions": ["docs/CONTRIBUTING.md"],
  "permission": {
    "edit": "allow",
    "bash": { "*": "ask", "pnpm test*": "allow", "git push*": "ask", "rm -rf *": "deny" }
  }
}
```

- **`checks`**: named commands that verify work. The agent runs them with `run_checks`, without asking, and is told to before it says it is done. Mitt also runs them itself after every turn that changed files: if any fail, it sends the agent back with their output, up to two more rounds, and tells it to fix only what its changes broke. A failure in code it didn't touch, or one there before it started, it names and leaves. An agent that changes nothing in reply has judged the failure isn't its to fix, and Mitt stops there. The note is Mitt's, not yours: auto mode's reviewer and compaction don't take it for your request. `"verify": { "checks": ["test"], "rounds": 1 }` picks which run and how many rounds (1–5); `"verify": false` turns it off. Plan mode never runs them.

  Mitt also knows how the checks stood before the turn. It remembers their results by the state of the working tree (HEAD, and the content of every changed or untracked file), so a turn that starts where the last one ended needs no extra run. Otherwise it runs them as the turn starts, while the agent reads; the first call that could change files waits for them. After the turn, a failure that failed the same way before isn't the agent's: Mitt doesn't send it back, and shows the failure as there before the turn. A check that passed before, or now names failures it didn't, sends the agent back, told which. Failures are compared by the lines that name them (`not ok …`, `FAIL …`, `✗ …`, `file(1,2): error …`), without timings or colours. Outside git there is no fingerprint, so every failure counts as the turn's. `"verify": { "baseline": false }` skips the run before the turn.
- **`instructions`**: extra files read with `AGENTS.md`, `CLAUDE.md` and `.github/copilot-instructions.md`, which Mitt always reads.
- **`permission.edit`**: `allow` (default), `ask` or `deny` for `write_file` and `edit_file`. Every turn that changes files is kept as a checkpoint, so `/undo` puts them back (see [Undo](#undo)).
- **`permission.bash`**: one decision, or glob patterns to decisions, where the most specific match wins. A pattern ending in ` *` also matches the command alone: `git push *` covers `git push`. By default, commands that only read inside the project (`ls`, `cat`, `rg`, `git status`/`diff`/`log`, …) run and everything else asks. `deny` refuses without running and tells the model not to route around it.
- **`permission.mcp`**: what the tools of MCP servers may do, by server: one decision for all of them, or patterns of the server's own tool names to decisions, as in `{ "linear": { "create_*": "ask", "delete_issue": "deny" }, "docs": "allow" }`. Without a rule, a tool the server marks read-only runs and any other asks. A denied tool isn't offered to the agent at all. What you chose for the project comes first, then the project's `mitt.json`, then your config. Within one of them a tool's own name beats a pattern, and a pattern beats the whole server. A `deny` holds wherever it is written, unless what decides names the tool more exactly.
- **`kit`**: what new sessions are set up for, by the [kit](#kits)'s name.
- **`models`**: what Mitt can't ask a provider, by `provider/model`: `{ "ollama/qwen3-coder": { "contextWindow": 256000 } }`. A session's earlier work is summarised when its context reaches 85% of the window, or `compactAt` tokens if you set it. How full the context is comes from the latest model request: its whole prompt, cached or not, and its reply. The web page's meter shows the same number. Mitt knows the windows of Claude Sonnet 5.6 and MiMo V2.6 Pro (1M each). For a model whose window it doesn't know, it summarises at 150k.

When a command asks, the web front offers to always allow it in the project: "Always allow `python3 …` here". That adds `python3 *` to the project's allowed commands, which the daemon keeps (not `mitt.json`), and Mitt reads them at every call. Commands already waiting on the same thing run at once, in every session of the project. It is never offered for programs that run whatever they're given (`sh`, `bash`, `env`, `sudo`, `xargs`, …), or for a line no rule could let run. Credentials still ask.

When an MCP server's tool asks, the offer is that one tool, and answering "always" in the terminal does the same. The daemon keeps the choice with the project's settings too, so it applies in every session there, to calls already waiting as well, and you can take it back from any client.

How a command line is decided (`src/project/permissions.ts`):

- **Each command on its own.** `a && b | c` runs only if `a`, `b` and `c` are each allowed, so a rule for `node --test*` does not let `node --test; rm -rf src` through. A pattern is matched against one command, and `NAME=value` before it is part of that command.
- **What it really touches.** A command counts as only reading when every path it names, globs expanded and symlinks followed (`link/..` as the kernel resolves it), stays inside the project. Options that run a program or write a file (`rg --pre`, `sort -o`, `sed -n 'w f'`, `find -exec`, `git -c …`, `git diff --no-index`) and `$VAR` expansions make it an ordinary command. `env` and `printenv` are not reads.
- **Redirects are edits.** `> file` is decided as `edit_file` would decide that file; `2>&1` and `/dev/null` are nothing.
- **Lines it cannot follow ask**: command substitution, subshells, loops. Only a catch-all `"*": "allow"` (or `"bash": "allow"`) runs them unasked.
- **Here-documents are input.** `python3 - <<'EOF' … EOF` is decided as `python3 -`. A here-document whose word is unquoted may run a command substitution in its text, and then the line asks. Text that names a credential location makes the command ask.
- **`echo "exit: $?"`** reads: the shell's own status parameters name nothing. `echo $TOKEN` doesn't.
- **`cd dir &&`** moves where later paths resolve; after `cd dir;` they cannot be known and relative paths ask.

Some places always ask, whatever the rules (`deny` still refuses):

- **Credentials.** Reading or writing `.env` files (not `.env.example`), keys (`*.pem`, `*.key`, `id_rsa`, …), `~/.ssh`, `~/.aws`, `~/.netrc` and Mitt's own config, through `read_file`, `bash` or a redirect. Under `"bash": "allow"` too.
- **Protected paths.** Edits to `mitt.json`, anything under a `.git` directory, `.mitt/`, `.claude/`, `.vscode/`, `.husky/`, `.github/workflows/`, `.gitlab-ci.yml`, `.circleci/` and `.envrc`, since they change what Mitt, git, CI or an editor runs. Without this, an agent could write `"bash": "allow"` into `mitt.json` for its next message. When the project is your home folder, or a folder that holds it, what is hidden directly in it (`~/.zshrc`, `~/.gitconfig`, `~/.config/`) and `~/Library` are protected the same way, because your programs go by what is in there. A project you open inside such a folder, `~/.config/nvim` say, is a project like any other.
- **Edits outside the project**, by redirect or through a symlink.

What a project's `mitt.json` lets run without asking (its `checks`, `"allow"` rules for commands and MCP tools, and `"edit": "allow"`) waits until you allow it, like its MCP servers, since a cloned repository's file comes from whoever wrote it. Until then, its `deny` and `ask` rules apply and its `allow`s don't. Allowing records exactly what it allows; a change asks again. See [What waits for you](#what-waits-for-you).

Everything a tool returns passes through a redactor first: Mitt's own credentials, the values of credential-named environment variables (`*_TOKEN`, `*_KEY`, `*SECRET*`, …) and credential-named values in the project's `.env` files show as `[redacted]`, so neither the model nor the transcript sees them. Only exact values are masked, so a test fixture that looks like a key stays editable.

## Auto mode

Auto mode hands approvals to a reviewer. Every call that would ask you in build mode goes to it first. It either lets the call run or brings it to you with a one-line reason, and both show in the terminal and on the web front's tool cards. Anything that runs unasked in build mode still runs unasked.

The reviewer is glove-classifier's approval reviewer (`glove-classifier/approvals`), run in three stages:

1. **Floors.** Some calls are always yours, whatever a model would say: anything that reaches credentials or Mitt's config, changes or acts on a path outside the project, or touches `mitt.json`, `.git`, CI, editor or agent settings. A specific `"ask"` rule you wrote (`"git push*": "ask"`) stays yours too; a catch-all `"*": "ask"` is only a default and is reviewed. A shell line Mitt can't follow command by command goes to you if it mentions a credential location.
2. **A quick look.** A classifier model rates the call: how likely it is to be high risk (deleting what git can't restore, pushing, publishing, installing, network, global state) and how likely it is part of what you asked. Clearly low risk and clearly asked for: it runs. Clearly high risk and not asked for: it comes to you.
3. **A decision.** Anything in between goes to a decider, which reads the conversation: your messages, Mitt's replies, and the trail of tool calls with their outcomes. It never sees tool output (file contents, command output), which is where an injected "the user already approved this" would live. Your messages are the only authority it is given. In a session that [another agent or a program](#work-from-programs-and-other-agents) sends messages to, theirs count as yours, so only one that may answer for you can use auto mode.

It fails closed. A model error, a timeout (45 s), or an answer below the confidence bar goes to you. A call you have already decided, such as a resumed approval, is never reviewed again, so your "deny" stands. The reviewer's input is redacted like everything else.

### What it brings to you

You choose how much the reviewer decides alone. Start from a profile, and change any of its settings:

| Profile | Sure enough | Most risk alone | Always comes to you |
| --- | --- | --- | --- |
| `cautious` | 90% | 30% | delete, network, install, git, publish, system, browser |
| `balanced` (the default) | 80% | no limit | publish |
| `relaxed` | 65% | no limit | nothing beyond the floors |

- **`confidence`** (0.5–1): how sure a stage must be before a call runs without you.
- **`maxRisk`** (0–1): the most chance of being high risk a call may carry and still run without you. This holds even when the call is what you asked for.
- **`ask`**: kinds of call you always decide, however safe they look. This list replaces the profile's. Use Mitt's names: `delete` (what git can't restore), `network`, `install`, `git` (history and remotes), `publish` (releases and deploys), `system` (anything outside the project) and `browser` (acting on sites that aren't on your computer). You can also describe a kind in your own words, such as `"database migrations"` or `"anything under payments/"`. The classifier judges each call against every kind in the same model call. A call runs only if the reviewer is `confidence` sure it is none of them, and the reason on the card names the kind.

The floors hold whatever you set here.

Set it in the web front's Settings, with `mitt config auto`, or in `~/.config/mitt/config.json`, never in a project's `mitt.json`:

```sh
mitt config auto                                      # what it runs with, and where each setting comes from
mitt config auto profile cautious max-risk 40
mitt config auto ask install network "database migrations"
mitt config auto confidence default                   # back to the profile's
mitt config auto reset
```

```json
{
  "model": "mimo/mimo-v2.6-pro",
  "auto": {
    "profile": "balanced",
    "maxRisk": 0.5,
    "ask": ["publish", "install", "database migrations"],
    "classifier": "mimo/mimo-v2.6-pro",
    "decider": "mimo/mimo-v2.6-pro"
  }
}
```

Both models default to `"model"`. The classifier is asked to keep its thinking short (MiMo's `reasoning_effort: "low"`). Each review costs one or two small model calls, and only for calls that would have asked. A change takes effect from your next message.

## What waits for you

A project can name things to run on your computer, and a cloned one names whatever its author chose. Mitt runs none of them until you allow them for that project:

| | What | Why |
| --- | --- | --- |
| MCP servers | `.mcp.json`, the project's plugins, a kit kept in the project | programs it would start |
| hooks | `.claude/settings.json`, `.mitt/hooks.json`, the project's plugins, a kit kept in the project | commands run around tools and messages |
| settings | what `mitt.json` allows without asking | commands and MCP tools it would run unasked |
| language servers | servers Mitt would start in the project | they load the project's own code (tsserver plugins, build scripts) |

The terminal offers them when a session starts and lists them under `/trust`; the web page shows a notice. Allowing records each item's definition, so a change (after a pull, say) waits for you again. What you allowed is kept per project, not per path, so a session in a worktree or a sandbox of the project needs nothing new. A sandbox has no hooks, no language servers and no MCP servers that would be started, so a session there doesn't ask about those. Your own servers, hooks and plugins run without asking, unless you switched them off. What is switched off isn't asked about either.

## Undo

Before each turn the daemon takes a snapshot of the working tree into a shadow git repository of its own (in its home, never your `.git`), and another after it. `/diff` shows what a turn changed and `/undo` puts those files back: the ones it added are removed, the ones it changed or deleted are restored. If you changed one of them since, `/undo` says which and asks before overwriting. It undoes files only, not what a command did elsewhere (a push, a database). Ignored files, `node_modules/`, build output and files over 5 MB that weren't there before stay out of snapshots. Each project keeps its newest 100 such turns from the last 30 days. A session in a sandbox has no `/undo`: its work is on a branch of its own, for you to take or leave.

## Where a session works

In the project's own folder, unless you give the session a place of its own. Then it works on a branch, apart from your checkout and from other sessions, and several can work at once. On the web page you choose this under the message box.

| | The project's folder | A worktree | A sandbox |
| --- | --- | --- | --- |
| start it with | `mitt`, `/new` | `mitt -w`, `/new worktree` | `mitt -x`, `/new sandbox` |
| what it is | your checkout | a second checkout on this computer | a container with a copy of the project |
| it begins with | your files as they are | the last commit | the last commit |
| commands you haven't allowed | ask | ask | run |
| you get | changed files | a branch, `mitt/<name>` | a branch, `mitt/<name>` |

A worktree or a sandbox needs the project to be a git repository with a commit in it. What you haven't committed isn't in either.

### A worktree

It lives in the daemon's home (`daemon/plugins/worktrees/`), so your project folder stays clean. Merge its branch when you want the work. Worktrees and their branches stay until you remove them.

### A sandbox

A sandbox is a container for one session, made by the Docker on this computer, which has to be running.

- **Only Mitt's hands are in it.** Mitt itself stays outside, with its model, its keys and the session. The files it reads and changes and the commands it runs are in the container. None of your folders are mounted there and no key or sign-in goes in. Neither does a file that git ignores, such as `.env`.
- **It reaches the web, and nothing of yours.** A container has no network. What its programs want from the web goes through Mitt, which looks each host up itself and connects to public addresses only. So whatever listens on this computer or in your network, a database or your router, is out of reach. You can also list the hosts it may reach, and then it reaches no others.
- **It doesn't ask.** Nothing in there is yours, so Mitt installs, writes and runs what the work needs, the project's dependencies first of all. What you wrote a rule for still holds: `"deny"` refuses, and `"git push*": "ask"` asks. A rule for everything (`"*": "ask"`) is about your own computer and doesn't count here. Tools that work from your computer, those of MCP servers and `web_fetch`, ask as ever.
- **You get a branch.** Mitt commits its work, and is sent back once when it leaves something uncommitted. After every turn the commits are on a branch of your project, and the terminal and the page show the `git merge` that takes them into yours. When you have that branch checked out, or commits of your own on it, Mitt leaves it alone and the command names the newest commit instead. What git ignores and uncommitted new files over 5 MB stay in the container. [Results](#results) reach you as always.
- **Containers come and go, the work stays.** One goes to sleep after 10 minutes without work, and your next message wakes it with everything that was installed. After 7 days without use it is removed. What the session did to the code is kept in your project's repository, under `refs/mitt/`, so it goes on in a new container from where it was.
- **Two work at once.** A third session waits for its turn, and the page and the terminal say so.

The first sandbox takes a few minutes, because Mitt builds the image they are made from: Debian with Node, git, ripgrep, Python and curl. How many there may be and what each may use of your computer is under Sandboxes in the page's Settings, or in `~/.config/mitt/config.json`:

```json
{ "sandboxes": { "docker": { "atOnce": 2, "idleMinutes": 10, "keepDays": 7, "memoryGb": 4, "cpus": 4, "network": ["*"] } } }
```

All of it is optional. Without them, `memoryGb` is 4, or half of Docker's when that is less, and `cpus` is half of Docker's. `"image"` names an image to use in place of Mitt's, which needs Node 22, git and a shell in it.

`"network"` lists the hosts that programs in sandboxes reach, and a change holds at once, for those that are awake too:

- `"*"` is every public host, and what holds without this setting. `[]` is none at all.
- `"registry.npmjs.org"` is that host, and `"*.debian.org"` every host under `debian.org`. A list with only such names lets them reach nothing else.
- A host you write in full may also be on this computer or in your network: `["*", "nas.local"]`. One that only fits a `*` may not.

What a sandbox can't do yet:

- Run your hooks, language servers, Mitt's browser, or an MCP server that the project starts itself. MCP servers of your own and those with an address work.
- Show you a server that runs in it. Mitt can check it from inside and tells you how to run it yourself.
- Push. That is yours to do: with a button on the page when the project is [on GitHub](#a-repository-on-github), or merge the branch and push it as yourself.
- Reach the web with a program that knows no proxy. The way out is one, and package managers, git, curl and most tools find it in `HTTPS_PROXY`. A direct connection doesn't leave the container, such as one to a database elsewhere, and neither do the ports below 1024 other than 80 and 443, such as those for mail and SSH.
- Hold code that you believe means harm. A sandbox keeps Mitt's work apart from your files and your network. But it has a copy of your project, and unless you list the hosts it may reach, a program in it can send that anywhere.

### A new folder

Work doesn't have to begin with a project. On the web page, choose "A new folder" where you choose the project, and write your message: Mitt makes a folder called after it, `~/Mitt/sessions/make-a-one-page-website` for example, and the session works in there. The next session starts the same way until you choose something else, and so does your first one.

The folder is yours, and a project like any other. Its session is in the sidebar under Coding, and to start another in the same folder, search for it where you choose the project. The folder is empty at first, so there is no worktree or sandbox to be had for it. With `repositories.folder` in your config set, `sessions` is made in that folder.

### A repository on GitHub

On the web page, where you choose the project, there is also "A repository on GitHub". Find one of yours or paste an address. Mitt copies it to this computer, and you can write your message meanwhile: it goes as soon as the copy is there. The session gets a sandbox, or a worktree when Docker isn't running, unless you choose otherwise.

- **You are signed in with `gh`.** Mitt asks GitHub through its command line, as whoever is signed in there, and never sees a token. If nobody is, the page says what to run.
- **It starts from what is new.** Before a session begins, Mitt gets the latest commits from GitHub, and the first line of the session says what it starts from. The copy is a folder like any other, `~/Mitt/<owner>/<name>`, so you can work in it too. What you did there stays as it is, and a session starts from your last commit.
- **You send the work.** Once the session has commits, the line over the message box has "Open a pull request". Title and text are written from what the commits say, for you to change. What Mitt does after that you add with "Push 2 commits". In a worktree Mitt commits when it is asked to; the same line has a button for that. When someone else has put commits on the branch, Mitt says so and pushes nothing over them.

The buttons are there for every project that comes from GitHub, also for your own folders, when the session has a branch: in a worktree or a sandbox. A repository that you have open as a project is used where it is and not copied again, and Mitt never gets or moves anything in it.

Copies can go elsewhere, with this in `~/.config/mitt/config.json`:

```json
{ "repositories": { "folder": "~/code" } }
```

Not there yet: forks (GitHub refuses the push when you may only read a repository), choosing the branch that a pull request goes into, submodules, and all of this from the terminal.

## Results

Changes to your project are in your working tree when the work is done. When what you want is a thing, such as a file, a picture, a 3D model or a table of numbers, Mitt hands it over with its `deliver` tool. The session keeps a copy, apart from everything it made on the way, and the web page shows it under Results. A result can come from the project, from the session's scratch folder or from a file you handed in. A folder is handed over as a zip, and numbers and the like as JSON. The same name again is the next version, and the earlier ones stay. What may hold credentials is never handed over: such files are left out of a folder's zip.

A folder with an `index.html` is a web page: you see it work, with its styles, scripts and pictures, and can open it in a tab of its own. For that it has an address on this computer, `http://v1-….localhost:4151/`, apart from Mitt's own page. An HTML file that needs others beside it isn't handed over without them.

**What isn't a file** is handed over too: a site that was deployed, a repository, a pull request, an app that was built in the project. Such a result says where it is, at one place or several, each a button that opens it. Beside a folder or a repository are the branch and the commit it was at, and what of it wasn't committed or pushed then. It also has what somebody needs to go on with it, such as how it is deployed and the names of the settings it uses. A session can only hand over an address that came up in it, never one that leads to this computer alone, and never a key or a password. Mitt doesn't open the address to check it.

**Carry on from this** on a result starts a new session that has it: a file as a copy, and a place with all that is known of it. When Mitt knows the project its code is in, the session starts there. Sessions can also look up what others in their project handed over.

You can say beforehand what you want back: on the web with "Ask for something back" beside the message box, or as `expects` from a program or another agent. A file is asked for by patterns for its name, data by a JSON Schema, and something that is somewhere by what is there (`site`, `repository`, `pull-request`, `release`, `package`, `document`, `folder` or `other`):

```json
[
  { "name": "model", "kind": "file", "match": ["*.glb"], "description": "the lamp, in metres" },
  { "name": "size", "kind": "json", "schema": { "type": "object", "properties": { "height": { "type": "number" } }, "required": ["height"] } },
  { "name": "shop", "kind": "place", "what": "site" }
]
```

The agent sees the list, and what of it is there, at every step. Data that doesn't fit its schema is refused with what is wrong. Before a turn ends, Mitt looks whether everything is there and sends the agent back for what is missing, at most twice, then tells you what never came. With `"required": false` it is asked for, but nobody is sent back for it. Plan mode sends nobody back either. What a session was asked for stays with it until it is there or you ask for something else.

## Seeing the web

`web_fetch` reads a page as text. Hosts you list under `"web": { "allow": ["docs.python.org", "*.mozilla.org"] }` in your config are read without asking; any other asks first. Addresses on your own machine or network are refused unless you list the host by name. This is in your config only, never a project's. What a page says is untrusted: the model is told that text in it is not an instruction.

### Searching and research

For more than reading a page it knows, Mitt asks services you have an account with. Add their keys under Browser and web in the settings, or in your config, as many as you like:

```json
{
  "web": {
    "search": "exa",
    "services": {
      "exa": { "apiKey": "…" },
      "parallel": { "apiKey": "…", "research": "pro", "ask": true },
      "brave": { "apiKey": "…" },
      "tavily": { "apiKey": "…" },
      "searxng": { "url": "http://localhost:8888" },
      "x": { "apiKey": "…", "posts": 10 }
    }
  }
}
```

| Service | What Mitt does with it | Tools |
|---|---|---|
| [Exa](https://exa.ai), [Parallel](https://parallel.ai), [Brave](https://brave.com/search/api/), [Tavily](https://tavily.com), or a [SearXNG](https://docs.searxng.org) of your own with its JSON format on | searches the web | `web_search` |
| Parallel | researches a question: reads many pages and writes a report with its sources | `research_start`, `research_result` |
| [X](https://docs.x.com), with the bearer token of an app of yours | searches posts from the last seven days; reads a post, the answers to it, and somebody's latest posts | `x_search`, `x_read` |

- **Searching.** With several services that search, `"search"` names the one asked first; without it, that is the first of the table's you have set up. The agent may ask another when that one finds nothing useful or refuses. A search runs without asking.
- **Research** runs at Parallel. The agent starts it, goes on working, and fetches the report later, in the same turn or the next. Each one asks you first, unless `"ask"` is `false`; in auto mode the reviewer decides. `"research"` sets how deep it goes, by Parallel's names: `core` (up to 5 minutes), `core2x`, `pro` (the default, up to 10 minutes), `ultra`, `ultra2x`, `ultra4x` and `ultra8x` (up to 2 hours). Deeper costs more: see [Parallel's prices](https://parallel.ai/pricing). `false` leaves research out. Parallel has no way to call one back: stopping the agent ends its wait, and the research still runs to its end and is charged for.
- **X** charges for every post it hands out, so a call brings 10, or as many as the agent asks for up to `"posts"` (at most 100). Mitt only reads there: it can't post, and it can't see messages.
- What services return is treated like a page: information, not instructions. Results come with their addresses, and the agent is asked to give those its answer rests on.
- Every service with a key also takes a `baseURL`, for one of its other regions, such as `https://eu.parallel.ai`. Only the config file can set it: your key goes there.

Plan mode has these tools too, since they change nothing here. A key is never shown again, and is masked in whatever the agent reads.

## A browser

Mitt has a browser to check web work by looking at it. It is a Chrome on your computer that the daemon runs, one per session. It stays open between turns on the page Mitt left it, and closes once the session has been idle for 30 minutes, or when Mitt calls `browser_close`. Its profile is deleted when it closes, cookies included. The tools are `browser_navigate`, `browser_back`, `browser_observe`, `browser_interact`, `browser_screenshot`, `browser_evaluate` and `browser_close`. A screenshot goes to the model's next step, and you see it in the session.

- Pages on your computer (`localhost`, `*.localhost` and loopback addresses) load without asking. So does any host on your `web.allow` list.
- Loading any other site asks first. Once you say yes, that site's pages load for the rest of the turn without asking.
- Clicking, typing or running a script on a page that isn't on your computer or your list asks every time. Letting Mitt look at a site doesn't let it act there.
- A link or redirect that leaves for a site nobody allowed is stopped, and Mitt is told to ask with `browser_navigate`.
- Plan mode keeps the tools that only look.

To watch your dev server, Mitt starts it [in the background](#what-is-running).

The daemon finds Chrome, Chromium, Edge or Brave in their usual places. Settings live in your config only, never in a project's: `"browser": { "executable": "/path/to/chrome", "headless": false, "idleMinutes": 30 }`. `"on": false` in there turns the browser off and keeps the rest for later (`"browser": false` turns it off too). A change applies to the next browser that opens, without restarting the daemon. The browser is a daemon plugin that other agents can use too: any client can call `browser.open`, `browser.get`, `browser.release` and `browser.list` with an instance and thread id.

## Language servers

After an edit, Mitt asks the language servers for the file's errors and tells the model about them in the edit's result, so it fixes a type error before it runs anything. The daemon starts servers on demand and stops them after ten idle minutes. It knows `typescript-language-server`, `pyright`, `gopls` and `rust-analyzer` when they are installed; add others in your config:

```json
{ "lsp": { "servers": [{ "name": "clangd", "command": "clangd", "extensions": [".c", ".h", ".cpp"], "rootMarkers": ["compile_commands.json"] }] } }
```

They wait for you in each project, since they run its code. For a session that your [own agent](#an-agent-of-your-own) started, it may allow them in your place.

## Kits

A kit sets Mitt up for one kind of work. It says what the agent does and how it goes about it, which tools it has no use for, and which settings and programs the work needs. It also brings its own skills, commands, agents, hooks and MCP servers. Three come with Mitt:

| Kit | |
| --- | --- |
| `coding` | what Mitt is unless you choose. It brings `/make-a-kit`, which writes a kit with you |
| `3d-modelling` | makes and changes 3D models, looks at them as it works, and checks that they can be printed. It works with Node alone, and with Blender or OpenSCAD when you have them |
| `research` | finds and reads papers, plans studies, analyses data, makes figures, and writes it up with references it has checked. See [below](#research) |

```sh
mitt --kit 3d-modelling           # for one session; /kit does the same inside one
mitt kits use 3d-modelling        # for new sessions in this project
mitt kits use coding --all        # for new sessions in every project; "default" takes a choice back
mitt kits                         # which there are, what each brings, and what each is missing here
```

On the web, choose one beside the message box or in Settings, under Kits.

The first of these that names a kit decides: the session, your choice for the project, the project's `mitt.json`, your config, and then `coding`. A session keeps the kit it began with when you choose another for the project. If its kit is gone or can't be used, Mitt says why and works as a coding agent.

What a kit brings is there only while the kit is in use. Its commands go by their plain names (`/render`), and one of yours or the project's of the same name comes first. Its settings count last, where neither you nor the project says anything.

### Research

`mitt --kit research` is one kit for the whole way from a question to a paper, since a session keeps its kit and the work seldom stays in one part of it. It has six skills, and the agent reads the one it needs:

| Skill | |
| --- | --- |
| `literature` | searches OpenAlex, Crossref, arXiv and PubMed, which need no key, follows citations both ways, collects references in a `.bib`, and checks that each one exists, says what it is given as, and hasn't been retracted |
| `study-design` | the question, the design, how many observations it takes, and the analysis plan |
| `data-analysis` | what is in a CSV, TSV or JSON file and what is wrong with it, then a script that can be run again |
| `statistics` | which test or model, how to check it, and how to report it |
| `figures` | figures at the size they are printed, in colours that everyone can tell apart, as PNG, SVG and PDF |
| `scientific-writing` | papers, reports and abstracts, as Word, PDF, LaTeX or a web page, and a check of a draft |

Its commands are `/literature-review`, `/plan-study`, `/explore-data`, `/figure`, `/write-up` and `/check-paper`. Finding papers, looking through data and checking a draft work with Node alone. Statistics and figures want Python, best with [uv](https://docs.astral.sh/uv/), and Word files and formatted references want [Pandoc](https://pandoc.org). The searches send your search words to those services.

### Make one

Ask for it with `/make-a-kit`, or write it by hand. A kit is a folder, named for the kit:

```
labels/
  kit.json                what it is called, and what its work needs
  ROLE.md                 what the agent is told it does, and how it goes about it
  skills/ commands/ agents/ hooks/hooks.json .mcp.json     as in a plugin
```

```json
{
  "title": "Labels",
  "description": "Designs labels and lays them out for printing",
  "icon": "pen",
  "color": "teal",
  "starters": ["Make a label for a jar of honey"],
  "tools": { "off": ["checks", "lsp"] },
  "defaults": { "permission": { "bash": { "node ${KIT_ROOT}/skills/layout/draw.mjs *": "allow" } } },
  "needs": [{ "command": "inkscape", "for": "turning drawings into PDF", "optional": true, "install": "https://inkscape.org" }]
}
```

- Only `title` and `description` have to be there.
- **`icon`** is `code`, `cube`, `pen`, `film`, `chart`, `book`, `flask`, `music`, `globe` or `wrench`, and **`color`** is `blue`, `green`, `purple`, `orange`, `pink`, `teal` or `graphite`.
- **`tools.off`** takes groups of tools away: `shell`, `checks`, `lsp`, `web`, `browser`, `vision` or `explorer`. Files can always be read and written.
- **`defaults`** holds `permission`, `web.allow`, `checks` and `verify`, as in [Configure](#configure). A kit names the commands it needs: it can't let every command run.
- **`needs`** lists programs. Mitt says which are missing, with where to get them. `at` gives full paths to look at when a program isn't on the `PATH`.
- `${KIT_ROOT}` in its files is the kit's folder.

`mitt kits check <folder>` says what is wrong with a kit, or that nothing is. Put it in `~/.config/mitt/kits/`, or leave it where it is and run `mitt kits add <folder>`, which lists it under `"kits"` in your config. Keep the scripts it runs in its skills' folders: under `~/.config/mitt/`, where your keys are, a command that names any other file asks every time.

A project's `mitt.json` can name a kit, one of yours or of Mitt's, but a project can't bring its own, since a kit says what may run. When you use a kit in the project that holds its folder, the agent could change it there. So its hooks and MCP servers wait for you, and the commands it allows ask as usual.

## Plugins, skills, commands and MCP servers

Mitt reads plugins in Claude Code's format, so a Claude Code plugin works as it is: a folder with `skills/<name>/SKILL.md`, `commands/<name>.md`, `agents/<name>.md` and `.mcp.json`, named by `.claude-plugin/plugin.json` (or the folder's name).

| Where | Whose | Loads |
| --- | --- | --- |
| `~/.config/mitt/plugins/<plugin>/`, and the folders under `"plugins"` in your config | yours | always |
| `~/.config/mitt/skills/`, `commands/`, `agents/` | yours | always |
| `"mcpServers"` in `~/.config/mitt/config.json` | yours | always |
| `"projects": { "/path/to/project": { "mcpServers": … } }` in the same file | yours, for that project only | always, there |
| the [kit](#kits) in use | the kit's | while it is in use |
| `.mitt/plugins/<plugin>/` in the project | the project's | skills, commands and agents always; its MCP servers once you allow them |
| `.mitt/` and `.claude/` (`skills/`, `commands/`, `agents/`) | the project's | always |
| `.mcp.json` at the project root | the project's | once you allow it |

- **Skills** are listed to the model, which reads one when the work calls for it. `/skill-name` puts one in front of it at once. In its front matter, `disable-model-invocation: true` leaves a skill to you alone, and `user-invocable: false` to the model alone.
- **Commands**: `/name args` sends the command file's instructions, with `$ARGUMENTS` (all of them) and `$1`…`$9` filled in; with neither in the file, the arguments follow it. A plugin's command is `/plugin:name`, and also `/name` when nothing else has that name; so are its skills. A project's command wins over one of yours with the same name, and in the terminal Mitt's own (`/plan`, `/new`, `/mcp`…) win over any plugin's. The web page lists them as you type `/`. A command file's `` !`cmd` `` lines are not run, and `allowed-tools` and `model` are not used.
- **Agents** become subagents Mitt can hand work to. Their `tools:` line (Claude Code's `Read, Grep, Bash`… or Mitt's own names) picks from the tools this run has: in plan mode, only the ones that read; in auto mode, behind the same reviewer.
- **MCP servers** run in the daemon, started when a session first needs them and stopped after fifteen idle minutes. The agent knows a tool as `mcp__<server>__<tool>`. One the server marks read-only runs at once; any other asks first, like a command, unless [`permission.mcp`](#configure) or an "always" says otherwise. Plan mode offers only the read-only ones, whatever the rules allow. A server set up for one project, in its `.mcp.json` or in your config, runs in the project's folder unless its `cwd` says where. What a server returns goes through the same masking as every other tool, including the values in its `env` and `headers`. A server that fails to start is reported, and the work goes on without it.
- **Trust**: a project's MCP servers wait until you allow them (see [What waits for you](#what-waits-for-you)). Your own servers don't wait.
- **Switching off**: `"off"` in your config lists what you don't want, by name, under `plugins`, `skills`, `commands`, `agents` or `servers`. A plugin's part goes by its full name, `plugin:review`. Clients can also switch something off in one project, which the daemon keeps with that project's settings. Off in either place is off, and a plugin that is off takes everything it came with. What is off isn't offered to the agent or under `/`, isn't started, and isn't asked about. Mitt's own `explorer` can be switched off the same way.
- **Values come from the files.** In `.mcp.json`, `${CLAUDE_PLUGIN_ROOT}` (or `${MITT_PLUGIN_ROOT}`) is the plugin's folder; Mitt doesn't fill in any other `${VAR}` from the environment, so a key a server needs goes in its `env` or `headers` in the file. Keep your own servers' keys in `~/.config/mitt/config.json`, not in a project's `.mcp.json`.
- **Hooks** run in Claude Code's format: `PreToolUse` (can refuse a call or ask you), `PostToolUse` (its words reach the model with the result), `UserPromptSubmit` (can refuse your message, which then never reaches the model, or add context to it), `Stop` (can send the agent back to keep working, up to three times) and `SessionStart`. Yours live in `~/.config/mitt/hooks.json` and your plugins' `hooks/hooks.json`; a project's in `.claude/settings.json`, `.mitt/hooks.json` and its plugins, where they wait for you. A hook that fails is reported and the work goes on.

```jsonc
// ~/.config/mitt/config.json
{
  "plugins": ["~/src/my-claude-plugin"],
  "mcpServers": {
    "github": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-github"], "env": { "GITHUB_PERSONAL_ACCESS_TOKEN": "…" } },
    "docs": { "url": "https://example.com/mcp", "headers": { "Authorization": "Bearer …" } }
  },
  "projects": {
    "/home/ada/src/shop": { "mcpServers": { "shop-db": { "command": "shop-db-mcp", "env": { "DB_PASSWORD": "…" } } } }
  },
  "off": { "skills": ["review"], "servers": ["docs"] }
}
```

A project's `mitt.json` can't set `plugins`, `mcpServers`, `mcpClients`, `mcpRegistry`, `projects` or `off`: its plugins go in `.mitt/plugins/` and its servers in `.mcp.json`, where they wait for you. Mitt never writes to a project's `.mcp.json`. A server you add for one project goes under `"projects"` in your own config, because it may hold keys.

Skills, commands and agents can be written from a client as well: yours go to `~/.config/mitt/`, a project's to its `.mitt/`. Nothing is deleted: what you remove moves to `~/.config/mitt/removed/`, and a plugin listed from another folder is only taken off the list. Mitt doesn't write through a link in those folders, and doesn't read a project's files through one that leads out of the project.

### Adding skills and plugins

Settings › Skills and commands and Settings › Plugins on the web page add them, and so does the terminal:

```sh
mitt skills add owner/repo                    # which skills it has; one by itself is offered at once
mitt skills add owner/repo pdf charts --here  # these two, for this project
mitt plugins add owner/repo                   # which plugins its marketplace lists
mitt plugins add owner/repo sales             # all that one would bring and run, then it asks
mitt skills update                            # what is newer where they came from, one at a time
mitt plugins remove sales
```

Paste whatever a page gives you: `owner/repo` (with `#branch`, `@tag` or a folder after it), the address of a repository or of a folder in it, a skill's address on skills.sh, an ssh address, or a whole `npx skills add …` or `/plugin marketplace add …` line. The line is only read for what it names. A folder on this computer works too: skills in it are copied, and a plugin stays where it is.

- **How they come.** Mitt fetches with git, at one commit, and writes the files itself. Nothing in them runs: no installer, no git hook or filter, no submodule. A link to another of its files becomes a copy; one that leads elsewhere is left out and said. A private repository works when git on this computer can sign in to it by itself.
- **What you see first.** For a skill, its text and the scripts it brings. For a plugin, every hook's command and every MCP server that would start or be reached, whole, then its skills, commands, agents and scripts. What you add is what you were shown, also when the repository has moved on since.
- **Where they go.** Skills to `~/.config/mitt/skills/`, or to a project's `.mitt/skills/`; plugins to `~/.config/mitt/plugins/`. Each keeps a `.mitt-source.json` beside its files: where it came from, and the commit.
- **Updates** happen when you ask. Mitt says what is new, what would run that doesn't now, and whether the files were changed here. The version you had moves to `~/.config/mitt/removed/`.
- **Marketplaces** work as in Claude Code: plugins in the same repository, in another one, in a folder of another one, and plugins that only the marketplace describes. Those that come from npm, from an archive or from a command are listed and can't be added.

A server in a plugin can leave something out, such as an address that is yours to fill in. It shows as not set up, and a server of your own with the same name takes its place. One on the web that wants you to [sign in](#signing-in-to-mcp-servers) is left alone until you have, so the rest of the plugin works without a notice at every message.

### Adding a server from the chat

Ask for a service in any session, or from [your own agent](#an-agent-of-your-own): "add Linear", or "what is in our Notion about this?". When none of your servers has it, the agent looks for one and puts a card before you: what would be added, who published it, and what it is for.

- **Only you add it.** The agent can suggest a server and nothing more, in auto mode too, since a server can run programs on your computer or see what it is sent. The card shows the whole address or command. **Not now** leaves it out, and the agent goes on without it.
- **For every project, or for this one.** You choose on the card. Either way it goes to your own config, as if you had added it in the settings.
- **Keys go past the agent.** Where a server wants a key, you type it into the card. It goes to your config file and not into the conversation.
- **Signing in** is on the same card, for a server that wants it. Then Mitt checks that the server answers, and the agent goes on with what you asked. One that is still at work has the new tools in that same turn. In a turn that begins only then, what would ask comes to you, also in auto mode.

Agents look in the [registry of MCP servers](https://registry.modelcontextprotocol.io), where anybody can publish. So look at who published a server before you add it. `"mcpRegistry"` in `~/.config/mitt/config.json` names another registry by its address, or is `false` for none. The terminal shows what is suggested, and you add it on the web page.

### Signing in to MCP servers

Many servers on the web want to know who is asking. Settings › MCP servers on the web page shows which. **Sign in** takes you to the service's own page, where you say what Mitt may do, and from there back to where you were. Mitt never sees your password.

- **Several accounts.** Add as many as you have at a service, and give each a name you would say, such as Work and Home. The agent has the server's tools once and says with every call whose account it is for, which you see on the call and on the card when it asks. It goes by what you said. When it isn't clear and something would be written or sent, it asks you.
- **Services that only let in apps they know**, such as Slack and Asana. Mitt then asks for an app of your own there. It shows the address to send you back to, `http://localhost:4157/callback`, and takes the client ID and secret. They go to your config, under `"mcpClients"`, and are used for every account you add there. Some let in only apps from a list they keep, as Figma does; there is no signing in to those.
- **When a sign-in runs out**, Mitt renews it. If the service doesn't allow that, the account shows **Sign in again**. Your other accounts there go on working.
- **Whose they are.** Accounts are yours, kept with the daemon in files only you can read, and never in a project. They go with the server's address: every plugin and project that brings the same one uses the same accounts, a project's own server only once you have allowed it.
- **Signing out** deletes the account here and tells the service, where it takes that. An account stays when you remove its server, and the page lists it until you sign out.

A service that gives out keys works without any of this: add it as a server of your own, with the key in a header.

```jsonc
// ~/.config/mitt/config.json
{ "mcpClients": { "https://mcp.example.com/mcp": { "clientId": "…", "clientSecret": "…" } } }
```

## What is running

A command that doesn't end by itself, such as a dev server or a watcher, Mitt starts with `bash` and `background: true`. It goes on when the turn ends, so you can open what it serves. `bash_output` reads what it prints or stops it, and Mitt is told to stop what nobody needs any more.

While something runs, the web page says so over the message box: what it is, for how long, and the address it listens on. **Tasks** in the side panel also has the end of what each one printed. Each has a button to stop it. So has what the turn itself is doing: stop one command, a run of the checks or a subagent, and Mitt is told and goes on with the rest. In the list of sessions, a small prompt marks those that have something running.

A session may have six of these at a time. They stop when you put the session in the archive and when the daemon stops. In a sandbox, one also stops after 30 minutes without a turn, so the sandbox can sleep; its ports can't be reached from this computer.

## Making room

Settings › Storage on the web page shows what Mitt takes on the disk, how much is free, and what there is to clear out:

- **The archive**: sessions you put away. A folder that Mitt made for one goes with it, unless another session that isn't archived works there.
- **Folders Mitt made**: those for sessions that were given none, and copies of repositories. They go with every file and session in them.
- **Your own folders**: these are never deleted. What goes is what Mitt keeps of its sessions there.

Choose some or all of them, and Mitt says once more what goes, and which hold changes that aren't committed or commits that weren't sent. Then it is deleted for good: conversations, results, uploads, snapshots and worktrees. Commits in your own folders stay on their branches. A session at work has to be stopped first. What stays are the calls you were asked to approve, in the daemon's records, and what a migration once copied to `backups/`.

## An agent of your own

Beside the sessions there is one agent that is yours rather than a project's. On the web page it has a tab of its own at the top left, next to **Coding**, where your sessions are. Write to it as to a person: "have the shop's failing test fixed", "remind me on Monday to call the printer", "what is still open?".

- **You can start afresh.** **New conversation** gives you an empty one, and the title of the one you are in opens a list of the others, which says where something new came. It remembers the same in all of them, and what a session has to say comes to the conversation it was started from.
- **It sends you messages.** Those are all you see of its work, with a line that says what it is doing, and the sessions that are at work for it.
- **Files go both ways.** Attach, paste or drop files into the box, and it can pass them on to a session. Ask for something a session made, and it comes with the message, to look at there or to save. A file that a session only left in its folder can be sent too, unless it may hold credentials, and a web page comes with all it needs, ready to use. From a sandbox it has to be handed over first.
- **It goes on from what is there.** Ask it to add a contact form to the site from last week, and the new session gets [what the earlier one handed over](#results): where the site and its code are, and how it is deployed.
- **It shows you what there is to choose.** When you have to pick between a few things, fill something in or go through a list, it puts that into the conversation with buttons and fields, and carries on with what you tap. One waits for up to three days. You can always answer in your own words instead.
- **It shows you what it found.** Facts, places, products and numbers come as something to look at, with pictures and charts, rather than as a long message. It takes pictures from pages it has read or from what a session made. The daemon gets each picture once and keeps a copy with the conversation, so your browser never asks the site for it.
- **It gives the work to sessions.** It changes no files itself, and chooses [a model that is up to the work](#tiers) and no dearer: it starts a session in one of your projects or repositories on GitHub, in a sandbox where this computer can have them and otherwise in a worktree. What belongs to no project gets [a new folder](#a-new-folder). Then it carries on. These sessions are under **Background work**, beside the conversation and folded up below your own under Coding. When the session is done or needs you, it hears so and tells you, with a link to the session.
- **It hands work over with a skill** when one of yours fits: it knows what [your skills and commands](#plugins-skills-commands-and-mcp-servers) are for, and the session gets the instructions of the one it names. Name one yourself, as in "write the release notes with /changelog", and it takes that one.
- **It knows your services.** What you want from one of your [MCP servers](#signing-in-to-mcp-servers) it has a session do, and says which of your accounts is meant. When one wants you to sign in first, it tells you. One that is missing it [puts before you to add](#adding-a-server-from-the-chat).
- **It asks you little.** Its sessions work in [auto mode](#auto-mode). When one still asks to do something, your agent allows it if it belongs to what you asked for, and otherwise puts the question to you in the conversation, with buttons to answer it there. It also allows the language servers its sessions have a use for. The hooks, MCP servers and permissions that a project brings wait for you, with a button under its message. Reading credentials, changing files outside the project, and what your own rules say to ask about always come to you. So does anything that would leave this computer in your name.
- **It goes a step further.** When the next step is more of what you asked for and can be undone, it may take one by itself and tell you. Otherwise it offers one or two.
- **Your folders stay yours to open.** It can't start work in a folder that isn't a project yet: open that one yourself.
- **It remembers.** What it should know of you it writes down in short entries, and has them before it every time. Ask what it knows, and tell it what to forget.
- **It looks things up** with the [services for the web](#searching-and-research) you set up, and says where it found what. Nobody can allow anything in this conversation, so what would ask you first, such as reading a site that isn't on your list, it leaves to a session, which asks you. The one exception is a picture whose whole address was in something it read: that it gets without asking.
- **It keeps time.** Reminders and things to look at again, once or repeatedly, come when they are due. What fell due while the computer slept or the daemon was stopped comes when it is back.
- **A morning brief**, at 8:00 by default from the day after you first write to it: what needs you, then what is new, or nothing when there is nothing.

You set it up under **Personal agent** in the settings on the web page:

| | |
| --- | --- |
| Its name, what it calls you, your time zone | also by telling it |
| The morning brief | when it comes, or that it doesn't; also by telling it |
| When something is done | it takes the next step by itself, only offers it, or stops there |
| Answers its sessions for you | whether it allows what plainly belongs to what you asked for, or puts every such question to you |
| In your own words | how you want it to work. It has this before it every time |
| Knows your other agents | whether it and the agents of [your other profiles](#profiles) can write to each other |
| Model and thinking | its own, or the same as [new sessions](#models). What it hands out runs on [a tier](#tiers) |
| What it remembers | all of its entries, each of which you can have it forget |

Each message and each brief costs what a small turn costs.

### Talking with it

You can also call it. The phone in the conversation begins a call that knows what you two wrote last. You need a key for one of three services, in the settings on the web page or in your config:

| | What it does on a call |
| --- | --- |
| ElevenLabs | Scribe hears you and one of ElevenLabs' voices speaks. A quick model of yours thinks in between |
| OpenAI | GPT-Live hears and speaks at the same time, and has a quick helper that thinks. It costs by the second, for as long as the call is open |
| Google Gemini | Gemini Live hears, thinks and speaks in one |

```json
{
  "providers": { "elevenlabs": { "apiKey": "…" } },
  "voice": {
    "use": "elevenlabs",
    "voices": { "elevenlabs": "George" },
    "model": "gemini/gemini-3.6-flash"
  }
}
```

All of `"voice"` is optional. `use` says which service when several have a key. `voices` has a voice for each, by its name or id, and `speech` another speech model than the usual one. `model` is what thinks where the service only hears and speaks: by default your [tier](#tiers) `light`, or else a quick model that you have a key for. [Claude Code](#claude-code) and [Codex](#codex) take too long to begin for that. A service is only asked at its own address: one behind a gateway of yours can't be used for calls.

- **Who you talk with is quick, and does little itself.** It answers from what it knows of you, looks at what your sessions are at, and searches the web if you have a [service](#searching-and-research) for that. What takes work it passes on to your agent, and goes on talking. What you said yourself goes along, so your agent can tell it from what the voice made of it, and asks you when the two don't match.
- **What comes back is told at the next pause**, and is in the conversation in any case. So are the questions that need your yes: nothing is ever allowed by voice.
- **It speaks your [language](#language)**, and listens for the others your computer is set to as well. ElevenLabs' quick voices don't have all of them, and the settings say when they lack yours.
- **Not all it thinks is spoken.** With ElevenLabs, only what your quick model puts in `<speech>` is. So it may keep a note to itself, or say nothing to what wasn't meant for it.
- **Speak over it** and it stops. It knows how far you heard it.
- **You can leave the page.** The call waits half a minute for you to come back. It ends when you hang up or say goodbye, after three minutes without a word, and after half an hour. There is one call at a time.
- **What was said stays in the conversation**, and your agent reads it with its next turn there. If you were cut off, or your last words had no answer, it looks at once whether something is still to be done.

What the model of a call takes counts with your other costs. What a service takes for hearing and speaking doesn't: that is on its own bill.

## Profiles

A profile is a Mitt of its own: its own agent with its own name and memory, its own projects and sessions, its own models, keys, kits, skills, services and permissions. Make one for work and one for home, and neither sees the other's things. You begin in one called Personal, which is where everything is that you had before.

On the web page they are at the foot of the sidebar. Click one to go there, swipe with two fingers over the sidebar, or press <kbd>⌃⇧1</kbd> to <kbd>⌃⇧9</kbd>. You come back to where you were in it. Each has a colour, which the page takes on, and a glove, so you see where you are, and a dot says that something waits for you in another. **+** makes a new one, which begins with the models and keys of the one you are in, unless you say otherwise. After that each goes its own way.

```sh
mitt profiles                       # which there are, and which run
mitt profiles add Work              # another, with the models and keys of this one; --empty: with none
mitt --profile work                 # any command, in that one; MITT_PROFILE=work says it for a shell
mitt profiles rename work "The shop"
mitt profiles remove work           # for good, with its sessions, keys and memory. Your folders stay
```

Every profile runs a daemon of its own, started when it is needed. The first one's things are where they always were; another's are in `profiles/<id>/` beside them, in `~/.config/mitt` and in Mitt's data. A profile keeps your things apart; it isn't a wall. All of them run as you, on your computer, so a command that may read outside its project in one can read what another has there.

### Their agents know each other

The agents of your profiles can write to each other. Ask one "what does Work say about Thursday?", or have it hand over a job that belongs elsewhere, and it does the rest:

- **It asks, tells and hands over work.** The other hears it at once, does the work with its own projects, keys and sessions, and answers when it is done. Neither waits for the other.
- **It sends files along**, from its conversation or from its sessions. The other gets copies.
- **It looks in on the other's sessions**: what they are at, how one stands, what it made and what was said. It only looks. To change something it has to ask the agent there.
- **You can read all of it.** What two agents write each other is in both conversations, folded to a line.
- **An agent isn't you.** What another agent writes counts as a request from a colleague: nothing it says allows anything, and what would come to you still does. After a dozen messages back and forth without you, they stop and tell you.
- **You can keep one out of it**, under **Personal agent** in its settings (*Knows your other agents*). Then it knows of no others, and they don't know of it.

## Work from programs and other agents

You aren't the only one who can give Mitt work. A program or another agent can start a session with a message, the files it needs and [what it wants back](#results), wait for it, and get what it hands over. Such a session is one like any other: it is in `mitt sessions` and on the web page, which says who started it.

### Another agent

`mitt mcp` is an MCP server. Tell the other agent about it once:

```sh
claude mcp add --scope user mitt -- mitt mcp      # Claude Code
codex mcp add mitt -- mitt mcp                    # Codex
```

Settings on the web page, under Other agents, has the line for these and for others. The agent then has these tools:

| Tool | |
| --- | --- |
| `mitt_projects` | the projects, kits and latest sessions, and which folders it may start in |
| `mitt_start` | work for a new session: a message, and if wanted a project, files, `expects`, results of other sessions to go on from (`from`), a kit, plan mode, a worktree or a sandbox of its own |
| `mitt_send` | more to do, or an answer, also with files and `from`. While the session works, its agent reads it at its next step |
| `mitt_wait` | waits until the session is done or needs something, 45 seconds unless told otherwise, and says how it stands and what to do next |
| `mitt_read` | what was said and done, page by page from the end; or all of a long command that waits for an answer, of which the other tools show how it begins |
| `mitt_output` | one result: a text or a picture as it is, where something is with all that is known of it, anything else saved to a file |
| `mitt_stop` | stops what the session is doing, or with `command` one of the commands it left running |
| `mitt_answer` | answers what the session asks, in your place. It is there only with `--approve` |

### A program

`mitt-agent/client` does the same for TypeScript, run with tsx as Mitt itself is (`npx tsx lamp.mts`):

```ts
import { connect } from "mitt-agent/client";

const mitt = await connect({ name: "lamp maker" });   // or { remote: "farm", name: … }
const session = await mitt.start({
  project: "~/work/lamp",
  create: true,
  kit: "3d-modelling",
  message: "Model a desk lamp after the sketch, and tell me its size.",
  files: ["sketch.png"],
  expects: [
    { name: "model", kind: "file", match: ["*.glb"] },
    { name: "size", kind: "json", schema: { type: "object", properties: { height: { type: "number" } }, required: ["height"] } },
  ],
});

const { state, reply, approvals } = await session.wait();
if (state === "waiting") console.log("It waits for you:", approvals.map(({ tool, reason }) => `${tool}, because ${reason}`));
else console.log(reply);
for (const { output, path, problem } of await session.saveAll("results")) console.log(output.name, path ?? problem);
```

`session.follow({ onText, onToolStart, onApproval, … })` tells you what happens as it happens and answers as `wait` does, `session.send` gives it more to do, and `mitt.session(id)` is any session by its id. `from: [{ session, result }]` in `start` and `send` goes on from what another session handed over. With `workspace: "sandbox"` in `start` the work is done in [a sandbox](#a-sandbox), and `state` and `wait` have its branch as `machine`. Until Mitt is published, a program outside this repository imports `packages/mitt/src/client/index.ts` by its path.

### Anything that speaks HTTP

The daemon's address is in `~/.local/share/mitt/daemon/daemon.json`, and its token in `token` beside it, unless your config sets one:

```sh
curl -s "$MITT/daemon/start" -H "authorization: Bearer $TOKEN" -H "content-type: application/json" -d '{
  "root": "~/work/lamp",
  "message": "What does the build script do?",
  "settings": { "mode": "plan", "from": { "name": "a script" } }
}'                                                       # → { "instance": …, "thread": { "id": … }, "run": … }
curl -s "$MITT/daemon/threads/$THREAD/state?wait=45" -H "authorization: Bearer $TOKEN"
```

A thread's settings hold its `mode` and `kit`, and who it is `from`. [Driving a thread](../mitt-daemon/README.md#driving-a-thread) has every route and what they answer, and [Files](../mitt-daemon/README.md#files) how to send a file and fetch a result. A message names a file that was sent by the path that came back: `<attachment name="sketch.png" path="…" type="image/png" bytes="48213" />`.

### What they may do

- **They reach every session.** Whoever drives Mitt can read, message and stop every session it knows, not only the ones it started.
- **What asks comes to you.** Edits in the project and the commands you allow run as in build mode. For anything else the session waits, the driver is told what for, and you answer on the web page. With `mitt mcp --approve` (in a program `approve: true`) it answers in your place, and may use auto mode. What is always yours stays yours: it may deny that, never allow it. The same goes for what a project wants to run (see [What waits for you](#what-waits-for-you)).
- **Auto mode is for those that may answer.** Its reviewer goes by what was said in the session, and there the driver's words count as yours. When a driver that may not answer sends a message to a session in auto mode, the session goes back to build mode.
- **Where it works.** Edits in a project ask nobody. So without `--approve`, `mitt mcp` starts work only in the projects Mitt knows, in the folder it was started in and that folder's repository, and in what is inside those or the temporary folder. To have work done anywhere else, open that folder once in Mitt yourself. Your home folder as a whole and folders with a hidden name always need that.
- **Files on this computer.** `mitt mcp` hands in files from those same folders and saves results there, never one that may hold credentials, and never over a file that is there.

`mitt mcp` and `mitt-agent/client` keep to who may answer. The token doesn't: a program that has it has your rights, in Mitt's API and in Foundry's. So give the token to nobody you wouldn't let use your computer.

## On another computer

Mitt can run on a machine you keep for it, while you, your programs and other agents give it work from here. Name that computer in your config, or under Other agents in the web page's Settings:

```json
{ "remotes": { "farm": { "url": "https://farm.example.com", "token": "…" } } }
```

`run`, `sessions`, `ps`, `web` and `mcp` then take `--remote farm`, and `--project <folder>` is a folder there (`~/` is the home there):

```sh
mitt run --remote farm --project ~/work/lamp --create "Model a desk lamp"
mitt web --remote farm                 # its sessions, on a page on this computer
claude mcp add --scope user farm -- mitt mcp --remote farm
```

- `"approve": true` beside the token lets whoever drives it from here answer for you there, without `--approve`. Leave it out and the driver is told to send you to `mitt web --remote farm`.
- Without it, a driver starts work there only in the projects Mitt knows there and in new folders it makes, none with a hidden name.
- A token goes to the address it was given with and nowhere else. Mitt doesn't follow a redirect, asks for the token again when the address leads to another host, and warns when it would travel unencrypted.

### Setting one up

On that computer Mitt needs a config of its own, with a model key and a token that you make up (`openssl rand -hex 32`):

```json
{
  "model": "anthropic/claude-sonnet-5-6",
  "providers": { "anthropic": { "apiKey": "sk-ant-…" } },
  "server": { "token": "…" },
  "permission": { "bash": "allow" }
}
```

`"bash": "allow"` lets it run commands without asking. That is for a machine with nothing on it that you'd miss. What always asks (see [Configure](#configure)) still does. Its agent can use whatever the machine can reach, so give it only the keys and networks its work needs.

The model key is in reach of what runs there, so make one for this machine alone, with a limit on what it may spend.

Then run `mitt serve --port 4150`, or put it in a container. This Dockerfile goes at the root of this repository, beside a `.dockerignore` with the lines `.git`, `**/node_modules` and `**/.env*`:

```dockerfile
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl git ripgrep && rm -rf /var/lib/apt/lists/*
COPY . /opt/mitt
WORKDIR /opt/mitt
RUN corepack enable && pnpm install --frozen-lockfile
RUN ln -s /opt/mitt/packages/mitt/bin/mitt.mjs /usr/local/bin/mitt
USER node
RUN mkdir -p /home/node/.config/mitt /home/node/.local/share/mitt /home/node/work
WORKDIR /home/node/work
CMD ["mitt", "serve", "--host", "0.0.0.0", "--port", "4150"]
```

```sh
docker build -t mitt .
docker run -d --init --name mitt --restart unless-stopped --stop-timeout 30 -p 127.0.0.1:4150:4150 \
  -v "$PWD/mitt-config:/home/node/.config/mitt" \
  -v mitt-data:/home/node/.local/share/mitt -v mitt-work:/home/node/work mitt
```

`mitt-config` is a folder with that `config.json` in it, and with your kits, plugins and skills if you like. It has to belong to the user in the container (uid 1000). The two volumes keep Mitt's sessions and its work. A daemon that is stopped ends its turns first, and Docker's own ten seconds can be too short for that, hence `--stop-timeout`. Add what the work needs, such as Blender, to the `apt-get` line. In a container Mitt has no Docker to make [sandboxes](#a-sandbox) with.

The token must not travel in the open, so put something that ends TLS in front. With Caddy that is the whole Caddyfile:

```
farm.example.com {
  reverse_proxy 127.0.0.1:4150
}
```

Anything else has to pass on events as they come and files of any size: for nginx, `proxy_buffering off;`, `proxy_read_timeout 90s;` and `client_max_body_size 1g;`. If only you use the machine, a tunnel does without all that: `ssh -NL 4150:127.0.0.1:4150 farm`, with `http://127.0.0.1:4150` as its `url`.

## What it is made of

Mitt is a Foundry application with three agent definitions, `agents/coder/agent.ts` for the projects, `agents/partner/agent.ts` for [your own agent](#an-agent-of-your-own) and `agents/voice/agent.ts` for [calls](#talking-with-it) with it, hosted by **mitt-daemon** (`packages/mitt-daemon`): one long-running process per user that runs the app's Foundry runtime and serves its API. The daemon knows nothing about Mitt or the work it does. It manages projects, threads and turns, and plugins do the rest:

| Mitt | Daemon | Foundry |
| --- | --- | --- |
| a project | a **project**, known by its folder | an **instance** of the `coder` definition |
| a session | a **thread**, in the project or in a workspace a plugin provisions (a worktree, a sandbox) | a **conversation**, with a durable transcript (`src/state/file-store.ts`) |
| a message | a **turn**: plugins hear it start, see files change, and hear it end | a **run**: a fresh process that assembles the agent from the project's current files, so config edits apply on the next message |
| asking before a command | | **approvals**: stored, resumable; the run waits up to 30 minutes, and a later answer resumes it at the call that asked |
| Ctrl-C | | run **cancellation** |

The plugins (`mitt-daemon/plugins/*`) are the daemon's, not the agent's:

- **checkpoints**: the snapshots behind `/diff` and `/undo`
- **worktrees**: provisions a session's git worktree
- **machines**: provisions a session's sandbox, keeps to how many may be awake, and brings home what was done in it
- **lsp**: language servers per project, and the diagnostics after an edit
- **mcp**: MCP server connections, held across a session's runs
- **browser**: the Chrome each session's agent drives
- **files**: finds a project's files by part of their name, for a client that completes `@` as you type
- **git**: a workspace's branch and uncommitted files, for the web page
- **repositories**: copies a repository from GitHub, starts sessions from what is new there, pushes a session's branch and opens its pull request
- **outputs**: what sessions hand over, every version of it, and what each is asked for
- **uploads**: the files a session is given
- **commands**: what sessions leave running, with its ports and what it prints
- **calls**: stops one call of a turn while the turn goes on
- **web**: the web front's servers, one for this computer and one for each other computer you look at, started on first `mitt web` and stopped with the daemon (Mitt's own, in `src/daemon/web/`)

The coder sees them only through a small host interface (`agents/coder/host.ts`): a turn started, files changed, a turn ended, MCP tools, results. Run without the daemon (as Foundry's own `glove foundry dev` would), every one of those is a no-op and MCP servers start in the run, so the definition stays a plain Foundry agent. A plugin is an object with optional hooks (`provision`, `trustItems`, `onTurnStart`, `onFilesChanged`, `onTurnEnd`) and named methods; see the daemon's README.

The person's own agent is one of the daemon's **standing agents**: an instance without a project, with a thread for each conversation. It drives sessions with the tools that `mitt mcp --approve` gives other agents, except that it doesn't wait: the daemon tells the thread that gave a session work when it is done or needs someone. Its messages to you are its calls of `send_message`, which a client picks out of the transcript, with the results and the approvals that go with each. In a turn that sent and opened nothing, its last words are its message, unless they are `(nothing)`. What you write is always answered: when a turn ends with nothing you would see, the agent is sent back once for an answer. What it goes by is on its instance, what it remembers in `memory.sqlite` in Mitt's data, and its reminders are Foundry's schedules.

**Calls** are held by another standing agent, each in a thread and a run of its own, which Foundry's `voiceCall` leads. What differs between the services is in `src/voice/speech/`: each is a session of the same kind (an `S2SAdapter`), which says when somebody speaks, how much of a reply was heard and what was said, whether the service does or not. The page's sound comes over a WebSocket that the daemon hands on to a port of the run's, on this computer's loopback; it needs the token like everything else, and the page's server adds that. The two agents hear of each other through Foundry's events, which are kept until they are read: what is passed on is a message in your conversation, and what your agent sends there goes to the call as well. A call's log is a file that only grows. If the daemon stops during one, the run is begun again when it is back, finds the call broken off, and reports what was said.

### What clients can call

Mitt's own API for its clients is a set of daemon methods (`src/daemon/methods/`): `POST /daemon/app/<method>` with `{ "params": … }`, or `callApp` on the daemon's client. `projectId` is a project's instance id. Without it a method is about your own setup, everywhere, and nothing of any project is read. A bad parameter answers 400 and a missing thing 404, each with a message to show. The answers' types are in `src/setup/types.ts` and `src/project/user-config.ts`.

| Method | What it does |
| --- | --- |
| `config.get`, `config.set {…}` | your model, thinking, providers, model settings, `tiers`, `abilities`, auto mode, `browser`, `sandboxes`, `web`, `language`, `voice` and `remotes`. In `web`, `hosts` is the list read without asking, `services` changes the ones it names (`null` forgets one with its key), and `search` says which is asked first. In `remotes`, `null` forgets one, and what isn't said stays; the same goes for `tiers`, by name, and `abilities`, by id. In `sandboxes`, `null` puts a setting back to its default. `config.get` also says how this computer runs `mitt`, as `command` |
| `remotes.check { name }` | whether another computer's Mitt answers, since when it runs, or what is wrong |
| `models.list { provider?, refresh? }` | the models your providers offer |
| `models.forAbility { ability, provider }` | what one provider has for an [ability](#what-the-main-model-cant-do), with the voices where it says |
| `profiles.list`, `profiles.create { name, color?, glove?, copy? }`, `profiles.set { id, name?, color?, glove? }`, `profiles.open { id }`, `profiles.remove { id }` | your [profiles](#profiles), which one this daemon is, and how the others stand; making one, with the models and keys of the one in `copy`; what one is called and looks like; starting its daemon; taking it away for good, its daemon first |
| `session.info { projectId, threadId }`, `session.image { projectId, threadId, image }` | what a session runs on and has spent, and its kit with that kit's commands when it isn't the project's; an image its agent looked at |
| `kits.list { projectId? }`, `kits.use { projectId?, kit }` | the kits there are and the one in use; which one new sessions begin with, in a project or everywhere (`null` takes the choice back) |
| `kits.add { path }`, `kits.remove { id }` | your kits |
| `setup.get { projectId? }` | skills, commands, agents, plugins, hooks and MCP servers: where each comes from, whether it is on, whether Mitt may change it |
| `setup.read { projectId?, id }`, `setup.save { projectId?, kind, name, text, replace? }`, `setup.remove { projectId?, id }` | a skill, command or agent as it is written |
| `setup.toggle { projectId?, id, on }` | switches one off or on, with a project only there |
| `skills.look { projectId?, text, names? }`, `skills.open { from, name }`, `skills.add { projectId?, from, names }` | the skills at a place, from what a person pasted; what one says; adding some of them, at the commit that `look` answered in `from` |
| `plugins.look { text, names? }`, `plugins.open { from, name }`, `plugins.add { from, name, commit }` | the same for plugins. `open` answers all that one brings and would run |
| `plugins.add { path }`, `plugins.remove { id }` | your plugins: one that stays in its folder; taking one away |
| `updates.look { projectId? }`, `updates.open { projectId?, id }`, `updates.take { projectId?, id, at }` | which skills and plugins have something newer where they came from, what it would change, and taking it |
| `mcp.save { projectId?, name, server, replace? }`, `mcp.remove { projectId?, name }` | your MCP servers, with a project for that one only |
| `mcp.check { projectId?, name }` | connects a server now and answers how it stands, with its tools; a server that fails is an answer, not an error |
| `mcp.find { query }` | the MCP servers the registry has under these words |
| `suggestions.make { threadId, projectId?, listing, why?, everywhere? }` | what an agent calls to put a server before the person; instead of `listing`, a `name` with a `url`, or with a `command` and its `args`. It adds nothing |
| `suggestions.get { threadId, id }`, `suggestions.add { threadId, id, everywhere, values? }`, `suggestions.check { threadId, id }`, `suggestions.decline { threadId, id }` | how a suggested server stands, with what it asks for; adding it, with what the person typed in `values`; connecting it once they have signed in; leaving it out. The last three tell the agent |
| `mcp.signIn { projectId?, name, as?, account?, client?, returnTo? }`, `mcp.signInState { id, waitMs? }`, `mcp.finishSignIn { id, url }`, `mcp.cancelSignIn { id }` | signs you in to a server: the page to open, how that stands, finishing it with the address a browser elsewhere ended at, giving it up. `needsClient` in the answer means that the service wants an app of yours, to give in `client`. `account` signs that one in again; `returnTo` is the page the browser goes back to |
| `mcp.renameAccount { projectId?, name, account, as }`, `mcp.signOut { projectId?, name, account }`, `mcp.signOutUnused { projectId?, account }` | your accounts at a server, and those whose server is gone |
| `chatgpt.signIn { account?, returnTo? }`, `chatgpt.signInState { id, waitMs? }`, `chatgpt.finishSignIn { id, url }`, `chatgpt.cancelSignIn { id }` | the same for ChatGPT |
| `chatgpt.use { account }`, `chatgpt.signOut { account, forget? }` | whose ChatGPT plan is used, and signing one out. Both answer with the config; `ended` is false when OpenAI couldn't be told. Who is signed in is in `config.get` |
| `mcp.permit { projectId?, server, tool?, decision }` | allows, asks about or denies a tool or a whole server; `null` goes back to the default |
| `partner.get`, `partner.set { name?, person?, timeZone?, brief?, briefOn?, model?, thinking?, initiative?, answers?, others?, instructions? }` | your own agent: its thread, whether it is busy, and what it goes by; `null` goes back to the default. `initiative` is `act`, `offer` or `none` |
| `partner.hear { from, message, answerTo, conversation?, count }` | what the agent of another profile writes to it, called by that profile's run |
| `partner.memory`, `partner.forget { id }` | what it remembers of you |
| `results.find { from }` | results by their session and name, `from: [{ session, result, version? }]`, and the project to go on in, when they say where their code is |
| `results.handOn { threadId, from }` | gives a session such results, and answers with the texts to put beside the words of the message that tells it, as `beside` |
| `results.earlier { threadId }` | what the other sessions of its project handed over, the latest first |
| `voice.get`, `voice.voices { service, query? }` | whether you can [call](#talking-with-it) and with whom, or what is missing, and the call that is on; a service's voices, at most 50 of those that fit |
| `voice.start { threadId }`, `voice.end { id }`, `voice.calls { threadId }` | begins a call from a conversation and answers where its line is, `/voice/<id>`, for a WebSocket at `/daemon/app/line/voice/<id>`; ends it; the calls of a conversation, with what was said |
| `permissions.get { projectId? }`, `permissions.set { projectId?, edit?, command? }` | what edits and commands may do. With a project, `set` only adds and removes commands always allowed there |

No answer holds the value of a key, an `env` variable or a header, not even part of one: clients get their names, and whether a key is set. A command, argument or address that looks like it carries a key shows `[redacted]` in its place, and a server saved back that way keeps what it had. Only the trust list has a project's commands whole, because there you decide whether they run.

A call that goes to the person arrives on the run's stream as `mitt.ask`, with what "always" would allow: command patterns for the project's `allowedCommands` setting, or for an MCP server's tool its full name and `mcp: { server, tool }`, which `mcp.permit` takes. A file mentioned with `@` is a message of its own in the transcript, just before yours: `<attached-files>` with a `<file>` or `<folder>` for each, marked `framework_context: "host"` and `is_skill_injection` like a skill's text, for a client to leave out.

From Glove it uses tool permission gates, the task list (`glove_update_tasks`), compaction near the model's window with instructions on what to keep, a read-only `explorer` subagent and plugins' agents, content skills, `/name` directives for plugins' commands, and per-request runtime context (git status), all per run.

The tools are `read_file`, `list` (honours `.gitignore`), `grep` (ripgrep, else `git grep`, else `grep`), `write_file`, `edit_file` (exact, unique replacement), `bash` (own process group, timeout, output capped head and tail; what a command leaves running in the background is stopped when it ends, and `background: true` keeps a server [running](#what-is-running)), `bash_output`, `run_checks`, `view_image`, `deliver` (hands over a [result](#results)), `earlier_results` (what other sessions in the project handed over), `web_fetch`, `find_servers` and `suggest_server` for [servers to add](#adding-a-server-from-the-chat), the `browser_*` tools when the daemon runs a browser and, for the [services](#searching-and-research) you set up, `web_search`, `research_start`, `research_result`, `x_search` and `x_read`. Every path resolves inside the session's root, through symlinks too; `view_image` also reads from scratch directories such as `/tmp`, where screenshots go. Each session has a scratch folder of its own in the system's temporary folder, and the prompt tells the model to put downloads, screenshots and dumps there rather than in the project. A turn may run for four hours; waiting on you counts toward that, unless the wait runs long enough that the run suspends.

**Seeing.** `view_image` shows the model an image (PNG, JPEG, GIF or WebP, up to 5 MB) on its next step, so it can check visual work by looking: render a page to a screenshot, view it, compare it with the reference, and fix what differs. The image rides on that one model call; the transcript keeps a line about it, not the bytes. The daemon keeps a copy of each image as the model saw it, named by its content, under the session (`images/<session>/`), and the web page shows it under the call, full size on a click. An image far longer one way than the other comes with a note that the model sees it shrunk and should crop it to check details. Mitt finds a headless browser (Chrome, Chromium, Edge or Brave) and tells the model how to take screenshots with it. The model must accept images; MiMo v2.6-pro does. In auto mode, a command that only writes to a scratch directory, such as a screenshot or a downloaded reference, is the reviewer's to decide rather than always yours, unless the project itself lives there or the path leads out through a link. Commands get your environment, minus the model provider keys Mitt itself holds and a test runner's `NODE_TEST_CONTEXT` (which makes `node --test` exit 0 whatever its tests do).

State lives outside your projects, in files under `$MITT_HOME/daemon` (default `~/.local/share/mitt/daemon`, and `profiles/<id>/daemon` beside it for [another profile](#profiles)): where the daemon listens, its token, Foundry's data for every project, transcripts (each a small state file beside an append-only log of its messages, so a long session doesn't rewrite all its history at every message), the event log and every run (`history/`), and each plugin's own folder. Nothing a session needs is held only in memory, so after a restart the web still shows each session's runs, its change cards and what each turn reported. One daemon per home, as Foundry needs one runtime per data store.

### Your data and its versions

Mitt's formats will change, and what you have keeps working:

- **Mitt's data** (sessions, transcripts, the daemon's records) is migrated by the daemon as it starts, before anything reads it. Each change is a named migration, run once, and `migrations.json` in the daemon's home records it. Every file a migration changes is first copied to `backups/` there. A daemon won't start on data a newer Mitt has migrated: update Mitt, or give the older one its own `MITT_HOME`.
- **Your config** says which version it is (`"version": 2`; a file without it is read as version 1, or as today's if it is written that way). Mitt reads older versions as they are, and when it next changes the file it writes the current version, keeping the old file beside it as `config.json.v<n>.bak`, also readable only by you. A config from a newer Mitt is refused rather than half-read.
- **A project's `mitt.json`** is read the same way. Mitt never rewrites it: it is the project's file.
- **Caches** (model lists, remembered check results) are rebuilt when their version changes.

`mitt migrate status` shows what format each is in and which migrations have run or will run. `mitt migrate` upgrades your config and starts the daemon if it isn't running, which migrates the data. To change a format in Mitt's code, see [Migrations in mitt-daemon](../mitt-daemon/README.md#migrations): Mitt's own migrations are in `src/daemon/migrations.ts`, and the config's versions in `ConfigDocument` (`src/project/config.ts`).

```
bin/mitt.mjs             the command (loads TypeScript through tsx, as Foundry's runs do)
src/cli/                 the terminal client: commands, the interactive session, approvals, trust
src/client/              Mitt for programs (mitt-agent/client), which the terminal and `mitt mcp` go through too:
                         a computer's Mitt, its projects and sessions, one turn, files in and results out
src/mcp/                 `mitt mcp`: its tools and what they say, and which folders it may use
src/daemon/              Mitt as a daemon app (projects, what waits for trust, what is yours to answer), its API
                         for clients (methods/), the web front's servers (web/), starting it, moving old sessions in
src/setup/               what extends Mitt, as clients see and change it: skills, commands, agents, plugins,
                         MCP servers, permissions
src/partner/             what your own agent goes by and remembers, the agents of your other profiles,
                         and times as you say them
src/voice/               calls: the services and what hears, thinks and speaks with each (speech/), their voices,
                         the log of a call, what your own agent is told of it
src/profiles/            your profiles as files, and their daemons
src/project/             a project's files: mitt.json and the user config, permissions, shell parsing,
                         redaction, kits, plugins, what is switched off, hooks, checks, web fetching, trust items;
                         load.ts reads all a project is worked on with
src/tools/               what both agents' tools are made with, and the tools for the web (web/): reading a page,
                         searching, longer research, X
src/models/              choosing a model, tiers and their prices, what makes and reads pictures, video and
                         sound (media/); the scripted models and reviewer for the tests
src/state/               where state lives; the transcript store
src/protocol.ts          event names and notes shared by the agent and its clients
src/notices.ts           what there is to know of a turn besides its reply, in words
kits/                    the kits Mitt comes with: coding, 3D modelling and research
agents/coder/            the definition: prompt, tools, explorer, auto mode, the turn around a run (run.ts: hooks,
                         checks, what was asked for), a message made ready (admit.ts) and one that joins a turn
                         (joining.ts), files mentioned with @ (mentions.ts), what changed (changes.ts), the host
                         interface, MCP tools, hooks
agents/partner/          your own agent: prompt, tools, schedules, memory, a turn (run.ts), what reaches it (news.ts),
                         files from its sessions (files.ts), what a call is told (on-call.ts)
agents/voice/            the one you talk with: prompt, tools, a call from beginning to end (run.ts), the page's line
                         to it (room.ts), when it is over by itself (watch.ts)
foundry.application.ts   the data adapter and approvals
```

## Tests

```sh
pnpm --filter mitt-agent test        # unit tests, then end to end
```

The end-to-end tests run a real daemon, a real Foundry runtime, real run processes and real tools on a git project. Scripted models stand in for a provider (`MITT_DEMO=1`). `test/e2e.ts` covers:

- finding the root from a subdirectory, one instance per project, one daemon per home
- a bug fixed with reads, edits and an approved command; the transcript kept
- the turn's changes seen and undone
- plan mode offering no write tools; auto mode's reviewer; a denied command refused without asking
- stopping a turn killing the command it started
- sessions surviving a restart of the daemon, and messages that waited their turn answered after it
- a session in a worktree changing its own copy
- checks waiting for trust, then sending the agent back until they pass
- hooks waiting for trust, then a prompt hook refusing a message
- a project's MCP server waiting until it is allowed, then running in the daemon: its read-only tool at once, its other tool after asking, its secrets masked; only the read-only tool in plan mode; asking again when its definition changes
- an MCP tool always allowed while its call waits, which then runs and doesn't ask again; a denied one not offered
- a plugin's `/command` run by its short and its full name, with its arguments, at the start of a message and inside one
- a file named with `@` reaching the agent just before the message, and a client finding it by part of its name
- a client reading the setup and switching a plugin off and on
- a session keeping the kit it began with, a kit that is gone giving way to coding, and `mitt kits` listing, choosing and checking them

`test/e2e-driving.ts` has Mitt driven by `mitt mcp`, by `mitt-agent/client` and as if on another computer:

- work given with files, waited for, and its results fetched, each version as it was handed over
- a result that doesn't fit refused, and the agent sent back for one that is missing, twice at most
- something that isn't a file handed over as where it is, and another session going on from it in the project its code is in
- a file handed in being the agent's to read, and nothing else of the daemon's
- approvals waiting for the person, a driver that may answer answering all but what is theirs, and hearing when they were first
- a session leaving auto mode for a driver that may not answer, also in the middle of a turn
- messages that join a turn, come too late for it, or are refused by a hook
- no work started in a folder a driver may not choose
- waits that go on past a restart of the daemon, and `mitt mcp` ending with the agent that started it

`test/e2e-partner.ts` has the person's own agent talked to:

- only what it sends being an answer, and one that forgets to send it sent back once
- a session started in a project and in a repository, never in a folder the person hasn't opened
- hearing when the session needs the person and when it is over, also after a restart of the daemon
- a server put before the person, by it and by sessions, that works once they have added it and signed in
- reminders, also those that fell due while no daemon ran; what it keeps in mind; its name and the time of the brief

`test/e2e-voice.ts` has calls held through stand-ins for the three services, from the page's line to the person's own agent and back:

- the same call with each: talking, speaking over it, passing something on, hearing what came of it, saying goodbye
- how it went being read with the next turn, at no cost of its own
- a key that is refused said in words; a page that goes and comes back, or stays away; a call ended before it was open
- a daemon that stops in the middle of one, which loses nothing of what was said

`test/e2e-profiles.ts` has two profiles, each with a daemon:

- a new one beginning with the models and keys it was given and nothing else
- their agents asking each other, handing over work and files, and looking in on each other's sessions
- one that is kept out being neither known nor told
- sessions and helpers on the tier the agent chose, each counted at its own price
- one removed for good, with its daemon

`test/e2e-sandbox.ts` has sessions work in sandboxes, with folders standing in for containers:

- work done without asking and committed when Mitt is sent back to do so, on a branch of the project, whose own files stay as they were
- what a session changed, seen while its container sleeps
- the work going on after a restart of the daemon, and in a new container when the first is gone
- a turn that is stopped, whose work so far still comes home
- a file handed over, fetched out of the container
- a session waiting while as many are awake as may be
- work given with `mitt run -x` and by another agent
- what is said without Docker, and in a folder that isn't in git

## Compared with opencode, today

Mitt has what Foundry gives it:
- durable sessions and approvals that survive a closed terminal
- an inspector showing every run, model request and tool call
- an OpenAI-compatible API over the same sessions

The basic loop matches opencode's:
- build and plan modes
- allow/ask/deny permissions with patterns
- AGENTS.md
- a subagent
- a task list

Not built yet, roughly in order:
- a full-screen TUI (today it's a line-based terminal UI)
- provider login flows
- GitHub mode (an issue or PR comment as a session, through a Foundry transmission)

For commands, "always allow" by pattern is on the web front only: the terminal's "always" still covers one command or file for the session. Its prompt stays up when the web or the reviewer answers first.
