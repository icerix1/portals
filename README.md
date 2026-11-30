# Breach — portal shooter

A 3D first-person shooter for the browser, built with [Three.js](https://threejs.org/).
Survive waves of enemies in an arena using two linked portals: you, your bullets
and the enemies can all travel through them. Works on desktop and on phones.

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

## Portal mechanics

- Portals go on walls with enough room; near the ground they snap to it so you can walk in.
- Each portal shows the other side in real time.
- The player keeps their velocity when crossing.
- Shots travel through portals; a kill made that way scores ×1.5.
- Ground enemies use portals as a shortcut when it pays off.
- Drone projectiles that cross a portal start damaging enemies.
- The high corner platforms (with supplies) can only be reached with portals.

## Layout

- `index.html`, `style.css` — page, HUD and touch controls
- `src/main.js` — player, weapons, waves, input and main loop
- `src/portals.js` — portal placement, rendering and transforms
- `src/enemies.js` — enemies, projectiles and pathfinding
- `src/world.js` — level and collision
- `src/audio.js` — synthesized sounds
- `vendor/` — Three.js r170 (MIT license)
