# Mitt

An agent for your projects. Out of the box it writes, changes, runs and reviews code; a kit sets it up for something else, such as research and data analysis, or 3D modelling. It works in your folder, in a git worktree, or in a container of its own that hands you back a branch. On the web page you can pick a repository on GitHub for it to work in, and open a pull request from what comes back. It runs on [Glove Foundry](https://glove.dterminal.net/foundry), as one daemon on your computer that every client talks to: the terminal, the web page, a script, or another agent.

Beside the sessions you have an agent of your own, which hands them work on a model that is worth it. Profiles keep work and home apart, each with an agent, and those agents can ask each other.

```sh
pnpm install
pnpm mitt        # a session in the terminal
pnpm build       # the web front: once, and again after a change to it
pnpm mitt web    # serves it and says where
```

It needs Node 22.13 or later, and a model: a key goes in `~/.config/mitt/config.json`. [Mitt's README](packages/mitt/README.md) says how, and has everything else: modes, approvals, kits, skills, plugins, results, and driving it from elsewhere.

| Package | |
| --- | --- |
| [`mitt-agent`](packages/mitt) | The agent and the `mitt` command. |
| [`mitt-daemon`](packages/mitt-daemon) | The daemon: projects, threads and turns, and plugins for files, git, GitHub, browsers, language servers, MCP, results, and containers to work in. It knows nothing about Mitt, and can host another Foundry app. |
| [`mitt-web`](packages/mitt-web) | The web front. |
| [`mitt-bench`](benches/mitt-bench) | Small coding tasks with checks of their own, to measure what a change to Mitt or its model does. |

`pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` are what CI runs.

Mitt was called Leather until 26 December 2026. If you ran it under that name, `node scripts/from-leather.mjs` says what it would bring over (your config, your sessions, their history), and with `--copy` copies it. Leather's own folders stay as they are.
