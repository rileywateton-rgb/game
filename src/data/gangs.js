// Original gangs / factions of New Solace. Each controls a district and has a colour.
export const GANGS = [
  { id:'vipers',   name:'Crimson Vipers',   color:0xc0392b, district:'downtown', desc:'Downtown street crew running the neon strip.' },
  { id:'wolves',   name:'Harbor Wolves',    color:0x2e86c1, district:'docks',    desc:'Smugglers who own the Ironport docks.' },
  { id:'southside',name:'Southside Nines',  color:0x27ae60, district:'slums',    desc:'Old-school set out of Bricktown.' },
  { id:'syndicate',name:'Goldcrest Syndicate', color:0x9b59b6, district:'rich',  desc:'White-collar mob up in the hills.' },
];

export const PLAYER = {
  name:'Dice Marlowe',
  alias:'Dice',
  backstory:'A getaway driver who came back to New Solace to settle an old debt.',
};

export function gangById(id){ return GANGS.find(g=>g.id===id); }
