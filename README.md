# VoxelCraft

A browser-based voxel game (Minecraft-style) with **ray-traced-style lighting**:
soft sun shadows, baked per-voxel ambient occlusion, ACES filmic tonemapping,
bloom, and **realistic procedural PBR textures** (albedo + normal + roughness)
generated entirely at runtime — no downloaded assets, fully offline.

Built with [Three.js](https://threejs.org) + [Vite](https://vitejs.dev),
tuned to hold **60fps on mobile (iPhone 12)**.

## Features

- Infinite streamed voxel world with simplex-noise terrain (hills, water, beaches, trees)
- Realistic procedural textures per block: grass, dirt, stone, sand, wood, planks, leaves, water
- Soft directional sun shadows (frustum-fitted shadow camera) + hemisphere sky light + fog
- Baked per-voxel ambient occlusion for deep "RTX-style" contact shadowing
- Animated, translucent water
- Full gameplay: walk + fly, gravity, AABB collision, block break / place, 7-slot hotbar
- **Touch controls** (iOS-friendly): on-screen joystick, drag-to-look, action buttons
- **Desktop controls**: WASD + mouse look (pointer lock), number keys, mouse break/place

## Run

```bash
npm install
npm run dev      # open the printed URL (use the network URL on your phone)
```

Production build:

```bash
npm run build
npm run preview
```

> The dev server binds to all interfaces (`server.host`), so you can open the
> shown **network** URL on your iPhone (same Wi-Fi) to play with touch controls.

## Controls

**Desktop:** `WASD` move · mouse look · `Space` jump · `F` (or double-`Shift`) fly ·
left-click break · right-click place · `1`–`7` select block.

**Touch:** left stick to move · drag the screen to look · `JUMP` / `FLY` / `BREAK` /
`PLACE` buttons · tap the hotbar to choose a block.

## Architecture

```
src/
  core/        renderer, engine loop, post-processing (bloom + ACES)
  world/       blocks, chunks, terrain generation, mesher (culling + baked AO), world streaming
  lighting/    sun (soft shadows), sky (gradient dome + hemisphere + fog)
  materials/   procedural PBR texture atlas, block + water materials
  player/      physics/collision, desktop + touch controls, block interaction
  ui/          HUD (hotbar, fps)
```

### Why "ray-traced-like" instead of a true path tracer

A real GLSL voxel path tracer can't hold interactive framerates on a phone. Instead
the convincing look is built from cheap, high-impact techniques: **baked per-voxel
ambient occlusion**, **soft sun shadow maps**, **hemisphere sky lighting**, and an
**ACES + bloom** post stack — delivering most of the perceived "RTX" quality while
staying at 60fps on mobile.
