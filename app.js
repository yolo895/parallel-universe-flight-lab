(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const names = [
    { title: '世界 A · 通道', short: '通道', hint: '开放路径' },
    { title: '世界 B · 死胡同', short: '死胡同', hint: '封闭尽头' },
    { title: '世界 C · 环路', short: '环路', hint: '环绕路径' }
  ];
  let W = 36, H = 26, seed = 24017, START = { x: 7, y: 13 };
  const sensor = { range: 6, beams: 48, fov: 360, hz: 5 };
  let truth = [], terrain = [], worlds = [], active = 0, cursor = 0;
  let chosen = null, advice = null, paused = false, replayTimer = null, autopilot = null;
  let lastFrame = 0, lastScanAt = 0, lastScanPos = null, lastUiAt = 0, hits = [];
  const keys = new Set();
  const stick = $('stick');
  const knob = stick.querySelector('.knob');
  const steering = { pointer: null, x: 0, y: 0 };
  let zoomed = false;
  let mapDirty = true;

  function releaseStick() {
    const pointer = steering.pointer;
    steering.pointer = null;
    steering.x = 0;
    steering.y = 0;
    knob.style.transform = '';
    delete stick.dataset.held;
    if (pointer !== null && stick.hasPointerCapture(pointer)) stick.releasePointerCapture(pointer);
  }

  function stopInput() {
    keys.clear();
    releaseStick();
  }

  function steer(event) {
    if (event.pointerId !== steering.pointer) return;
    const bounds = stick.getBoundingClientRect();
    const travel = (bounds.width - knob.offsetWidth) / 2 - 2;
    const dx = (event.clientX - bounds.left - bounds.width / 2) / travel;
    const dy = (event.clientY - bounds.top - bounds.height / 2) / travel;
    const length = Math.hypot(dx, dy);
    const scale = Math.max(1, length);
    steering.x = length < .12 ? 0 : dx / scale;
    steering.y = length < .12 ? 0 : dy / scale;
    knob.style.transform = 'translate(' + steering.x * travel + 'px,' + steering.y * travel + 'px)';
  }

  const canvas = $('mapCanvas'), ctx = canvas.getContext('2d');
  let geometry = null;
  const key = (x, y) => y * W + x;
  const xy = k => ({ x: k % W, y: Math.floor(k / W) });
  const cellOf = p => key(Math.floor(p.x), Math.floor(p.y));
  const fmt = p => `(${p.x.toFixed(1)}, ${p.y.toFixed(1)})`;
  const fmtCell = k => { const p = xy(k); return `(${String(p.x).padStart(2, '0')}, ${String(p.y).padStart(2, '0')})`; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const neighbors = k => {
    const x = k % W, y = Math.floor(k / W), out = [];
    if (x > 0) out.push(k - 1);
    if (x < W - 1) out.push(k + 1);
    if (y > 0) out.push(k - W);
    if (y < H - 1) out.push(k + W);
    return out;
  };
  function rng(initial) {
    let s = initial >>> 0;
    return () => { s += 0x6D2B79F5; let t = s; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }
  function stamp(map, cx, cy, rx, ry, phase, minX = 1) {
    for (let y = Math.max(1, Math.floor(cy - ry - 1)); y < Math.min(H - 1, Math.ceil(cy + ry + 1)); y++) {
      for (let x = Math.max(minX, Math.floor(cx - rx - 1)); x < Math.min(W - 1, Math.ceil(cx + rx + 1)); x++) {
        const theta = Math.atan2((y + .5 - cy) / ry, (x + .5 - cx) / rx);
        const rough = 1 + .11 * Math.sin(3 * theta + phase) + .08 * Math.sin(5 * theta - phase * 1.7);
        const d = ((x + .5 - cx) / rx) ** 2 + ((y + .5 - cy) / ry) ** 2;
        if (d < rough * rough) map[key(x, y)] = 0;
      }
    }
  }
  function carve(map, x1, y1, x2, y2) {
    for (let y = Math.max(1, y1); y <= Math.min(H - 2, y2); y++) for (let x = Math.max(1, x1); x <= Math.min(W - 2, x2); x++) map[key(x, y)] = 1;
  }
  function generateMaps() {
    START = { x: Math.max(5, Math.round(W * .18)), y: Math.floor(H / 2) };
    const random = rng(seed), base = new Uint8Array(W * H).fill(1);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x === 0 || y === 0 || x === W - 1 || y === H - 1) base[key(x, y)] = 0;
    const count = Math.round(W * H / 58);
    for (let i = 0; i < count; i++) {
      const cx = 2 + random() * (W - 4), cy = 2 + random() * (H - 4);
      if (Math.hypot(cx - START.x, cy - START.y) < 3.7) continue;
      stamp(base, cx, cy, 1.1 + random() * 2.2, 1.1 + random() * 2.6, random() * 6.28);
    }
    carve(base, START.x - 2, START.y - 2, START.x + 2, START.y + 2);
    const split = START.x + 10, mid = START.y;
    carve(base, START.x, mid - 1, split - 1, mid + 1);
    const maps = [base.slice(), base.slice(), base.slice()];
    const [a, b, c] = maps;
    for (let i = 0; i < 4; i++) {
      const cx = split + 2 + random() * Math.max(2, W - split - 5), cy = 3 + random() * (H - 6);
      stamp(a, cx, cy, 1.1 + random() * 1.8, 1.2 + random() * 2, random() * 6.28, split);
      stamp(b, cx + (random() - .5) * 2, cy, 1.3 + random() * 1.7, 1.2 + random() * 2, random() * 6.28, split);
      stamp(c, cx, cy + (random() - .5) * 2, 1.2 + random() * 1.8, 1.1 + random() * 2, random() * 6.28, split);
    }
    carve(a, split, mid - 1, W - 3, mid + 1);
    const end = Math.min(W - 7, split + Math.max(4, Math.floor((W - split) * .48)));
    carve(b, split, mid - 1, end, mid + 1);
    for (let y = mid - 4; y <= mid + 4; y++) for (let x = end + 1; x <= Math.min(W - 2, end + 2); x++) b[key(x, y)] = 0;
    const right = W - 4, upper = Math.max(2, mid - 4), lower = Math.min(H - 3, mid + 4);
    stamp(c, Math.round((split + right) / 2), mid, Math.max(2, (right - split) / 2 - 1), 2.5, 1.7, split);
    carve(c, split, upper - 1, right, upper + 1);
    carve(c, split, lower - 1, right, lower + 1);
    carve(c, split, upper, split + 1, lower);
    carve(c, right - 1, upper, right, lower);
    carve(c, split, mid - 1, split + 2, mid + 1);
    return maps;
  }
  function observe(map, known, pos, heading = 0, collectHits = false) {
    const next = known.slice(), endpoints = [], arc = sensor.fov * Math.PI / 180;
    const count = sensor.beams;
    for (let i = 0; i < count; i++) {
      const angle = sensor.fov === 360 ? i * 2 * Math.PI / count : heading - arc / 2 + i * arc / (count - 1);
      const dx = Math.cos(angle), dy = Math.sin(angle);
      let end = { x: pos.x + dx * sensor.range, y: pos.y + dy * sensor.range };
      for (let d = 0; d <= sensor.range; d += .12) {
        const x = pos.x + dx * d, y = pos.y + dy * d, ix = Math.floor(x), iy = Math.floor(y);
        if (ix < 0 || iy < 0 || ix >= W || iy >= H) { end = { x, y }; break; }
        const k = key(ix, iy); next[k] = map[k] ? 1 : 2;
        if (!map[k]) { end = { x, y }; break; }
      }
      if (collectHits && i % Math.max(1, Math.floor(count / 24)) === 0) endpoints.push(end);
    }
    next[cellOf(pos)] = 1;
    return { known: next, hits: endpoints };
  }
  function makeState(known) { return { known: known.slice(), pos: { x: START.x + .5, y: START.y + .5 }, heading: 0, distance: 0, invalid: 0, regret: 0, event: '初始观测已载入。三个隐藏世界具有相同的可见状态。' }; }
  function cloneState(s) { return { known: s.known.slice(), pos: { ...s.pos }, heading: s.heading, distance: s.distance, invalid: s.invalid, regret: s.regret, event: s.event }; }
  function resetSimulation() {
    stopInput(); stopReplay(); truth = generateMaps(); terrain = truth.map(makeTerrain);
    const start = { x: START.x + .5, y: START.y + .5 };
    const initial = observe(truth[0], new Uint8Array(W * H), start).known;
    if (!truth.every(m => observe(m, new Uint8Array(W * H), start).known.every((v, i) => v === initial[i]))) throw Error('Initial observations differ between worlds.');
    worlds = names.map(() => { const state = makeState(initial); return { state, history: [cloneState(state)] }; });
    active = 0; cursor = 0; chosen = null; advice = null; paused = false; autopilot = null; hits = []; lastScanPos = start; lastScanAt = 0;
    renderUI(); fitCanvas();
  }
  function makeTerrain(map) {
    const scale = 12, raw = document.createElement('canvas'), blur = document.createElement('canvas'), final = document.createElement('canvas');
    for (const el of [raw, blur, final]) { el.width = W * scale; el.height = H * scale; }
    const a = raw.getContext('2d'); a.fillStyle = '#fff';
    for (let k = 0; k < map.length; k++) if (!map[k]) { const p = xy(k); a.fillRect(p.x * scale, p.y * scale, scale, scale); }
    const b = blur.getContext('2d'); b.filter = 'blur(5px)'; b.drawImage(raw, 0, 0); b.filter = 'none';
    const data = b.getImageData(0, 0, blur.width, blur.height), pixels = data.data;
    for (let y = 0; y < final.height; y++) for (let x = 0; x < final.width; x++) {
      const o = 4 * (y * final.width + x), alpha = pixels[o + 3], grain = Math.sin(x * .23 + y * .37) * 9 + Math.sin(x * .71 - y * .11) * 5;
      pixels[o] = 91 + grain; pixels[o + 1] = 104 + grain; pixels[o + 2] = 108 + grain; pixels[o + 3] = alpha > 105 ? 255 : 0;
    }
    final.getContext('2d').putImageData(data, 0, 0);
    return final;
  }
  function paths(known, from) {
    const start = cellOf(from), dist = new Int16Array(W * H).fill(-1), previous = new Int16Array(W * H).fill(-1), q = [start]; dist[start] = 0;
    for (let head = 0; head < q.length; head++) for (const n of neighbors(q[head])) if (known[n] === 1 && dist[n] < 0) { dist[n] = dist[q[head]] + 1; previous[n] = q[head]; q.push(n); }
    return { dist, previous };
  }
  function frontiers(known, pd) {
    const out = [];
    for (let k = 0; k < known.length; k++) if (known[k] === 1 && pd.dist[k] >= 0 && neighbors(k).some(n => known[n] === 0)) out.push(k);
    return out;
  }
  function possibleWorlds(known) {
    const list = truth.map((map, i) => ({ map, i })).filter(({ map }) => known.every((v, k) => !v || (v === 1) === !!map[k]));
    return list.length ? list : [{ map: truth[active], i: active }];
  }
  function samplePool(fs, pd, limit) {
    if (fs.length <= limit) return fs;
    const sorted = fs.slice().sort((a, b) => pd.dist[a] - pd.dist[b]);
    const pool = sorted.slice(0, Math.max(4, Math.floor(limit / 3)));
    const extra = limit - pool.length;
    for (let i = 0; i < extra; i++) pool.push(sorted[Math.floor((i + 1) * (sorted.length - 1) / (extra + 1))]);
    return [...new Set(pool)];
  }
  function information(known, candidate, belief, heading) {
    const p = xy(candidate), pos = { x: p.x + .5, y: p.y + .5 };
    const outcomes = belief.map(({ map, i }) => {
      const next = observe(map, known, pos, heading).known;
      let cells = 0, free = 0;
      for (let k = 0; k < next.length; k++) if (!known[k] && next[k]) { cells++; if (next[k] === 1) free++; }
      return { next, i, cells, free };
    });
    const groups = new Map();
    for (const o of outcomes) { const signature = Array.from(o.next).join(''); if (!groups.has(signature)) groups.set(signature, []); groups.get(signature).push(o); }
    const n = belief.length, entropy = [...groups.values()].reduce((sum, g) => { const p = g.length / n; return sum - p * Math.log2(p); }, 0);
    const cells = outcomes.reduce((sum, o) => sum + o.cells, 0) / n, free = outcomes.reduce((sum, o) => sum + o.free, 0) / n;
    return { score: cells + .45 * free + 2.2 * entropy, groups: [...groups.values()] };
  }
  function twoStep(known, candidate, belief, distance, heading) {
    const first = information(known, candidate, belief, heading); let nextBest = 0;
    for (const group of first.groups) {
      const branch = group[0].next, branchBelief = group.map(o => ({ map: truth[o.i], i: o.i }));
      const p = xy(candidate), pd = paths(branch, { x: p.x + .5, y: p.y + .5 });
      const fs = samplePool(frontiers(branch, pd), pd, 8);
      let best = 0;
      for (const k of fs) if (k !== candidate) {
        const val = information(branch, k, branchBelief, heading).score / (1 + .25 * pd.dist[k]);
        if (val > best) best = val;
      }
      nextBest += group.length / belief.length * best;
    }
    return first.score / (1 + .22 * distance) + .58 * nextBest;
  }
  function recommendations(s, userKey) {
    const pd = paths(s.known, s.pos), fs = frontiers(s.known, pd), pool = samplePool(fs, pd, 18), belief = possibleWorlds(s.known);
    if (!pool.length) pool.push(cellOf(s.pos));
    const nearest = pool.reduce((a, b) => pd.dist[b] < pd.dist[a] ? b : a);
    let bestInfo = -Infinity, info = pool[0], bestTwo = -Infinity, two = pool[0];
    for (const k of pool) {
      const angle = Math.atan2(xy(k).y + .5 - s.pos.y, xy(k).x + .5 - s.pos.x);
      const iv = information(s.known, k, belief, angle).score / (1 + .1 * pd.dist[k]);
      if (iv > bestInfo) { bestInfo = iv; info = k; }
      const tv = twoStep(s.known, k, belief, pd.dist[k], angle);
      if (tv > bestTwo) { bestTwo = tv; two = k; }
    }
    const angle = Math.atan2(xy(userKey).y + .5 - s.pos.y, xy(userKey).x + .5 - s.pos.x);
    const userScore = userKey === two ? bestTwo : twoStep(s.known, userKey, belief, pd.dist[userKey], angle);
    return { nearest, info, two, bestTwo, userScore, beliefCount: belief.length, pd };
  }
  function coverage(s) { return 100 * s.known.filter(Boolean).length / s.known.length; }
  function stopReplay() { if (replayTimer) { clearInterval(replayTimer); replayTimer = null; } }
  function capture(event) {
    const w = worlds[active]; w.state.event = event; w.history.push(cloneState(w.state));
    if (w.history.length > 900) w.history.splice(1, 1);
    cursor = w.history.length - 1; renderUI();
  }
  const current = () => worlds[active].state;
  const shown = () => isLive() ? current() : worlds[active].history[cursor];
  const isLive = () => cursor === worlds[active].history.length - 1;
  function scan(manual = false, noPenalty = false) {
    if (!isLive() || (!manual && paused)) return;
    const s = current(), before = s.known;
    const result = observe(truth[active], before, s.pos, s.heading, true);
    s.known = result.known; hits = result.hits;
    if (chosen !== null) advice = recommendations(s, chosen);
    let newCells = 0, newFree = 0;
    for (let k = 0; k < before.length; k++) if (!before[k] && s.known[k]) { newCells++; if (s.known[k] === 1) newFree++; }
    if (!noPenalty && newFree === 0) s.invalid++;
    lastScanPos = { ...s.pos }; lastScanAt = performance.now();
    if (newCells || manual || !noPenalty) capture(`${manual ? '主动扫描' : '飞行扫描'}：新增观测 ${newCells} 格，其中可通行 ${newFree} 格。当前位置 ${fmt(s.pos)}。`);
    else renderUI();
  }
  function freeAt(x, y) {
    const map = truth[active], radius = .28;
    for (const [dx, dy] of [[0, 0], [radius, 0], [-radius, 0], [0, radius], [0, -radius], [.7 * radius, .7 * radius], [-.7 * radius, .7 * radius], [.7 * radius, -.7 * radius], [-.7 * radius, -.7 * radius]]) {
      const ix = Math.floor(x + dx), iy = Math.floor(y + dy);
      if (ix < 0 || iy < 0 || ix >= W || iy >= H || !map[key(ix, iy)]) return false;
    }
    return true;
  }
  function move(vx, vy, dt) {
    const s = current(), old = { ...s.pos }, speed = 3.1;
    const dx = vx * speed * dt, dy = vy * speed * dt;
    if (freeAt(s.pos.x + dx, s.pos.y)) s.pos.x += dx;
    if (freeAt(s.pos.x, s.pos.y + dy)) s.pos.y += dy;
    const traveled = Math.hypot(s.pos.x - old.x, s.pos.y - old.y);
    if (traveled > 0) { s.distance += traveled; s.heading = Math.atan2(s.pos.y - old.y, s.pos.x - old.x); }
    return traveled;
  }
  function driveAutopilot(dt) {
    if (!autopilot) return 0;
    const target = autopilot[0];
    if (!target) { autopilot = null; paused = true; renderUI(); return 0; }
    const s = current(), dx = target.x - s.pos.x, dy = target.y - s.pos.y, d = Math.hypot(dx, dy);
    if (d < .14) { autopilot.shift(); if (!autopilot.length) { autopilot = null; paused = true; scan(true); } return 0; }
    const step = Math.min(dt, d / 3.1), traveled = move(dx / d, dy / d, step);
    if (traveled < .001) { autopilot = null; paused = true; capture('自动航路遇到障碍，已暂停。'); }
    return traveled;
  }
  function frame(now) {
    const dt = lastFrame ? Math.min(.05, (now - lastFrame) / 1000) : 0; lastFrame = now;
    if (worlds.length && isLive() && !paused) {
      const vx = (keys.has('d') ? 1 : 0) - (keys.has('a') ? 1 : 0), vy = (keys.has('s') ? 1 : 0) - (keys.has('w') ? 1 : 0);
      let traveled = 0;
      if (vx || vy) { const len = Math.hypot(vx, vy); traveled = move(vx / len, vy / len, dt); }
      else if (steering.pointer !== null) traveled = move(steering.x, steering.y, dt);
      else traveled = driveAutopilot(dt);
      if (traveled > 0) mapDirty = true;
      if (traveled > 0 && now - lastScanAt >= 1000 / sensor.hz && Math.hypot(current().pos.x - lastScanPos.x, current().pos.y - lastScanPos.y) >= .18) scan();
      if (traveled > 0 && now - lastUiAt > 180) { lastUiAt = now; renderUI(); }
    }
    if (mapDirty) drawMap();
    requestAnimationFrame(frame);
  }
  function choose(k) {
    if (!isLive()) return;
    const s = current(), pd = paths(s.known, s.pos);
    if (s.known[k] !== 1 || pd.dist[k] < 0) return;
    stopInput(); paused = true; autopilot = null; chosen = k; advice = recommendations(s, k); renderUI();
  }
  function commit() {
    if (chosen === null || !advice || !isLive()) return;
    const s = current(), target = chosen, start = cellOf(s.pos), path = [];
    let at = target;
    while (at !== start && at >= 0) { const p = xy(at); path.push({ x: p.x + .5, y: p.y + .5 }); at = advice.pd.previous[at]; }
    if (at !== start) return;
    path.reverse();
    const delta = Math.max(0, advice.bestTwo - advice.userScore);
    s.regret += delta; capture(`选择航点 ${fmtCell(target)}；本步决策后悔值 ${delta.toFixed(1)}。`);
    chosen = null; advice = null; autopilot = path;
    if (path.length) paused = false; else { paused = true; scan(true); }
    renderUI();
  }
  function moveCursor(to) { stopInput(); stopReplay(); cursor = clamp(to, 0, worlds[active].history.length - 1); paused = true; autopilot = null; chosen = null; advice = null; renderUI(); }
  function resetCurrent() {
    stopInput();
    stopReplay(); const start = { x: START.x + .5, y: START.y + .5 }, known = observe(truth[active], new Uint8Array(W * H), start).known;
    const state = makeState(known); worlds[active] = { state, history: [cloneState(state)] };
    cursor = 0; chosen = null; advice = null; autopilot = null; paused = false; hits = []; lastScanPos = start; renderUI();
  }
  function switchWorld(i) {
    stopInput();
    stopReplay(); active = i; cursor = worlds[i].history.length - 1; chosen = null; advice = null; autopilot = null; paused = true; hits = []; lastScanPos = { ...current().pos }; renderUI();
  }
  function renderUI() {
    if (!worlds.length) return;
    const s = shown(), total = worlds[active].history.length - 1, live = isLive();
    mapDirty = true;
    $('scanBtn').disabled = !live || Boolean(replayTimer);
    stick.setAttribute('aria-disabled', String(!live || Boolean(replayTimer)));
    $('mapStats').textContent = '覆盖 ' + coverage(s).toFixed(1) + '%  ·  航程 ' + s.distance.toFixed(1) + ' 格';
    $('worldTitle').textContent = names[active].title;
    $('worldList').innerHTML = names.map((n, i) => `<button class="world-card ${i === active ? 'active' : ''}" data-world="${i}" aria-pressed="${i === active}"><strong>${n.short}</strong><small>${String(worlds[i].history.length - 1).padStart(3, '0')} 帧</small></button>`).join('');
    $('stepLabel').textContent = `STEP ${String(cursor).padStart(3, '0')}`;
    $('phasePill').textContent = !live ? '回放模式' : chosen !== null ? '航点待确认' : paused ? '飞行已暂停' : autopilot ? '自动航行' : '实时飞行';
    $('pauseBtn').textContent = paused ? '▶ 继续飞行' : 'Ⅱ 暂停飞行';
    $('pauseBtn').disabled = !live;
    $('coordReadout').textContent = `位置 ${fmt(s.pos)}`;
    $('coverageMetric').textContent = coverage(s).toFixed(1) + '%';
    $('distanceMetric').textContent = s.distance.toFixed(1);
    $('invalidMetric').textContent = s.invalid;
    $('regretMetric').textContent = s.regret.toFixed(1);
    $('metricsStep').textContent = live ? 'LIVE' : `STEP ${String(cursor).padStart(3, '0')}`;
    $('decisionIntro').textContent = !live ? '正在查看历史观测。返回实时后可继续驾驶。' : advice ? `你选择 ${fmtCell(chosen)}。当前观测与 ${advice.beliefCount} 个隐藏世界假设相容。` : '选择一个已知航点后，显示三种策略建议。飞行过程中只使用已观测地图。';
    const strategies = [
      ['最近 Frontier', advice?.nearest, '沿已知地图走到最近未知边界'],
      ['预期信息增益', advice?.info, '预期新观测与世界假设辨别'],
      ['两步前瞻策略', advice?.two, '再计入下一视点的最佳收益']
    ];
    $('strategyList').innerHTML = strategies.map(([name, k, desc], i) => `<div class="strategy-card ${advice ? (k === chosen ? 'selected' : '') : 'muted'}"><div class="strategy-top"><span class="strategy-name">${name}</span><span class="strategy-index">0${i + 1}</span></div><div class="strategy-choice">${advice ? fmtCell(k) : '等待航点选择'}</div><div class="strategy-desc">${desc}</div></div>`).join('');
    $('actionCopy').innerHTML = !live ? '<strong>回放模式</strong><span>返回实时后可继续驾驶。</span>' : advice ? `<strong>已选航点 ${fmtCell(chosen)}</strong><span><a href="#analysis">查看三种策略建议</a>，或沿已知路径飞往此处。</span>` : autopilot ? '<strong>自动航行中</strong><span>移动摇杆或按 WASD 接管。</span>' : '<strong>自由驾驶</strong><span>轻点已观测的通行区域，比较三种策略的航点。</span>';
    $('commitBtn').disabled = !live || !advice;
    $('timelineRange').max = total; $('timelineRange').value = cursor; $('timelineEnd').textContent = String(total).padStart(3, '0');
    $('eventLine').textContent = s.event;
    $('backBtn').disabled = cursor === 0; $('nextBtn').disabled = cursor === total; $('liveBtn').disabled = live; $('playBtn').disabled = total === 0;
    $('playBtn').textContent = replayTimer ? 'Ⅱ 暂停回放' : '▶ 回放';
  }
  function fitCanvas() {
    const r = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); drawMap();
  }
  function drawMap() {
    if (!worlds.length || !canvas.width) return;
    const r = canvas.getBoundingClientRect(), cw = r.width, ch = r.height;
    mapDirty = false;
    const s = shown();
    const cell = Math.min((cw - 34) / W, (ch - 34) / H) * (zoomed ? 2 : 1);
    function origin(size, extent, position) {
      if (extent * cell <= size) return (size - extent * cell) / 2;
      return clamp(size / 2 - position * cell, size - extent * cell, 0);
    }
    const ox = origin(cw, W, s.pos.x);
    const oy = origin(ch, H, s.pos.y);
    geometry = { cell, ox, oy };
    ctx.clearRect(0, 0, cw, ch);
    ctx.fillStyle = '#0d1b28'; ctx.fillRect(0, 0, cw, ch);
    ctx.fillStyle = '#224247'; ctx.fillRect(ox, oy, W * cell, H * cell);
    ctx.save(); ctx.shadowColor = '#050c14'; ctx.shadowBlur = Math.max(4, cell * .38); ctx.shadowOffsetY = cell * .18;
    ctx.drawImage(terrain[active], ox, oy, W * cell, H * cell); ctx.restore();
    const pd = paths(s.known, s.pos), fs = new Set(frontiers(s.known, pd));
    for (let k = 0; k < W * H; k++) {
      const p = xy(k), x = ox + p.x * cell, y = oy + p.y * cell;
      if (!s.known[k]) { ctx.fillStyle = '#0c1b29'; ctx.fillRect(x, y, cell + .3, cell + .3); ctx.strokeStyle = '#1b2d3d'; ctx.lineWidth = .5; ctx.strokeRect(x + .25, y + .25, cell - .5, cell - .5); }
      else if (s.known[k] === 1) { ctx.fillStyle = '#67e0ce14'; ctx.fillRect(x + 1, y + 1, cell - 2, cell - 2); }
      if (isLive() && fs.has(k)) { ctx.strokeStyle = '#c9eb79'; ctx.lineWidth = Math.max(1, cell * .055); ctx.strokeRect(x + 2, y + 2, cell - 4, cell - 4); }
    }
    if (isLive() && hits.length) {
      ctx.lineWidth = 1; ctx.strokeStyle = '#69ded04b';
      for (const p of hits) { ctx.beginPath(); ctx.moveTo(ox + lastScanPos.x * cell, oy + lastScanPos.y * cell); ctx.lineTo(ox + p.x * cell, oy + p.y * cell); ctx.stroke(); }
    }
    if (chosen !== null && isLive() && advice) {
      const route = []; let at = chosen, start = cellOf(s.pos);
      while (at >= 0 && at !== start) { route.push(xy(at)); at = advice.pd.previous[at]; }
      route.push({ x: Math.floor(s.pos.x), y: Math.floor(s.pos.y) }); route.reverse();
      ctx.beginPath(); route.forEach((p, i) => { const x = ox + (p.x + .5) * cell, y = oy + (p.y + .5) * cell; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.strokeStyle = '#8ab4fa'; ctx.lineWidth = 2; ctx.setLineDash([5, 4]); ctx.stroke(); ctx.setLineDash([]);
      const p = xy(chosen); ctx.strokeStyle = '#f3ae74'; ctx.lineWidth = 2.5; ctx.strokeRect(ox + p.x * cell + 2, oy + p.y * cell + 2, cell - 4, cell - 4);
      [[advice.nearest, '#c9eb79'], [advice.info, '#8ab4fa'], [advice.two, '#62ded0']].forEach(([k, color], i) => { const p = xy(k); ctx.beginPath(); ctx.fillStyle = color; ctx.arc(ox + (p.x + .5) * cell + (i - 1) * 4, oy + (p.y + .5) * cell - cell * .3, 2.5, 0, Math.PI * 2); ctx.fill(); });
    }
    if (isLive() && autopilot) {
      ctx.beginPath(); ctx.moveTo(ox + s.pos.x * cell, oy + s.pos.y * cell);
      for (const p of autopilot) ctx.lineTo(ox + p.x * cell, oy + p.y * cell);
      ctx.strokeStyle = '#8ab4fa'; ctx.lineWidth = 2; ctx.setLineDash([5, 5]); ctx.stroke(); ctx.setLineDash([]);
    }
    const cx = ox + s.pos.x * cell, cy = oy + s.pos.y * cell, radius = Math.max(6, cell * .37);
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(s.heading);
    // Four rotors give the aircraft a readable silhouette at both map scales.
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = '#baf8ec';
    ctx.fillStyle = '#15343c';
    for (const x of [-1, 1]) for (const y of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(x * radius, y * radius);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x * radius, y * radius, radius * .53, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();
    }
    ctx.shadowColor = '#62ded0'; ctx.shadowBlur = 6;
    ctx.fillStyle = '#73e9dc'; ctx.beginPath(); ctx.moveTo(radius, 0); ctx.lineTo(-radius * .72, -radius * .64); ctx.lineTo(-radius * .45, 0); ctx.lineTo(-radius * .72, radius * .64); ctx.closePath(); ctx.fill();
    ctx.shadowBlur = 0; ctx.strokeStyle = '#d7fffa'; ctx.lineWidth = 1; ctx.stroke(); ctx.restore();
    ctx.strokeStyle = '#8cf0df88'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(cx, cy, radius * 1.27, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#8aa6b1'; ctx.font = '10px Consolas, monospace'; ctx.fillText(`SEED ${seed}  /  ${W}×${H}`, ox + 2, Math.max(13, oy - 7));
  }
  function exportComparison() {
    const out = document.createElement('canvas'); out.width = 1530; out.height = 760;
    const c = out.getContext('2d'); c.fillStyle = '#0a111b'; c.fillRect(0, 0, out.width, out.height);
    c.fillStyle = '#62ded0'; c.font = '15px Consolas, monospace'; c.fillText('PARALLEL UNIVERSE / FLIGHT LAB', 52, 47);
    c.fillStyle = '#edf5f5'; c.font = 'bold 34px Arial, sans-serif'; c.fillText('平行宇宙探索对比', 52, 91);
    c.fillStyle = '#8ea5af'; c.font = '14px Arial, sans-serif'; c.fillText(`随机种子 ${seed}  ·  地图 ${W} × ${H}  ·  距离 ${sensor.range} 格 / ${sensor.beams} 束 / ${sensor.fov}° / ${sensor.hz} Hz`, 52, 121);
    for (let i = 0; i < 3; i++) {
      const left = 52 + i * 480, top = 157, state = worlds[i].state, cardW = 452;
      c.fillStyle = '#132332'; c.fillRect(left, top, cardW, 530); c.strokeStyle = '#36505e'; c.strokeRect(left + .5, top + .5, cardW - 1, 529);
      c.fillStyle = '#62ded0'; c.font = 'bold 19px Arial, sans-serif'; c.fillText(names[i].title, left + 20, top + 34);
      c.fillStyle = '#8aa2ae'; c.font = '11px Consolas, monospace'; c.fillText(`${String(worlds[i].history.length - 1).padStart(3, '0')} FRAMES`, left + 348, top + 34);
      const cell = Math.min(414 / W, 355 / H), ox = left + (cardW - cell * W) / 2, oy = top + 58;
      c.fillStyle = '#224247'; c.fillRect(ox, oy, cell * W, cell * H);
      c.drawImage(terrain[i], ox, oy, cell * W, cell * H);
      for (let k = 0; k < W * H; k++) if (!state.known[k]) { const p = xy(k); c.fillStyle = '#0d1b29'; c.fillRect(ox + p.x * cell, oy + p.y * cell, cell + .2, cell + .2); }
      c.fillStyle = '#73e9dc'; c.beginPath(); c.arc(ox + state.pos.x * cell, oy + state.pos.y * cell, Math.max(3, cell * .4), 0, Math.PI * 2); c.fill();
      const yy = top + 440;
      c.fillStyle = '#90a7b2'; c.font = '11px Arial, sans-serif';
      ['覆盖率', '航程', '无效探测', '后悔值'].forEach((label, j) => c.fillText(label, left + 20 + j * 106, yy));
      c.fillStyle = '#edf5f5'; c.font = 'bold 21px Consolas, monospace';
      [`${coverage(state).toFixed(1)}%`, state.distance.toFixed(1), String(state.invalid), state.regret.toFixed(1)].forEach((v, j) => c.fillText(v, left + 20 + j * 106, yy + 32));
      c.fillStyle = '#304753'; c.fillRect(left + 20, yy + 52, 412, 7); c.fillStyle = '#62ded0'; c.fillRect(left + 20, yy + 52, 412 * coverage(state) / 100, 7);
    }
    c.fillStyle = '#6f8996'; c.font = '12px Arial, sans-serif'; c.fillText('青绿：已观测通行区  ·  灰色：障碍  ·  深蓝：未观测区域。导出图保留迷雾，不揭示隐藏真值。', 52, 725);
    const a = document.createElement('a'); a.download = `平行宇宙探索对比-${seed}.png`; a.href = out.toDataURL('image/png'); document.body.appendChild(a); a.click(); a.remove();
  }
  function updateReadouts() {
    $('widthValue').textContent = $('widthInput').value; $('heightValue').textContent = $('heightInput').value;
    $('sizeReadout').textContent = `${$('widthInput').value} × ${$('heightInput').value}`;
    $('rangeValue').textContent = `${sensor.range} 格`; $('beamsValue').textContent = `${sensor.beams} 束`;
    $('fovValue').textContent = `${sensor.fov}°`; $('hzValue').textContent = `${sensor.hz} Hz`;
  }
  stick.addEventListener('pointerdown', event => {
    if (!isLive() || replayTimer || steering.pointer !== null || event.button !== 0) return;
    event.preventDefault();
    stick.setPointerCapture(event.pointerId);
    steering.pointer = event.pointerId;
    stick.dataset.held = '';
    keys.clear();
    paused = false;
    chosen = null;
    advice = null;
    autopilot = null;
    steer(event);
    renderUI();
  });
  stick.addEventListener('pointermove', steer);
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    stick.addEventListener(type, event => {
      if (event.pointerId === steering.pointer) { releaseStick(); renderUI(); }
    });
  }
  $('scanBtn').addEventListener('click', () => scan(true));
  $('zoomBtn').addEventListener('click', () => {
    zoomed = !zoomed;
    $('zoomBtn').setAttribute('aria-pressed', String(zoomed));
    $('zoomBtn').textContent = zoomed ? '查看全图' : '放大地图';
    drawMap();
  });
  const navLinks = Array.from(document.querySelectorAll('.jump-nav a'));
  function markSection() {
    const sections = navLinks.map(link => document.querySelector(link.hash));
    const entered = sections.filter(section => section.getBoundingClientRect().top <= 100);
    const section = entered.at(-1) || sections[0];
    for (const link of navLinks) {
      if (link.hash === '#' + section.id) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
  }
  window.addEventListener('scroll', markSection, { passive: true });
  markSection();

  canvas.addEventListener('pointerdown', () => canvas.focus());
  canvas.addEventListener('click', e => {
    if (!geometry) return;
    const r = canvas.getBoundingClientRect(), x = Math.floor((e.clientX - r.left - geometry.ox) / geometry.cell), y = Math.floor((e.clientY - r.top - geometry.oy) / geometry.cell);
    if (x >= 0 && x < W && y >= 0 && y < H) choose(key(x, y));
  });
  $('worldList').addEventListener('click', e => { const button = e.target.closest('[data-world]'); if (button) switchWorld(Number(button.dataset.world)); });
  $('commitBtn').addEventListener('click', commit);
  $('pauseBtn').addEventListener('click', () => { if (!isLive()) return; stopInput(); paused = !paused; if (!paused) { chosen = null; advice = null; } renderUI(); });
  $('exportBtn').addEventListener('click', exportComparison);
  $('resetBtn').addEventListener('click', resetCurrent);
  for (const id of ['widthInput', 'heightInput']) $(id).addEventListener('input', updateReadouts);
  for (const [id, property] of [['rangeInput', 'range'], ['beamsInput', 'beams'], ['fovInput', 'fov'], ['hzInput', 'hz']]) {
    $(id).addEventListener('input', e => {
      sensor[property] = Number(e.target.value); updateReadouts();
      if (worlds.length && isLive()) scan(true, true);
    });
  }
  $('generateBtn').addEventListener('click', () => { W = Number($('widthInput').value); H = Number($('heightInput').value); seed = clamp(Number($('seedInput').value) || 1, 1, 999999); $('seedInput').value = seed; resetSimulation(); });
  $('randomBtn').addEventListener('click', () => { $('seedInput').value = 1 + Math.floor(Math.random() * 999999); $('generateBtn').click(); });
  $('timelineRange').addEventListener('input', e => moveCursor(Number(e.target.value)));
  $('backBtn').addEventListener('click', () => moveCursor(cursor - 1)); $('nextBtn').addEventListener('click', () => moveCursor(cursor + 1)); $('liveBtn').addEventListener('click', () => moveCursor(worlds[active].history.length - 1));
  $('playBtn').addEventListener('click', () => {
    if (replayTimer) { stopReplay(); renderUI(); return; }
    if (worlds[active].history.length < 2) return;
    paused = true; autopilot = null; chosen = null; advice = null;
    stopInput();
    if (isLive()) cursor = 0;
    replayTimer = setInterval(() => { if (cursor >= worlds[active].history.length - 1) { stopReplay(); renderUI(); return; } cursor++; renderUI(); }, 180);
    renderUI();
  });
  window.addEventListener('keydown', e => {
    if (e.target instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    const k = e.key.toLowerCase();
    if (['w', 'a', 's', 'd', ' '].includes(k)) e.preventDefault();
    if (k === ' ' && isLive()) { scan(true); return; }
    if (!['w', 'a', 's', 'd'].includes(k) || !isLive()) return;
    if (e.repeat && keys.has(k)) return;
    keys.add(k); paused = false; autopilot = null; chosen = null; advice = null; renderUI();
  });
  window.addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
  function suspendFlight() {
    stopInput();
    stopReplay();
    paused = true;
    renderUI();
  }
  window.addEventListener('blur', suspendFlight);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) suspendFlight();
  });
  window.addEventListener('resize', fitCanvas);
  updateReadouts(); resetSimulation(); requestAnimationFrame(frame);
})();
