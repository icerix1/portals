# Puffgate — portal shooter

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

### Installing it

The game is a web app that can be installed: on Android or a computer, the browser offers "Install" (there is also an Install button in Settings when the browser allows it); on an iPhone, use Share → Add to Home Screen. Installed, it opens fullscreen without the browser bars and works without a connection.

## Controls

### Desktop

| Key | Action |
| --- | --- |
| `W` `A` `S` `D` | Move |
| Mouse | Aim |
| `Space` / `Shift` | Jump (hold in the air: jetpack) / sprint |
| Left click | Shoot; hold it to keep firing |
| `1` / `2` | Hold the weapon in that slot · keep it pressed to drop it |
| `V`, wheel or middle click | Switch to the other slot |
| `G` | Grab the weapon or ability you are standing next to |
| `R` | Reload |
| `1`–`8` or wheel | Switch weapon |
| `Q` / `E` | Open the violet / green portal; press again to close it (both can be closed back to back) |
| Right click | Quick click: portal 1 · hold: portal 2 (places or moves it) |
| `C` | Use the ability you carry |
| `F` | Close both portals |
| Click or `Space` | Skip the replay |
| `Esc` or `P` | Pause |
| `M` | Music on / off |
| Arrow keys | Move, same as `W` `A` `S` `D` |

Every key in the table can be changed in Settings → Keyboard: click a key and press the new one (if it was already in use, the two swap). The mouse buttons, the number keys and the arrows are fixed.

The on-screen buttons only show in touch mode. The game starts in whichever layout fits the device's main pointer and then follows what you actually use: touching the screen brings the buttons up, moving a mouse or pressing a key puts them away. The pause screen lists the keys.

### Phone (landscape)

| Control | Action |
| --- | --- |
| Drag on the left half | Move |
| Drag on the right half | Look |
| **Fire** | Shoot; hold to keep firing, drag it to aim |
| **Portal** | Quick tap: portal 1 · hold: portal 2. Doing it again moves the portal |
| The two small **×** buttons above it | Close portal 1 (violet) or portal 2 (green) |
| **Skill** | Use the ability you carry |
| **Jump** | Jump; keep it held for the jetpack |
| Slot 1 / Slot 2 | Tap a slot to hold that weapon · keep your finger on it to drop it |
| Grab | Appears when you are next to a weapon or an ability; tap it to take it |
| **Load** | Reload |
| Tap **Gun** in the selector | Next weapon (when the gun is already out) |
| Any button, held | Drag it to turn the camera while it does its thing |
| **II** | Pause |

The buttons can be moved and resized: Settings → Touch buttons → Edit layout, then drag each one where you want it.

## Lobby

The game opens on an entry screen: its button starts the audio and switches to fullscreen (browsers only allow both after a tap). A fullscreen toggle also sits in the lobby's top bar.

The fighters are perfectly round little balls with stubby arms, small feet, long ears, huge sparkly eyes, a cat smile and a tail. Their bodies are completely smooth, with a soft sheen and rim light that make them read as plush. Their markings (tummy, blush, paws, feet, inner ears) are painted per pixel by the skin shader, so the edges stay clean at any distance. Yours has floppy bunny ears; the bot is the grumpy cousin with pointed ears, a fang and a pointed tail. They blink, breathe, twitch their ears and swing their limbs when they walk.

Each fighter is one continuous skin, not parts stuck together (and so are the first-person paws): the body, cheeks, ears, paws, feet and tail are soft shapes that melt into each other, and a single mesh is wrapped around the result when the game loads. Walking, floppy ears and the wave are morphs of that skin. Only the eyes, nose and mouth sit on top.

The first time you press Play you get a short practice: seven steps (move, jetpack, both portals, go through, grab a weapon, hit the bot) against a bot that stands still. It can be skipped, and replayed from the Manual tab.

The menu shows your character standing in the arena, with five tabs:

- **Play**: game mode and match rules (bot difficulty, bot style, rounds to win, random events).
- **Locker**: callsign, fur colour and accent colour, applied live to the whole character: the fur pick also tints the tummy, paws, tail and ears; the accent pick colours the feet.
- **Career**: totals across every match: record, win rate, rounds, best streak, accuracy, damage, favourite weapon, portal kills.
- **Settings**: look sensitivity, field of view, invert look, aim assist and vibration (touch), keyboard bindings, touch button layout, graphics quality, music and effects volume.
- **Manual**: controls, where each weapon is, and the things worth knowing.

Settings, the character and the win/loss record are kept in the browser's local storage.

## How a match works

- Rounds start with a short countdown; a round ends when either fighter drops to zero health.
- The arenas are 104 m across and take turns, one per round. Neither is symmetric; each is a handful of places with their own character. **Hangar**: a cargo bay of crates and narrow lanes in the west, an L-shaped catwalk overhead with a lift under its corner, an open launch deck under the big dive tower in the east, a chicane of two walls in the north-east and a balcony in the south-east. **Atrium**: a stepped platform off-centre with a lift on top and the dive tower's board reaching it, a raised gallery along the east wall with stairs and a bridge across, and a trench between two low walls in the north.
- After each round a slow-motion replay shows the last seconds from a camera beside the loser. It can be skipped.
- A round that passes 100 seconds goes to sudden death: both fighters drop to 1 health.
- The HUD has a radar (the bot only shows while it sees you or has just fired), a feed of pickups and kills, and a results screen with match stats.

## The bot

The bot plays by the same rules as you: same body and physics, same jetpack, same inventory.

- It starts with the sidearm and goes to the pads for weapons, abilities and power-ups.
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
- **Fists**: what you have in an empty slot. With the fists up you see your own two round little paws on stubby arms, the fire button throws punches (alternating hands, each one stretching forward), and you run a little faster.

## The arena moves

The yellow pieces of each arena shift every 20–30 seconds, after a warning: walls slide, covers rise into walls tall enough for portals, the central platform lifts. Portals on a moving piece close, and anyone in the way is pushed or carried.

## Weapons

You carry at most two weapons, one per slot, and an empty slot means fists. Every round starts with the sidearm in slot 1 and fists in slot 2.

- Weapons and abilities are not taken by walking over them. Get close and a prompt appears: press `G`, or tap **Grab** on a phone. Power-ups are still taken by touching them.
- With both slots full, grabbing a weapon swaps it for the one in your hands, which is left on the floor and can be picked up again.
- Hold a slot's button to drop that weapon and go to fists.
- Grabbing a weapon you already carry tops up its ammo.

Each arena has five weapon pads at fixed places; pads refill about 14 seconds after they are taken. The bot carries the sidearm and one other weapon, and replaces that one when it runs dry.

| Weapon | Notes |
| --- | --- |
| Sidearm | Always carried. Endless spare ammo |
| Pulse rifle | Automatic and steady |
| Shotgun | Loads shell by shell |
| Grenade launcher | Grenades bounce and go through portals; the blast also throws you |
| Railgun | One heavy, precise shot |
| Flamethrower | Short range and wide: hard to miss with |

Holding fire keeps any of them shooting.

### Health

There are no health packs. Health comes back on its own, for both fighters, after four seconds without being hit (until sudden death starts).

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

### Abilities

Three triangle pads per arena hand out a random ability, and refill about 25 seconds after being taken. You carry one at a time, with two uses. The bot can take them too.

- **Dash**: a burst of speed in the direction you look.
- **Shockwave**: hurts and throws the bot if it is close and in sight.
- **Cloak**: the bot loses you for five seconds, or until you shoot.
- **Barrier**: nothing hurts you for two and a half seconds.
- **Mend**: gives back 60 health at once.

## Feel

- Damage numbers pop out of whatever you hit, the camera shakes with blasts, hits and hard landings, and spent casings hop out of the gun.
- Sound is positional: the bot's shots, steps, portals and explosions get quieter with distance and pan left or right.
- On phones there is aim assist (the camera slows near the bot and leans towards it while you fire or move) and vibration on hits and pickups. Both can be turned off.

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

### Momentum

Speed goes through a portal exactly as it came in, turned to face out of the exit. That makes flings possible:

- Fall into a portal on the floor and you come out of the other one just as fast. Put the exit on a wall and the fall becomes a flight across the arena.
- A floor portal under a ceiling portal is an endless fall that keeps building speed (up to 58 m/s); move one of the two to a wall to launch.
- In the air, steering only adds speed in the direction you push; it never takes momentum away. Pushing against your flight brakes it gently.
- Landing faster than you can run makes you slide and lose the extra speed gradually; jump again straight away and you keep nearly all of it.
- Each arena has one big **dive tower** in the accent colour against a side wall: three jetpack-high steps up to 10 m, with a long diving board at 6.8 m. In the Atrium the board reaches the stepped platform. There are smaller towers in some corners, and the outer walls are 16 m tall, so portals can go high up.
- A speed readout appears and the view widens once you go fast.
- Each portal shows the other side in real time.
- You keep your velocity and your view carries through, so falling into a floor portal can launch you out of a wall.
- The bot only walks through wall portals, but stepping on a linked floor portal drops it out of the other end.

## Look

- Each arena has its own palette, sky and lighting: Hangar is the day side, Atrium the night side.
- Surfaces are bevelled panels with glowing seams and outlines; the pieces that move wear hazard stripes.
- A gradient sky with twinkling stars and a large planet, a skyline of lit towers beyond the walls, floor markings, drifting dust and corner light masts.
- Three quality levels (Settings): Low uses cheap materials, half-resolution portal views and no antialiasing; Medium adds the full materials; High adds real-time shadows and sharper rendering. Phones start on Low, computers on High.
- Events show in the scenery too: the lava floor glows and flows, the blackout dims everything but the glowing lines, fog swallows the sky.

## Performance

- Resolution adapts on its own: when frames come in slow the picture is drawn smaller, and it sharpens again when there is time to spare. If that is not enough, fewer portal views are drawn.
- Portal views are rationed: none for portals too far to make out, and distant ones refresh every other frame.
- Everything in the arena that never moves is drawn as one mesh per kind of surface, and the skyline as a single mesh.
- The HUD only touches the page when a value changes, and the radar redraws every fourth frame.

## Sound

**Music** is two recorded tracks in `audio/`, streamed while you play:

- **Lobby**: an electronic cyberpunk track.
- **Battle**: a metal track. Between rounds it is muffled and turned down, and it opens up again when the fight starts.

The tracks cross-fade when a match starts or ends. If the files cannot be loaded, a generated score (a dark lobby piece and a distorted battle riff) plays instead.

**Effects** are synthesized in the browser with WebAudio, with no audio files. They are built from layered, filtered noise and low thumps rather than beeps — a sharp crack, a coloured body, a punch and a tail for each shot — and every effect passes through a short room reverb. They cover weapons, reload stages, movement, portals, abilities and the interface.

### Music credits

Both tracks are public domain (CC0) from OpenGameArt.org, re-encoded and level-matched:

- Battle: "Silver Bullet" by Kirill09 — https://opengameart.org/content/silver-bullet
- Lobby: "Welcome Mix" from "T & T Free Cyberpunk Pack 2" by Bobjt (first 2:36) — https://opengameart.org/content/t-t-free-cyberpunk-pack-2

## Layout

- `index.html`, `style.css` — lobby, HUD and touch controls
- `src/main.js` — player, weapons, pads, events, rounds, replay, lobby, input and main loop
- `src/weapons.js` — weapon stats and models
- `src/portals.js` — portal placement, rendering and transforms
- `src/bot.js` — the opponent (navigation, goals, weapons, styles)
- `src/fighter.js` — the character: skin generation, painting and animation
- `src/physics.js` — body collision and jetpack shared by player and bot
- `src/world.js` — arenas, moving pieces, pads and collision
- `src/sketch.js` — the hand-drawn rendering pass
- `src/look.js` — which look is active
- `src/net.js` — connection to the room server for online play
- `server/` — the room server (Node, WebSocket)
- `src/audio.js` — synthesized effects, the music player and the fallback score
- `audio/` — the two music tracks
- `fonts/` — Barlow and Barlow Condensed (SIL Open Font License)
- `manifest.webmanifest`, `sw.js`, `icons/` — install and offline support
- `vendor/` — Three.js r170 (MIT license)

## Game modes

The lobby has two mode cards; the chosen one is marked **Selected** and Play follows it.

- **Bots**: with *Bots* set to 1 it is the classic portal duel in rounds. With 3, 5, 7 or 8 bots it is a **free-for-all**: everyone against everyone, the fallen come back after three seconds, and the first to the kill target (9, 15 or 21) wins.
- **Online**: up to 8 players in a room, always as a free-for-all. A room holds eight fighters; empty seats, up to the *Bots* setting, are filled with bots.

Eight fighters stay affordable because the extra bots use a lighter mesh (about a fifth of the triangles), share one height map, take turns at path-finding and fight without portals.

## Online

One player presses **Create room** (or Play with the Online card selected) and gets a four letter code. The others type it and press **Join**. When everyone is in, the host presses **Play**.

- A small server (`server/`) only gathers the players and passes messages between them. Every browser runs its own fighter and reports its position about 20 times a second.
- The host also runs the bots that fill the empty seats and reports them the same way.
- Whoever fires decides that a shot hit and tells whoever runs the victim (the victim's own game, or the host for a bot); that game applies the damage and announces a knock-out, which is what everyone counts for the score. Portals, grenades and pads are replayed on every side.
- If the host leaves, the room closes. If anyone else leaves, the match goes on without them.
- Random events, arena shifts and the kill replay are left out online. Weapons dropped on the floor are only visible to whoever dropped them.
- The game connects to the server at `wss://puffgate.onrender.com` (set as `SERVER` in `src/main.js`). When the page is opened from `localhost` it uses `ws://localhost:8787` instead.

### Running the server

Locally:

```
cd server
npm install
npm start
```

On Render: create a **Web Service** from this repository with root directory `server`, build command `npm install` and start command `node server.js` (or use the `render.yaml` blueprint). The address the game uses is the service URL with `wss://` in front. On the free plan the service sleeps after a while without use, so the first connection can take up to a minute.

## Inked rendering

The game is drawn like clean inked artwork. It is on by default and can be switched off in Settings (*Hand-drawn look*).

- The 3D scene is rendered normally into a multisampled texture, and one more pass (`src/sketch.js`) adds an even dark outline round every shape and along every crease (found from breaks and bends in depth), a lighter line where colour changes sharply on a flat surface, and slightly richer colour with cool shadows.
- There is deliberately no grain, hatching or moving line: an earlier version had them and it looked dirty and was tiring in a fast game.
- The interface is paper cards with slightly uneven pen borders, marker colours and handwriting (Caveat Brush and Patrick Hand, both under the Open Font License). Numbers over the picture are white comic lettering with an ink outline.
- Hits and knock-outs get hand-lettered sound effects in the world: BONK!, POP!, BOOM!, ZAP!, fwip.

## Weapons: one silhouette each

Each gun starts from a side profile, an outline cut out of a slab with bevelled edges, with rings, balls, cones and tubes on top, so it has a real silhouette. Every one has something only it has: the sidearm's bulb of light inside an emitter ring, the pulse rifle's carry handle and vented shroud, the shotgun's twin barrels that flare at the mouth, the launcher's revolving drum and loop stock, the railgun's two prongs with coils round a line of light, and the flamethrower's round tank and wide bell.

## The look: an orbital station

The arenas are the decks of a bright station in orbit, with the planet outside.

- **Restraint**: each deck is neutral greys plus one accent colour (orange in the Hangar, pink in the Atrium), kept for what matters: the dive towers, the moving parts and one stripe round the hull.
- **Surfaces** are flat painted panels with seams and bolts and no lettering, so nothing repeats. The signs are placed by hand and appear once: a bay letter high on each wall, a number on the floor at each end.
- **Grounding**: every box is shaded darker towards its foot and casts a soft contact shadow on the floor, painted from the layout when the arena loads.
- **Overhead and outside**: two trusses with work lamps span each deck, conduits run along two of the walls, and beyond them are the planet, stars and two solar wings.
- **Weapons** are one family: a pale shell, dark grips, and each weapon's colour on its panels.
- **Interface**: rounded tiles in the Fredoka typeface and as few words as possible; the bars and tiles are not labelled.
- **Portals** have a pair of eyes on top that follow you and blink.
- **The rivals** each have a way of fighting and things to say: Grump never backs off, Mochi keeps her distance and apologises, Truffle only ever punches, Nugget is fast and wild, Biscuit takes slow careful shots. A fighter that is nearly out of fluff narrows its eyes.
- **Coming back**: a fallen fighter is dropped back in from above.

The old neon look is behind `?classic` in the address. Random events are off unless you turn them on.

## Analytics

The page loads Vercel Web Analytics (`/_vercel/insights/script.js`): anonymous page-view counts with no cookies. It only works when the site is hosted on Vercel with Analytics enabled for the project; anywhere else the script is simply missing and the game runs the same.
