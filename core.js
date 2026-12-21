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
  return { weight: w, maxHp: Math.round(300 + 400 * w), damage: Math.round(40 * w), speed: +(5.6 - 1.2 * w).toFixed(2), radius: +(0.28 + 0.12 * w).toFixed(2) };
}

class Sim {
  constructor(world) {
    this.w = world; this.players = new Map(); this.time = 0; this.incomeClock = 0;
    this.gold = { A: 0, B: 0 };
    this.owners = world.pois.map(() => null);
    this.captureRadius = 2.5; this.incomeEvery = 5; this.events = [];
  }
  addPlayer(id, team, weight = 1) {
    const sp = team === 'A' ? this.w.SPAWN_A : this.w.SPAWN_B;
    const st = heroStats(weight);
    this.players.set(id, { id, team, x: sp.x + 0.5, y: sp.y + 0.5, face: team === 'A' ? 0 : Math.PI, hp: st.maxHp, stats: st, input: { x: 0, y: 0 }, deaths: 0, kills: 0, borderHits: 0, grace: 0, cd: 0, swing: 0, dead: 0, dashCd: 0, dashT: 0, dashDir: null, dashes: 0, kvx: 0, kvy: 0, stun: 0, combo: 0, comboT: 9, stage: 0 });
  }
  // One melee swing: hits every enemy close enough and roughly in front of the hero.
  dash(id) {
    const p = this.players.get(id); if (!p || p.dead > 0 || p.dashCd > 0 || p.stun > 0) return;
    let { x: sx, y: sy } = p.input; if (Math.hypot(sx, sy) < 0.2) { sx = Math.cos(p.face); sy = Math.sin(p.face); }
    let wx = sx + sy, wy = sy - sx; const l = Math.hypot(wx, wy) || 1;
    p.dashDir = { x: wx / l, y: wy / l, sx, sy }; p.dashT = 0.18; p.dashCd = 1.4; p.dashes++;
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
      if (q.team === p.team || q.dead > 0) continue;
      const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy);
      const wide = 0.2;
      if (d > reach + q.stats.radius || (d > 0.6 && (dx * fx + dy * fy) / d < wide)) continue;
      const dmg = Math.round(p.stats.damage * mult);
      q.hp -= dmg; q.hit = (q.hit || 0) + dmg;
      const nx = d > 0.05 ? dx / d : fx, ny = d > 0.05 ? dy / d : fy;
      q.kvx += nx * kb / q.stats.weight; q.kvy += ny * kb / q.stats.weight;
      q.stun = Math.max(q.stun, stunT);
      this.events.push({ x: +q.x.toFixed(2), y: +q.y.toFixed(2), dx: +nx.toFixed(2), dy: +ny.toFixed(2), stage: st, dmg, by: p.id, to: q.id });
      if (q.hp <= 0) {
        q.hp = 0; q.dead = 5; q.deaths++; p.kills++; this.gold[p.team] += 50; q.input = { x: 0, y: 0 };
      }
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
      p.cd = Math.max(0, p.cd - dt); p.dashCd = Math.max(0, p.dashCd - dt); p.comboT += dt; p.stun = Math.max(0, p.stun - dt);
      if (p.dead > 0) {
        p.dead -= dt;
        if (p.dead <= 0) { p.dead = 0; const sp = p.team === 'A' ? w.SPAWN_A : w.SPAWN_B; p.x = sp.x + 0.5; p.y = sp.y + 0.5; p.hp = p.stats.maxHp; }
        continue;
      }
      if (p.dashT > 0) {
        const step = Math.min(dt, p.dashT); p.dashT -= dt;
        const nx = p.x + p.dashDir.x * 22 * step, ny = p.y + p.dashDir.y * 22 * step;
        if (!w.blocked(w.at(Math.floor(nx), Math.floor(p.y)))) p.x = nx;
        if (!w.blocked(w.at(Math.floor(p.x), Math.floor(ny)))) p.y = ny;
        p.grace = Math.max(0, p.grace - dt);
        if (w.at(Math.floor(p.x), Math.floor(p.y)) === w.T.BLIGHT && p.grace === 0) { p.grace = 0.6; p.borderHits++; this.respawnInside(p); p.dashT = 0; }
        continue;
      }
      const { x: sx, y: sy } = p.stun > 0 ? { x: 0, y: 0 } : p.input, mag = Math.hypot(sx, sy);
      if (mag > 0.05) {
        let wx = sx + sy, wy = sy - sx; const l = Math.hypot(wx, wy); wx /= l; wy /= l;
        const v = p.stats.speed * mag * dt, nx = p.x + wx * v, ny = p.y + wy * v;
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
      players: [...this.players.values()].map(p => ({ id: p.id, team: p.team, x: +p.x.toFixed(3), y: +p.y.toFixed(3), face: +p.face.toFixed(3), hp: p.hp, maxHp: p.stats.maxHp, dead: +p.dead.toFixed(1), kills: p.kills, deaths: p.deaths, swing: p.swing, stage: p.stage, stun: +p.stun.toFixed(2), dashT: +p.dashT.toFixed(2), borderHits: p.borderHits })), ev: this.events.splice(0) };
  }
}
if (typeof module !== 'undefined') module.exports = { createWorld, heroStats, Sim };
