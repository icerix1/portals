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
| `1`–`4` or wheel | Switch weapon |
| `Q` / `E` | Place the violet / green portal |
| Right click | Place the next portal (alternates) |
| Click or `Space` | Skip the replay |
| `F` | Close the portals |
| `Esc` | Pause |

### Phone (landscape)

| Control | Action |
| --- | --- |
| Drag on the left half | Move |
| Drag on the right half | Look |
| **Fire** | Shoot (drag it to aim while firing) |
| **P1** / **P2** | Place the violet / green portal |
| **Jump**, **Reload**, **Swap** | Jump, reload, switch weapon |
| **II** | Pause |

## How a match works

- The main menu picks the game mode and the match setup: bot difficulty, rounds to win (3, 5 or 7) and whether random events are on.
- Rounds start with a short countdown; a round ends when either fighter drops to zero health.
- After each round a slow-motion replay shows the last seconds from a camera beside the loser. It can be skipped.
- The bot circles you while it has a line of fire, shoots in bursts, and can also hit you through a portal.
- When you are far away or out of sight it opens one portal near you and one next to itself, then walks through to flank you.

## Weapons

- **Pulse rifle** and **shotgun**: always available. Shells respawn at a fixed spot.
- **Grenade launcher**: grenades bounce, go through portals and explode on a timer or on contact. The blast also throws you, which works as a jump boost.
- **Railgun**: one slow, precise, heavy shot.
- The last two appear at two spots in the arena with limited ammo and are dropped when empty.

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

## Layout

- `index.html`, `style.css` — page, HUD and touch controls
- `src/main.js` — player, weapons, events, rounds, replay, input and main loop
- `src/portals.js` — portal placement, rendering and transforms
- `src/bot.js` — the opponent: movement, aiming, portal tactics and pathfinding
- `src/world.js` — level and collision
- `src/audio.js` — synthesized sounds
- `vendor/` — Three.js r170 (MIT license)
