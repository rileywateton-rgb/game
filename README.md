# VoxelCraft

A **single-file** browser voxel game (Minecraft-style) with **ray-traced-style
lighting** — soft sun shadows, baked per-voxel ambient occlusion, ACES filmic
tonemapping, bloom, and **realistic procedural PBR textures** (albedo + normal +
roughness) generated at runtime.

Everything lives in **`index.html`**. There is no build step and nothing to
install — Three.js loads from a CDN via an import map. It's tuned to hold ~60fps
on an **iPhone 12**.

## Run it on your iPhone (no build, no server)

**Option A — open the file directly**
1. Get `index.html` onto the phone (AirDrop it, or save from the Files app /
   email / a cloud drive).
2. Open it in **Safari** (tap the file → it opens in Safari).
3. Tap **TAP TO PLAY**. First load needs internet (to fetch Three.js from the CDN);
   after that Safari caches it.

**Option B — add to Home Screen (fullscreen, native-app feel)**
1. Open `index.html` in Safari.
2. Share → **Add to Home Screen**.
3. Launch it from the Home Screen icon — it runs fullscreen with no browser chrome.

**Option C — on a computer**
Just double-click `index.html`, or for the most reliable local serving:
```bash
python3 -m http.server 8000   # then open http://localhost:8000
```

## Controls

**Touch (iPhone):** left stick to move · drag the screen to look · `JUMP` / `FLY` /
`BREAK` / `PLACE` buttons · tap the hotbar to pick a block.

**Desktop:** `WASD` move · mouse look (click to lock) · `Space` jump ·
`F` / double-`Shift` fly · left-click break · right-click place · `1`–`7` select.

## Features

- Infinite streamed voxel terrain (hills, water, beaches, trees) from simplex noise
- Realistic procedural textures: grass, dirt, stone, sand, wood, planks, leaves, water
- Soft directional sun shadows + hemisphere sky light + fog
- Baked per-voxel ambient occlusion for deep "RTX-style" contact shadowing
- Animated, translucent water
- Full gameplay: walk + fly, gravity, AABB collision, block break / place, hotbar
- Mobile (touch) and desktop (keyboard/mouse) controls

## Why "ray-traced-like" instead of a true path tracer

A real GLSL voxel path tracer can't hold interactive framerates on a phone.
Instead the look is built from cheap, high-impact techniques — **baked per-voxel
ambient occlusion**, **soft sun shadow maps**, **hemisphere sky lighting**, and an
**ACES + bloom** post stack — delivering most of the perceived "RTX" quality while
staying smooth on mobile.
