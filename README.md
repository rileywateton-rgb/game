# 🌆 NEON SOLACE

**An original GTA-3-style open-world crime sandbox — built from scratch with Three.js.**

You play **Dice Marlowe**, a getaway driver back in the gritty early-2000s island city of
**New Solace** to settle an old debt. Drive, fight, run from a 5-star police response, build a
rep with four rival gangs, and take the city for yourself.

> Everything here — the city, characters, gangs, vehicles, story and missions — is **100% original**.
> It is *inspired by the feel* of early-2000s open-world crime games but copies none of them
> (no GTA characters, map, logos or missions).

---

## ▶️ How to play

ES modules need to be served over HTTP (not opened as a `file://`). Pick one:

```bash
# Option A — Python (no install)
python3 -m http.server 8000

# Option B — Node (no dependencies)
npm run serve
```

Then open **http://localhost:8000** in a modern desktop browser (Chrome/Edge/Firefox).
Click the canvas to lock the mouse and start playing.

Three.js is **vendored locally** in `vendor/three/`, so the game runs fully offline — no CDN required.

---

## 🎮 Controls

| Action | Key |
| --- | --- |
| Move | `W A S D` |
| Sprint | `Shift` |
| Jump | `Space` |
| Crouch | `Ctrl` / `C` |
| Climb / vault | Hold `Space` against a wall, container or ledge |
| Look | Mouse |
| Aim | Right Mouse |
| Fire / Attack | Left Mouse |
| Reload | `R` |
| Switch weapon | `1` `2` `3` `4` / `Q` / `E` |
| Enter / Exit vehicle | `F` |
| Handbrake (driving) | `Space` |
| Interact / Shop / Start mission | `E` |
| Phone / Pause | `Esc` / `P` |
| Skip time of day | `T` |

---

## ✨ Features

**Gameplay**
- Third-person character controller: walk, sprint, jump, crouch, climb/vault, enter vehicles
- Arcade-but-weighty driving with drift, ramps, airtime and **Insane Stunt** bonuses
- 10 original vehicle types — sedans, sports, muscle, taxi, police cruiser, van, truck, bike, lowrider
- Combat: fists, baseball bat, 9mm pistol, full-auto SMG, pump shotgun (hitscan + melee)
- **1–5 star wanted system** with escalating police cars, foot cops and drive-by fire; lose them or get **Busted**
- NPC pedestrians and AI traffic that wander, flee gunshots, dodge cars, and fight back in gang turf
- Gang **reputation** across four factions

**The city — New Solace island**
- A dense, drivable island split into 8 themed districts: Goldcrest Hills (mansions), Sterling Heights
  (downtown towers), Ironport Docks (industrial/containers/piers), Bricktown & Rust Row (slums),
  Civic Center (police + hospital), Saint Cross Market, and Vesper Field (abandoned airstrip with runway & hangars)
- Police station, hospital, car dealership, weapon & clothes shops, respray garage, home safehouse + garage
- Stunt-jump ramps, **30 hidden collectible packages**, alleys, rooftops and dock containers to climb

**Visuals & atmosphere**
- Dynamic **time of day** with a full sunrise→noon→sunset→night cycle
- **Weather**: clear, overcast, rain (with particles), heavy fog, and thunderstorms with lightning
- **Wet roads** that turn reflective in the rain, **neon signs** and street lighting that glow at night
- Working vehicle headlights/taillights/brake lights, flashing police lightbars, vehicle damage + smoke + fire + explosions
- Modern lighting: ACES tonemapping, soft shadows, exponential fog, optional bloom

**Systems**
- Money, mission rewards, taxi fares, stunt & collectible payouts
- Weapon shop, clothes shop (changes your look), car dealership, garage (store up to 6 cars), respray + repair
- Save / Continue (via `localStorage`), minimap with blips, health & armour, phone/stats UI

**Missions**
- **6-mission original story**: *Smoke Test → Turf Burn → Hot Wheels → Dock Run → The Setup → Crown of Solace* (final boss)
- Mission types: delivery, taxi driving, street races, gang fights, steal-a-rare-car, destroy/chase enemy vehicles,
  protect-an-NPC escort, police escape, and a boss takedown
- Repeatable side jobs (Taxi, Harbor Sprint race) + random street events (loose supercar, gang ambush, dropped cash)

---

## ⚙️ Performance & graphics presets

Open **Settings** (main menu or in-game phone) to pick **Low / Medium / High / Ultra**. Each tier scales
pixel ratio, shadow resolution, draw distance, fog, traffic & pedestrian density, and post-processing
(bloom). The game auto-detects a sensible default from your CPU on first run, and targets smooth play from a
modest laptop (Low) up to a desktop with an RTX 5060+ (Ultra).

---

## 🗺️ The gangs of New Solace

| Gang | Turf | Colour |
| --- | --- | --- |
| **Crimson Vipers** | Sterling Heights (downtown) | red |
| **Harbor Wolves** | Ironport Docks | blue |
| **Southside Nines** | Bricktown / Rust Row | green |
| **Goldcrest Syndicate** | Goldcrest Hills | purple |

---

## 🧱 Project structure

```
index.html            # entry, import map, HUD/menu DOM
styles/ui.css         # HUD, menus and shop styling
vendor/three/         # vendored Three.js + addons (offline)
src/
  core/               # rng, settings/presets, input
  data/               # original vehicles, gangs, city/world layout
  world/              # procedural city, baked textures, environment (day/night/weather)
  entities/           # player, vehicles + AI, peds + AI, managers
  systems/            # combat, wanted/police, missions, economy/progress, save, fx
  ui/                 # HUD, minimap, overlay (menus/shops/phone)
  main.js             # game loop, interactions, respawn, events, wiring
tools/
  server.mjs          # zero-dependency static server
  smoke.mjs           # headless test that runs all systems for hundreds of ticks
```

## 🧪 Development

```bash
npm install      # installs three (dev-only, for the headless test)
npm run smoke    # runs the headless logic test (no browser needed)
npm run serve    # serve the game at http://localhost:8000
```

The city, traffic, AI, combat and missions are validated headless by `tools/smoke.mjs`, which stubs the
DOM/canvas and ticks the real game systems so logic regressions are caught without a browser.

---

*NEON SOLACE — a prototype. Original world, original story, original everything.*
