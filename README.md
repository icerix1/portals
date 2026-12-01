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
| `Space` / `Shift` | Jump (hold in the air: jetpack) / sprint |
| Left click | Shoot; hold it to keep firing |
| `V` or middle click | Switch between gun and fists |
| `R` | Reload |
| `1`–`5` or wheel | Switch weapon |
| `Q` / `E` | Open the violet / green portal; press again to close it (both can be closed back to back) |
| Right click | Place or move the next portal (alternates) |
| `F` | Close both portals |
| Click or `Space` | Skip the replay |
| `Esc` | Pause |

### Phone (landscape)

| Control | Action |
| --- | --- |
| Drag on the left half | Move |
| Drag on the right half | Look |
| **Fire** | Shoot; hold to keep firing, drag it to aim |
| **P1** / **P2** | Open the violet / green portal; tap again to close it |
| **Jump** | Jump; keep it held for the jetpack |
| Gun / Fists selector | Tap **Fists** to put the gun away, **Gun** to bring it back |
| **Load** | Reload |
| Tap **Gun** in the selector | Next weapon (when the gun is already out) |
| Any button, held | Drag it to turn the camera while it does its thing |
| **II** | Pause |

## Lobby

The game opens on an entry screen: its button starts the audio and switches to fullscreen (browsers only allow both after a tap). A fullscreen toggle also sits in the lobby's top bar.

The fighters are round little creatures with long ears, huge sparkly eyes, a cat smile, a scarf and a puff of a tail. Yours has floppy bunny ears and a glowing sprout on its head; the bot is the grumpy cousin with pointed ears, a fang and a spiky tail. They blink, breathe, twitch their ears and swing their limbs when they walk.

Each fighter is one continuous skin, not parts stuck together: the body, cheeks, ears, paws, feet, tail, scarf and backpack are soft shapes that melt into each other, and a single mesh is wrapped around the result when the game loads. Walking, floppy ears and the wave are morphs of that skin. Only the eyes, nose and mouth sit on top.

The menu shows your character standing in the arena, with four tabs:

- **Play**: game mode and match rules (bot difficulty, bot style, rounds to win, random events).
- **Locker**: callsign, fur colour and accent colour, applied live to the whole character: the fur pick also tints the tummy, paws, tail and ears; the accent pick colours the scarf, feet, backpack and sprout.
- **Settings**: look sensitivity, field of view, invert look, music and effects volume.
- **Manual**: controls, where each weapon is, and the things worth knowing.

Settings, the character and the win/loss record are kept in the browser's local storage.

## How a match works

- Rounds start with a short countdown; a round ends when either fighter drops to zero health.
- Arenas take turns, one per round: **Grid** (flat, with pillars and long walls) and **Stacks** (a stepped tower and corner terraces).
- After each round a slow-motion replay shows the last seconds from a camera beside the loser. It can be skipped.
- A round that passes 80 seconds goes to sudden death: both fighters drop to 1 health.
- The HUD has a radar (the bot only shows while it sees you or has just fired), a feed of pickups and kills, and a results screen with match stats.

## The bot

The bot plays by the same rules as you: same body and physics, same jetpack, same inventory.

- It starts with the sidearm and goes to the pads for weapons, health when it is hurt, and power-ups.
- It reloads (which leaves it unable to shoot for a moment), switches weapon by range, jumps, and uses the jetpack to climb.
- It can also punch you if you get too close, and hit you with shots through a portal.
- When you are far away or out of sight it opens one portal near you and one next to itself, then walks through to flank you.

It has a difficulty (how well it shoots) and a style (how it likes to fight):

| Style | Behaviour |
| --- | --- |
| Rusher | Closes in, hops around, goes for the shotgun first |
| Sniper | Keeps its distance, aims better, goes for the railgun first |
| Trickster | Flanks through portals far more often, goes for the grenade launcher first |

## Movement

- **Jetpack**: keep jump held once you are in the air. The fuel runs out in about a second and comes back by itself after a short pause.
- **Fists**: the melee option you always have. A selector in the HUD shows whether the gun or the fists are up; with the fists up you see your two mittens held in a guard, the fire button throws punches (alternating hands), and you run a little faster. Picking any weapon brings the gun back.

## The arena moves

The yellow pieces of each arena shift every 20–30 seconds, after a warning: walls slide, covers rise into walls tall enough for portals, the central platform lifts. Portals on a moving piece close, and anyone in the way is pushed or carried.

## Weapons

You start every round with the sidearm only. Everything else sits on a pad at a fixed place in the arena and has to be picked up there; pads refill after a few seconds and walking over one again tops up ammo.

| Weapon | Where | Notes |
| --- | --- | --- |
| Sidearm | Always carried | Semi-automatic, endless spare ammo |
| Pulse rifle | Two pads on the sides | Automatic |
| Shotgun | Two pads on the sides | Loads shell by shell |
| Grenade launcher | Central platform | Grenades bounce and go through portals; the blast also throws you |
| Railgun | A high corner platform | One heavy, precise shot. Portals are the only way up |

Health packs sit on their own green pads.

### Power-ups

Two white pads per arena hand out a random power-up about every 30 seconds. Either fighter can take it.

- **Double damage** for 12 seconds.
- **Haste**: faster movement for 12 seconds.
- **Shield**: 50 points that absorb damage before health.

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
- **The floor is lava**: standing on the arena floor burns; anything above it is safe.
- **Black ice**: the ground is slippery.
- **Blackout**: the lights go out; portals, pads and shots still glow.
- **Lightning**: rings on the ground mark where each bolt lands a second later.

## Portal mechanics

- Portals go on walls, floors and ceilings with enough room. On walls near the ground they snap to it so you can walk in.
- Your portals are violet and green, the bot's are red and yellow. Both pairs work for everyone.
- Each portal shows the other side in real time.
- You keep your velocity and your view carries through, so falling into a floor portal can launch you out of a wall.
- The bot only walks through wall portals, but stepping on a linked floor portal drops it out of the other end.

## Look

- Each arena has its own palette, sky and lighting: Grid is a cool night, Stacks a warm dusk.
- Surfaces are bevelled panels with glowing seams and outlines; the pieces that move wear hazard stripes.
- A gradient sky with twinkling stars and a large planet, a skyline of lit towers beyond the walls, floor markings, drifting dust and corner light masts.
- Real-time shadows on computers. Phones use cheaper materials and no shadows.
- Events show in the scenery too: the lava floor glows and flows, the blackout dims everything but the glowing lines, fog swallows the sky.

## Sound

Everything is synthesized in the browser with WebAudio, with no audio files: weapon, reload, movement, portal and interface effects, plus a generated music loop that is calmer in the lobby, fuller in a fight and more urgent at low health.

## Layout

- `index.html`, `style.css` — lobby, HUD and touch controls
- `src/main.js` — player, weapons, pads, events, rounds, replay, lobby, input and main loop
- `src/weapons.js` — weapon stats and models
- `src/portals.js` — portal placement, rendering and transforms
- `src/bot.js` — the opponent (navigation, goals, weapons, styles)
- `src/fighter.js` — the character: skin generation, painting and animation
- `src/physics.js` — body collision and jetpack shared by player and bot
- `src/world.js` — arenas, moving pieces, pads and collision
- `src/audio.js` — synthesized effects and music
- `fonts/` — Barlow and Barlow Condensed (SIL Open Font License)
- `vendor/` — Three.js r170 (MIT license)
