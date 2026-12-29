# Mitt

Mitt in the browser. One page covers every project and session of the daemon. The name comes from the glove that lives above the message box.

The page keeps nothing of its own but how it looks, your drafts, which sessions are pinned, how much of what your own agent sent you have seen, and whether it notifies you. Everything else is the daemon's, so a terminal, a second tab and another agent all see the same sessions.

## Run it

```bash
mitt web                    # the daemon serves the built page, and this prints its address
mitt web --remote farm      # the same for another computer's daemon, named in your config
mitt web stop
```

The daemon serves what `pnpm build` left in `.next`, so build once first, and again after a change.

To work on the page, let it reach the daemon that is already running:

```bash
mitt daemon start
pnpm dev                          # http://127.0.0.1:4151, or the next free port
pnpm dev --port 4170 --daemon-home /tmp/try/daemon    # another daemon's home
```

A daemon started with `MITT_DEMO=1` answers from a script instead of a model, which costs nothing and does the same every time. `--demo` says which: `fix-sum`, `plan`, `denied`, `slow`, `mcp`, `verify`, `gallery` and the others in `mitt/src/models/demo-scripts.ts`.

```bash
pnpm dev --demo fix-sum
pnpm typecheck && pnpm lint && pnpm test
```

## Where things are

| | |
| --- | --- |
| `server.mjs` | Serves the page, and what is under `/api/mitt/` from the daemon. |
| `gate.mjs` | What stands between the two: who may ask, what the daemon is told, and what comes back. |
| `components/Workbench.tsx` | The page: sidebar, session, message box and side panel, and what opens over them. |
| `components/home`, `chat`, `dock`, `panel`, `shell`, `trays`, `settings` | One folder for each part of it. |
| `components/partner`, `lib/partner.ts` | The conversation with your own agent, at `/mitt`: what you two say to each other, the files and questions that come with it, what it is doing, and the sessions at work for it. |
| `components/results`, `lib/model` | What the agent hands over: 3D models, pictures, PDFs, tables, pages and data, each shown as what it is. |
| `components/mitt`, `lib/mitt` | The glove. |
| `components/ui`, `components/motion` | What every part is made of: trays, menus, tiles, switches; things that fold, swap and travel. |
| `lib` | Everything without markup: the API, a conversation and its timeline, what `/` and `@` offer, what may be changed in Settings. |
| `app/styles` | One stylesheet for each part. Colours, type and curves are in `tokens.css`, movement in `motion.css`. |

## How it behaves

- **One thing at a time.** A choice opens in a tray that grows from the control you pressed, says one thing, and changes height as it goes on. Its title has the way back beside it. `useTray(name)` holds one and `Tray` draws it; the control is marked `data-tray="<name>"`.
- **Nothing jumps.** What stays on the page travels to its new place (`travel`, `useReorder`), what goes stays until it has gone (`usePresence`), and tabs move the way you chose (`useDirection`). Leaving is quicker than arriving.
- **Small touches often, big ones seldom.** The glove leans in when you type. It throws confetti only at the end of a long piece of work, and a handful of times a day, while you wait, it gets up to something ([below](#what-it-gets-up-to)).
- **Looking wakes nothing.** A session's sandbox may be asleep, or gone. What it changed, its branch and its state are read from what the daemon keeps at home, so only a message starts it (`lib/sandbox.ts`).
- **What runs can be seen and stopped.** Commands and subagents of the turn, and what a session left running after it, are in the strip over the message box and under Tasks, each with its Stop (`lib/commands.ts`, `components/panel/Going.tsx`).
- **You don't wait for a download.** A repository that isn't on this computer yet is copied while you write. What you send stays in line until it is there, and goes back to the box when you give the copy up (`lib/start.ts`, `lib/repositories.ts`).
- **What you wrote isn't lost.** A message sent while the agent works is only an outline until the agent has read it (`lib/waiting.ts`). If the work is stopped first, the daemon goes away, or the message can't be sent, it goes back to the box with its files. One that a hook of yours refuses stays in the thread with the reason.
- **It rests when you do.** The glove naps after a while, the sky stands still while you use another window, and nothing moves in a hidden tab.
- **It costs little to leave open.** Chrome restyles the page sixty times a second for an animation that never ends, so ours are written `infinite paused` and `useEndlessMotion` moves them on ten times a second. A test holds the stylesheets to it.
- **It works without the movement.** With reduced motion everything still happens, at once, and the glove holds the frame that says it best.
- **It works by hand and by key.** `/` and `@` offer what the project has, <kbd>⌘K</kbd> finds the rest, and everything a pointer can do has a key.

Colours come from the tokens, never from a component. A class starts with its feature's name (`.kit-mark`, not `.mark`), since all the stylesheets are one page's.

## The glove

It walks upside down on its fingers. A `Pose` says where its fingers, thumb, eyes and cuff are, and `lib/mitt/draw.ts` paints it pixel by pixel. `lib/mitt/moods.ts` holds its moods: short reels of poses, each something true of the session (it reads, it runs a command, it waits on you) or something you did (dropped a file, picked it up).

To give it a new mood, add its name to `Mood` and its reel to `REELS`, with the frame to hold when motion is reduced, then say when it happens in `lib/moments.ts`. Settings → Appearance puts it away.

### Six gloves

Settings → Appearance also says which glove it is. They share one rig and one job, so a mood means the same on each. What differs is who does it: its paint and what it wears, its temper (how fast it walks, how long it can sit still, how it falls), and its own way with some of the moods.

| | |
| --- | --- |
| **Mitt**, the work glove | Steady and glad to help. |
| **Nappa**, the leather glove | Unhurried and a little vain. Polishes its button, lifts its cuff to you, takes a bow. |
| **Diesel**, the biker glove | Restless. Stamps where others run, and hates being tickled. |
| **Luna**, the astronaut's glove | Hops, floats, sleeps off the ground, and comes down slowly. |
| **Null**, the hacker glove | Hood up, awake for hours, types with its visor down. |
| **Ace**, the pilot's glove | Salutes, enjoys being picked up, and comes down by parachute. |

A glove is one entry in `lib/mitt/gloves.ts`: `inks`, `dress`, `temper` and `ways`. A mood it has no way of its own with, it does as Mitt does. The tests go through every mood of every glove.

### What it gets up to

A story is a longer thing it does while you wait. Each has one reason, something true of the work, and pointing at the glove says which.

| Story | When |
| --- | --- |
| Plays with a yo-yo | Mitt has been thinking for 40 seconds and nothing moves |
| Revs a motorbike, then rides it | One command has taken 45 seconds (Diesel's favourite) |
| Climbs a message and reads it | The work has gone on for 3 minutes |
| Takes the wheel | The same (Nappa's favourite) |
| Hammers a nail in | Six files changed in one run (Mitt's favourite) |
| Lands on a bug | A check or command that failed in this run passes now |
| Flies a plane over the message box | Long work, Ace only |
| Reads everything at once, in green | Fourteen files read in one run, Null only |
| Plants a flag | Work of 5 minutes ended well, Luna only |

They are kept rare on purpose, since a surprise that comes every time is a loading animation. A reason mostly comes to nothing. After one story there is none for 25 minutes, and the same one doesn't come back for 20 hours, whichever session you are in. None starts while you type or look at another window, and a question for you ends one at once.

`lib/mitt/stories.ts` has the stories, their words and how rare they are, `lib/mitt/cues.ts` what in a run gives rise to them, and `lib/mitt/life.ts` sees one through. A new one needs an entry in `STORIES` and a reel.

## What it can't do

- **The browser never has the daemon's token.** `gate.mjs` adds it on the way, and sends it to the daemon's own address only.
- **Another site can't use it.** The server listens on this computer only, answers its own address only, and refuses whatever another site asks for. No other site can show the page in a frame.
- **A key goes one way.** Settings sends it to the daemon, which says from then on only that there is one.
- **What the agent made can't run as this page.** Every answer from the daemon carries a policy that forbids scripts, so a drawing or a file is only looked at. A web page it hands over does run, at an address of its own (`v1-<result>.<session>.localhost`), which to the browser is another site: it can't read this page or ask the daemon for anything. That holds for a daemon on another computer too, whatever it answers.
