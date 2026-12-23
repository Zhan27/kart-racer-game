"use strict";
/* Sunset Cove Grand Prix — a complete top-down kart racer.
   Six karts, three laps, item boxes, AI rivals, live standings.
   Everything is drawn on one canvas; no assets, no network. */
const cv = document.getElementById("game");
const ctx = cv.getContext("2d");
const W = 1280, H = 800;
const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
function angDiff(a, b) { let d = (a - b) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; }
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

/* ---------- track: a closed coastal circuit ---------- */
const CTRL = [
  [300, 620], [210, 470], [250, 300], [420, 190], [640, 240], [820, 150],
  [1030, 210], [1100, 390], [960, 500], [1010, 650], [800, 700], [560, 640],
];
const ROAD = 92; // half width
const SAMPLES = [];
(function buildTrack() {
  const n = CTRL.length, per = 60;
  for (let i = 0; i < n; i++) {
    const p0 = CTRL[(i - 1 + n) % n], p1 = CTRL[i], p2 = CTRL[(i + 1) % n], p3 = CTRL[(i + 2) % n];
    for (let j = 0; j < per; j++) {
      const t = j / per, t2 = t * t, t3 = t2 * t;
      const cr = (a, b, c, d) => 0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      SAMPLES.push({ x: cr(p0[0], p1[0], p2[0], p3[0]), y: cr(p0[1], p1[1], p2[1], p3[1]) });
    }
  }
  for (let i = 0; i < SAMPLES.length; i++) {
    const a = SAMPLES[i], b = SAMPLES[(i + 1) % SAMPLES.length];
    a.ang = Math.atan2(b.y - a.y, b.x - a.x);
    a.nx = -Math.sin(a.ang); a.ny = Math.cos(a.ang);
  }
})();
const NS = SAMPLES.length;
function nearestIdx(x, y, hint) {
  let best = hint, bd = 1e18;
  for (let k = -70; k <= 70; k++) {
    const i = ((hint + k) % NS + NS) % NS, s = SAMPLES[i];
    const d = (s.x - x) ** 2 + (s.y - y) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return { idx: best, dist: Math.sqrt(bd) };
}

/* scenery, placed once with a fixed seed */
const palms = [], rocks = [], flowers = [];
for (let i = 0; i < 90; i++) {
  const s = SAMPLES[Math.floor(rnd() * NS)];
  const side = rnd() < 0.5 ? -1 : 1, off = ROAD + 26 + rnd() * 90;
  const x = s.x + s.nx * side * off, y = s.y + s.ny * side * off;
  if (x < 24 || x > W - 24 || y < 24 || y > H - 24) continue;
  if (nearestIdx(x, y, SAMPLES.indexOf(s)).dist < ROAD + 14) continue;
  (rnd() < 0.62 ? palms : rocks).push({ x, y, r: 0.75 + rnd() * 0.7, lean: rnd() * TAU });
}
for (let i = 0; i < 260; i++) flowers.push({ x: rnd() * W, y: rnd() * H, c: ["#ff8fab", "#ffd166", "#ffffff", "#c77dff"][i % 4] });

/* ---------- racers ---------- */
const RACERS = [
  { name: "YOU", color: "#e63946", dark: "#9d1c28", skin: "#f2c29b", hat: "#ffd166" },
  { name: "MIRA", color: "#4361ee", dark: "#2b3a9e", skin: "#8d5a3b", hat: "#ffffff" },
  { name: "PIP", color: "#2a9d8f", dark: "#1c6b61", skin: "#f2c29b", hat: "#e63946" },
  { name: "ZED", color: "#8338ec", dark: "#5a24a8", skin: "#c68642", hat: "#06d6a0" },
  { name: "NOVA", color: "#fb8500", dark: "#b45f00", skin: "#ffe0bd", hat: "#4361ee" },
  { name: "BRUNO", color: "#606c38", dark: "#424a26", skin: "#8d5a3b", hat: "#283618" },
];
const LAPS = 3;
let karts = [], boxes = [], peels = [], particles = [], skids = [];
let state = "title"; // title | count | race | finish
let countT = 0, raceT = 0, lastTs = 0, shake = 0, banner = "", bannerT = 0;
let muted = false, audio = null;

function resetRace() {
  karts = RACERS.map((r, i) => {
    const row = Math.floor(i / 2), col = i % 2;
    const idx = ((NS - 14 - row * 9) % NS + NS) % NS;
    const s = SAMPLES[idx], off = col === 0 ? -34 : 34;
    return {
      ...r, ai: i > 0, x: s.x + s.nx * off, y: s.y + s.ny * off, ang: s.ang,
      vx: 0, vy: 0, speed: 0, idx, prog: -14 - row * 9, lap: 1, crossed: false,
      item: null, boost: 0, star: 0, spin: 0, finished: 0, skill: 0.9 + rnd() * 0.16,
      lane: off, laneT: rnd() * 4, drift: 0, wheel: 0,
    };
  });
  boxes = [];
  for (let i = 0; i < 10; i++) {
    const idx = Math.floor((i + 0.5) * NS / 10);
    for (const off of [-38, 0, 38]) {
      const s = SAMPLES[idx];
      boxes.push({ x: s.x + s.nx * off, y: s.y + s.ny * off, idx, taken: 0, bob: rnd() * TAU });
    }
  }
  peels = []; particles = []; skids = []; raceT = 0; banner = ""; bannerT = 0;
}
resetRace();

/* ---------- input ---------- */
const keys = {};
addEventListener("keydown", (e) => {
  keys[e.key.toLowerCase()] = true;
  if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(e.key.toLowerCase())) e.preventDefault();
  if (e.key.toLowerCase() === "m") muted = !muted;
  if (e.key.toLowerCase() === "r" && state !== "title") startCountdown();
  if ((e.key === "Enter" || e.key === " ") && state === "title") startCountdown();
  if (e.key === "Enter" && state === "finish") startCountdown();
  if (e.key === " " && state === "race") useItem(karts[0]);
});
addEventListener("keyup", (e) => { keys[e.key.toLowerCase()] = false; });
cv.addEventListener("pointerdown", () => { if (state === "title" || state === "finish") startCountdown(); });
document.querySelectorAll("#touch button").forEach((b) => {
  const k = b.dataset.key;
  const on = (e) => { e.preventDefault(); if (k === "item") useItem(karts[0]); else keys[k] = true; };
  const off = (e) => { e.preventDefault(); keys[k] = false; };
  b.addEventListener("pointerdown", on); b.addEventListener("pointerup", off); b.addEventListener("pointerleave", off);
});
const input = () => ({
  up: keys.arrowup || keys.w || keys.up, down: keys.arrowdown || keys.s || keys.down,
  left: keys.arrowleft || keys.a || keys.left, right: keys.arrowright || keys.d || keys.right,
  drift: keys.shift,
});

/* ---------- sound (tiny synth, no assets) ---------- */
function beep(freq, dur, type = "square", vol = 0.05) {
  if (muted) return;
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + dur);
    o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + dur);
  } catch (_) { /* silent */ }
}

/* ---------- items ---------- */
const ITEMS = ["turbo", "peel", "star"];
function useItem(k) {
  if (!k.item || k.spin > 0 || state !== "race") return;
  const it = k.item; k.item = null;
  if (it === "turbo") { k.boost = Math.max(k.boost, 1.5); if (!k.ai) beep(880, 0.25, "sawtooth", 0.04); }
  if (it === "star") { k.star = 5; k.boost = Math.max(k.boost, 2.5); if (!k.ai) beep(1320, 0.3, "triangle", 0.06); }
  if (it === "peel") {
    peels.push({ x: k.x - Math.cos(k.ang) * 30, y: k.y - Math.sin(k.ang) * 30, born: raceT });
    if (!k.ai) beep(520, 0.15, "triangle", 0.05);
  }
}

/* ---------- race flow ---------- */
function startCountdown() { resetRace(); state = "count"; countT = 3.6; beep(440, 0.15); }
function standings() {
  return [...karts].sort((a, b) => (b.finished ? 1e9 - b.finished : b.prog) - (a.finished ? 1e9 - a.finished : a.prog));
}
function fmt(t) {
  const m = Math.floor(t / 60), s = t - m * 60;
  return m + ":" + (s < 10 ? "0" : "") + s.toFixed(2);
}

function stepKart(k, dt) {
  const near = nearestIdx(k.x, k.y, k.idx);
  const dIdx = ((near.idx - k.idx) % NS + NS) % NS;
  k.prog += dIdx > NS / 2 ? dIdx - NS : dIdx;
  k.idx = near.idx;
  const offroad = near.dist > ROAD - 6;
  k.lap = clamp(Math.floor(k.prog / NS) + 1, 1, LAPS);
  if (!k.finished && k.prog >= NS * LAPS) {
    k.finished = raceT;
    if (!k.ai) { state = "finish"; beep(1046, 0.4, "triangle", 0.07); setTimeout(() => beep(1568, 0.5, "triangle", 0.07), 180); }
  }
  if (k.boost > 0) k.boost -= dt;
  if (k.star > 0) k.star -= dt;
  if (k.spin > 0) { k.spin -= dt; k.ang += 11 * dt; k.speed = lerp(k.speed, 0, 3 * dt); }

  let throttle = 0, steer = 0, drifting = false;
  if (k.ai) {
    k.laneT -= dt;
    if (k.laneT <= 0) { k.laneT = 2 + rnd() * 3; k.lane = (rnd() - 0.5) * 96; }
    const ahead = SAMPLES[(k.idx + 26 + Math.floor(Math.abs(k.speed) * 0.06)) % NS];
    const tx = ahead.x + ahead.nx * k.lane, ty = ahead.y + ahead.ny * k.lane;
    const want = Math.atan2(ty - k.y, tx - k.x);
    steer = clamp(angDiff(want, k.ang) * 2.4, -1, 1);
    throttle = Math.abs(angDiff(want, k.ang)) > 1.1 ? 0.25 : 1;
    // rubber-banding keeps the pack honest but beatable
    const gap = karts[0].prog - k.prog;
    k.topMul = k.skill * clamp(1 + gap / 2600, 0.9, 1.07);
    if (k.item && rnd() < dt * 0.35) useItem(k);
  } else {
    const inp = input();
    throttle = inp.up ? 1 : inp.down ? -0.55 : 0;
    steer = (inp.left ? -1 : 0) + (inp.right ? 1 : 0);
    drifting = inp.drift && Math.abs(k.speed) > 130 && steer !== 0;
    k.topMul = 1;
  }
  if (k.spin > 0) { throttle = 0; steer = 0; }
  const top = (offroad ? 150 : 335) * (k.topMul || 1) * (k.boost > 0 ? 1.55 : 1);
  if (throttle > 0) k.speed += (k.boost > 0 ? 520 : 300) * throttle * dt;
  else if (throttle < 0) k.speed += 340 * throttle * dt;
  k.speed -= k.speed * (offroad ? 1.15 : 0.32) * dt;
  k.speed = clamp(k.speed, -110, top);
  const grip = drifting ? 1.9 : 1.25;
  k.ang += steer * grip * dt * clamp(k.speed / 150, -1, 1) * (drifting ? 1.35 : 1);
  k.drift = drifting ? steer : 0;
  const slide = drifting ? 0.55 : 0.12;
  const fx = Math.cos(k.ang), fy = Math.sin(k.ang);
  k.vx = lerp(k.vx, fx * k.speed, clamp(dt * (drifting ? 3.2 : 9), 0, 1));
  k.vy = lerp(k.vy, fy * k.speed, clamp(dt * (drifting ? 3.2 : 9), 0, 1));
  void slide;
  k.x = clamp(k.x + k.vx * dt, 26, W - 26);
  k.y = clamp(k.y + k.vy * dt, 26, H - 26);
  k.wheel += k.speed * dt * 0.05;

  if (Math.abs(k.speed) > 90 && (drifting || offroad) && rnd() < 0.7) {
    particles.push({ x: k.x - fx * 16, y: k.y - fy * 16, vx: -k.vx * 0.12 + (rnd() - 0.5) * 40, vy: -k.vy * 0.12 + (rnd() - 0.5) * 40, life: 0.55, c: offroad ? "#d9a05b" : "#ffffff", r: 3 + rnd() * 4 });
  }
  if (k.boost > 0 && rnd() < 0.9) {
    particles.push({ x: k.x - fx * 20, y: k.y - fy * 20, vx: -fx * 130, vy: -fy * 130, life: 0.3, c: k.star > 0 ? "#ffe45e" : "#ff8500", r: 5 + rnd() * 5 });
  }
  if (drifting && Math.abs(k.speed) > 120) skids.push({ x: k.x, y: k.y, a: k.ang, life: 6 });
  if (skids.length > 900) skids.splice(0, skids.length - 900);

  for (const b of boxes) {
    if (b.taken > 0) continue;
    if ((b.x - k.x) ** 2 + (b.y - k.y) ** 2 < 30 ** 2) {
      b.taken = 6;
      if (!k.item) { k.item = ITEMS[Math.floor(rnd() * 3)]; if (!k.ai) beep(990, 0.12, "triangle", 0.05); }
    }
  }
  for (let i = peels.length - 1; i >= 0; i--) {
    const p = peels[i];
    if (raceT - p.born < 0.8) continue;
    if ((p.x - k.x) ** 2 + (p.y - k.y) ** 2 < 24 ** 2) {
      peels.splice(i, 1);
      if (k.star <= 0) { k.spin = 1.15; k.speed *= 0.25; if (!k.ai) { shake = 7; beep(196, 0.3, "sawtooth", 0.06); } }
    }
  }
}

function collide() {
  for (let i = 0; i < karts.length; i++) for (let j = i + 1; j < karts.length; j++) {
    const a = karts[i], b = karts[j];
    const dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
    if (d2 > 34 ** 2 || d2 === 0) continue;
    const d = Math.sqrt(d2), push = (34 - d) / 2, ux = dx / d, uy = dy / d;
    a.x -= ux * push; a.y -= uy * push; b.x += ux * push; b.y += uy * push;
    const starHit = (s, v) => { if (s.star > 0 && v.star <= 0 && v.spin <= 0) { v.spin = 1.2; v.speed *= 0.2; } };
    starHit(a, b); starHit(b, a);
    const rel = (a.vx - b.vx) * ux + (a.vy - b.vy) * uy;
    if (rel > 0) { a.speed -= rel * 0.35; b.speed += rel * 0.35; }
    if ((i === 0 || j === 0) && Math.abs(rel) > 60) { shake = Math.max(shake, 4); beep(147, 0.12, "square", 0.04); }
  }
}

let posed = false; // ?shot= scenes hold still so screenshots pose exactly
function update(dt) {
  if (posed) return;
  if (state === "count") {
    const before = Math.ceil(countT);
    countT -= dt;
    if (Math.ceil(countT) !== before && countT > 0) beep(440, 0.15);
    if (countT <= 0) { state = "race"; banner = "GO!"; bannerT = 1; beep(880, 0.35, "square", 0.06); }
    return;
  }
  if (state !== "race" && state !== "finish") return;
  raceT += dt;
  if (bannerT > 0) bannerT -= dt;
  const prevLap = karts[0].lap;
  for (const k of karts) if (!k.finished || k.ai) stepKart(k, dt);
  collide();
  if (karts[0].lap > prevLap && state === "race") {
    banner = karts[0].lap >= LAPS ? "FINAL LAP!" : "LAP " + karts[0].lap;
    bannerT = 1.6; beep(784, 0.2, "triangle", 0.06);
  }
  for (const b of boxes) if (b.taken > 0) b.taken -= dt;
  particles = particles.filter((p) => (p.life -= dt) > 0);
  for (const p of particles) { p.x += p.vx * dt; p.y += p.vy * dt; }
  skids = skids.filter((s) => (s.life -= dt) > 0);
  shake = Math.max(0, shake - 26 * dt);
}

/* ---------- drawing ---------- */
function pathRoad(width, style) {
  ctx.beginPath();
  SAMPLES.forEach((s, i) => i === 0 ? ctx.moveTo(s.x, s.y) : ctx.lineTo(s.x, s.y));
  ctx.closePath();
  ctx.lineWidth = width; ctx.strokeStyle = style; ctx.lineJoin = "round"; ctx.stroke();
}
function drawScene(now) {
  // sunset sea + sand + grass
  const sea = ctx.createLinearGradient(0, 0, 0, H);
  sea.addColorStop(0, "#1d7874"); sea.addColorStop(1, "#14555e");
  ctx.fillStyle = sea; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "rgba(255,255,255,.16)";
  for (let i = 0; i < 26; i++) {
    const y = ((i * 67 + now * 14) % H);
    ctx.fillRect((i * 173) % W, y, 42, 3);
  }
  ctx.fillStyle = "#f4d58d";
  roundRect(38, 34, W - 76, H - 68, 90); ctx.fill();
  const grass = ctx.createLinearGradient(0, 0, W, H);
  grass.addColorStop(0, "#7fb069"); grass.addColorStop(1, "#588157");
  ctx.fillStyle = grass;
  roundRect(66, 60, W - 132, H - 120, 74); ctx.fill();
  for (const f of flowers) {
    if (nearestIdx(f.x, f.y, 0).dist < ROAD + 8) continue;
    ctx.fillStyle = f.c; ctx.beginPath(); ctx.arc(f.x, f.y, 2.4, 0, TAU); ctx.fill();
  }
  // kerbs, asphalt, centre dashes
  for (let i = 0; i < NS; i += 6) {
    const s = SAMPLES[i];
    ctx.strokeStyle = Math.floor(i / 6) % 2 ? "#e63946" : "#f8f9fa";
    ctx.lineWidth = ROAD * 2 + 16; ctx.lineCap = "butt";
    ctx.beginPath(); ctx.moveTo(s.x, s.y);
    const n = SAMPLES[(i + 6) % NS]; ctx.lineTo(n.x, n.y); ctx.stroke();
  }
  pathRoad(ROAD * 2, "#3d405b");
  pathRoad(ROAD * 2 - 14, "#494d6e");
  ctx.setLineDash([26, 30]); pathRoad(5, "rgba(255,255,255,.75)"); ctx.setLineDash([]);
  // start line
  const s0 = SAMPLES[0];
  ctx.save(); ctx.translate(s0.x, s0.y); ctx.rotate(s0.ang);
  for (let r = 0; r < 8; r++) for (let c = 0; c < 2; c++) {
    ctx.fillStyle = (r + c) % 2 ? "#111" : "#fff";
    ctx.fillRect(-9 + c * 9, -ROAD + r * (ROAD * 2 / 8), 9, ROAD * 2 / 8);
  }
  ctx.restore();
  for (const sk of skids) {
    ctx.save(); ctx.translate(sk.x, sk.y); ctx.rotate(sk.a);
    ctx.fillStyle = `rgba(20,20,30,${0.28 * clamp(sk.life / 6, 0, 1)})`;
    ctx.fillRect(-13, -13, 9, 5); ctx.fillRect(-13, 8, 9, 5); ctx.restore();
  }
  for (const r of rocks) {
    ctx.fillStyle = "#8d99ae"; ctx.beginPath();
    ctx.ellipse(r.x, r.y, 13 * r.r, 9 * r.r, r.lean, 0, TAU); ctx.fill();
    ctx.fillStyle = "#aeb8c6"; ctx.beginPath();
    ctx.ellipse(r.x - 3, r.y - 3, 7 * r.r, 5 * r.r, r.lean, 0, TAU); ctx.fill();
  }
  for (const p of palms) drawPalm(p);
  for (const b of boxes) if (b.taken <= 0) drawBox(b, now);
  for (const p of peels) drawPeel(p);
  for (const p of particles) {
    ctx.globalAlpha = clamp(p.life * 1.8, 0, 1); ctx.fillStyle = p.c;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;
  const order = [...karts].sort((a, b) => a.y - b.y);
  for (const k of order) drawKart(k, now);
  // warm sunset wash + vignette
  const wash = ctx.createLinearGradient(0, 0, W, H);
  wash.addColorStop(0, "rgba(255,150,80,.13)"); wash.addColorStop(1, "rgba(90,40,140,.13)");
  ctx.fillStyle = wash; ctx.fillRect(0, 0, W, H);
}
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function drawPalm(p) {
  ctx.save(); ctx.translate(p.x, p.y); ctx.scale(p.r, p.r);
  ctx.fillStyle = "rgba(0,0,0,.18)"; ctx.beginPath(); ctx.ellipse(7, 8, 17, 7, 0.5, 0, TAU); ctx.fill();
  ctx.strokeStyle = "#8a5a33"; ctx.lineWidth = 5; ctx.lineCap = "round";
  ctx.beginPath(); ctx.moveTo(0, 4); ctx.quadraticCurveTo(3, -8, 7, -16); ctx.stroke();
  ctx.strokeStyle = "#2d6a4f"; ctx.lineWidth = 4;
  for (let i = 0; i < 7; i++) {
    const a = p.lean + i * TAU / 7;
    ctx.beginPath(); ctx.moveTo(7, -16);
    ctx.quadraticCurveTo(7 + Math.cos(a) * 15, -16 + Math.sin(a) * 10 - 5, 7 + Math.cos(a) * 24, -16 + Math.sin(a) * 16 + 4);
    ctx.stroke();
  }
  ctx.fillStyle = "#6f4518"; ctx.beginPath(); ctx.arc(5, -13, 3.4, 0, TAU); ctx.arc(10, -12, 3, 0, TAU); ctx.fill();
  ctx.restore();
}
function drawBox(b, now) {
  const bob = Math.sin(now * 3 + b.bob) * 3;
  ctx.save(); ctx.translate(b.x, b.y + bob); ctx.rotate(Math.sin(now * 2 + b.bob) * 0.14);
  ctx.fillStyle = "rgba(0,0,0,.22)"; ctx.beginPath(); ctx.ellipse(0, 15 - bob, 15, 5, 0, 0, TAU); ctx.fill();
  const g = ctx.createLinearGradient(-14, -14, 14, 14);
  g.addColorStop(0, "#ffe45e"); g.addColorStop(1, "#fb8500");
  ctx.fillStyle = g; roundRect(-14, -14, 28, 28, 7); ctx.fill();
  ctx.strokeStyle = "#fff3d6"; ctx.lineWidth = 2.5; ctx.stroke();
  ctx.fillStyle = "#7c2d12"; ctx.font = "bold 20px Trebuchet MS, sans-serif";
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("?", 0, 1);
  ctx.restore();
}
function drawPeel(p) {
  ctx.save(); ctx.translate(p.x, p.y);
  ctx.strokeStyle = "#ffd60a"; ctx.lineWidth = 4.5; ctx.lineCap = "round";
  for (const a of [-0.9, -0.3, 0.35, 0.95]) {
    ctx.beginPath(); ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(Math.cos(a - 1.57) * 9, Math.sin(a - 1.57) * 9 - 4, Math.cos(a - 1.57) * 15, Math.sin(a - 1.57) * 15 + 3);
    ctx.stroke();
  }
  ctx.restore();
}
function drawKart(k, now) {
  ctx.save(); ctx.translate(k.x, k.y);
  ctx.fillStyle = "rgba(0,0,0,.28)"; ctx.beginPath(); ctx.ellipse(3, 7, 21, 12, 0, 0, TAU); ctx.fill();
  ctx.rotate(k.ang);
  if (k.star > 0) {
    ctx.strokeStyle = `hsl(${(now * 420) % 360} 95% 65%)`; ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.arc(0, 0, 25 + Math.sin(now * 10) * 2, 0, TAU); ctx.stroke();
  }
  // wheels
  ctx.fillStyle = "#17171f";
  for (const [wx, wy] of [[11, -14], [11, 9], [-14, -15], [-14, 10]]) { roundRect(wx, wy, 11, 6, 2.5); ctx.fill(); }
  // body
  const g = ctx.createLinearGradient(-18, 0, 20, 0);
  g.addColorStop(0, k.dark); g.addColorStop(0.55, k.color); g.addColorStop(1, k.dark);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(20, 0); ctx.quadraticCurveTo(19, -11, 6, -12); ctx.lineTo(-13, -11);
  ctx.quadraticCurveTo(-19, -6, -19, 0); ctx.quadraticCurveTo(-19, 6, -13, 11);
  ctx.lineTo(6, 12); ctx.quadraticCurveTo(19, 11, 20, 0); ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,.85)"; ctx.fillRect(9, -3.4, 10, 6.8); // nose stripe
  ctx.fillStyle = k.dark; roundRect(-19, -13, 6, 26, 2); ctx.fill(); // spoiler
  // driver
  ctx.fillStyle = k.color; ctx.beginPath(); ctx.arc(-4, 0, 8.5, 0, TAU); ctx.fill();
  ctx.fillStyle = k.skin; ctx.beginPath(); ctx.arc(-2, 0, 6.4, 0, TAU); ctx.fill();
  ctx.fillStyle = k.hat; ctx.beginPath(); ctx.arc(-3.4, 0, 6.2, Math.PI * 0.55, Math.PI * 1.45); ctx.fill();
  ctx.fillRect(-9.6, -6.2, 3.4, 12.4);
  ctx.fillStyle = "#22223b"; ctx.beginPath(); ctx.arc(2.2, -2.4, 1.25, 0, TAU); ctx.arc(2.2, 2.4, 1.25, 0, TAU); ctx.fill();
  // steering wheel + arms
  ctx.strokeStyle = "#22223b"; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.arc(6.5, 0, 4.6, 0, TAU); ctx.stroke();
  ctx.restore();
  // name tag
  ctx.font = "bold 11px Trebuchet MS, sans-serif"; ctx.textAlign = "center";
  const w = ctx.measureText(k.name).width + 12;
  ctx.fillStyle = k.ai ? "rgba(20,16,40,.55)" : "rgba(230,57,70,.88)";
  roundRect(k.x - w / 2, k.y - 40, w, 16, 8); ctx.fill();
  ctx.fillStyle = "#fff"; ctx.textBaseline = "middle"; ctx.fillText(k.name, k.x, k.y - 31.5);
}

function panel(x, y, w, h) {
  ctx.fillStyle = "rgba(18,12,38,.72)"; roundRect(x, y, w, h, 14); ctx.fill();
  ctx.strokeStyle = "rgba(255,183,94,.55)"; ctx.lineWidth = 1.6; ctx.stroke();
}
function drawHUD(now) {
  const me = karts[0], board = standings(), pos = board.indexOf(me) + 1;
  panel(18, 16, 218, 96);
  ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#ffb75e"; ctx.font = "bold 15px Trebuchet MS, sans-serif";
  ctx.fillText("POSITION", 36, 42);
  ctx.fillStyle = "#fff"; ctx.font = "bold 44px Trebuchet MS, sans-serif";
  ctx.fillText(pos + ["st", "nd", "rd", "th", "th", "th"][pos - 1], 34, 88);
  ctx.font = "bold 19px Trebuchet MS, sans-serif"; ctx.fillStyle = "#ffe8c9";
  ctx.fillText("LAP " + me.lap + "/" + LAPS, 132, 66);
  ctx.font = "16px Trebuchet MS, sans-serif"; ctx.fillStyle = "#cfc7ff";
  ctx.fillText(fmt(raceT), 132, 92);
  // item slot
  panel(18, 124, 86, 72);
  ctx.fillStyle = "#ffb75e"; ctx.font = "bold 12px Trebuchet MS, sans-serif";
  ctx.fillText("ITEM · SPACE", 28, 142);
  ctx.font = "34px Trebuchet MS, sans-serif"; ctx.textAlign = "center";
  ctx.fillText(me.item === "turbo" ? "🍄" : me.item === "peel" ? "🍌" : me.item === "star" ? "⭐" : "·", 61, 184);
  ctx.textAlign = "left";
  // standings
  panel(W - 196, 16, 178, 168);
  ctx.fillStyle = "#ffb75e"; ctx.font = "bold 14px Trebuchet MS, sans-serif";
  ctx.fillText("STANDINGS", W - 178, 40);
  board.forEach((k, i) => {
    const y = 64 + i * 20;
    ctx.fillStyle = k.color; ctx.beginPath(); ctx.arc(W - 168, y - 4, 6, 0, TAU); ctx.fill();
    ctx.fillStyle = k.ai ? "#e8e4ff" : "#ffd166";
    ctx.font = (k.ai ? "" : "bold ") + "15px Trebuchet MS, sans-serif";
    ctx.fillText((i + 1) + ". " + k.name, W - 156, y);
    ctx.textAlign = "right";
    ctx.fillText(k.finished ? fmt(k.finished) : "L" + k.lap, W - 30, y);
    ctx.textAlign = "left";
  });
  // speedometer
  const kmh = Math.round(Math.abs(me.speed) * 0.42);
  panel(W - 196, H - 104, 178, 86);
  ctx.fillStyle = "#fff"; ctx.font = "bold 40px Trebuchet MS, sans-serif"; ctx.textAlign = "right";
  ctx.fillText(String(kmh), W - 76, H - 48);
  ctx.font = "bold 15px Trebuchet MS, sans-serif"; ctx.fillStyle = "#ffb75e";
  ctx.fillText("km/h", W - 34, H - 48);
  ctx.fillStyle = "rgba(255,255,255,.18)"; roundRect(W - 178, H - 38, 142, 9, 5); ctx.fill();
  ctx.fillStyle = me.boost > 0 ? "#ffe45e" : "#06d6a0";
  roundRect(W - 178, H - 38, 142 * clamp(kmh / 220, 0, 1), 9, 5); ctx.fill();
  ctx.textAlign = "left";
  // minimap
  panel(18, H - 168, 176, 150);
  ctx.save(); ctx.translate(26, H - 160); ctx.scale(160 / W, 134 / H);
  ctx.beginPath();
  SAMPLES.forEach((s, i) => i === 0 ? ctx.moveTo(s.x, s.y) : ctx.lineTo(s.x, s.y));
  ctx.closePath(); ctx.lineWidth = 46; ctx.strokeStyle = "rgba(255,255,255,.85)"; ctx.stroke();
  ctx.lineWidth = 30; ctx.strokeStyle = "#3d405b"; ctx.stroke();
  for (const k of karts) {
    ctx.fillStyle = k.color; ctx.beginPath(); ctx.arc(k.x, k.y, k.ai ? 34 : 46, 0, TAU); ctx.fill();
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 12; ctx.stroke();
  }
  ctx.restore();
  if (bannerT > 0) {
    ctx.globalAlpha = clamp(bannerT, 0, 1);
    ctx.font = "bold 74px Trebuchet MS, sans-serif"; ctx.textAlign = "center";
    ctx.lineWidth = 10; ctx.strokeStyle = "rgba(60,20,80,.85)";
    ctx.strokeText(banner, W / 2, 190);
    ctx.fillStyle = "#ffe45e"; ctx.fillText(banner, W / 2, 190);
    ctx.globalAlpha = 1; ctx.textAlign = "left";
  }
  void now;
}

function drawTitle() {
  ctx.fillStyle = "rgba(16,8,36,.42)"; ctx.fillRect(0, 0, W, H);
  panel(W / 2 - 400, 128, 800, 430);
  ctx.textAlign = "center";
  ctx.fillStyle = "#ffb75e"; ctx.font = "bold 25px Trebuchet MS, sans-serif";
  ctx.fillText("🏁  S U N S E T   C O V E  🏁", W / 2, 196);
  ctx.fillStyle = "#fff"; ctx.font = "bold 84px Trebuchet MS, sans-serif";
  ctx.fillText("GRAND PRIX", W / 2, 282);
  ctx.fillStyle = "#ffe8c9"; ctx.font = "21px Trebuchet MS, sans-serif";
  ctx.fillText("Six karts · three laps · item boxes on the racing line · one sunset.", W / 2, 330);
  ctx.fillText("Grab a 🍄 turbo, drop a 🍌 peel, or light the ⭐ and barge through.", W / 2, 362);
  ctx.fillStyle = "#cfc7ff"; ctx.font = "19px Trebuchet MS, sans-serif";
  ctx.fillText("↑ accelerate   ↓ brake   ← → steer   SPACE item   SHIFT drift", W / 2, 418);
  const pulse = 1 + Math.sin(performance.now() / 280) * 0.03;
  ctx.save(); ctx.translate(W / 2, 492); ctx.scale(pulse, pulse);
  ctx.fillStyle = "#e63946"; roundRect(-190, -34, 380, 68, 34); ctx.fill();
  ctx.fillStyle = "#fff"; ctx.font = "bold 30px Trebuchet MS, sans-serif";
  ctx.textBaseline = "middle"; ctx.fillText("▶  START RACE", 0, 2);
  ctx.restore(); ctx.textBaseline = "alphabetic"; ctx.textAlign = "left";
}
function drawCount() {
  const n = Math.ceil(countT - 0.6);
  ctx.textAlign = "center";
  ctx.font = "bold 150px Trebuchet MS, sans-serif";
  ctx.lineWidth = 16; ctx.strokeStyle = "rgba(60,20,80,.9)";
  const label = n >= 1 ? String(Math.min(3, n)) : "GO!";
  ctx.strokeText(label, W / 2, H / 2 + 40);
  ctx.fillStyle = label === "GO!" ? "#06d6a0" : "#ffe45e";
  ctx.fillText(label, W / 2, H / 2 + 40);
  ctx.font = "bold 24px Trebuchet MS, sans-serif"; ctx.fillStyle = "#fff";
  ctx.fillText("Hold ↑ to launch — three laps, first across the line wins", W / 2, H / 2 + 96);
  ctx.textAlign = "left";
}
function drawFinish() {
  const board = standings(), pos = board.indexOf(karts[0]) + 1;
  ctx.fillStyle = "rgba(16,8,36,.45)"; ctx.fillRect(0, 0, W, H);
  panel(W / 2 - 330, 110, 660, 520);
  ctx.textAlign = "center";
  ctx.font = "64px Trebuchet MS, sans-serif";
  ctx.fillText(pos === 1 ? "🏆" : pos <= 3 ? "🏁" : "🌅", W / 2, 196);
  ctx.fillStyle = "#fff"; ctx.font = "bold 56px Trebuchet MS, sans-serif";
  ctx.fillText(pos === 1 ? "YOU WIN!" : "FINISHED " + pos + ["st", "nd", "rd", "th", "th", "th"][pos - 1], W / 2, 262);
  ctx.fillStyle = "#ffe8c9"; ctx.font = "21px Trebuchet MS, sans-serif";
  ctx.fillText("Your time  " + fmt(karts[0].finished || raceT), W / 2, 300);
  board.forEach((k, i) => {
    const y = 352 + i * 38;
    ctx.fillStyle = i === 0 ? "#ffd166" : "rgba(255,255,255,.1)";
    roundRect(W / 2 - 240, y - 26, 480, 34, 10); ctx.fill();
    ctx.fillStyle = k.color; ctx.beginPath(); ctx.arc(W / 2 - 206, y - 9, 9, 0, TAU); ctx.fill();
    ctx.fillStyle = i === 0 ? "#3a2403" : "#fff";
    ctx.font = "bold 20px Trebuchet MS, sans-serif"; ctx.textAlign = "left";
    ctx.fillText((i + 1) + ".  " + k.name, W / 2 - 186, y);
    ctx.textAlign = "right";
    ctx.fillText(k.finished ? fmt(k.finished) : "lap " + k.lap, W / 2 + 216, y);
    ctx.textAlign = "center";
  });
  ctx.fillStyle = "#e63946"; roundRect(W / 2 - 170, 566, 340, 56, 28); ctx.fill();
  ctx.fillStyle = "#fff"; ctx.font = "bold 25px Trebuchet MS, sans-serif";
  ctx.fillText("↻  RACE AGAIN (Enter)", W / 2, 603);
  ctx.textAlign = "left";
}

function frame(ts) {
  const dt = clamp((ts - lastTs) / 1000 || 0.016, 0, 0.05);
  lastTs = ts;
  update(dt);
  ctx.save();
  if (shake > 0) ctx.translate((rnd() - 0.5) * shake, (rnd() - 0.5) * shake);
  drawScene(ts / 1000);
  ctx.restore();
  if (state === "race" || state === "count" || state === "finish") drawHUD(ts / 1000);
  if (state === "title") drawTitle();
  if (state === "count") drawCount();
  if (state === "finish") drawFinish();
  requestAnimationFrame(frame);
}

/* screenshot poses: ?shot=start|play|end renders a real posed scene */
(function pose() {
  const q = new URLSearchParams(location.search).get("shot");
  if (!q) return;
  posed = true;
  if (q === "start") { state = "title"; }
  if (q === "play" || q === "end") {
    state = "race"; raceT = q === "play" ? 47.32 : 148.6;
    const spots = q === "play"
      ? [[150, -30, 268, "turbo"], [176, 26, 252, null], [128, 34, 240, "peel"], [196, -40, 258, null], [104, -18, 232, "star"], [84, 30, 220, null]]
      : [[NS * 3 - 30, -20, 290, null], [NS * 3 - 90, 24, 262, "turbo"], [NS * 3 - 150, -34, 248, null], [NS * 3 - 210, 18, 236, "peel"], [NS * 3 - 280, -14, 228, null], [NS * 3 - 350, 30, 214, null]];
    karts.forEach((k, i) => {
      const [prog, off, spd, item] = spots[i];
      k.prog = prog; k.idx = ((prog % NS) + NS) % NS;
      const s = SAMPLES[k.idx];
      k.x = s.x + s.nx * off; k.y = s.y + s.ny * off; k.ang = s.ang;
      k.speed = spd; k.item = item; k.lap = q === "play" ? 1 : 3;
      if (i === 0 && q === "play") k.boost = 1;
    });
    if (q === "end") {
      karts[0].finished = 148.6; karts[1].finished = 151.24;
      state = "finish";
    }
    for (let i = 0; i < 26; i++) {
      const k = karts[i % 3];
      particles.push({ x: k.x - Math.cos(k.ang) * (18 + i), y: k.y - Math.sin(k.ang) * (18 + i) + (rnd() - 0.5) * 14, vx: 0, vy: 0, life: 0.5, c: i % 2 ? "#ff8500" : "#ffe45e", r: 4 + rnd() * 5 });
    }
    banner = q === "play" ? "" : ""; bannerT = 0;
  }
})();
requestAnimationFrame(frame);
