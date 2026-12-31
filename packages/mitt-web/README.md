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
| `server.mjs` | Serves the page, and what is under `/api/mitt/` from the daemon. With `--profiles <folder>` also the other profiles, whose pages are under `/p/<id>/` and whose daemons are under `/api/p/<id>/mitt/`. |
| `gate.mjs` | What stands between the two: who may ask, what the daemon is told, and what comes back. |
| `components/Workbench.tsx` | The page: sidebar, session, message box and side panel, and what opens over them. |
| `components/home`, `chat`, `dock`, `panel`, `shell`, `trays`, `settings` | One folder for each part of it. |
| `components/partner`, `lib/partner.ts` | Your conversations with your own agent, at `/mitt`: what you two say to each other, the files and questions that come with it, what it is doing, and the sessions at work for it. What is new in the ones you aren't in is counted in `lib/partner-unread.ts`. |
| `components/voice`, `lib/voice` | Talking with your agent: the call in its conversation, small beside everything else, and as a letter once it is over. |
| `components/shell/Sides.tsx`, `SessionLists.tsx` | The two sides of the sidebar: your agent with its background work, and Coding with your own sessions. |
| `components/shell/Profiles.tsx`, `lib/profile.ts`, `lib/profiles.ts` | Your profiles at the foot of the sidebar: which one the address names, how the others stand, going to one and making one. |
| `components/results`, `lib/model` | What the agent hands over: 3D models, pictures, PDFs, tables, pages and data, each shown as what it is. |
| `components/mitt`, `lib/mitt` | The glove. |
| `components/saver`, `lib/savers`, `lib/sound` | The scenes that fill the screen while the agent works, their music, and what is heard in them. |
| `components/ui`, `components/motion` | What every part is made of: trays, menus, tiles, switches; things that fold, swap and travel. |
| `lib` | Everything without markup: the API, a conversation and its timeline, what `/` and `@` offer, what may be changed in Settings. |
| `app/styles` | One stylesheet for each part. Colours, type and curves are in `tokens.css`, movement in `motion.css`. |

## How it behaves

- **One thing at a time.** A choice opens in a tray that grows from the control you pressed, says one thing, and changes height as it goes on. Its title has the way back beside it. `useTray(name)` holds one and `Tray` draws it; the control is marked `data-tray="<name>"`.
- **Nothing jumps.** What stays on the page travels to its new place (`travel`, `useReorder`), what goes stays until it has gone (`usePresence`), and tabs move the way you chose (`useDirection`). Leaving is quicker than arriving.
- **Small touches often, big ones seldom.** The glove leans in when you type. It throws confetti only at the end of a long piece of work, and now and then, while you wait, it gets up to something ([below](#what-it-gets-up-to)).
- **A profile is a page of its own.** Going to another loads its address, and the browser slides from one to the other the way you went (`@view-transition` in `profiles.css`). Nothing of one is left in the other: what the browser keeps for a profile has its id in the key (`keptIn`), and only its colour and glove are known ahead, so the page has them before the daemon answers.
- **Looking wakes nothing.** A session's sandbox may be asleep, or gone. What it changed, its branch and its state are read from what the daemon keeps at home, so only a message starts it (`lib/sandbox.ts`).
- **What runs can be seen and stopped.** Commands and subagents of the turn, and what a session left running after it, are in the strip over the message box and under Tasks, each with its Stop (`lib/commands.ts`, `components/panel/Going.tsx`).
- **You don't wait for a download.** A repository that isn't on this computer yet is copied while you write. What you send stays in line until it is there, and goes back to the box when you give the copy up (`lib/start.ts`, `lib/repositories.ts`).
- **What you wrote isn't lost.** A message sent while the agent works is only an outline until the agent has read it (`lib/waiting.ts`). If the work is stopped first, the daemon goes away, or the message can't be sent, it goes back to the box with its files. One that a hook of yours refuses stays in the thread with the reason.
- **A wait says what for.** When the model can't be reached, the busy line says what is in the way and when it is tried next, with **Try now**. Work that was cut off says why at the end of the thread, with **Try again** (`lib/waits.ts`).
- **It keeps up with updates.** A page that is open while Mitt is updated goes on as it was. It says so at the top, and loads itself again once it is out of sight, unless a tray, the settings or a file you attached would be lost by it (`lib/update.ts`).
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
| Revs a motorbike, then rides it | One command has taken 30 seconds (Diesel's favourite) |
| Climbs a message and reads it | The work has gone on for 2 minutes |
| Takes the wheel | The same (Nappa's favourite) |
| Hammers a nail in | Four files changed in one run (Mitt's favourite) |
| Lands on a bug | A check or command that failed in this run passes now |
| Flies a plane over the message box | Long work, Ace only |
| Reads everything at once, in green | Ten files read in one run, Null only |
| Plants a flag | Work of 3 minutes ended well, Luna only |

They are kept seldom on purpose, since a surprise that comes every time is a loading animation. A reason may come to nothing. After one story there is none for 8 minutes, and the same one doesn't come back for 3 hours, whichever session you are in. In the chat with your agent, what its sessions do counts as its work. None starts while you type or look at another window, and a question for you ends one at once.

`lib/mitt/stories.ts` has the stories, their words and how rare they are, `lib/mitt/cues.ts` what in a run gives rise to them, and `lib/mitt/life.ts` sees one through. A new one needs an entry in `STORIES` and a reel.

## Calls

The receiver beside the box you write to your agent in calls it, and so does <kbd>⌘⇧K</kbd>. Settings → Voice says what carries the call.

You talk with a glove that wears a headset. Behind it, at a desk, is your agent. What is more than talk goes there as a paper plane, the lamp is on for as long as it is worked on, and word of it comes back the same way. The cord carries what is heard: your voice towards the glove, and its own back.

- **Nothing in it is for show.** Each pose, flight and wave comes from what the call says or from how loud somebody is. `lib/voice/scene.ts` is told of both and paints; it knows of no browser, so the tests play whole calls.
- **It goes where you go.** On any other page, and in another profile, it is a small card with its length, mute and hang up. It lives in `lib/voice/call.ts`, outside React, and a page that loads takes up the call of the last one.
- **Muted is silent, not gone.** The line goes on with silence in place of your voice.
- **A line that breaks is tried again** for half a minute, which is how long the other end waits.
- **Without a microphone you can write**, and hear the answers.

The sound is made ready for the line and played as it comes in `lib/voice/worklet.mjs`, away from the page's own work.

## Agent savers

Work that takes hours needn't be watched as text. An agent saver gives the whole screen to a scene the glove is about in, and the work changes the scene.

It is one journey without an end. No scene begins again: what comes next is made when the glove gets there, and forgotten when it is well behind. After four to seven minutes somewhere the glove travels on, and one sees it go: by rocket, by lift, in a balloon, in a bubble, under an umbrella, on a cart down a mine. The time of the day goes along.

| Scene | What is to be seen | What the work does |
| --- | --- | --- |
| **The long way round** | A steam train through fifteen countries, over viaducts, through tunnels cut open, up into the clouds | The whistle goes for every step |
| **Are we there yet** | A road trip from the driver's seat, along the sea and under it, over the pass, through a city in the rain and a giant's garden, with the wipers in time | Every step is a mile on the clock, and every file changed a card behind the visor |
| **Above it all** | From the seat of an open airplane: islands, alps, a sea of cloud and a land that somebody sewed, through rings of stars and right through a cloud | A balloon goes up for every step, and a pin into the map for every file changed |
| **Out for a walk** | A spacewalk, seen from inside the helmet: your own two gloves swap boards, stop leaks and wipe the wings of a station, while the whole Earth goes by below, by day and by night | Every step lights a lamp along the beam, and every file changed unfolds another piece of a wing |
| **One small hop** | A walk on the Moon in long, slow bounds: stones to crack, a flag to put up, a ball to hit, a car to drive, past the rabbits, the cheese and all that ever went missing on Earth | Every step puts a lamp by the way, and every file changed a crystal in the tray |
| **Ahead, please** | The bridge of a starship, from the captain's chair: point ahead and it goes, take a call from a duck, sign for the cake, mind the rocks, and leave that one button alone. Now and then one comes out in another universe, where everything has another colour | Every step lights a lamp on the way to the next star, and every file changed puts another star on the chart |
| **Behind the bar** | A café from behind its counter, with your own two gloves at work: they grind, press, froth and pour, for whoever comes in. Another café in another town every day | Every step brings somebody in, and every file changed puts a coin in the jar |
| **Once round the counter** | A sushi place from behind its counter: cut it, press it, roll it, set it on fire, and over the belt with it. Every day another view from its windows, one of them from under the sea. On its break the glove takes a plate and goes round as well | Every step sends a plate with a flag along the belt, and every file changed puts a coin before the lucky cat |
| **Chapter by chapter** | A desk, a typewriter and a fire: every sentence stands up out of a pop-up book as soon as it is written, and a finished one goes onto the shelf. Every day in another room, with something else outside the window. The cat has things to add, and on its break the glove climbs into its own story | Every step types the next sentence, and every file changed adds a page and has everybody in the story cheer |
| **Works on my machine** | Two screens, a rubber duck to talk to, and a small robot that can do whatever has just been written. When something is wrong with it, that crawls out of the screen and has to be caught. Every day somewhere else with a plug, and a robot that can do everything is sent off by drone | Every step teaches the robot something new and turns a test green, and every file changed is another knot in the graph |
| **Rain on the roofs** | A walk over the roofs of a city that has no edge, through rain, snow and clear nights | Somebody puts a lamp on for every step |
| **Down there** | A yellow submarine over reefs, wrecks and towns, under ice, and where the fish bring their own lamps | A light more swims along for every step |
| **The long build** | A tower up through storms, islands, stars and a sea that hangs in the air, and no roof in sight | Every file changed is another floor |
| **Small worlds** | One little planet after the other, of books, of cheese, of clocks, each with somebody living on it | Something grows for every file changed |
| **The works** | A house full of machines for marbles, hall after hall, playing along | Every step lets a marble go |

- **It comes when nobody is there.** After a minute without a touch while the agent works, or at once with `/saver`, which the chat with your agent takes too. There, the sessions it gave work to count as its work. Sent away, it stays away for 10 minutes. Started by hand it also takes the browser's full screen and keeps the display awake.
- **A question comes to the middle.** The scene goes dim, the glove leaves it to stand on the card, and <kbd>Y</kbd>, <kbd>N</kbd> and <kbd>A</kbd> answer as they do over the message box. A question of any other session comes up too, with its name.
- **It ends when the work does**, once it has said how that went. <kbd>Esc</kbd> ends it before, and never stops the work or answers a question. With no question up, any other key does the same.
- **Arrows go on to another scene, or back, <kbd>M</kbd> is for the sound.** Moving the pointer shows what the work is at. The glove can be pressed.

Settings → Appearance says when one comes on, whether it stays in one scene or goes on through all of them, and when it plays.

A scene is a `Scene` in `lib/savers/scenes`: it is told how much time went by, what the work has come to and which beat it is, and paints a `Field` of colours. It knows of no canvas, so the tests play an hour of each. `lib/savers/pieces.ts` makes what is ahead from its number, so that nothing is kept and nothing comes round, and `lib/savers/passage.ts` with `between.ts` is what lies between two scenes. A scene one sits in has a `seat`: the glove gets out of it to travel, and into it when it comes. `lib/savers/actor.ts` is the glove in it, with the same poses as anywhere else. In a scene where one works, `lib/savers/hands.ts` has the two hands one sees of oneself, a pair of whichever glove is worn: they are told where to be and how to hold what is there, and move as arms do. And `lib/savers/player.ts` puts it on the screen. Dots are as large as the screen makes them, so a big one costs no more than a small one: up to thirty pictures a second, fewer where that is much to ask, and none while the page is out of sight.

### What is heard

The music is written while it plays, so there is no loop to get tired of and no file to load. It is one piece, and has no parts either: nothing in it changes all at once. `lib/sound/tunes.ts` writes it bar by bar. Players come in and go out one at a time, and there are more and fewer of them like a tide, over minutes. The chords go round, and now and then one is exchanged for another. The key wanders, by way of the chords that lead there. A small tune is turned over, answered by a second voice, left, and remembered a quarter of an hour later. More of them play while much is being done, and fewer at night.

On the way to another scene the drums wait and the tempo glides, and what plays there comes in when the glove has arrived. `lib/sound/band.ts` plays it all with what the browser has, and each scene has modes, a tempo, instruments and air of its own (`MANNERS`).

What is seen and what is heard have one clock. The hammer falls on the beat because its reel is played a little faster or slower (`RHYTHM`), marbles land on theirs, and a whistle or a bubble waits for the next sixteenth and takes a note of the chord that sounds. A scene only says what happened (`Noise`), and the band decides how that sounds.

A scene that is `live` in `MANNERS` has no music. One hears the place itself, which `lib/sound/room.ts` puts together, and music only comes back on the way out. No recording is played there either. `lib/sound/foley.ts` works out what things sound like from what they are made of: cups and glass have a few tones that die away, and what is poured is hundreds of small bubbles. `lib/sound/talk.ts` gives the guests voices that speak in no language, and they take turns at their tables, more of them the fuller it is. All of it is made a few milliseconds at a time, so that the picture doesn't wait.

A browser plays nothing before the page was touched, and by default there is sound only in a saver you started yourself.

## What it can't do

- **The browser never has the daemon's token.** `gate.mjs` adds it on the way, and sends it to the daemon's own address only.
- **Another site can't use it.** The server listens on this computer only, answers its own address only, and refuses whatever another site asks for. No other site can show the page in a frame.
- **A key goes one way.** Settings sends it to the daemon, which says from then on only that there is one.
- **What the agent made can't run as this page.** Every answer from the daemon carries a policy that forbids scripts, so a drawing or a file is only looked at. A web page it hands over does run, at an address of its own (`v1-<result>.<session>.localhost`, with `.p-<profile>` before `.localhost` in another profile), which to the browser is another site: it can't read this page or ask the daemon for anything. That holds for a daemon on another computer too, whatever it answers.
