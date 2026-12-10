/**
 * 見本集用の合成画像（SEM 像と EDS の元素マップ）を作る。
 *
 * 同じ粒子の配置（乱数の種を固定）から、SEM 像と 4 元素（Mg・Si・O・Sn）のマップを描く。
 * Playwright の headless Chromium で canvas に描く（node に canvas が無いため）。
 * 再実行すれば同じ画像が出る（乱数は mulberry32、種は SEED）。
 *
 * 実在の装置に似せない: 下端の情報帯は入れず、画像の端に「合成画像 / synthetic」だけを小さく入れる。
 * 座標の約束: 視野は 800×600 px。粒子の位置（FEATURES）は視野に対する 0〜1 の比率で、
 * 注釈（imageAnnotations）の座標にそのまま使える。
 */
import { chromium } from "playwright";

export const SEED = 20260411;
export const W = 800;
export const H = 600;

/** 注釈で指す粒子（視野に対する比率の中心と半径 px）。粒子の配置の先頭に固定で置く */
export const FEATURES = {
  /** 酸化した大きな粒子（O が多い） */
  oxide: { fx: 0.28, fy: 0.4, r: 50 },
  /** Sn が偏析した小さな粒子の集まり */
  snA: { fx: 0.7, fy: 0.3, r: 22 },
  snB: { fx: 0.745, fy: 0.365, r: 16 },
};

/** ブラウザの中で動く描画本体（関数を文字列化して渡すので、外の変数は使えない） */
function drawAll(args) {
  const { W, H, SEED, FEATURES } = args;
  const N = W * H;

  // ---- 乱数 ----
  function mulberry32(a) {
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const rnd = mulberry32(SEED);
  const gauss = () => {
    let u = 0;
    let v = 0;
    while (u === 0) u = rnd();
    while (v === 0) v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const poisson = (lam) => {
    const L = Math.exp(-lam);
    let k = 0;
    let pr = 1;
    do {
      k++;
      pr *= rnd();
    } while (pr > L);
    return k - 1;
  };
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  // 低周波のなだらかな乱数場（0〜1）。scale px ごとの格子を滑らかに補間する
  function lowNoise(scale) {
    const gw = Math.ceil(W / scale) + 2;
    const gh = Math.ceil(H / scale) + 2;
    const g = new Float32Array(gw * gh);
    for (let i = 0; i < g.length; i++) g[i] = rnd();
    const out = new Float32Array(N);
    for (let y = 0; y < H; y++) {
      const fy = y / scale;
      const y0 = Math.floor(fy);
      let ty = fy - y0;
      ty = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < W; x++) {
        const fx = x / scale;
        const x0 = Math.floor(fx);
        let tx = fx - x0;
        tx = tx * tx * (3 - 2 * tx);
        const i0 = y0 * gw + x0;
        const top = g[i0] * (1 - tx) + g[i0 + 1] * tx;
        const bot = g[i0 + gw] * (1 - tx) + g[i0 + gw + 1] * tx;
        out[y * W + x] = top * (1 - ty) + bot * ty;
      }
    }
    return out;
  }

  // 分離できるガウスぼかし（配列は w×h）
  function blur(src, w, h, sigma) {
    const rad = Math.ceil(sigma * 3);
    const k = [];
    let sum = 0;
    for (let i = -rad; i <= rad; i++) {
      const v = Math.exp(-(i * i) / (2 * sigma * sigma));
      k.push(v);
      sum += v;
    }
    for (let i = 0; i < k.length; i++) k[i] /= sum;
    const tmp = new Float32Array(w * h);
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let acc = 0;
        for (let i = -rad; i <= rad; i++) acc += k[i + rad] * src[y * w + clamp(x + i, 0, w - 1)];
        tmp[y * w + x] = acc;
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let acc = 0;
        for (let i = -rad; i <= rad; i++) acc += k[i + rad] * tmp[clamp(y + i, 0, h - 1) * w + x];
        out[y * w + x] = acc;
      }
    }
    return out;
  }

  // ---- 粒子の配置 ----
  // 組成は相対強度（0〜1）。mgsi: Mg₂Si 相当、oxide: 酸化した粒子、sn: Sn が偏析した粒子
  const COMP = {
    mgsi: { Mg: 0.82, Si: 0.46, O: 0.1, Sn: 0.03 },
    oxide: { Mg: 0.7, Si: 0.12, O: 0.92, Sn: 0 },
    sn: { Mg: 0.14, Si: 0.08, O: 0.1, Sn: 1.0 },
  };
  const ALBEDO = { mgsi: 1.0, oxide: 0.85, sn: 1.8 };
  const particles = [];
  /** 粒子 1 個。angular は角張った形（多角形に近づける）、z0 は載っている高さ（手前・奥の順） */
  const mk = (x, y, r, type, o = {}) => {
    const wob = [0, 1, 2].map((k) => (rnd() - 0.5) * (0.2 / (k + 1)));
    const ph = [rnd() * 6.28, rnd() * 6.28, rnd() * 6.28];
    const angular = o.angular ?? false;
    return {
      x, y, r, type, z0: o.z0 ?? 0,
      ax: 0.72 + rnd() * 0.28,
      rot: rnd() * Math.PI,
      wob, ph,
      sides: 5 + Math.floor(rnd() * 3),
      poly: angular ? 0.45 + rnd() * 0.3 : 0,
      alb: ALBEDO[type] * (0.9 + rnd() * 0.2),
      idx: particles.length,
    };
  };
  const add = (...a) => {
    const q = mk(...a);
    particles.push(q);
    return q;
  };
  // 注釈で指す粒子（形はなめらかなままにして、位置と大きさを保つ）
  const oxide = add(FEATURES.oxide.fx * W, FEATURES.oxide.fy * H, FEATURES.oxide.r, "oxide");
  const snA = add(FEATURES.snA.fx * W, FEATURES.snA.fy * H, FEATURES.snA.r, "sn");
  const snB = add(FEATURES.snB.fx * W, FEATURES.snB.fy * H, FEATURES.snB.r, "sn", { z0: 3 });
  // Sn の小さな粒がまわりに付く（集まりに見せる）
  add(snA.x - 20, snA.y + 15, 7, "sn", { z0: 4 });
  add(snB.x + 14, snB.y + 14, 6, "sn", { z0: 4 });
  add(snA.x + 8, snA.y - 24, 5, "sn", { z0: 3 });
  // 酸化した粒子の端に付いた微粒子
  add(oxide.x + 40, oxide.y + 22, 8, "mgsi", { z0: 6 });
  const featureCount = particles.length;

  const free = (x, y, r, gap) => {
    for (const p of particles) if (Math.hypot(p.x - x, p.y - y) < (p.r + r) * gap) return false;
    return x > r && y > r && x < W - r && y < H - r;
  };
  // 凝集した塊（2〜4 個がくっつき、手前の粒子が奥の輪郭を隠す）
  let guard = 0;
  let clusters = 0;
  while (clusters < 12 && guard++ < 4000) {
    const r0 = 22 + rnd() * 26;
    const x = r0 + rnd() * (W - 2 * r0);
    const y = r0 + rnd() * (H - 2 * r0);
    if (!free(x, y, r0 * 1.9, 0.9)) continue;
    const base = add(x, y, r0, rnd() < 0.1 ? "oxide" : "mgsi", { angular: rnd() < 0.4, z0: 0 });
    const n = 1 + Math.floor(rnd() * 3);
    for (let i = 0; i < n; i++) {
      const r1 = r0 * (0.45 + rnd() * 0.55);
      const ang = rnd() * Math.PI * 2;
      const dist = (r0 + r1) * (0.62 + rnd() * 0.25);
      add(x + Math.cos(ang) * dist, y + Math.sin(ang) * dist, r1, rnd() < 0.08 ? "oxide" : "mgsi", {
        angular: rnd() < 0.4,
        z0: (rnd() < 0.55 ? 1 : -1) * rnd() * r0 * 0.5 + r0 * 0.4,
      });
    }
    clusters++;
  }
  // 単独の粒子
  guard = 0;
  let singles = 0;
  while (singles < 22 && guard++ < 6000) {
    const r = 14 + Math.pow(rnd(), 1.6) * 34;
    const x = r + rnd() * (W - 2 * r);
    const y = r + rnd() * (H - 2 * r);
    if (!free(x, y, r, 1.0)) continue;
    add(x, y, r, rnd() < 0.1 ? "oxide" : "mgsi", { angular: rnd() < 0.45 });
    singles++;
  }
  // 小さな粒子。4 割は大きな粒子の上に付く
  const bigs = particles.slice(featureCount).filter((p) => p.r > 22);
  guard = 0;
  let fines = 0;
  while (fines < 110 && guard++ < 6000) {
    const r = 3.5 + rnd() * 5.5;
    if (rnd() < 0.4 && bigs.length > 0) {
      const par = bigs[Math.floor(rnd() * bigs.length)];
      const a = rnd() * Math.PI * 2;
      const d = Math.sqrt(rnd()) * par.r * 0.75;
      add(par.x + Math.cos(a) * d, par.y + Math.sin(a) * d, r, "mgsi", { z0: par.z0 + par.r * 0.55 });
    } else {
      const x = r + rnd() * (W - 2 * r);
      const y = r + rnd() * (H - 2 * r);
      add(x, y, r, rnd() < 0.04 ? "sn" : "mgsi");
    }
    fines++;
  }
  // 粒子ごとの組成の揺らぎ
  for (const p of particles) {
    p.comp = {};
    for (const e of ["Mg", "Si", "O", "Sn"]) p.comp[e] = Math.max(0, COMP[p.type][e] * (0.85 + rnd() * 0.3));
  }

  /** 粒子 p の画素 (x, y) での厚み（0 は外側）と、ドームの高さ。縁は急に立ち上がる */
  const PERIM = 2.4;
  function profile(p, x, y) {
    const dx = x - p.x;
    const dy = y - p.y;
    const cr = Math.cos(p.rot);
    const sr = Math.sin(p.rot);
    const u = dx * cr + dy * sr;
    const v = (-dx * sr + dy * cr) / p.ax;
    const th = Math.atan2(v, u);
    let rho = 1;
    for (let k = 0; k < 3; k++) rho += p.wob[k] * Math.sin((k + 2) * th + p.ph[k]);
    if (p.poly > 0) {
      const seg = (Math.PI * 2) / p.sides;
      const phi = ((((th + p.ph[0]) % seg) + seg) % seg) - seg / 2;
      rho = rho * (1 - p.poly + (p.poly * Math.cos(seg / 2)) / Math.cos(phi));
    }
    const q = Math.hypot(u, v) / (p.r * rho);
    if (q >= 1) return 0;
    return Math.sqrt(1 - Math.pow(q, PERIM));
  }

  // ---- 高さの場（手前の粒子が奥を隠す）----
  const hmap = new Float32Array(N);
  const owner = new Int16Array(N).fill(-1);
  for (const p of particles) {
    const rr = p.r * 1.4 + 2;
    const x0 = Math.max(0, Math.floor(p.x - rr));
    const x1 = Math.min(W - 1, Math.ceil(p.x + rr));
    const y0 = Math.max(0, Math.floor(p.y - rr));
    const y1 = Math.min(H - 1, Math.ceil(p.y + rr));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const t = profile(p, x + 0.5, y + 0.5);
        if (t <= 0) continue;
        const h = Math.max(1, p.z0 + p.r * 0.85 * t);
        const i = y * W + x;
        if (h > hmap[i]) {
          hmap[i] = h;
          owner[i] = p.idx;
        }
      }
    }
  }
  // 表面の凹凸（低周波の起伏）。粒子の上だけ
  const rough1 = lowNoise(13);
  const rough2 = lowNoise(5);
  for (let i = 0; i < N; i++) {
    if (owner[i] < 0) continue;
    const smooth = particles[owner[i]].type === "oxide" ? 0.5 : 1;
    hmap[i] += ((rough1[i] - 0.5) * 3.4 + (rough2[i] - 0.5) * 1.6) * smooth;
  }

  // ---- SEM 像: 検出器は右上。傾いた面と縁が明るく、検出器から遠い側は暗い ----
  const DX = 0.62;
  const DY = -0.62; // 画像の y は下向きなので、上は負
  const DZ = 0.48;
  const dl = Math.hypot(DX, DY, DZ);
  const dnx = DX / dl;
  const dny = DY / dl;
  const dnz = DZ / dl;
  const bgLow = lowNoise(60);
  const intensity = new Float32Array(N);
  const hAt = (x, y) => hmap[clamp(y, 0, H - 1) * W + clamp(x, 0, W - 1)];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const hx = (hAt(x + 1, y) - hAt(x - 1, y)) / 2;
      const hy = (hAt(x, y + 1) - hAt(x, y - 1)) / 2;
      const nz = 1 / Math.sqrt(1 + hx * hx + hy * hy);
      const nx = -hx * nz;
      const ny = -hy * nz;
      const ndot = clamp(nx * dnx + ny * dny + nz * dnz, 0, 1);
      const tilt = 1 - nz;
      const nxy = Math.hypot(nx, ny);
      const facing = nxy > 1e-4 ? clamp((nx * DX + ny * DY) / (nxy * Math.hypot(DX, DY)), -1, 1) : 0;
      const edge = Math.pow(tilt, 1.2) * (0.25 + 0.95 * (0.5 + 0.5 * facing));
      const alb = owner[i] >= 0 ? particles[owner[i]].alb : 0;
      let v;
      if (owner[i] >= 0) v = alb * (0.16 + 0.46 * ndot + 0.95 * edge);
      else v = 0.075 + bgLow[i] * 0.03;
      // 検出器の側に高いものがあると、電子が届かず暗くなる（影）
      let occl = 0;
      for (let k = 1; k <= 14; k++) {
        const st = k * 4;
        const hh = hAt(Math.round(x + 0.707 * st), Math.round(y - 0.707 * st));
        const o = (hh - hmap[i] - st * 0.7) / 12;
        if (o > occl) occl = Math.min(1, o);
      }
      intensity[i] = v * (1 - 0.55 * occl);
    }
  }
  const sem = document.createElement("canvas");
  sem.width = W;
  sem.height = H;
  const sc = sem.getContext("2d");
  {
    const img = sc.createImageData(W, H);
    const d = img.data;
    const coarse = new Float32Array(N);
    for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
      const g = gauss();
      for (let yy = 0; yy < 2 && y + yy < H; yy++) for (let xx = 0; xx < 2 && x + xx < W; xx++) coarse[(y + yy) * W + x + xx] = g;
    }
    const jitterRows = new Map();
    for (let i = 0; i < 6; i++) jitterRows.set(Math.floor(rnd() * H), 1 + Math.floor(rnd() * 2));
    for (let y = 0; y < H; y++) {
      const stripe = (y % 2 === 0 ? 0.006 : -0.006) + Math.sin(y * 0.11) * 0.004;
      const shift = jitterRows.get(y) ?? 0;
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const sx = Math.min(W - 1, Math.max(0, x - shift));
        const base = intensity[y * W + sx];
        const onP = owner[y * W + sx] >= 0;
        // 撮像ノイズは明るさに応じて揺らぐ。背景（テープ）は細かく弱い
        const sigma = onP ? 0.018 + 0.05 * Math.sqrt(Math.max(0, base)) : 0.016;
        const nz = onP ? 0.55 * gauss() + 0.65 * coarse[i] : gauss();
        let v = base + stripe + nz * sigma + (shift ? 0.03 : 0);
        const vx = (x - W / 2) / (W / 2);
        const vy = (y - H / 2) / (H / 2);
        v *= 1 - 0.08 * (vx * vx + vy * vy);
        v = clamp(v, 0, 1) * 255;
        const o = i * 4;
        d[o] = d[o + 1] = d[o + 2] = v;
        d[o + 3] = 255;
      }
    }
    sc.putImageData(img, 0, 0);
  }

  const tag = (ctx, w, h) => {
    const text = "合成画像 / synthetic";
    ctx.font = '11px "Hiragino Sans", "Helvetica Neue", Arial, sans-serif';
    const tw = ctx.measureText(text).width;
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    ctx.fillRect(w - tw - 12, h - 18, tw + 12, 18);
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.textBaseline = "middle";
    ctx.fillText(text, w - tw - 6, h - 9);
  };
  tag(sc, W, H);

  // ---- EDS の元素マップ（2×2。Mg 左上・Si 右上・O 左下・Sn 右下）----
  // 元素の分布（粒子の厚み × 組成。奥に隠れた粒子は弱く）を、電子線の広がりぶんぼかし、
  // そのうえで数えた数のばらつき（ポアソン）を足す
  const PW = W / 2;
  const PH = H / 2;
  const ELEMS = ["Mg", "Si", "O", "Sn"];
  const COLORS = { Mg: [70, 225, 100], Si: [80, 140, 255], O: [255, 75, 65], Sn: [255, 220, 60] };
  const PEAK = { Mg: 6.5, Si: 5.5, O: 5.5, Sn: 6.5 };
  const maps = {};
  for (const e of ELEMS) maps[e] = new Float32Array(N);
  for (const p of particles) {
    const rr = p.r * 1.4 + 2;
    const x0 = Math.max(0, Math.floor(p.x - rr));
    const x1 = Math.min(W - 1, Math.ceil(p.x + rr));
    const y0 = Math.max(0, Math.floor(p.y - rr));
    const y1 = Math.min(H - 1, Math.ceil(p.y + rr));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const t = profile(p, x + 0.5, y + 0.5);
        if (t <= 0) continue;
        const i = y * W + x;
        const vis = owner[i] === p.idx ? 1 : 0.45;
        const th = (0.35 + 0.65 * t) * vis;
        for (const e of ELEMS) maps[e][i] += p.comp[e] * th;
      }
    }
  }
  const eds = document.createElement("canvas");
  eds.width = W;
  eds.height = H;
  const ec = eds.getContext("2d");
  ec.fillStyle = "#000";
  ec.fillRect(0, 0, W, H);
  const layout = { Mg: [0, 0], Si: [PW, 0], O: [0, PH], Sn: [PW, PH] };
  for (const e of ELEMS) {
    // 粒子の中の組成のむら（元素ごとに別の低周波の場）
    const vary = lowNoise(26);
    const m = maps[e];
    for (let i = 0; i < N; i++) m[i] *= 1 + (e === "Sn" || e === "O" ? 0.12 : 0.3) * (vary[i] - 0.5) * 2;
    const bl = blur(m, W, H, 6);
    const [ox, oy] = layout[e];
    const img = ec.getImageData(ox, oy, PW, PH);
    const d = img.data;
    const [c0, c1, c2] = COLORS[e];
    for (let py = 0; py < PH; py++) {
      for (let px = 0; px < PW; px++) {
        const i0 = py * 2 * W + px * 2;
        const f = (bl[i0] + bl[i0 + 1] + bl[i0 + W] + bl[i0 + W + 1]) / 4;
        const lam = f * PEAK[e] + 0.12;
        const cnt = poisson(lam);
        const val = Math.min(1, cnt / (PEAK[e] * 1.05));
        const o = (py * PW + px) * 4;
        d[o] = c0 * val;
        d[o + 1] = c1 * val;
        d[o + 2] = c2 * val;
        d[o + 3] = 255;
      }
    }
    ec.putImageData(img, ox, oy);
  }
  ec.fillStyle = "rgb(60,60,60)";
  ec.fillRect(PW - 1, 0, 2, H);
  ec.fillRect(0, PH - 1, W, 2);
  tag(ec, W, H);

  return {
    semPng: sem.toDataURL("image/png"),
    edsPng: eds.toDataURL("image/png"),
    semJpeg: sem.toDataURL("image/jpeg", 0.82),
    edsJpeg: eds.toDataURL("image/jpeg", 0.82),
  };
}

const fromDataUrl = (u) => Buffer.from(u.slice(u.indexOf(",") + 1), "base64");

/** 合成画像を作る。PNG（確認用）と JPEG（ノートに埋め込む）の Buffer を返す */
export async function renderImages() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent("<html><body></body></html>");
    const r = await page.evaluate(`(${drawAll.toString()})(${JSON.stringify({ W, H, SEED, FEATURES })})`);
    return {
      sem: { png: fromDataUrl(r.semPng), jpeg: fromDataUrl(r.semJpeg) },
      eds: { png: fromDataUrl(r.edsPng), jpeg: fromDataUrl(r.edsJpeg) },
    };
  } finally {
    await browser.close();
  }
}
