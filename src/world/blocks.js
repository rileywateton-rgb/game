// Block type definitions and the texture-atlas tile layout.

// Atlas tile indices (column order in the generated atlas).
export const TILE = {
  GRASS_TOP: 0,
  GRASS_SIDE: 1,
  DIRT: 2,
  STONE: 3,
  SAND: 4,
  LOG_TOP: 5,
  LOG_SIDE: 6,
  LEAVES: 7,
  WATER: 8,
  PLANKS: 9,
};
export const ATLAS_TILES = 10;

// Block ids.
export const BLOCK = {
  AIR: 0,
  GRASS: 1,
  DIRT: 2,
  STONE: 3,
  SAND: 4,
  WOOD: 5,
  LEAVES: 6,
  WATER: 7,
  PLANKS: 8,
};

// Per-block definition.
//   solid       — participates in collision
//   opaque      — fully blocks the face of its neighbor (culling)
//   transparent — rendered in the transparent pass (water, leaves edges)
//   tiles       — [top, side, bottom] atlas indices
const t = TILE;
export const BLOCKS = {
  [BLOCK.AIR]: { name: 'Air', solid: false, opaque: false, transparent: true, tiles: null },
  [BLOCK.GRASS]: {
    name: 'Grass', solid: true, opaque: true, transparent: false,
    tiles: [t.GRASS_TOP, t.GRASS_SIDE, t.DIRT],
  },
  [BLOCK.DIRT]: {
    name: 'Dirt', solid: true, opaque: true, transparent: false,
    tiles: [t.DIRT, t.DIRT, t.DIRT],
  },
  [BLOCK.STONE]: {
    name: 'Stone', solid: true, opaque: true, transparent: false,
    tiles: [t.STONE, t.STONE, t.STONE],
  },
  [BLOCK.SAND]: {
    name: 'Sand', solid: true, opaque: true, transparent: false,
    tiles: [t.SAND, t.SAND, t.SAND],
  },
  [BLOCK.WOOD]: {
    name: 'Wood', solid: true, opaque: true, transparent: false,
    tiles: [t.LOG_TOP, t.LOG_SIDE, t.LOG_TOP],
  },
  [BLOCK.LEAVES]: {
    name: 'Leaves', solid: true, opaque: false, transparent: true,
    tiles: [t.LEAVES, t.LEAVES, t.LEAVES],
  },
  [BLOCK.WATER]: {
    name: 'Water', solid: false, opaque: false, transparent: true,
    tiles: [t.WATER, t.WATER, t.WATER],
  },
  [BLOCK.PLANKS]: {
    name: 'Planks', solid: true, opaque: true, transparent: false,
    tiles: [t.PLANKS, t.PLANKS, t.PLANKS],
  },
};

export function isSolid(id) {
  const b = BLOCKS[id];
  return b ? b.solid : false;
}
export function isOpaque(id) {
  const b = BLOCKS[id];
  return b ? b.opaque : false;
}

// Hotbar order (block ids the player can place).
export const HOTBAR = [
  BLOCK.GRASS,
  BLOCK.DIRT,
  BLOCK.STONE,
  BLOCK.SAND,
  BLOCK.WOOD,
  BLOCK.PLANKS,
  BLOCK.LEAVES,
];
