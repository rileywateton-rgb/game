// Original vehicle roster for New Solace. Names, brands and specs are invented.
// type drives spawning rules; class drives handling feel.
export const VEHICLES = [
  { id:'sentinel',  name:'Vellard Sentinel', cls:'sedan',  body:'sedan',  color:0x9aa6b2, topSpeed:38, accel:9,  grip:1.0, mass:1.0, value:9000,  spawn:'civilian' },
  { id:'breeze',    name:'Hoshino Breeze',   cls:'compact', body:'sedan', color:0xc7d0d8, topSpeed:34, accel:8,  grip:1.05, mass:0.85, value:7000, spawn:'civilian' },
  { id:'vortex',    name:'Komet Vortex',     cls:'sports',  body:'sports', color:0xe23b2e, topSpeed:58, accel:15, grip:1.25, mass:0.9, value:42000, spawn:'rare' },
  { id:'stallion',  name:'Brawley Stallion', cls:'muscle',  body:'muscle', color:0x2b2b30, topSpeed:50, accel:13, grip:1.0, mass:1.1, value:28000, spawn:'civilian' },
  { id:'citycab',   name:'New Solace Cab',   cls:'taxi',    body:'sedan',  color:0xf4c20d, topSpeed:36, accel:8,  grip:1.0, mass:1.0, value:0,     spawn:'taxi' },
  { id:'enforcer',  name:'Enforcer Cruiser', cls:'police',  body:'sedan',  color:0x1b3a6b, topSpeed:46, accel:12, grip:1.1, mass:1.05, value:0,    spawn:'police' },
  { id:'hauler',    name:'Brenvan Hauler',   cls:'van',     body:'van',    color:0xe8e8e8, topSpeed:32, accel:6,  grip:0.9, mass:1.4, value:12000, spawn:'civilian' },
  { id:'goliath',   name:'Goliath Freight',  cls:'truck',   body:'truck',  color:0x3d5a3d, topSpeed:28, accel:5,  grip:0.8, mass:2.2, value:24000, spawn:'truck' },
  { id:'razor',     name:'Akiro Razor 600',  cls:'bike',    body:'bike',   color:0x111418, topSpeed:54, accel:16, grip:0.95, mass:0.5, value:16000, spawn:'civilian' },
  { id:'reef',      name:'Marlin Reef',      cls:'lowrider', body:'muscle', color:0x16a3c4, topSpeed:40, accel:10, grip:1.0, mass:1.05, value:19000, spawn:'civilian' },
];

export const VEHICLE_COLORS = [0x9aa6b2,0xc7d0d8,0x2b2b30,0xe23b2e,0x16a3c4,0xf4c20d,0x4a6b3d,0x7a3b6b,0xe8e8e8,0x444a52,0xb5651d,0x2c3e7a];

export function vehById(id){ return VEHICLES.find(v=>v.id===id); }
