---
name: make-a-kit
description: Set this agent up for another kind of work (writing, video, data, music, research, a trade of the user's own) by writing a kit, a folder that says what the agent does, how it checks its work and what it brings along. Use it when the user wants an agent for something other than coding, or wants one of their kits changed.
---

A kit sets Mitt up for one kind of work. It is a folder named for its id (letters, digits, `-` and `_`). `${CLAUDE_SKILL_DIR}/template` is a small one, for writing, that works as it is: read its files, copy the folder and change it.

- `kit.json`: what the kit is called and looks like, and what its work needs.
- `ROLE.md`: what the agent is told it does, and how it goes about it.
- `skills/<name>/SKILL.md`, `commands/<name>.md`, `agents/<name>.md`, `hooks/hooks.json` and `.mcp.json`, as in a Claude Code plugin. They are there only while the kit is in use, under their plain names: `/shorten`.

Where one of its files names another, write the KIT_ROOT variable as the template does: it becomes the kit's folder, wherever that is. CLAUDE_SKILL_DIR does the same in a SKILL.md, for that skill's folder.

## Settle these first

Work out what you can from the request and the user's files, and ask for the rest:

- What comes out: which files, in which formats, and what they are used for.
- How to tell that a result is right: what can be run, measured, rendered or looked at. Without a way to check, the agent can only guess.
- Which programs the work uses, and which of them are here (`command -v ffmpeg`).
- What may run without asking: commands that only read, or that write nothing but the result.

## kit.json

Only `title` and `description` have to be there.

- `icon`: code, cube, pen, film, chart, book, flask, music, globe or wrench (the default). `color`: blue, green, purple, orange, pink, teal or graphite (the default).
- `starters`: messages to begin with, 8 at most.
- `tools.off`: groups of tools the work has no use for, of shell, checks, lsp, web, browser, vision and explorer. Files can always be read and written.
- `defaults`: settings as in Mitt's config (`permission`, `web.allow`, `checks`, `verify`). They count where neither the user nor the project says anything. A kit can't let every command run, so name the ones it needs.
- `needs`: programs, each with what it is `for`. `optional` when the work can do without it, `install` for where to get it, and `at` for full paths to look at when it isn't on the PATH.

## ROLE.md

One paragraph on what the agent does and what a good result is. Then `How you work:` with five to eight points: the order to work in, the units and conventions, how to check the result, what to hand over and in which form. Write what someone good at this work would tell a new colleague. Leave out what every session is told anyway: to plan, to do no more than was asked, to hand results over with deliver.

The role is part of every request, so keep it short. What only some of the work needs goes in a skill.

When the agent would otherwise write the same script each time (a checker, a converter, a renderer), put it in a skill and say in its SKILL.md how to call it. One that needs nothing installed works everywhere.

## Where it goes

Write it where the user says, or else in `kits/<id>` in the project. Used in the project that holds it, a kit's hooks, servers and commands wait for the user, because the agent there could change them. In every other project they don't.

## Before you say it is done

1. Run `node "${KIT_ROOT}/../../bin/mitt.mjs" kits check <folder>`. It lists what is missing or can't be used; fix that until it finds nothing.
2. Run every script you wrote on a real example, and look at what came out.
3. Tell the user where the folder is and how to use it: "Add a kit" in the web page's settings, or `mitt kits add <folder>` in a terminal, and then choose it for a session, a project or everywhere. Adding it is theirs to do.
