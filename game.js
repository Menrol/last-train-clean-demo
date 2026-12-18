"use strict";
/* 《最后一班地铁》Last Train — seat-cleaning validation demo.
   Spatial grid cleaning: each seat is a grid of cells with dust / stain /
   foam / scrub / clean layers. Progress = actual layer coverage. */

const Logic = {
  COMPLETE_THRESHOLD: 0.93,
  clamp01(v) { return Math.max(0, Math.min(1, v)); },
  coverage(values) {
    if (!values.length) return 0;
    let sum = 0;
    for (const v of values) sum += Logic.clamp01(v);
    return Logic.clamp01(sum / values.length);
  },
  overallProgress(completedStages, currentCoverage, totalStages) {
    return Logic.clamp01((completedStages + Logic.clamp01(currentCoverage)) / totalStages);
  },
  seatCoverage(cells, stage) {
    let sum = 0;
    for (const c of cells) {
      sum += c.clean === 1 ? 1 : stage === 0 ? 1-c.dust : stage === 1 ? c.foam : stage === 2 ? c.scrub : c.clean;
    }
    return cells.length ? sum / cells.length : 0;
  },
  seatProgress(cells, stage) {
    if (cells.every(c => c.clean === 1)) return 1;
    return Logic.overallProgress(stage, Logic.seatCoverage(cells, stage), 4);
  },
  isStageComplete(cov) { return cov >= Logic.COMPLETE_THRESHOLD; },
  falloff(distance, radius) {
    if (distance >= radius) return 0;
    const t = 1 - distance / radius;
    return t * t * (3 - 2 * t);
  },
};
if (typeof module !== "undefined" && module.exports) module.exports = Logic;
if (typeof document === "undefined") { /* Node smoke test: stop here */ }
else {

const W = 540, H = 960, SCALE = 2;
const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
canvas.width = W * SCALE; canvas.height = H * SCALE;
ctx.scale(SCALE, SCALE);

const params = new URLSearchParams(location.search);
let lang = params.get("lang") === "en" ? "en" : "zh";
const demoMode = params.get("demo") === "1";
const demoSpeed = demoMode ? Math.min(10, Math.max(1, Number(params.get("speed")) || 1)) : 1;

const I18N = {
  zh: {
    title: "最后一班地铁", subtitle: "洗净两处靠背和两块坐垫",
    clean: "清洁度", seats: "已清洁区域",
    tools: [
      { name: "吸尘", hint: "拖动吸尘器，吸掉座椅上的灰尘" },
      { name: "喷清洁剂", hint: "喷上泡沫，松动顽固污渍" },
      { name: "刷洗", hint: "来回刷洗，把污渍刷出来" },
      { name: "抽洗", hint: "抽走脏水，露出干净面料" },
    ],
    complete: "车厢恢复了 ✨", before: "清洁前", after: "清洁后",
    replay: "再玩一次", next: "下一节车厢 →",
    elapsed: (s) => `用时 ${s} 秒 · 4/4 区域已清洁`,
    langBtn: "EN", mute: "静音", unmute: "取消静音",
  },
  en: {
    title: "Last Train", subtitle: "Clean both backrests and cushions",
    clean: "Cleanliness", seats: "Zones clean",
    tools: [
      { name: "Vacuum", hint: "Drag the vacuum to lift the dust" },
      { name: "Pre-spray", hint: "Spray foam to loosen the stains" },
      { name: "Brush", hint: "Scrub the stains out" },
      { name: "Extractor", hint: "Extract the dirty water, reveal clean fabric" },
    ],
    complete: "Carriage restored ✨", before: "Before", after: "After",
    replay: "Play again", next: "Next carriage →",
    elapsed: (s) => `${s}s · 4/4 zones clean`,
    langBtn: "中文", mute: "Mute", unmute: "Unmute",
  },
};
const t = () => I18N[lang];

/* ---------- seat / grid model ---------- */
// Two places on one bench. The crease between the back and pan divides each
// place into two independently tracked cleaning zones.
const BACK = new Path2D("M30 250 Q16 249 17 227 L31 31 Q33 5 60 4 Q150 -1 248 4 Q269 5 269 25 L269 233 Q269 249 255 250 Z");
const PAN = new Path2D("M18 9 Q20 0 36 0 H253 Q269 0 269 12 V224 Q268 246 248 248 Q111 252 -60 244 L-60 175 Z");
const SEATS = [0,1,2,3].map(i => ({
  x:i<2 ? 0 : 270, y:i%2 ? 550 : 300, w:270, h:250,
  pan:!!(i%2), right:i>=2, shape:i%2 ? PAN : BACK,
}));

const COLS = 32, ROWS = 34;
const dirtCanvas = document.createElement("canvas");
dirtCanvas.width = COLS; dirtCanvas.height = ROWS;
const dirtCtx = dirtCanvas.getContext("2d");
const layerPixels = dirtCtx.createImageData(COLS, ROWS);
let difficulty = 1;
let seats = [];
let stage = 0;               // 0 vacuum 1 spray 2 brush 3 extractor
let transitioning = false;
let finished = false;
let startTime = null;
let autoplay = demoMode;
let loopStart = 0;
let interacted = false;

function mulberry(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let z = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    z = (z + Math.imul(z ^ (z >>> 7), 61 | z)) ^ z;
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
  };
}

function buildSeats(seedBase) {
  seats = SEATS.map((geo, si) => {
    const rnd = mulberry(seedBase + si * 7919);
    const blobs = [];
    const blobCount = 5 + difficulty * 2;
    for (let b = 0; b < blobCount; b++) {
      blobs.push({ cx: rnd(), cy: rnd(), r: 0.16 + rnd() * 0.30, s: 0.55 + rnd() * 0.45 });
    }
    const cells = [];
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const nx = (c + 0.5) / COLS, ny = (r + 0.5) / ROWS;
        let stain = 0.12;
        for (const b of blobs) {
          const d = Math.hypot(nx - b.cx, (ny - b.cy) * 1.6);
          stain = Math.max(stain, b.s * Math.max(0, 1 - d / b.r));
        }
        stain = Logic.clamp01(stain * (0.75 + difficulty * 0.18) + rnd() * 0.12);
        cells.push({
          dust: 1, // coverage starts at exactly 0%; visual intensity varies by seed
          stain, stainBase: stain,
          foam: 0, scrub: 0, clean: 0,
          seed: rnd(),
        });
      }
    }
    // Food falls onto the pan, collects along the join and scatters away
    // from a few impact points. Only a few fragments lodge in the vertical pile.
    const debris = [];
    const clusters = geo.pan
      ? [[85,18,40,7],[213,15,30,8],[115,113,32,20],[193,149,16,10]]
      : [[76,219,16,10]];
    for (const [cx,cy,sx,sy] of clusters) {
      for(let j=0;j<(geo.pan?43:7);j++) {
        const x=cx+(rnd()+rnd()+rnd()-1.5)*sx*2;
        const y=cy+(rnd()+rnd()+rnd()-1.5)*sy*2;
        debris.push({x:geo.right?270-x:x,y,r:.45+4.8*rnd()**3,ang:rnd()*6.28,seed:rnd()});
      }
    }
    for(let j=0;j<(geo.pan?11:6);j++) debris.push({x:rnd()*270,y:rnd()*201,r:2+rnd()*11,ang:rnd()*6.28,hair:true});
    const fabric = materials[si];
    // Exclude the metal frame, gaps and rounded cutouts from coverage.
    const hit = fabric.base.getContext("2d");
    const active = cells.filter((cell,i)=>{
      const x=((i%COLS)+.5)*270/COLS, y=(Math.floor(i/COLS)+.5)*250/ROWS;
      cell.outside = !hit.isPointInPath(geo.shape,(geo.right?270-x:x)*SCALE,y*SCALE);
      return !cell.outside;
    });
    return {
      ...geo, cells, active, debris, fabric, soil:texture(seedBase+si*1234,false,geo),
      surface:layer(270,250), stale:true,
    };
  });
}

/* ---------- cleaning mechanics (shared by pointer + demo) ---------- */
const TOOL_RADIUS = 61;
function applyToolAt(x, y, radius = TOOL_RADIUS) {
  if (finished || transitioning) return;
  if (startTime === null) startTime = performance.now();
  interacted = true;
  let touched = false;
  for (const seat of seats) {
    if (x < seat.x - radius || x > seat.x + seat.w + radius ||
        y < seat.y - radius || y > seat.y + seat.h + radius) continue;
    const cw = seat.w / COLS, ch = seat.h / ROWS;
    const c0 = Math.max(0, Math.floor((x - radius - seat.x) / cw));
    const c1 = Math.min(COLS - 1, Math.floor((x + radius - seat.x) / cw));
    const r0 = Math.max(0, Math.floor((y - radius - seat.y) / ch));
    const r1 = Math.min(ROWS - 1, Math.floor((y + radius - seat.y) / ch));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const cx = seat.x + (c + 0.5) * cw, cy = seat.y + (r + 0.5) * ch;
        const f = Logic.falloff(Math.hypot(cx - x, cy - y), radius);
        if (f <= 0) continue;
        const cell = seat.cells[r * COLS + c];
        if (cell.outside || cell.clean >= 1) continue;
        touched = seat.stale = true;
        if (stage === 0) cell.dust = Logic.clamp01(cell.dust - 0.85 * f);
        else if (stage === 1) {
          cell.foam = Logic.clamp01(cell.foam + 0.9 * f);
          cell.stain = Logic.clamp01(cell.stain * (1 - 0.10 * f));
        } else if (stage === 2) {
          cell.scrub = Logic.clamp01(cell.scrub + 0.85 * f);
          cell.foam = Math.max(0.12,cell.foam - 0.73 * f);
          cell.stain = Logic.clamp01(cell.stain - 0.55 * f * cell.stainBase);
        } else {
          cell.clean = Logic.clamp01(cell.clean + 0.9 * f);
          cell.foam = Logic.clamp01(cell.foam - 0.9 * f);
          cell.stain = Logic.clamp01(cell.stain - 0.9 * f);
          cell.dust = Logic.clamp01(cell.dust - 0.9 * f);
        }
      }
    }
  }
  if (touched) spawnParticles(x, y);
}

function restoreSeat(seat) {
  seat.stale = true;
  for (const cell of seat.cells) {
    cell.dust = cell.stain = cell.foam = 0;
    cell.scrub = cell.clean = 1;
  }
}

function checkStroke() {
  if (transitioning || finished) return;
  if (stage === 3) {
    for (const seat of seats) {
      if (seat.stale && Logic.isStageComplete(Logic.seatCoverage(seat.active, 3))) restoreSeat(seat);
    }
  }
  if (seats.every(s => Logic.isStageComplete(Logic.seatCoverage(s.active, stage)))) completeStage();
  else updateHUD();
}

function completeStage() {
  transitioning = true;
  for (const seat of seats) for (const cell of seat.cells) {
    if (cell.clean === 1) continue;
    if (stage === 0) cell.dust = 0;
    else if (stage === 1) cell.foam = 1;
    else if (stage === 2) { cell.scrub = 1; cell.foam = Math.min(cell.foam, 0.12); cell.stain *= 0.35; }
    else { cell.clean = 1; cell.foam = 0; cell.stain = 0; cell.dust = 0; }
  }
  for (const seat of seats) seat.stale = true;
  if (stage === 3) {
    pointer.visible = false;
    setAudioLevel(false);
    buildToolbar();
  }
  burstSparkles();
  updateHUD();
  setTimeout(() => {
    if (stage < 3) {
      stage += 1;
      transitioning = false;
      buildToolbar(); updateHUD();
      if (autoplay) runDemoStage();
      else if (pointer.down) setAudioLevel(true);
    } else {
      finishGame();
    }
  }, 320 / demoSpeed);
}

/* ---------- particles & tool cursor ---------- */
const particles = [];
const pointer = { x: W / 2, y: 520, tx: W / 2, ty: 520, down: false, visible: false, tilt: 0 };
function spawnParticles(x, y) {
  const kinds = ["dust", "foam", "foam", "water"];
  for (let i = 0; i < (stage === 3 ? 1 : 2); i++) {
    particles.push({
      x: x + (Math.random() - 0.5) * 64, y: y + (Math.random() - 0.5) * 42,
      vx: (Math.random() - 0.5) * 0.9,
      vy: stage === 0 ? -1.1 - Math.random() * 1.2 : 0.5 + Math.random() * 1.0,
      r: stage === 1 || stage === 2 ? 0.6 + Math.random() * 1.8 : 1.5 + Math.random() * 2.5, life: 0.9, kind: kinds[stage],
    });
  }
  if (stage === 3 && Math.random() < 0.13) {
    particles.push({
      x: x + (Math.random() - 0.5) * 70, y: y + (Math.random() - 0.5) * 46,
      vx: (Math.random() - 0.5) * 0.5, vy: -0.7 - Math.random(),
      r: 2.4 + Math.random() * 3.2, life: 1.3, kind: "sparkle",
    });
  }
  if (particles.length > 220) particles.splice(0, particles.length - 220);
}
function burstSparkles() {
  for (const seat of seats) {
    for (let i = 0; i < (stage === 3 ? 12 : 3); i++) {
      particles.push({
        x: seat.x + Math.random() * seat.w, y: seat.y + Math.random() * seat.h,
        vx: (Math.random() - 0.5) * 0.5, vy: -0.6 - Math.random() * 1.0,
        r: 2.6 + Math.random() * 3.8, life: 1.8, kind: "sparkle",
      });
    }
  }
}

/* ---------- audio (WebAudio, after interaction only) ---------- */
let audio = null, muted = false;
function ensureAudio() {
  if (audio || muted) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ac = new AC();
    const len = ac.sampleRate * 1.2;
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = ac.createBufferSource(); src.buffer = buf; src.loop = true;
    const filter = ac.createBiquadFilter(); filter.type = "bandpass"; filter.Q.value = 0.8;
    const gain = ac.createGain(); gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(ac.destination);
    src.start();
    audio = { ac, filter, gain };
  } catch (e) { audio = null; }
}
function setAudioLevel(on) {
  if (!audio) return;
  const freq = [320, 5200, 1400, 520][stage];
  audio.filter.frequency.setTargetAtTime(freq, audio.ac.currentTime, 0.05);
  audio.gain.gain.setTargetAtTime(on && !muted ? 0.055 : 0, audio.ac.currentTime, 0.06);
}

/* ---------- drawing ---------- */
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function ramp(x0, y0, x1, y1, ...colors) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color));
  return g;
}

function layer(w, h, paint) {
  const surface = document.createElement("canvas");
  surface.width = w * SCALE; surface.height = h * SCALE;
  const c = surface.getContext("2d");
  c.scale(SCALE, SCALE);
  if (paint) paint(c);
  return surface;
}

// Brushed nickel catches both the warm ceiling lights and blue window.
const steel = ["#172d40","#567889","#c8e3e5","#fff9e2","#9eb6bc","#375367","#122c43","#6a93a8"];
function box(c,x,y,w,h,r,paint) {
  c.fillStyle=paint; c.beginPath(); c.roundRect(x,y,w,h,r); c.fill();
}
function stroke(c,path,width,paint) {
  c.strokeStyle=paint; c.lineWidth=width;
  c.stroke(typeof path==="string"?new Path2D(path):path);
}
function halo(c,x,y,r,color) {
  const g=c.createRadialGradient(x,y,0,x,y,r);
  g.addColorStop(0,color); g.addColorStop(1,"transparent");
  c.fillStyle=g; c.fillRect(x-r,y-r,r*2,r*2);
}
function disc(c,x,y,r,color) {
  c.fillStyle=color; c.beginPath(); c.arc(x,y,r,0,7); c.fill();
}
const night = layer(W,115,c=>{
  const rand=mulberry(140);
  box(c,0,0,W,115,0,ramp(0,0,0,115,"#101d44","#354983","#a17494","#fcb482"));
  for(let k=0;k<82;k++) disc(c,rand()*540,rand()*74,rand()*.85,"#ffefcdac");
  halo(c,364,38,63,"#ffca8966"); disc(c,364,38,12,"#fff0c5");
  for(let i=0;i<3;i++) {
    for(let x=0;x<W;) {
      const w=11+rand()*36, y=24+21*i+rand()*41+(Math.abs(x-345)<34?22:0);
      c.fillStyle=["#3f416a","#192e53","#0b1d37"][i];
      c.fillRect(x,y,w,115-y);
      if(rand()>.5) {
        c.fillRect(x+w*.25,y-5,w*.55,6); c.fillRect(x+w*.4,y-14,1.4,15);
        disc(c,x+w*.4,y-14,1,"#ff7b5e");
      }
      for(let a=x+3;a<x+w-4;a+=4.5) for(let b=y+4;b<113;b+=6) {
        if(rand()<.6) continue;
        c.fillStyle=rand()<.67?"#ffd199":"#84c8ff"; c.fillRect(a,b,2+rand(),2.8);
      }
      x+=w+rand()*4;
    }
  }
  for(let i=0;i<32;i++) {
    const x=rand()*W,y=92+rand()*23;
    halo(c,x,y,14,"#ffd48981");disc(c,x,y,1+rand()*2,"#ffdc9f");
  }
});
const carriage = layer(W,H,c=>{
  box(c,0,0,W,H,0,ramp(0,160,0,690,"#28455c","#d7e5df","#8aa8b4","#273e55","#0e2230"));
  box(c,14,125,512,160,32,ramp(0,257,0,286,"#162f44","#4e6e81","#e9fafb"));
  box(c,17,125,506,156,30,"#071826");
  c.save();c.beginPath();c.roundRect(22,125,496,151,26); c.clip();
  c.filter="blur(2.7px)"; c.drawImage(night,0,164,W,115); c.filter="none";
  box(c,0,164,W,115,0,ramp(0,164,0,279,"#041637c4","#0e2b5133","#061d3f1f","#07122377"));
  c.fillStyle="#deffff14";
  for(const x of [33,184,418]) c.fill(new Path2D(`M${x} 281 l74 -124 h34 l-74 124Z m43 0 l74 -124 h7 l-74 124Z`));
  c.restore();
  box(c,0,155,W,13,0,ramp(0,155,0,168,...steel));
  box(c,0,288,W,4,0,ramp(0,288,0,292,"#8fa4a9","#fcffff"));
  // Continuous molded surround and floating base with recessed heater grille.
  box(c,13,295,514,470,40,ramp(0,294,0,319,"#7097a7","#ecffff","#69818a","#092134"));
  box(c,0,759,W,105,0,ramp(0,796,0,853,"#020c16","#385065","#152637","#071624","#192f41"));
  box(c,-5,763,550,49,6,ramp(0,794,0,814,"#0a1e2e","#3b5362","#c0d9d8","#678899","#162b3f","#030c13"));
  box(c,0,813,W,28,0,ramp(0,813,0,841,"#06121c","#456272","#213948"));
  for(let x=42;x<509;x+=11) {
    box(c,x,818,6,19,3,"#708ea0");box(c,x,817,6,19,3,"#091a29");
  }
  box(c,0,840,W,10,0,ramp(0,840,0,850,"#040c17","#102838"));
  box(c,0,850,W,110,0,ramp(0,850,0,H,"#1b3545","#101e2c","#091420"));
});
function drawCarriage(now) {
  ctx.drawImage(carriage,0,0,W,H);
  for(const x of [85,270,455]) {
    ctx.save(); ctx.translate(x,159); ctx.rotate(.044*Math.sin(now/1050+x*.002));
    ctx.lineJoin="round";
    box(ctx,-8,-4,16,43,3,ramp(-8,0,8,0,"#1b3043","#8aa3b2","#425a73","#0c2036"));
    box(ctx,-10,-4,20,15,3,ramp(0,-4,0,11,...steel));
    const strap="M-8 36 Q0 25 8 36 L23 59 Q28 70 16 70 H-16 Q-28 70 -23 59Z";
    stroke(ctx,strap,11,"#382017");
    stroke(ctx,strap,9,ramp(0,31,0,75,"#ffda83","#ffb338","#df6818","#ffb831","#b94a0d"));
    stroke(ctx,"M-24 58 L-9 35 M9 35 L22 55 M-18 67 H18",1.6,"#fff4afbd");
    box(ctx,-9,20,18,18,4,ramp(-9,0,9,0,...steel)); disc(ctx,0,27,3,"#233f52");disc(ctx,0,26,1.7,"#d1dfda");
    ctx.restore();
  }
}
const rails=layer(W,H,c=>{
  for(let i=0;i<2;i++) {
    c.save(); if(i){c.translate(W,0);c.scale(-1,1)}
    c.lineCap="round";
    const bar="M13 149 V423 Q13 451 4 481 L-32 604";
    c.shadowColor="#03132eb5";c.shadowOffsetX=9;c.shadowBlur=22;
    stroke(c,bar,19,"#0e2636"); c.shadowColor="transparent";
    stroke(c,bar,17,ramp(4,0,22,0,...steel));
    box(c,2,309,22,102,7,ramp(2,0,24,0,"#924516","#ffad26","#ffe595","#ffb928","#ba570e"));
    for(const y of [306,404]) box(c,1,y,24,10,3,ramp(1,0,25,0,...steel));
    c.restore();
  }
});

function noiseField(random) {
  const tile = Float32Array.from({length: 65536}, random);
  return (x, y) => {
    const a = Math.floor(x), b = Math.floor(y);
    const i = a & 255, j = (a+1) & 255, k = (b & 255)*256, l = ((b+1)&255)*256;
    const u = x-a, v = y-b;
    return (tile[k+i]*(1-u)+tile[k+j]*u)*(1-v)+(tile[l+i]*(1-u)+tile[l+j]*u)*v;
  };
}
// Map the woven pattern onto the curved back, receding pan and rolled nose.
// The two image layers sandwich the dirt so the relief survives cleaning.
const sq = a=>a*a;
const bell = a => Math.exp(-a*a);
const mod = (x,m)=>x-Math.floor(x/m)*m;
function moquette(u,v) {
  // Staggered angular ribbons in a broken twill, with small contrasting picks.
  const row=Math.floor(v/34);
  const x=mod(u+row*23,64), y=mod(v,34);
  let dye=0;
  const zig=Math.abs(x-32)*.57;
  if(y>zig && y<zig+7) dye=x<32?1:2;
  if(y>zig+9 && y<zig+11) dye=3;
  if(y>zig+14 && y<zig+23 && x>17 && x<47) dye=x<32?2:1;
  if(y>zig+15 && y<zig+20 && x>26 && x<38) dye=4;
  if(y>5 && y<10 && x>3 && x<13) dye=5;
  return dye;
}
const yarns=[[1,141,157],[1,76,119],[10,178,178],[69,227,205],[255,185,71],[121,237,208],[10,95,124]];
function upholstery(geo,i) {
  const base=layer(270,250), finish=layer(270,250);
  const rand=mulberry(214+i), n=noiseField(rand);
  const b=base.getContext("2d"), c=finish.getContext("2d");
  const w=base.width,h=base.height;
  const image=b.createImageData(w,h), shade=c.createImageData(w,h);
  const pan=geo.pan;
  for(let j=0;j<h;j++) for(let k=0;k<w;k++) {
    const px=k/SCALE, y=j/SCALE, x=geo.right?270-px:px;
    const available=pan ? 250+Math.min(y,166)*.68 : 238+.064*y;
    const u=(270-x)/available, arc=4*u*(1-u);
    const edge=Math.min(u,1-u)*available;
    const roll=y-arc*(pan?11:5);
    let v,light,gloss;
    if(pan) {
      v=roll*2.64-.0044*roll*roll+sq(Math.max(0,roll-178))*.009;
      light=1.06-.74*bell(y/29)-.4*bell(y/9)+.14*bell((roll-116)/76)-.66/(1+Math.exp((169-roll)/9))-.31*bell((y-249)/13);
      gloss=.42*bell((roll-144)/21)+.07*bell((roll-88)/34);
    } else {
      v=y+arc*6+9*Math.tanh((y-17)/12)+6*Math.sin(y/31);
      light=.92+.1*bell((y-38)/65)-.14*bell((y-115)/57)-.64*bell((250-y)/22)-.34*bell((250-y)/10);
      gloss=.35*bell((y-10+3*arc)/13)+.16*bell((y-201)/27);
    }
    light*=1-.33*bell(edge/16)-.39*bell(edge/4)+.07*bell((edge-27)/19);
    const gx=px+geo.x;
    gloss+=.13*bell((edge-10)/6)+.12*bell((gx+y*.47-198)/63);
    light*=.9+.13*bell((gx-214)/186)+.055*Math.sin(gx/51+i*.27);
    // Yarn offsets, broken tips and pile direction are local to each cut.
    const a=u*268+Math.sin(v/35)*1.3+17*i+rand()*.74;
    const d=v+i*29+rand()*1.3;
    const selvedge = pan ? 21+Math.min(y,170)*.085 : 21+4*Math.sin(y/78);
    const side = u*available<selvedge || (1-u)*available<(pan?35+.18*y:27);
    const yarn=side ? 6 : moquette(Math.floor(a),Math.floor(d));
    const fleck=rand();
    const rgb=yarns[fleck<.014?5:fleck>.96?1:yarn];
    if(side) gloss+=.15*bell((edge-12)/8);
    const tuft=.91+.2*rand()+.13*Math.sin(d*2.71)*Math.sin(a*2.5)+.09*(n(x/4,y/7)-.5);
    const index=4*(j*w+k);
    image.data[index]=rgb[0]*tuft;
    image.data[index+1]=(rgb[1]+i*2)*tuft;
    image.data[index+2]=(rgb[2]+(i%2)*5)*tuft;
    image.data[index+3]=255;
    const value=light + (tuft-1)*.43 + gloss;
    const bright=value>1;
    shade.data[index]=bright?165:1;
    shade.data[index+1]=bright?254:13;
    shade.data[index+2]=bright?249:30;
    shade.data[index+3]=255*Math.min(.97,Math.abs(value-1)*(bright ? .67 : 1));
  }
  b.putImageData(image,0,0); c.putImageData(shade,0,0);
  c.save(); if(geo.right){c.translate(270,0);c.scale(-1,1)}
  function seam(path,weight) {
    stroke(c,path,weight*4,"#01101d47");
    stroke(c,path,weight*1.65,"#031723de");
    c.save(); c.translate(0,-weight*.5);
    stroke(c,path,weight,"#296174");
    stroke(c,path,weight*.32,"#b6fcedcb");
    c.restore();
  }
  function stitch(path) {
    c.setLineDash([2.5,2]);stroke(c,path,1,"#fcf3b2cd");c.setLineDash([]);
  }
  if(pan) {
    seam("M55 0 Q17 89 -30 171",2);
    seam("M249 0 Q240 118 234 169 L235 251",2);
    stitch("M243 0 Q234 118 228 169 L229 251");
    seam("M-35 166 Q104 188 270 167",3);
    stitch("M-35 172 Q104 194 270 173");
    stroke(c,"M0 1 H270",7,"#05101e");
    box(c,0,0,270,60,0,ramp(0,0,0,59,"#010714ba","#02132c54","#05113200"));
  } else {
    seam("M65 0 Q55 11 55 59 L44 244",2);
    stitch("M71 0 Q61 11 61 59 L50 244");
    seam("M241 0 Q252 12 247 44 Q241 146 249 248",2);
    stitch("M235 0 Q246 12 241 44 Q235 146 243 248");
    seam("M28 22 Q129 11 270 21",2);
    stitch("M28 27 Q129 16 270 26");
    seam("M19 229 Q147 239 270 229",2);
  }
  stroke(c,geo.shape,7,"#00111e88");
  stroke(c,geo.shape,2,"#89c1c226");
  c.restore();
  return {base,finish};
}
const materials=SEATS.map(upholstery);

function texture(seed, foam, geo) {
  const random=mulberry(seed), n=noiseField(random);
  const w=270,h=250,surface=document.createElement("canvas");
  surface.width=w; surface.height=h;
  const c=surface.getContext("2d"), data=c.createImageData(w,h), p=data.data;
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
    const i=(y*w+x)*4;
    const v=y+22*n(x/41,y/53)+10*n(x/10,y/13);
    const large=n(x/58,v/45), med=n(x/19,v/14), small=n(x/5,v/4);
    const grain=random(), f=.49*large+.28*med+.16*small+.07*grain;
    if(foam) {
      const ridge=bell((f-.42)*24);
      p[i]=126+f*194+ridge*46; p[i+1]=187+f*116+ridge*24; p[i+2]=202+f*100+ridge*20;
      p[i+3]=Math.min(249,40+Math.max(0,f-.25)*778+ridge*49);
    } else {
      const mud=Logic.clamp01((f-.46)*8);
      const t=163-108*f-44*mud+grain*24;
      p[i]=t*1.34+14;p[i+1]=t*.94;p[i+2]=t*.63;
      p[i+3]=Math.min(248,124+f*168+mud*38);
    }
  }
  c.putImageData(data,0,0);
  if(foam) {
    for(let k=0;k<1450;k++) {
      const x=random()*w,y=random()*h,r=.33+random()**7*5;
      disc(c,x,y,r,"#ffffff70");
      if(r<1.2) continue;
      c.strokeStyle="#87bbc5a6";c.lineWidth=.6;c.stroke();
      c.strokeStyle="#fff";c.lineWidth=1.1;
      c.beginPath();c.arc(x,y,r*.78,3.55,5.16);c.stroke();
    }
  } else {
    for(let k=0;k<6+difficulty;k++) {
      const x=random()*w,y=random()*h,radius=10+random()*32;
      const sy=geo.pan ? .58 : 1;
      c.fillStyle=k%3?"#3517066a":"#72370d50";c.strokeStyle="#42241270"; c.lineWidth=1.1;
      c.beginPath();
      for(let a=0;a<6.28;a+=.05) {
        const r=radius*(.47+.85*n(8+Math.cos(a)*3,12+k+Math.sin(a)*3)+.14*random());
        c.lineTo(x+r*Math.cos(a),y+sy*r*Math.sin(a));
      }
      c.closePath();c.fill();c.stroke();
      for(let b=0;b<55;b++){
        const a=random()*6.28,r=radius*(.7+random());
        disc(c,x+Math.cos(a)*r,y+Math.sin(a)*r*sy,random()**4*3+.3,"#2d1407a8");
      }
    }
    if(geo.pan) {
      c.save(); c.translate(geo.right?194:76,geo.right?95:79);c.scale(1,.59);
      for(let i=0;i<85;i++){
        c.beginPath(); c.arc(0,0,39+random()*4,i*.074,i*.074+.13);
        c.lineWidth=2+random()*4;c.strokeStyle="#461d0594";c.stroke();
      }
      c.restore();
    } else {
      // A splash on the back runs down through the pile.
      for(let j=0;j<37;j++) {
        const x=(geo.right?38:103)+random()*110, y=(geo.right?36:121)+random()*20+Math.sin(x*.05)*9;
        const r=random()**2*3+.65, h=r*r*(2+random()*6);
        const g=ramp(x,y,x,y+h,"#45180500","#4e1d0974","#38160485");
        box(c,x,y,r,h,r/2,g);
        disc(c,x+r*.5,y+h,r*.76,"#451806b8");
      }
    }
  }
  return surface;
}
// Dirty water smeared into bands by the bristles. Keep this layer separate
// from the original spill so its outline doesn't return after scrubbing.
const slurry=layer(270,250,c=>{
  c.lineCap="round";
  const rand=mulberry(5692), n=noiseField(rand);
  box(c,0,0,270,250,0,"#46362bd4");
  for(let j=0;j<700;j++) {
    const x=rand()*310-40, y=rand()*260-10;
    const w=rand()*120+6, lift=n(x/90,y/27)*34-16;
    const path=new Path2D();
    path.moveTo(x,y);
    path.quadraticCurveTo(x+w*.43,y+lift,x+w,y-1);
    stroke(c,path,.55+rand()**3*5,rand()<.66?"#dca97121":"#25190738");
  }
  for(let j=0;j<120;j++) {
    const x=rand()*270, y=rand()*250, r=rand()**2*2.7+.6;
    disc(c,x,y,r,"#ccddd651");disc(c,x,y+.35,r*.78,"#3f261397");
    disc(c,x-.2*r,y-.48*r,r*.29,"#fffdeab8");
  }
});
const suds=texture(87,true);
const mask=document.createElement("canvas");
mask.width=270;mask.height=250;
const mix=mask.getContext("2d");
function maskedTexture(seat,source,opacity) {
  const pixels=layerPixels.data;
  for(let i=0;i<seat.cells.length;i++) pixels[i*4+3]=255*opacity(seat.cells[i]);
  dirtCtx.putImageData(layerPixels,0,0);
  mix.save();
  if(source===suds || source===slurry) {
    if(seat.pan){mix.translate(270,0);mix.scale(-1,1)}
    if(seat.right){mix.translate(0,250);mix.scale(1,-1)}
  }
  mix.globalCompositeOperation="copy";mix.drawImage(source,0,0);mix.restore();
  mix.globalCompositeOperation="destination-in";mix.drawImage(dirtCanvas,0,0,270,250);
  return mask;
}
function drawSeat(seat) {
  if(seat.stale) refreshFabric(seat);
  ctx.drawImage(seat.surface,seat.x,seat.y,seat.w,seat.h);
}
function refreshFabric(seat) {
  const c=seat.surface.getContext("2d");
  c.clearRect(0,0,seat.w,seat.h);
  c.save();
  if(seat.right){c.translate(270,0);c.scale(-1,1)}
  c.clip(seat.shape);
  c.setTransform(SCALE,0,0,SCALE,0,0);
  c.drawImage(seat.fabric.base,0,0,270,250);
  const dirty=seat.active.some(cell=>cell.clean<1);
  if(dirty) {
    c.drawImage(maskedTexture(seat,seat.soil,cell=>
      (1-cell.clean)*(.08+.87*cell.dust+.81*cell.stain)),0,0);
    if(stage>=2) {
      c.drawImage(maskedTexture(seat,slurry,cell=>cell.scrub*(1-cell.clean)),0,0);
    }
    if(seat.cells.some(cell=>cell.foam>.01)) {
      c.drawImage(maskedTexture(seat,suds,cell=>cell.foam*(1-cell.clean)*(.91+.18*cell.seed)),0,0);
    }
  }
  c.drawImage(seat.fabric.finish,0,0,270,250);
  // Suds sit proud of the piping and catch light even on the rolled lip.
  if (dirty && (stage === 1 || stage === 2)) {
    c.drawImage(maskedTexture(seat,suds,cell=>Math.max(0,cell.foam-.12)*.4),0,0);
  }
  if(dirty && !stage) drawDebris(c,seat);
  c.restore();seat.stale=false;
}
function drawDebris(c,seat) {
  for(const d of seat.debris) {
    const cell=seat.cells[Math.floor(d.y/250*ROWS)*COLS+Math.floor(d.x/270*COLS)];
    if(d.x<0 || d.x>=270 || !cell || cell.dust<.03) continue;
    c.save();c.translate(d.x,d.y);c.rotate(d.ang);c.scale(d.r,d.r);c.globalAlpha=cell.dust*Math.min(1,d.y/27);
    if(d.hair) {
      stroke(c,"M-1 0 Q0 -.62 .33 0 T1 .13",.075,"#170f0bcd");
    } else {
      c.fillStyle="#110803ae";c.fill(new Path2D("M-1 0 L-.5 -.65 L.75 -.41 L1 .42 L0 1.2 L-1 .74 Z"));
      c.fillStyle=d.seed>.4?"#c57b39":"#885533";c.fill(new Path2D("M-1 0 L-.7 -.65 L.4 -.81 L1 .2 L.33 .78 L-.74 .55Z"));
      c.fillStyle=d.seed>.4?"#ffdc8c":"#dfaa6a";c.fill(new Path2D("M-1 0 L-.7 -.65 L.4 -.81 L.62 -.25 L-.21 .26Z"));
    }
    c.restore();
  }
}

function drawTool(now) {
  if (!pointer.visible) return;
  const { x, y } = pointer;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(pointer.tilt);
  const radius = TOOL_RADIUS;
  ctx.strokeStyle = pointer.down ? "#fff2c571" : "#ffe3a400";
  ctx.lineWidth = 1.6; ctx.setLineDash([5, 7]);
  ctx.beginPath(); ctx.arc(0, 0, radius, 0, Math.PI * 2); ctx.stroke();
  ctx.setLineDash([]);
  ctx.scale(1.87, 1.87);
  function part(x, y, w, h, r, paint) {
    ctx.fillStyle = paint; roundRect(x, y, w, h, r); ctx.fill();
  }
  const chrome = ramp(0, -16, 0, 16, "#ffffff", "#e3eff2", "#9fbac8", "#587384");
  const gold = ramp(0, stage===1?-35:-20, 0, stage===1?-22:5, "#ffe5a0", "#ffc456", "#d78625");
  const mint = ramp(-18,0,18,0,"#135562","#34bdb2","#a9ffea","#60d9ba","#29aa9f","#07576a");
  ctx.shadowColor = "#000b17a6"; ctx.shadowBlur = 15; ctx.shadowOffsetY = 8;
  if (stage === 0 || stage === 3) {
    const extract = stage === 3;
    ctx.lineCap = "round";
    const tube=new Path2D("M5 -10 C13 -79 150 -13 390 -90");
    for (const [width, color] of [[16,"#0b1724"],[14,"#314758"],[10,"#546d80"],[5,"#8caaba"]]) {
      ctx.strokeStyle = color; ctx.lineWidth = width;
      ctx.stroke(tube);
    }
    ctx.save(); ctx.shadowColor="transparent"; ctx.lineCap="butt";
    ctx.setLineDash([1.1,2.4]); stroke(ctx,tube,14,"#091c2ca6");
    ctx.lineDashOffset=1;stroke(ctx,tube,9,"#daedff47");ctx.restore();
    ctx.save();ctx.translate(7,-18);ctx.rotate(.38);
    part(-10,-12,20,22,3,ramp(-10,0,10,0,...steel));
    part(-11,-6,22,9,2,ramp(-11,0,11,0,"#122a3e","#517087","#13283b"));ctx.restore();
    part(-37, -15, 74, 33, 10, "#102b3b");
    ctx.shadowColor = "transparent";
    part(-36,-17,72,29,10,chrome);
    part(-30,-15,60,2,1,"#ffffff");
    for(const x of [-32,32]){
      disc(ctx,x,-1,1.8,"#788e9b");disc(ctx,x,-1.3,1.3,"#294050");
      part(x-1,-1.6,2,.6,.3,"#b7d4dc");
    }
    part(-29, -9, 58, 13, 5, extract ? "#4a3527" : "#163445");
    part(-27,-8,54,10,4,ramp(0,-8,0,2,"#07131e",extract?"#73523a":"#204257","#0e2533"));
    if(!extract) for(let j=-23;j<=23;j+=3) part(j,-6,1.4,6,.7,"#071925");
    part(-25,-7,50,1.2,.6,"#cefbff7a");
    part(-24,1,48,1,.5,"#78fff8");
    ctx.shadowColor="#53ffeb";ctx.shadowBlur=7;
    for(let j=0;j<3;j++) disc(ctx,-23+3*j,6,.83,"#125550");
    ctx.shadowColor="transparent";
    if (extract) {
      for (let i = 0; i < 8; i++) {
        const u = ((now / 15 + i * 7) % 50) - 25;
        part(u, -3 + Math.sin(i * 2) * 2, 3.2, 1.4, 0.7, "#f0dcadba");
      }
    }
    part(-35, 9, 70, 7, 3, extract ? mint : ramp(0,9,0,16,"#fff4af","#ffbe24","#e16e12"));
    part(-33,15,66,2,1,"#0d2332");
    for(let j=-29;j<=29;j+=3) part(j,15,1.6,2.8,.65,"#324659");
  } else if (stage === 1) {
    part(-18, -7, 36, 51, 11, mint);
    ctx.shadowColor = "transparent";
    part(-14, -3, 5, 40, 2.5, "#eaffff70");
    part(-17,11,34,19,5,ramp(-17,0,17,0,"#86a8a5","#fff8dc","#fffbf1","#c5c8b4"));
    part(-12,37,24,2,1,"#10767f70");
    part(-10,38,20,.7,.35,"#e2ffff8a");
    ctx.fillStyle="#139eab"; ctx.fill(new Path2D("M0 13Q-10 27 0 27T0 13"));
    part(-7,-26,15,21,4,ramp(-7,0,8,0,"#102737","#63859b","#1b3449","#13242e"));
    part(-9,-12,19,7,2,ramp(-9,0,10,0,...steel));
    for(let j=-7;j<9;j+=2) part(j,-11,1,5,.5,"#0a1e317d");
    part(-24, -34, 38, 11, 4, gold);
    part(-27,-33,6,9,2,ramp(0,-33,0,-24,"#182a3d","#7c93a2","#192e3b"));
    part(-19,-33,29,1.4,.7,"#fff1b8");
    ctx.fillStyle=gold;ctx.fill(new Path2D("M-17 -23 H-11 Q-11 -14 -19 -10 L-21 -11 Q-16 -16 -17 -23"));
    if (pointer.down) {
      ctx.fillStyle = "#e9ffffcf";
      for (let i = 0; i < 17; i++) {
        const u = (now / 280 + i * 0.173) % 1;
        const dy = Math.sin(i * 19) * 16 * u;
        ctx.beginPath(); ctx.ellipse(-27 - 32 * u, -29 + dy, 1.6, 0.65, -dy / 40, 0, Math.PI * 2); ctx.fill();
      }
    }
  } else {
    if (pointer.down) ctx.translate(Math.sin(now / 28) * 2.2, 0);
    part(-36, -14, 72, 22, 9, "#6b401c");
    ctx.shadowColor = "transparent";
    const bristles=ramp(0,3,0,19,"#5a4024","#c6a776","#fff5d1","#e7ded0");
    for(let i=0;i<34;i++){
      const x=-33+i*2, y=18+Math.sin(i*5)*1.5;
      const tip=x+Math.sin(now/28)*1.7;
      stroke(ctx,`M${x} 2 L${tip} ${y}`,1.9,bristles);
      stroke(ctx,`M${x} 4 L${tip} ${y}`,.47,"#fffee3a6");
    }
    part(-37,-18,74,22,10,gold);
    part(-35,-10,70,2.5,1.25,"#fffacc9e");
    part(-32,0,64,1,.5,"#9843119c");
    for (const x of [-29,29]) disc(ctx,x,-5,1.8,chrome);
    part(-24, -29, 48, 18, 9, "#203e4c");
    part(-20,-27,40,11,5,ramp(0,-27,0,-16,"#718c96","#39576a","#142e3b"));
    for (let i = 0; i < 6; i++) part(-15 + i * 6, -26, 2, 7, 1, "#9fb9c5");
  }
  ctx.restore();
}

const shine = new Path2D("M0 -1.36 Q.08 -.1 1 0 Q.08 .1 0 1.36 Q-.08 .1 -1 0 Q-.08 -.1 0 -1.36");
function glint(x,y,size,alpha) {
  ctx.save(); ctx.translate(x,y); ctx.scale(size,size);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = "#fffde4"; ctx.shadowColor="#fff398"; ctx.shadowBlur=10;
  ctx.fill(shine); ctx.restore();
}
let lastRender = 0;
function drawParticles(now) {
  const dt=Math.min(6,(now-lastRender)*.06);
  lastRender=now;
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx*dt; p.y += p.vy*dt; p.life -= 0.027*dt;
    if (p.life <= 0) { particles.splice(i, 1); continue; }
    const a = Math.max(0, Math.min(1, p.life));
    if (p.kind === "dust") ctx.fillStyle = `rgba(196,178,150,${0.55 * a})`;
    else if (p.kind === "foam") ctx.fillStyle = `rgba(250,253,255,${0.9 * a})`;
    else if (p.kind === "water") ctx.fillStyle = `rgba(96,72,44,${0.75 * a})`;
    else { glint(p.x,p.y,p.r*2.2,a); continue; }
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
  }
}

function drawHint(now) {
  if (interacted || autoplay || coverMode || pointer.visible) return;
  const hx = 65 + (Math.sin(now / 650) * 0.5 + 0.5) * 155;
  const hy = 402 + Math.sin(now / 650 + 1.2) * 78;
  ctx.strokeStyle = "rgba(255,217,138,0.9)"; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(hx, hy, 24 + Math.sin(now / 220) * 4, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = "#ffd98a";
  ctx.beginPath(); ctx.arc(hx, hy, 6, 0, Math.PI * 2); ctx.fill();
}

function drawScene(now) {
  drawCarriage(now);
  seats.forEach((seat,i) => {
    drawSeat(seat);
    if (seat.active.every(c=>c.clean===1)) {
      for (const [u,v,r] of (seat.pan ? [[.67,.47,11],[.21,.72,5]] : [[.27,.19,10],[.8,.66,6]])) {
        glint(seat.x+u*seat.w,seat.y+v*seat.h,r,.7+.29*Math.sin(now/290+i+u*9));
      }
    }
  });
  ctx.drawImage(rails,0,0,W,H);
}

function render(now) {
  requestAnimationFrame(render);
  if (!$("complete").classList.contains("hidden")) return;
  drawScene(now);

  drawHint(now);
  drawParticles(now);
  // smooth tool follow with lag + tilt
  const dx = pointer.tx - pointer.x, dy = pointer.ty - pointer.y;
  const follow = autoplay ? 0.85 : 0.55;
  pointer.x += dx * follow; pointer.y += dy * follow;
  if(pointer.down || interacted) pointer.tilt += ((Math.max(-0.35, Math.min(0.35, dx * 0.006 + dy * .004))) - pointer.tilt) * 0.2;
  drawTool(now);
}

/* ---------- HUD / toolbar ---------- */
const $ = (id) => document.getElementById(id);
const icons = [
  '<path d="M26 21Q26 8 44 5" stroke="#162d42" stroke-width="10" fill="none"/><path d="M26 21Q26 8 44 5" stroke="#acccdc" stroke-width="5" fill="none"/><rect x="4" y="17" width="44" height="22" rx="6" fill="#18364b"/><rect x="5" y="17" width="42" height="16" rx="5" fill="#d4ebf3"/><rect x="11" y="22" width="30" height="6" rx="3" fill="#365066"/><path d="M8 35h36" stroke="#ffb530" stroke-width="4"/>',
  '<path d="M14 6h20v6h-4v10h-8V12h-4l-4 6" stroke="#204156" stroke-width="4"/><rect x="8" y="3" width="27" height="7" rx="2" fill="#ffbd4b"/><rect x="14" y="17" width="25" height="25" rx="6" fill="#51d7c1"/><path d="M26 21q-12 15 0 15t0-15" fill="#fff9df"/>',
  '<rect x="11" y="4" width="30" height="16" rx="7" fill="#1c364b"/><rect x="16" y="7" width="20" height="5" rx="2" fill="#819daf"/><path d="M7 24v14h38V24" fill="#fff5db"/><path d="M14 27v11m8-11v11m8-11v11m8-11v11" stroke="#a1bbc4" stroke-width="2.5"/><rect x="3" y="14" width="46" height="13" rx="6" fill="#ffac33"/><path d="M9 17h34" stroke="#ffe6a4" stroke-width="3"/>',
  '<path d="M21 3h10v14l17 12v9H4v-9l17-12Z" fill="#b9e7ed" stroke="#2b5269" stroke-width="2.5"/><path d="M21 6h10v9H21Z" fill="#385870"/><path d="M25 17Q13 31 25 31T25 17" fill="#148ea9"/><path d="M5 36h42" stroke="#47eacd" stroke-width="6"/>',
  '<path d="m12 22 10 10L42 10" fill="none" stroke="currentColor" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>'
];
function buildToolbar() {
  const bar = $("toolbar");
  bar.replaceChildren();
  t().tools.forEach((tool,i) => {
    const item = document.createElement("div");
    const done = i < stage || finished || (stage === 3 && transitioning);
    item.className = "tool" + (done ? " done" : i === stage ? " active" : "");
    if (!done && i === stage) item.setAttribute("aria-current","step");
    item.innerHTML = `<span class="icon"><svg viewBox="0 0 52 44" aria-hidden="true">${icons[done ? 4 : i]}</svg></span><span>${tool.name}</span>`;
    bar.appendChild(item);
  });
}

function updateHUD() {
  let total = 0, restored = 0;
  for (const seat of seats) {
    total += Logic.seatProgress(seat.active, stage);
    if (Logic.isStageComplete(Logic.seatCoverage(seat.active, 3))) restored++;
  }
  const pct = total * 100 / seats.length;
  const value = pct === 100 ? 100 : Math.min(99, Math.round(pct));
  $("cleanPct").textContent = value + "%";
  $("progressBar").style.width = pct + "%";
  $("seatsCount").textContent = restored + "/4";
  $("instruction").textContent = finished ? t().complete : t().tools[stage].hint;
}
function applyLang() {
  document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
  $("title").textContent = t().title;
  $("subtitle").textContent = t().subtitle;
  $("cleanLabel").textContent = t().clean;
  $("seatsLabel").textContent = t().seats;
  $("langBtn").textContent = t().langBtn;
  $("muteBtn").classList.toggle("muted", muted);
  $("stage").setAttribute("aria-label", t().title);
  $("game").setAttribute("aria-label", t().subtitle);
  $("toolbar").setAttribute("aria-label", lang==="en" ? "Cleaning tools" : "清洁工具");
  $("compareSlider").setAttribute("aria-label", lang==="en" ? "Compare before and after" : "拖动查看清洁前后对比");
  $("beforeImg").setAttribute("aria-label", t().before);
  $("afterImg").setAttribute("aria-label", t().after);
  $("muteBtn").setAttribute("aria-label", muted ? t().unmute : t().mute);
  $("completeTitle").textContent = t().complete;
  $("beforeTag").textContent = t().before;
  $("afterTag").textContent = t().after;
  $("replayBtn").textContent = t().replay;
  $("nextBtn").textContent = t().next;
  buildToolbar(); updateHUD();
}

/* ---------- completion ---------- */
function snapshot(id) {
  const dest = $(id);
  dest.width = canvas.width; dest.height = canvas.height;
  dest.getContext("2d").drawImage(canvas,0,0);
}

function finishGame() {
  finished = true;
  transitioning = false;
  pointer.visible = false; pointer.down = false;
  for (let i = particles.length - 1; i >= 0; i--) {
    if (particles[i].kind !== "sparkle") particles.splice(i, 1);
  }
  updateHUD();
  const elapsed = startTime ? Math.max(1, Math.round((performance.now() - startTime) / 1000)) : 0;
  setTimeout(() => {
    drawScene(0);
    snapshot("afterImg");
    $("completeMeta").textContent = t().elapsed(elapsed);
    $("complete").classList.remove("hidden");
    setCompare(50);
    if (autoplay) heroSweep();
  }, 550 / demoSpeed);
}
function heroSweep() {
  const t0 = performance.now(), dur = 1900 / demoSpeed;
  function frame(now) {
    if (!autoplay || !finished) return;
    const k = Logic.clamp01((now - t0) / dur);
    setCompare(50 + 37 * Math.sin(k * Math.PI * 2) * Math.sin(k * Math.PI));
    if (k < 1) requestAnimationFrame(frame);
    else {
      // Keep the split on screen through the cut, even on fast displays.
      const hold = Math.max(900 / demoSpeed, loopStart + 15400 / demoSpeed - now);
      setTimeout(() => {
        if (autoplay && finished) resetGame(difficulty);
      }, hold);
    }
  }
  requestAnimationFrame(frame);
}
function setCompare(pct) {
  pct = Math.max(0, Math.min(100, pct));
  $("compareBefore").style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
  $("compareLine").style.left = `${pct}%`;
  $("compareSlider").value = pct;
}
$("compareSlider").addEventListener("input", e => {
  autoplay = false;
  setCompare(Number(e.target.value));
});

function resetGame(nextDifficulty) {
  pointer.visible = pointer.down = false;
  pointer.tilt = 0;
  difficulty = nextDifficulty;
  stage = 0; finished = false; transitioning = false;
  startTime = null; interacted = false; particles.length = 0;
  buildSeats(20261217 + difficulty * 104729);
  $("complete").classList.add("hidden");
  buildToolbar(); updateHUD();
  drawScene(0);
  snapshot("beforeImg");
  if (autoplay || (coverMode === "hook" && !demoMode)) applyPreset(2);
  else if (coverMode === "clean" && !demoMode) applyPreset(4);
  if (autoplay) {
    loopStart = performance.now();
    setTimeout(runDemoStage, 720 / demoSpeed);
  }
  drawScene(0);
  drawTool(0);
}
$("compareSlider").addEventListener("pointerdown", () => { autoplay=false; });
$("replayBtn").addEventListener("click", () => { autoplay=false; resetGame(difficulty); });
$("nextBtn").addEventListener("click", () => { autoplay=false; resetGame(difficulty + 1); });
$("langBtn").addEventListener("click", () => { lang = lang === "zh" ? "en" : "zh"; applyLang(); });
$("muteBtn").addEventListener("click", () => {
  muted = !muted;
  if (muted) setAudioLevel(false);
  else { ensureAudio(); setAudioLevel(pointer.down); }
  applyLang();
});

/* ---------- pointer input ---------- */
function toLogical(e) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) / rect.width * W,
    y: (e.clientY - rect.top) / rect.height * H,
  };
}
let lastApply = null;
canvas.addEventListener("pointerdown", (e) => {
  if (autoplay || finished || (transitioning && stage === 3) || !e.isPrimary) return;
  const p = toLogical(e);
  pointer.tx = p.x; pointer.ty = p.y; pointer.x = p.x; pointer.y = p.y;
  pointer.down = true; pointer.visible = true;
  canvas.setPointerCapture(e.pointerId);
  ensureAudio(); if (audio && audio.ac.state === "suspended") audio.ac.resume();
  setAudioLevel(true);
  lastApply = p;
  applyToolAt(p.x, p.y);
  checkStroke();
});
canvas.addEventListener("pointermove", (e) => {
  if (autoplay || finished || (transitioning && stage === 3) || !e.isPrimary) return;
  const p = toLogical(e);
  pointer.tx = p.x; pointer.ty = p.y; pointer.visible = true;
  if (!pointer.down) return;
  const from = lastApply || p;
  const dist = Math.hypot(p.x - from.x, p.y - from.y);
  const steps = Math.max(1, Math.ceil(dist / 8));
  for (let i = 1; i <= steps; i++) {
    applyToolAt(from.x + (p.x - from.x) * i / steps, from.y + (p.y - from.y) * i / steps);
  }
  checkStroke();
  lastApply = p;
});
function endPointer() {
  pointer.down = false; lastApply = null; setAudioLevel(false);
}
canvas.addEventListener("pointerup", endPointer);
canvas.addEventListener("pointercancel", endPointer);
canvas.addEventListener("pointerleave", () => { if (!pointer.down) pointer.visible = false; });

/* ---------- demo autoplay: same mechanics, scripted path ---------- */
// Each pass is sampled by distance. A slow frame still visits every turn.
function runDemoStage() {
  if (!autoplay || finished || transitioning) return;
  const pts = [];
  // Long passes give the eye time to follow the reveal. The brush makes
  // shorter crosswise strokes, and the extractor finishes near the centre seam.
  if(stage===2) {
    for(let row=0;row<10;row++) {
      const y=319+row*51, a=293, b=row<5?495:518;
      pts.push({x:row%2?b:a,y},{x:row%2?a:b,y:y+9});
    }
  } else {
    for(let col=0;col<5;col++) {
      const top={x:292+col*51,y:320}, bottom={x:292+col*56,y:780};
      pts.push(...(col%2?[bottom,top]:[top,bottom]));
    }
  }
  if (stage%2) pts.reverse();
  const samples = [pts[0]];
  for (let i=1; i<pts.length; i++) {
    const a=pts[i-1], b=pts[i];
    const count=Math.ceil(Math.hypot(b.x-a.x,b.y-a.y)/8);
    for(let k=1;k<=count;k++) samples.push({x:a.x+(b.x-a.x)*k/count,y:a.y+(b.y-a.y)*k/count});
  }
  const t0=performance.now(), duration=2610/demoSpeed;
  let index=0;
  pointer.visible=pointer.down=true;
  setAudioLevel(true);
  function step(now) {
    if (!autoplay) return;
    const end=Math.min(samples.length-1,Math.floor(Math.max(0,now-t0)/duration*samples.length));
    while(index<=end && !transitioning) {
      const p=samples[index++];
      pointer.tx=p.x; pointer.ty=p.y;
      applyToolAt(p.x,p.y);
    }
    checkStroke();
    if (transitioning || finished) { pointer.down=false; setAudioLevel(false); }
    else if (index<samples.length) requestAnimationFrame(step);
    else runDemoStage();
  }
  requestAnimationFrame(step);
}

function applyPreset(count) {
  for (const seat of seats.slice(0,count)) {
    restoreSeat(seat);
  }
  if (count === 2) {
    pointer.x=pointer.tx=365; pointer.y=pointer.ty=635;
    pointer.tilt=-.12; pointer.visible=true;
  } else { stage=3; finished=true; }
  buildToolbar(); updateHUD();
}

const coverMode = params.get("cover");
resetGame(1);
applyLang();
requestAnimationFrame(render);
}
