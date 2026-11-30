# Breach — portal duel

A 3D first-person shooter for the browser, built with [Three.js](https://threejs.org/).
It is a 1 v 1 duel against a bot that shoots back and opens its own portals. Each fighter
has a pair of linked portals, and anything can travel through any of them: you, the bot
and every shot. First to five rounds wins. Works on desktop and on phones.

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
| `1` `2` or wheel | Switch weapon (pulse rifle / shotgun) |
| `Q` / `E` | Place the violet / green portal |
| Right click | Place the next portal (alternates) |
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

- Rounds start with a short countdown; a round ends when either fighter drops to zero health.
- The bot comes in three difficulties (easy, normal, hard) that change its aim, reaction time, damage and how often it uses portals.
- The bot circles you while it has a line of fire, shoots in bursts, and can also hit you through a portal.
- When you are far away or out of sight it opens one portal near you and one next to itself, then walks through to flank you.
- Health and shotgun shells respawn at fixed spots; the two high corner platforms can only be reached with portals.

## Portal mechanics

- Portals go on walls with enough room; near the ground they snap to it so you can walk in.
- Your portals are violet and green, the bot's are red and yellow. Both pairs work for everyone.
- Each portal shows the other side in real time.
- You keep your velocity when crossing.
- Shots travel through portals, in both directions.

## Layout

- `index.html`, `style.css` — page, HUD and touch controls
- `src/main.js` — player, weapons, rounds, input and main loop
- `src/portals.js` — portal placement, rendering and transforms
- `src/bot.js` — the opponent: movement, aiming, portal tactics and pathfinding
- `src/world.js` — level and collision
- `src/audio.js` — synthesized sounds
- `vendor/` — Three.js r170 (MIT license)
