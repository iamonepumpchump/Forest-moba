'use strict';
// Shared game rules. Runs in the browser and on the server, so both agree on the map.
function createWorld(seedText, density) {
  const W = 97, H = 57, HW = 16, HH = 8;
  const OX = H * HW, MW = (W + H) * HW, MH = (W + H) * HH;
  const WALL_H = 28, CLIFF_H = 18;
  const T = { TREE: 0, ROCK: 1, FLOOR: 2, TRAIL: 3, BASE_A: 4, BASE_B: 5, CLIFF: 6, BLIGHT: 7, INTERIOR: 8, WALL: 9, PROP: 10 };
  const NAMES = ['Trees (blocked)', 'Rock (blocked)', 'Grass', 'Cobblestone trail', 'Blue base', 'Red base', 'Border cliff (blocked)', 'Blight (sends you back)', 'Lodge floor', 'Lodge wall (blocked)', 'Furniture (blocked)'];
  const KINDS = {
    small:  { label: 'Small camp', income: 2, r: 2.5 },
    medium: { label: 'Medium camp', income: 4, r: 3 },
    large:  { label: 'Grove (centre)', income: 10, r: 4.5 },
    lodge:  { label: 'Lodge (enter it)', income: 5, r: 5.5 },
  };
  const BASE_A = { x: 11, y: 28 };
  const BASE_B = { x: W - 1 - 11, y: H - 1 - 28 };
  const SPAWN_A = { x: BASE_A.x + 2, y: BASE_A.y };
  const SPAWN_B = { x: BASE_B.x - 2, y: BASE_B.y };
  const CENTER = { x: 48, y: 28 };
  const BASE_R = 5;


  let grid, propMap, pois = [], distA, distB, buildings = [], decor = [], camps = [], objs = [], lights = [], ground;
  const inBounds = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
  const at = (x, y) => grid[y * W + x];
  const rot = (x, y) => ({ x: W - 1 - x, y: H - 1 - y });
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const safe = t => (t >= T.FLOOR && t <= T.BASE_B) || t === T.INTERIOR;
  const blocked = t => t === T.TREE || t === T.ROCK || t === T.CLIFF || t === T.WALL || t === T.PROP;
  const iso = (wx, wy) => [(wx - wy) * HW + OX, (wx + wy) * HH];

  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  const hh = (x, y, s) => {
    let h = Math.imul(x + 1000, 374761393) ^ Math.imul(y + 1000, 668265263) ^ Math.imul(s + 7, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };

  function put(x, y, type, allow) {
    x = Math.round(x); y = Math.round(y);
    const m = rot(x, y);
    for (const [px, py] of [[x, y], [m.x, m.y]]) {
      if (!inBounds(px, py)) continue;
      const i = py * W + px;
      if (!allow || allow.includes(grid[i])) grid[i] = type;
    }
  }
  function setProp(x, y, kind) {
    const m = rot(x, y);
    for (const [px, py] of [[x, y], [m.x, m.y]]) { grid[py * W + px] = T.PROP; propMap[py * W + px] = kind; }
  }
  function disk(cx, cy, r, type, allow) {
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++)
      for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++)
        if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) put(x, y, type, allow);
  }
  function bfs(src, pass) {
    const d = new Int32Array(W * H).fill(-1);
    const s = src.y * W + src.x, q = [s];
    d[s] = 0;
    for (let h = 0; h < q.length; h++) {
      const i = q[h], x = i % W, y = (i - x) / W;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (!inBounds(nx, ny)) continue;
        const j = ny * W + nx;
        if (d[j] < 0 && pass(grid[j])) { d[j] = d[i] + 1; q.push(j); }
      }
    }
    return d;
  }
  function findPath(sx, sy, gx, gy) {
    for (const pass of [safe, t => safe(t) || t === T.BLIGHT]) {
      if (!pass(at(gx, gy))) continue;
      const prev = new Int32Array(W * H).fill(-2);
      const s = sy * W + sx, g = gy * W + gx, q = [s];
      prev[s] = -1;
      for (let h = 0; h < q.length && prev[g] === -2; h++) {
        const i = q[h], x = i % W, y = (i - x) / W;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy;
          if (!inBounds(nx, ny)) continue;
          const j = ny * W + nx;
          if (prev[j] === -2 && pass(grid[j])) { prev[j] = i; q.push(j); }
        }
      }
      if (prev[g] === -2) continue;
      const path = [];
      for (let i = g; i !== -1; i = prev[i]) path.push({ x: (i % W) + 0.5, y: Math.floor(i / W) + 0.5 });
      return path.reverse().slice(1);
    }
    return null;
  }

  function generate(seedText, density) {
    const rnd = rng(hash(seedText));
    grid = new Uint8Array(W * H).fill(T.FLOOR);
    propMap = new Uint8Array(W * H);
    const half = (W * H - 1) / 2;
    for (let i = 0; i < half; i++) {
      const x = i % W, y = (i - x) / W, v = rnd() < density ? T.TREE : T.FLOOR, m = rot(x, y);
      grid[i] = v; grid[m.y * W + m.x] = v;
    }
    for (let step = 0; step < 4; step++) {
      const next = new Uint8Array(W * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = x + dx, ny = y + dy;
          if (!inBounds(nx, ny) || grid[ny * W + nx] === T.TREE) n++;
        }
        const i = y * W + x;
        next[i] = n >= 5 ? T.TREE : n <= 3 ? T.FLOOR : grid[i];
      }
      grid = next;
    }
    for (let i = 0; i < half; i++) {
      const x = i % W, y = (i - x) / W;
      if (grid[i] === T.FLOOR && rnd() < 0.035) put(x, y, T.ROCK, [T.FLOOR]);
    }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const d = Math.min(x, y, W - 1 - x, H - 1 - y);
      if (d < 2) grid[y * W + x] = T.CLIFF; else if (d < 5) grid[y * W + x] = T.BLIGHT;
    }
    pois = [{ ...CENTER, kind: 'large', side: 'C' }];
    const specs = [['lodge', 14, 26], ['lodge', 28, 42], ['small', 12, 24], ['small', 12, 24], ['small', 14, 26], ['medium', 26, 40], ['medium', 28, 42]];
    for (const [kind, lo, hi] of specs) {
      for (let tries = 0; tries < 12000; tries++) {
        const sl = tries > 6000 ? 4 : 0, c = { x: 10 + Math.floor(rnd() * (W - 20)), y: 10 + Math.floor(rnd() * (H - 20)) };
        const m = rot(c.x, c.y), dA = dist(c, BASE_A), dB = dist(c, BASE_B);
        if (dA < lo - sl || dA > hi + sl || dA > dB - 4 || dist(c, CENTER) < 11) continue;
        if (pois.some(p => dist(p, c) < 9 || dist(p, m) < 9)) continue;
        pois.push({ ...c, kind, side: 'A' }, { ...m, kind, side: 'B' });
        break;
      }
    }
    for (const p of pois) disk(p.x, p.y, KINDS[p.kind].r, T.FLOOR, [T.TREE, T.ROCK, T.FLOOR]);
    const carve = (a, b) => {
      const len = dist(a, b) || 1, steps = Math.ceil(len * 1.5), phase = rnd() * 6.28, amp = 1.5 + rnd() * 2.5;
      const px = -(b.y - a.y) / len, py = (b.x - a.x) / len;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps, o = amp * Math.sin(t * Math.PI * 2 + phase) * Math.sin(t * Math.PI);
        disk(a.x + (b.x - a.x) * t + px * o, a.y + (b.y - a.y) * t + py * o, 1.2, T.TRAIL, [T.TREE, T.ROCK, T.FLOOR]);
      }
    };
    for (const p of pois) if (p.side !== 'B') carve(SPAWN_A, p);
    for (const p of pois) {
      if (p.side === 'C') continue;
      let best = null, bd = 1e9;
      for (const q of pois) if (q !== p) { const d = dist(p, q); if (d < bd) { bd = d; best = q; } }
      if (best) carve(p, best);
    }
    // Lodges: 7 by 5 stone shell, door in the south wall, furniture inside. put() adds the mirrored lodge.
    buildings = [];
    const props = [[1, 1, 1], [5, 1, 1], [5, 3, 1], [2, 1, 2], [4, 1, 2], [1, 3, 3]];
    for (const p of pois) {
      if (p.kind !== 'lodge' || p.side !== 'A') continue;
      const bw = 7, bh = 5, x0 = p.x - 3, y0 = p.y - 2;
      for (let yy = 0; yy < bh; yy++) for (let xx = 0; xx < bw; xx++) {
        const edge = xx === 0 || xx === bw - 1 || yy === 0 || yy === bh - 1;
        put(x0 + xx, y0 + yy, edge ? T.WALL : T.INTERIOR);
      }
      put(p.x, y0 + bh - 1, T.INTERIOR);
      put(p.x, y0 + bh, T.FLOOR, [T.TREE, T.ROCK]);
      put(p.x, y0 + bh + 1, T.FLOOR, [T.TREE, T.ROCK]);
      for (const [rx, ry, k] of props) setProp(x0 + rx, y0 + ry, k);
      buildings.push({ x0, y0, w: bw, h: bh, a: 1, team: 'A' }, { x0: W - x0 - bw, y0: H - y0 - bh, w: bw, h: bh, a: 1, team: 'B' });
    }
    for (const [c, type] of [[BASE_A, T.BASE_A], [BASE_B, T.BASE_B]])
      for (let y = c.y - BASE_R; y <= c.y + BASE_R; y++)
        for (let x = c.x - BASE_R; x <= c.x + BASE_R; x++)
          if (inBounds(x, y) && dist({ x, y }, c) <= BASE_R) grid[y * W + x] = type;
    // Elder camps: a mossy guardian in a small clearing, joined to the nearest point by a trail. Mirrored for fairness.
    camps = [];
    for (let n = 0; n < 3; n++) for (let tries = 0; tries < 3000; tries++) {
      const c = { x: 10 + Math.floor(rnd() * (W - 20)), y: 10 + Math.floor(rnd() * (H - 20)) }, m = rot(c.x, c.y);
      const dA = dist(c, BASE_A), dB = dist(c, BASE_B);
      if (dA < 16 || dA > 42 || dA > dB - 8 || dist(c, CENTER) < 10) continue;
      if (pois.some(p => dist(p, c) < 9 || dist(p, m) < 9) || camps.some(q => dist(q, c) < 9 || dist(q, m) < 9)) continue;
      disk(c.x, c.y, 2.3, T.FLOOR, [T.TREE, T.ROCK, T.FLOOR]);
      let near = pois[0];
      for (const p of pois) if (dist(p, c) < dist(near, c)) near = p;
      carve(c, near);
      setProp(c.x, c.y, 5);
      camps.push(c, m);
      break;
    }
    setProp(BASE_A.x, BASE_A.y, 4);
    const reach = bfs(SPAWN_A, safe);
    for (let i = 0; i < W * H; i++) if (safe(grid[i]) && reach[i] < 0) grid[i] = T.TREE;
    distA = bfs(SPAWN_A, safe);
    distB = bfs(SPAWN_B, safe);
    // Lamp posts beside doors, camps and bases (decor only, not blocking).
    decor = [];
    const seen = new Set();
    const lamp = (x, y) => {
      if (!inBounds(x, y) || ![T.FLOOR, T.TRAIL, T.BASE_A, T.BASE_B].includes(at(x, y))) return;
      for (const [px, py] of [[x, y], [W - 1 - x, H - 1 - y]]) {
        const k = py * W + px;
        if (!seen.has(k)) { seen.add(k); decor.push({ x: px, y: py }); }
      }
    };
    for (const p of pois) {
      if (p.side === 'B') continue;
      if (p.kind === 'lodge') { lamp(p.x - 1, p.y + 3); lamp(p.x + 1, p.y + 3); }
      else if (p.kind === 'large') { lamp(p.x - 3, p.y - 3); lamp(p.x + 3, p.y - 3); lamp(p.x - 3, p.y + 3); lamp(p.x + 3, p.y + 3); }
      else { lamp(p.x - 2, p.y + 2); lamp(p.x + 2, p.y + 2); }
    }
    lamp(BASE_A.x + 3, BASE_A.y - 3); lamp(BASE_A.x + 3, BASE_A.y + 3);
  }

  generate(seedText, density);
  return { W, H, T, KINDS, BASE_A, BASE_B, SPAWN_A, SPAWN_B, CENTER, grid, propMap, pois, camps, buildings, distA, distB, at, safe, blocked, inBounds, rot, dist };
}

// One dial for hero size: heavier heroes are tougher and hit harder, but slower and easier to hit.
function heroStats(weight) {
  const w = Math.min(1.6, Math.max(0.6, weight));
  return { weight: w, maxHp: Math.round(300 + 400 * w), damage: Math.round(40 * w), speed: +(4.5 - 1.0 * w).toFixed(2), radius: +(0.28 + 0.12 * w).toFixed(2) };
}

class Sim {
  constructor(world) {
    this.w = world; this.players = new Map(); this.time = 0; this.incomeClock = 0;
    this.gold = { A: 0, B: 0 };
    this.owners = world.pois.map(() => null);
    this.camps = (world.camps || []).map((q, i) => ({ id: 'camp' + i, x: q.x + 0.5, y: q.y + 0.5, hp: 900, max: 900, dead: 0, cd: 1.5, swing: 0, hitT: 0 }));
    this.captureRadius = 2.5; this.incomeEvery = 5; this.events = [];
  }
  addPlayer(id, team, weight = 1) {
    const sp = team === 'A' ? this.w.SPAWN_A : this.w.SPAWN_B;
    const st = heroStats(weight);
    this.players.set(id, { id, team, x: sp.x + 0.5, y: sp.y + 0.5, face: team === 'A' ? 0 : Math.PI, hp: st.maxHp, stats: st, input: { x: 0, y: 0 }, deaths: 0, kills: 0, borderHits: 0, grace: 0, cd: 0, swing: 0, dead: 0, dashCd: 0, dashT: 0, dashDir: null, dashes: 0, kvx: 0, kvy: 0, stun: 0, combo: 0, comboT: 9, stage: 0, cls: 'knight', tkT: 0, tkCd: 0, tkDir: null, tumble: 0, abCd: 0, ab: 0, tk: 0 });
  }
  // One melee swing: hits every enemy close enough and roughly in front of the hero.
  dash(id) {
    const p = this.players.get(id); if (!p || p.dead > 0 || p.dashCd > 0 || p.stun > 0) return;
    let { x: sx, y: sy } = p.input; if (Math.hypot(sx, sy) < 0.2) { sx = Math.cos(p.face); sy = Math.sin(p.face); }
    let wx = sx + sy, wy = sy - sx; const l = Math.hypot(wx, wy) || 1;
    p.dashDir = { x: wx / l, y: wy / l, sx, sy }; p.dashT = 0.22; p.dashCd = 1.2; p.dashes++;
    p.face = Math.atan2(sy, sx);
  }
  // A three-swing string like Wild Rift's basic attacks: every swing has the same speed, damage and knockback; only the animation changes.
  attack(id, ax, ay) {
    const p = this.players.get(id); if (!p || p.dead > 0 || p.cd > 0 || p.stun > 0) return;
    ax = Number(ax); ay = Number(ay); if (Number.isFinite(ax) && Number.isFinite(ay) && Math.hypot(ax, ay) > 0.01) p.face = Math.atan2(ay, ax);
    if (p.comboT > 0.9) p.combo = 0;
    const st = p.combo; p.combo = (p.combo + 1) % 3; p.comboT = 0; p.stage = st; p.swing++;
    p.cd = 0.4;
    const sx = Math.cos(p.face), sy = Math.sin(p.face), fl = Math.hypot(sx + sy, sy - sx) || 1, fx = (sx + sy) / fl, fy = (sy - sx) / fl;
    const reach = 1.5 + p.stats.radius, mult = 1, kb = 6, stunT = 0.2, lunge = 3.5;
    p.kvx += fx * lunge; p.kvy += fy * lunge;
    for (const q of this.players.values()) {
      if (q.team === p.team || q.dead > 0 || q.dashT > 0) continue;   // a rolling hero can't be hit
      const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy);
      const wide = 0.2;
      if (d > reach + q.stats.radius || (d > 0.6 && (dx * fx + dy * fy) / d < wide)) continue;
      const nx = d > 0.05 ? dx / d : fx, ny = d > 0.05 ? dy / d : fy;
      this.hurt(p, q, Math.round(p.stats.damage * mult), nx, ny, kb, stunT, st, 0);
    }
    for (const cp of this.camps) {   // Elder guardians can be fought too
      if (cp.dead > 0) continue;
      const dx = cp.x - p.x, dy = cp.y - p.y, d = Math.hypot(dx, dy);
      if (d > reach + 1.2 || (d > 0.8 && (dx * fx + dy * fy) / d < 0.2)) continue;
      this.hurtCamp(p, cp, Math.round(p.stats.damage * mult), st);
    }
  }
  // Damage a hero: knockback scales with 1/weight, an optional tumble makes them spin and flop.
  hurt(p, q, dmg, nx, ny, kb, stunT, stage, tumble) {
    q.hp -= dmg; q.hit = (q.hit || 0) + dmg;
    q.kvx += nx * kb / q.stats.weight; q.kvy += ny * kb / q.stats.weight;
    q.stun = Math.max(q.stun, stunT); if (tumble) q.tumble = Math.max(q.tumble, tumble);
    this.events.push({ x: +q.x.toFixed(2), y: +q.y.toFixed(2), dx: +nx.toFixed(2), dy: +ny.toFixed(2), stage, dmg, by: p ? p.id : null, to: q.id, big: tumble ? 1 : 0 });
    if (q.hp <= 0) {
      q.hp = 0; q.dead = 5; q.deaths++; q.tumble = 0; if (p) { p.kills++; this.gold[p.team] += 50; } q.input = { x: 0, y: 0 };
    }
  }
  hurtCamp(p, cp, dmg, stage) {
    cp.hp -= dmg; cp.hitT = this.time;
    this.events.push({ x: +cp.x.toFixed(2), y: +cp.y.toFixed(2), dx: 0, dy: 0, stage, dmg, by: p.id, to: cp.id });
    if (cp.hp <= 0) { cp.hp = 0; cp.dead = 45; this.gold[p.team] += 80; p.kills++; this.events.push({ x: +cp.x.toFixed(2), y: +cp.y.toFixed(2), dx: 0, dy: 0, stage: 2, dmg: 0, by: p.id, to: cp.id, kill: 1 }); }
  }
  setClass(id, cls) { const p = this.players.get(id); if (p && ['knight', 'mage', 'archer', 'rogue', 'necromancer'].includes(cls)) p.cls = cls; }
  // Shoulder charge: a short rush that bowls over the first enemy in the way with a big knockback and a tumble.
  tackle(id) {
    const p = this.players.get(id); if (!p || p.dead > 0 || p.tkCd > 0 || p.stun > 0 || p.dashT > 0) return;
    const sx = Math.cos(p.face), sy = Math.sin(p.face), l = Math.hypot(sx + sy, sy - sx) || 1;
    p.tkDir = { x: (sx + sy) / l, y: (sy - sx) / l }; p.tkT = 0.15; p.tkCd = 3; p.tk++;
  }
  // One special per class, on a 6 second cooldown.
  ability(id) {
    const p = this.players.get(id); if (!p || p.dead > 0 || p.abCd > 0 || p.stun > 0) return;
    const sx = Math.cos(p.face), sy = Math.sin(p.face), l = Math.hypot(sx + sy, sy - sx) || 1, fx = (sx + sy) / l, fy = (sy - sx) / l;
    p.abCd = 6; p.ab++;
    const foes = () => [...this.players.values()].filter(q => q.team !== p.team && q.dead <= 0 && q.dashT <= 0);
    const ev = (extra) => this.events.push(Object.assign({ x: +p.x.toFixed(2), y: +p.y.toFixed(2), dx: +fx.toFixed(2), dy: +fy.toFixed(2), stage: 1, dmg: 0, by: p.id, to: null, ab: p.cls }, extra));
    const blast = (cx, cy, r, dmg, kb, stunT, tum) => { for (const q of foes()) { const dx = q.x - cx, dy = q.y - cy, d = Math.hypot(dx, dy); if (d <= r + q.stats.radius) this.hurt(p, q, dmg, d > 0.05 ? dx / d : fx, d > 0.05 ? dy / d : fy, kb, stunT, 2, tum); } for (const cp of this.camps) if (cp.dead <= 0 && Math.hypot(cp.x - cx, cp.y - cy) <= r + 1.2) this.hurtCamp(p, cp, dmg, 2); };
    const w = this.w;
    if (p.cls === 'mage') {          // blink forward, then a frost burst where you land
      let t = 0; for (let s = 0.5; s <= 3.5; s += 0.5) { const nx = p.x + fx * s, ny = p.y + fy * s; if (w.blocked(w.at(Math.floor(nx), Math.floor(ny))) || w.at(Math.floor(nx), Math.floor(ny)) === w.T.BLIGHT) break; t = s; }
      ev({ ab: 'mage', from: [+p.x.toFixed(2), +p.y.toFixed(2)] }); p.x += fx * t; p.y += fy * t; blast(p.x, p.y, 3.2, 40, 5, 0.5, 0.5); ev({ ab: 'mage', burst: 1 });
    } else if (p.cls === 'archer') { // volley: a long, narrow line of arrows
      ev({ ab: 'archer' });
      for (const q of foes()) { const dx = q.x - p.x, dy = q.y - p.y, along = dx * fx + dy * fy, side = Math.abs(dx * fy - dy * fx); if (along > 0 && along < 10 && side < 0.9 + q.stats.radius) this.hurt(p, q, 55, fx, fy, 4, 0.35, 2, 0); }
      for (const cp of this.camps) { const dx = cp.x - p.x, dy = cp.y - p.y, along = dx * fx + dy * fy, side = Math.abs(dx * fy - dy * fx); if (cp.dead <= 0 && along > 0 && along < 10 && side < 1.6) this.hurtCamp(p, cp, 55, 2); }
    } else if (p.cls === 'rogue') {  // shadow step: slip through, strike the first enemy on the way, invulnerable meanwhile
      ev({ ab: 'rogue' }); p.dashDir = { x: fx, y: fy }; p.dashT = 0.2; p.rogueHit = true;
    } else if (p.cls === 'necromancer') { // soul drain: hurts everyone nearby and heals you for each
      ev({ ab: 'necromancer' }); let n = 0; for (const q of foes()) if (Math.hypot(q.x - p.x, q.y - p.y) <= 3.2) { this.hurt(p, q, 35, 0, 0, 0, 0.2, 2, 0); n++; }
      for (const cp of this.camps) if (cp.dead <= 0 && Math.hypot(cp.x - p.x, cp.y - p.y) <= 4) { this.hurtCamp(p, cp, 35, 2); n++; }
      p.hp = Math.min(p.stats.maxHp, p.hp + 60 * Math.max(1, Math.min(3, n)));
    } else {                         // knight: ground slam all round
      ev({ ab: 'knight' }); blast(p.x, p.y, 2.8, 60, 11, 0.55, 0.7);
    }
  }
  removePlayer(id) { this.players.delete(id); }
  setInput(id, x, y) {
    const p = this.players.get(id); if (!p) return;
    x = Number(x) || 0; y = Number(y) || 0;
    const m = Math.hypot(x, y); if (m > 1) { x /= m; y /= m; }
    p.input = { x, y };
  }
  respawnInside(p) {
    const w = this.w, hx = Math.floor(p.x), hy = Math.floor(p.y);
    for (let r = 1; r < 30; r++) {
      let best = null, bd = 1e9;
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = hx + dx, y = hy + dy;
        if (!w.inBounds(x, y) || !w.safe(w.at(x, y))) continue;
        const d = dx * dx + dy * dy; if (d < bd) { bd = d; best = { x, y }; }
      }
      if (best) { p.x = best.x + 0.5; p.y = best.y + 0.5; return; }
    }
  }
  step(dt) {
    const w = this.w; this.time += dt;
    for (const p of this.players.values()) {
      p.tkCd = Math.max(0, p.tkCd - dt); p.abCd = Math.max(0, p.abCd - dt); p.tumble = Math.max(0, p.tumble - dt); p.cd = Math.max(0, p.cd - dt); p.dashCd = Math.max(0, p.dashCd - dt); p.comboT += dt; p.stun = Math.max(0, p.stun - dt);
      if (p.dead > 0) {
        p.dead -= dt;
        if (p.dead <= 0) { p.dead = 0; const sp = p.team === 'A' ? w.SPAWN_A : w.SPAWN_B; p.x = sp.x + 0.5; p.y = sp.y + 0.5; p.hp = p.stats.maxHp; }
        continue;
      }
      if (p.tkT > 0) {   // tackle rush
        const step = Math.min(dt, p.tkT); p.tkT -= dt;
        const nx = p.x + p.tkDir.x * 11 * step, ny = p.y + p.tkDir.y * 11 * step;
        if (!w.blocked(w.at(Math.floor(nx), Math.floor(p.y)))) p.x = nx; else p.tkT = 0;
        if (!w.blocked(w.at(Math.floor(p.x), Math.floor(ny)))) p.y = ny; else p.tkT = 0;
        for (const q of this.players.values()) {
          if (q.team === p.team || q.dead > 0 || q.dashT > 0 || p.tkT <= 0) continue;
          const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy);
          if (d < p.stats.radius + q.stats.radius + 0.5) { this.hurt(p, q, Math.round(25 * p.stats.weight), p.tkDir.x, p.tkDir.y, 18 * p.stats.weight, 0.9, 2, 1.1); p.kvx -= p.tkDir.x * 3; p.kvy -= p.tkDir.y * 3; p.tkT = 0; p.stun = Math.max(p.stun, 0.15); }
        }
        for (const cp of this.camps) if (cp.dead <= 0 && p.tkT > 0 && Math.hypot(cp.x - p.x, cp.y - p.y) < 1.8) { this.hurtCamp(p, cp, 45, 2); p.tkT = 0; p.kvx -= p.tkDir.x * 4; p.kvy -= p.tkDir.y * 4; }
        continue;
      }
      if (p.dashT > 0) {
        if (p.rogueHit) for (const q of this.players.values()) { if (q.team === p.team || q.dead > 0 || q.dashT > 0) continue; if (Math.hypot(q.x - p.x, q.y - p.y) < 1.2) { this.hurt(p, q, 70, p.dashDir.x, p.dashDir.y, 5, 0.4, 2, 0); p.rogueHit = false; break; } }
        const step = Math.min(dt, p.dashT); p.dashT -= dt; if (p.dashT <= 0) p.rogueHit = false;
        const dsp = p.rogueHit !== undefined && p.cls === 'rogue' && p.abCd > 5 ? 14 : 10, nx = p.x + p.dashDir.x * dsp * step, ny = p.y + p.dashDir.y * dsp * step;
        if (!w.blocked(w.at(Math.floor(nx), Math.floor(p.y)))) p.x = nx;
        if (!w.blocked(w.at(Math.floor(p.x), Math.floor(ny)))) p.y = ny;
        p.grace = Math.max(0, p.grace - dt);
        if (w.at(Math.floor(p.x), Math.floor(p.y)) === w.T.BLIGHT && p.grace === 0) { p.grace = 0.6; p.borderHits++; this.respawnInside(p); p.dashT = 0; }
        continue;
      }
      const { x: sx, y: sy } = p.stun > 0 ? { x: 0, y: 0 } : p.input, mag = Math.hypot(sx, sy);
      if (mag > 0.05) {
        let wx = sx + sy, wy = sy - sx; const l = Math.hypot(wx, wy); wx /= l; wy /= l;
        const v = p.stats.speed * mag * dt * (0.92 * 22.63 / (16 * Math.hypot(wx - wy, (wx + wy) / 2))), nx = p.x + wx * v, ny = p.y + wy * v;
        if (!w.blocked(w.at(Math.floor(nx), Math.floor(p.y)))) p.x = nx;
        if (!w.blocked(w.at(Math.floor(p.x), Math.floor(ny)))) p.y = ny;
        p.face = Math.atan2((wx + wy) / 2, wx - wy);
      }
      p.grace = Math.max(0, p.grace - dt);
      if (w.at(Math.floor(p.x), Math.floor(p.y)) === w.T.BLIGHT && p.grace === 0) { p.grace = 0.6; p.borderHits++; this.respawnInside(p); }
    }
    // Knockback: velocity from hits and lunges slides the hero, stops at walls (a hard slam hurts and staggers), and fades quickly.
    for (const p of this.players.values()) {
      if (p.dead > 0) { p.kvx = p.kvy = 0; continue; }
      const sp = Math.hypot(p.kvx, p.kvy);
      if (sp > 0.05) {
        const nx = p.x + p.kvx * dt, ny = p.y + p.kvy * dt; let slam = false;
        if (!w.blocked(w.at(Math.floor(nx), Math.floor(p.y)))) p.x = nx; else { if (Math.abs(p.kvx) > 4) slam = true; p.kvx = 0; }
        if (!w.blocked(w.at(Math.floor(p.x), Math.floor(ny)))) p.y = ny; else { if (Math.abs(p.kvy) > 4) slam = true; p.kvy = 0; }
        if (slam) { p.hp = Math.max(1, p.hp - 12); p.stun = Math.max(p.stun, 0.3); this.events.push({ x: +p.x.toFixed(2), y: +p.y.toFixed(2), dx: 0, dy: 0, stage: 1, dmg: 12, by: null, to: p.id, slam: true }); }
        const k = Math.exp(-7 * dt); p.kvx *= k; p.kvy *= k;
        if (w.at(Math.floor(p.x), Math.floor(p.y)) === w.T.BLIGHT && p.grace === 0) { p.grace = 0.6; p.borderHits++; this.respawnInside(p); p.kvx = p.kvy = 0; }
      } else { p.kvx = p.kvy = 0; }
    }
    // Bodies push each other apart; the heavier hero gives way less.
    const ps = [...this.players.values()].filter(p => p.dead <= 0);
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
      const a = ps[i], b = ps[j], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy), min = a.stats.radius + b.stats.radius + 0.15;
      if (d >= min || d < 1e-4) continue;
      const o = min - d, nx = dx / d, ny = dy / d, wa = a.stats.weight, wb = b.stats.weight, fa = wb / (wa + wb), fb = wa / (wa + wb);
      const mv = (p, mx, my) => { if (!w.blocked(w.at(Math.floor(p.x + mx), Math.floor(p.y)))) p.x += mx; if (!w.blocked(w.at(Math.floor(p.x), Math.floor(p.y + my)))) p.y += my; };
      mv(a, -nx * o * fa, -ny * o * fa); mv(b, nx * o * fb, ny * o * fb);
    }
    for (const cp of this.camps) {   // guardians smash anyone who comes too close
      if (cp.dead > 0) { cp.dead -= dt; if (cp.dead <= 0) { cp.dead = 0; cp.hp = cp.max; } continue; }
      cp.cd -= dt;
      const near = ps.filter(q => Math.hypot(q.x - cp.x, q.y - cp.y) < 2.7);
      if (near.length && cp.cd <= 0) {
        cp.cd = 2.4; cp.swing++;
        for (const q of near) if (q.dashT <= 0) { const dx = q.x - cp.x, dy = q.y - cp.y, d = Math.hypot(dx, dy) || 1; this.hurt(null, q, 45, dx / d, dy / d, 10, 0.5, 2, 0.6); }
      }
    }
    // A point flips to a team when only that team has a player within range.
    w.pois.forEach((poi, i) => {
      const near = new Set();
      for (const p of this.players.values()) if (!(p.dead > 0) && Math.hypot(p.x - (poi.x + 0.5), p.y - (poi.y + 0.5)) <= this.captureRadius) near.add(p.team);
      if (near.size === 1) this.owners[i] = [...near][0];
    });
    this.incomeClock += dt;
    while (this.incomeClock >= this.incomeEvery) {
      this.incomeClock -= this.incomeEvery;
      w.pois.forEach((poi, i) => { const o = this.owners[i]; if (o) this.gold[o] += w.KINDS[poi.kind].income; });
    }
  }
  snapshot() {
    return { time: +this.time.toFixed(2), gold: this.gold, owners: this.owners,
      players: [...this.players.values()].map(p => ({ id: p.id, team: p.team, x: +p.x.toFixed(3), y: +p.y.toFixed(3), face: +p.face.toFixed(3), hp: p.hp, maxHp: p.stats.maxHp, dead: +p.dead.toFixed(1), kills: p.kills, deaths: p.deaths, swing: p.swing, stage: p.stage, stun: +p.stun.toFixed(2), dashT: +p.dashT.toFixed(2), borderHits: p.borderHits, cls: p.cls, tm: +p.tumble.toFixed(2), tk: p.tk, ab: p.ab, tkCd: +p.tkCd.toFixed(1), abCd: +p.abCd.toFixed(1) })), camps: this.camps.map(q => ({ hp: q.hp, max: q.max, dead: +q.dead.toFixed(1), swing: q.swing })), ev: this.events.splice(0) };
  }
}
if (typeof module !== 'undefined') module.exports = { createWorld, heroStats, Sim };
