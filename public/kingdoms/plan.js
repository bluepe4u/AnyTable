// Where a city's districts stand: a small walled town, laid out round a market square.
// Only numbers, no drawing: town.js draws the plan, table3d.js puts the cards and buildings on it.

// Every district has one kind of edge. It decides which plots suit the district and what stands
// between it and its neighbours.
export const EDGE = {
  house: 'tavern manor tradingPost townHall poorHouse stables smithy library museum mapRoom laboratory thievesDen hauntedQuarter schoolOfMagic armory',
  stone: 'castle palace fortress barracks watchtower prison keep greatWall dragonGate capitol imperialTreasury secretVault ivoryTower',
  sacred: 'temple church monastery cathedral basilica necropolis',
  water: 'docks harbor',
  open: 'market park statue monument wishingWell observatory',
  work: 'quarry goldMine factory framework',
};
export const edgeOf = Object.fromEntries(Object.entries(EDGE).flatMap(([edge, kinds]) => kinds.split(' ').map(k => [k, edge])));

/** What stands between two neighbours: a wall, a bridge, trees or small houses. */
export function between(a, b) {
  const edges = [edgeOf[a], edgeOf[b]], has = e => edges.includes(e);
  return has('water') ? 'bridge' : has('stone') ? 'wall' : has('open') || edges.every(e => e === 'sacred') || (has('sacred') && has('work')) ? 'trees' : 'houses';
}

/** The same numbers from 0 to 1 every time for one seed, so a town looks the same to everyone. */
export function dice(seed) {
  let a = 2166136261;
  for (const c of String(seed)) a = Math.imul(a ^ c.charCodeAt(0), 16777619);
  return () => { // mulberry32
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BIGGEST = 116, SMALLEST = 22, NAMED = 50; // how wide a building is, in pixels; below NAMED there's no room for names
const SIGN = 18; // the height of a name's sign

// the biggest buildings that fit, on an odd number of columns so that the square has a middle
function measure(n, W, H) {
  const grids = [];
  for (const cols of [3, 5, 7, 9]) for (let rows = 2; rows < 12; rows++) {
    if (cols * rows - 1 >= n && (rows === 2 || cols * (rows - 1) - 1 < n)) grids.push({ cols, rows }); // the square takes one plot
  }
  const size = ({ cols, rows }, w) => {
    const name = w < NAMED ? 0 : SIGN, pitch = w * 1.16 + name;
    return { w, cols, rows, name, pitch, wide: cols * w * 1.24 + w * .5, h: w * 1.76 + name + (rows - 1) * pitch };
  };
  let best = null;
  for (const grid of grids) for (let w = BIGGEST; w >= SMALLEST; w--) {
    const s = size(grid, w);
    if (s.wide > W || (H && s.h > H)) continue;
    if (!best || w > best.w + 3) best = s;
    break;
  }
  if (best) return best;
  // a very small box: whatever fits it, however small
  const fits = grid => { const one = size(grid, 1); return Math.max(4, Math.min(SMALLEST, W / one.wide, H ? H / one.h : SMALLEST)); };
  return grids.map(grid => size(grid, fits(grid))).reduce((a, b) => (b.w > a.w ? b : a));
}

/**
 * The plots for these districts in a box W by H pixels (H = 0: as tall as it needs).
 * `taken` are the plots in the order of `kinds`, `free` the ones nobody has built on yet.
 * A plot's x and y are the middle of the building's foot.
 */
export function plan(kinds, W, H, seed) {
  const best = measure(kinds.length, W, H), { w, cols, rows, name, pitch } = best;
  const rnd = dice(seed + cols + rows), mid = (cols - 1) / 2, cell = w * 1.24, cx = W / 2;
  const y0 = w * 1.36 + Math.max(0, ((H || best.h) - best.h) / 2), slots = [];
  let square;
  for (let row = 0; row < rows; row++) for (let i = 0; i < cols; i++) {
    const side = (i - mid) / mid, bend = row === 0 ? .2 : row === rows - 1 ? -.14 : 0; // the outer rows curve round the town
    const p = { x: cx + (i - mid) * cell, y: y0 + row * pitch + side * side * w * bend, row, i, side };
    if (row === 1 && i === mid) { square = { ...p, y: p.y - w * .3 }; continue; }
    p.x += (rnd() - .5) * w * .1; p.y += (rnd() - .5) * w * .07;
    slots.push(p);
  }
  // each district takes the free plot that suits it: water at the side, walls in the corners, markets and parks by the square
  const free = new Set(slots), taken = kinds.map(kind => {
    const cost = p => {
      const near = Math.hypot(p.x - square.x, (p.y - square.y) * 1.1) / w, side = Math.abs(p.side);
      switch (edgeOf[kind]) {
        case 'water': return -side * 9 - (p.side > 0 ? 1 : 0) - p.row;
        case 'stone': return near * .5 + p.row * 1.2 - side;
        case 'open': return near;
        case 'work': return near * .8 - side;
        default: return near * .9 + (side ? 0 : .4);
      }
    };
    const p = [...free].sort((a, b) => cost(a) - cost(b))[0];
    free.delete(p); p.kind = kind;
    return p;
  });
  return {
    w, name, W, H: H || best.h, rows, cols, cell, slots, taken, free: [...free], square,
    left: cx - (mid + .5) * cell - w * .12, right: cx + (mid + .5) * cell + w * .12,
    top: y0 - w * .72, bottom: y0 + (rows - 1) * pitch + name + w * .24,
  };
}
