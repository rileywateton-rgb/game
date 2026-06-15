// New Solace — a dense crime-sandbox island. The playable area is a square island
// surrounded by sea. A grid of roads divides it into blocks; districts colour the theme.
export const CITY = {
  half: 460,          // island extends -half..+half on X and Z
  block: 92,          // distance between road centre-lines
  roadW: 15,          // road half-width handled in City.js
  seaLevel: -1.2,
  seed: 24601,
};

// 3×3 themed zones across the island. x/z ranges are inclusive bounds.
// theme drives building height/colour/props; gang marks turf ownership.
export const DISTRICTS = [
  { id:'goldcrest', name:'Goldcrest Hills', theme:'rich',     gang:'syndicate', x:[-460,-150], z:[-460,-150], ground:0x3a4a36 },
  { id:'sterling',  name:'Sterling Heights',theme:'downtown', gang:'vipers',    x:[-150, 150], z:[-460,-150], ground:0x2a2d33 },
  { id:'ironport_n',name:'Ironport Docks',  theme:'docks',    gang:'wolves',    x:[ 150, 460], z:[-460, 150], ground:0x33352f },
  { id:'bricktown_w',name:'Bricktown',      theme:'slums',    gang:'southside', x:[-460,-150], z:[-150, 150], ground:0x37322c },
  { id:'civic',     name:'Civic Center',    theme:'civic',    gang:null,        x:[-150, 150], z:[-150, 150], ground:0x303338 },
  { id:'market',    name:'Saint Cross Market',theme:'commercial',gang:'vipers',  x:[-150, 150], z:[ 150, 460], ground:0x2e2c2a },
  { id:'rustrow',   name:'Rust Row',        theme:'slums',    gang:'southside', x:[-460,-150], z:[ 150, 460], ground:0x352f2a },
  { id:'vesper',    name:'Vesper Field',    theme:'airstrip', gang:null,        x:[ 150, 460], z:[ 150, 460], ground:0x40433a },
];

export function districtAt(x, z) {
  for (const d of DISTRICTS) {
    if (x >= d.x[0] && x <= d.x[1] && z >= d.z[0] && z <= d.z[1]) return d;
  }
  return DISTRICTS[4];
}

// Key services & landmarks. type drives the marker icon and interaction.
export const LOCATIONS = [
  { id:'safehouse',  name:'The Marlowe Safehouse', type:'safehouse', x:-300, z:300, icon:'home' },
  { id:'garage',     name:'Home Garage',           type:'garage',    x:-318, z:282, icon:'garage' },
  { id:'police',     name:'New Solace PD',         type:'police',    x:30,   z:-30, icon:'police' },
  { id:'hospital',   name:'Saint Veda Hospital',   type:'hospital',  x:-60,  z:60,  icon:'hospital' },
  { id:'dealership', name:'Maxon Auto',            type:'dealership',x:60,   z:300, icon:'car' },
  { id:'ammu',       name:'Hardpoint Firearms',    type:'weapon',    x:-90, z:-210, icon:'gun' },
  { id:'clothes',    name:'Threadline Outfitters', type:'clothes',   x:-110, z:90,  icon:'shirt' },
  { id:'spray',      name:'Slickz Respray',        type:'spray',     x:-270, z:240, icon:'spray' },
  { id:'taxi',       name:'Yellow Line Depot',     type:'taxidepot', x:-30,  z:120, icon:'taxi' },
];

// Stunt ramps for big air. Each is a position + facing yaw (radians) + size.
export const STUNTS = [
  { x:-200, z:-280, yaw:0,           len:26 },
  { x:260,  z:-40,  yaw:Math.PI/2,   len:30 },
  { x:30,   z:330,  yaw:0,           len:24 },
  { x:-330, z:-330, yaw:-Math.PI/4,  len:28 },
  { x:320,  z:320,  yaw:Math.PI,     len:34 },
];

export const COLLECTIBLE_COUNT = 30; // hidden packages scattered around the island
