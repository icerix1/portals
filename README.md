# Breach — portal shooter

A 3D first-person shooter for the browser, built with [Three.js](https://threejs.org/).
The current game mode is Portal Duel: a 1 v 1 against a bot that shoots back and opens its
own portals. Each fighter has a pair of linked portals, and anything can travel through any
of them: you, the bot, bullets and grenades. Works on desktop and on phones.

## Running it

There is no build step. The folder has to be served over HTTP (ES modules do not load from `file://`):

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

It also works as-is on any static host (Vercel, GitHub Pages, ...).

## Controls

### Desktop

| Key | Action |
| --- | --- |
| `W` `A` `S` `D` | Move |
| Mouse | Aim |
| `Space` / `Shift` | Jump / sprint |
| Left click | Shoot |
| `R` | Reload |
| `1`–`5` or wheel | Switch weapon |
| `Q` / `E` | Place the violet / green portal |
| Right click | Place the next portal (alternates) |
| `F` | Close the portals |
| Click or `Space` | Skip the replay |
| `Esc` | Pause |

### Phone (landscape)

| Control | Action |
| --- | --- |
| Drag on the left half | Move |
| Drag on the right half | Look |
| **Fire** | Shoot (drag it to aim while firing) |
| **P1** / **P2** | Place the violet / green portal |
| **Jump**, **Load**, **Swap** | Jump, reload, switch weapon |
| **II** | Pause |

## Lobby

The game opens on an entry screen: its button starts the audio and switches to fullscreen (browsers only allow both after a tap). A fullscreen toggle also sits in the lobby's top bar.

The fighters are round little characters with big eyes, tiny arms and tiny legs; they blink, breathe and swing their limbs when they walk.

The menu shows your character standing in the arena, with four tabs:

- **Play**: game mode and match rules (bot difficulty, rounds to win, random events).
- **Locker**: callsign, body colour and accent colour (hands, feet and antenna), applied to the character live.
- **Settings**: look sensitivity, field of view, invert look, music and effects volume.
- **Manual**: controls, where each weapon is, and the things worth knowing.

Settings, the character and the win/loss record are kept in the browser's local storage.

## How a match works

- Rounds start with a short countdown; a round ends when either fighter drops to zero health.
- After each round a slow-motion replay shows the last seconds from a camera beside the loser. It can be skipped.
- The bot circles you while it has a line of fire, shoots in bursts, and can also hit you through a portal.
- When you are far away or out of sight it opens one portal near you and one next to itself, then walks through to flank you.
- The HUD has a radar (the bot only shows while it sees you or has just fired), a feed of pickups and kills, and a results screen with match stats.

## Weapons

You start every round with the sidearm only. Everything else sits on a pad at a fixed place in the arena and has to be picked up there; pads refill after a few seconds and walking over one again tops up ammo.

| Weapon | Where | Notes |
| --- | --- | --- |
| Sidearm | Always carried | Semi-automatic, endless spare ammo |
| Pulse rifle | Two pads on the sides | Automatic |
| Shotgun | Two pads on the sides | Loads shell by shell |
| Grenade launcher | Central platform | Grenades bounce and go through portals; the blast also throws you |
| Railgun | A high corner platform | One heavy, precise shot. Portals are the only way up |

Health packs sit on two ground pads and on the other high platform.

### Reloading

Reloads happen in stages, each with its own sound and animation, and the ammo only changes when the magazine actually goes in.

- Reloading with rounds left keeps one in the chamber (capacity + 1) and is quicker.
- Running dry adds a rack of the slide at the end, so it takes longer.
- The shotgun loads one shell at a time; firing interrupts the reload.
- Switching weapons cancels a reload.

## Random events

Every so often an event is announced and then lasts a few seconds. It affects both fighters.

- **Scrambled controls**: movement is reversed; the bot's aim gets worse.
- **Low gravity**: higher jumps and slow falls.
- **Fog bank**: nobody can see far.
- **Portal storm**: every placed portal keeps jumping to a random wall.

## Portal mechanics

- Portals go on walls, floors and ceilings with enough room. On walls near the ground they snap to it so you can walk in.
- Your portals are violet and green, the bot's are red and yellow. Both pairs work for everyone.
- Each portal shows the other side in real time.
- You keep your velocity and your view carries through, so falling into a floor portal can launch you out of a wall.
- The bot only walks through wall portals, but stepping on a linked floor portal drops it out of the other end.

## Sound

Everything is synthesized in the browser with WebAudio, with no audio files: weapon, reload, movement, portal and interface effects, plus a generated music loop that is calmer in the lobby, fuller in a fight and more urgent at low health.

## Layout

- `index.html`, `style.css` — lobby, HUD and touch controls
- `src/main.js` — player, weapons, pads, events, rounds, replay, lobby, input and main loop
- `src/weapons.js` — weapon stats and models
- `src/portals.js` — portal placement, rendering and transforms
- `src/bot.js` — the opponent and the fighter model
- `src/world.js` — level, pads and collision
- `src/audio.js` — synthesized effects and music
- `fonts/` — Barlow and Barlow Condensed (SIL Open Font License)
- `vendor/` — Three.js r170 (MIT license)
