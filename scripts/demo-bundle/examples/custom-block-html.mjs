/**
 * 見本集の「分野に特有の表示（カスタムブロック）」の HTML（結晶構造と理論密度）を言語ごとに組み立てる。
 * 見本集の束には入れず、custom-block-shot.mjs が撮影にだけ使う
 * （見本集を開く GitHub Pages には、カスタムブロックの枠を描く隔離ページが無いため）。
 *
 * 逆蛍石型（Mg2Si 型）の単位胞を canvas に描き、ドラッグで回せる。
 * 格子定数 a と Sn の置換量 x から、単位胞の体積・式量・理論密度を出し、
 * MCP Apps の決まり（ui/initialize → tool-input → ui/update-model-context）で結果をホストに知らせる。
 * 外の資源は使わない（隔離した枠の中で動く）。
 */

/** 原子量（g/mol） */
const MASS = { Mg: 24.305, Si: 28.085, Sn: 118.71 };
/** アボガドロ定数 */
const NA = 6.02214076e23;
/** 逆蛍石型の単位胞の式単位の数 */
const Z = 4;

/** 結果の列名（言語ごと）。HTML と撮影スクリプトで同じものを使う */
export function crystalLabels(lang) {
  const ja = lang === "ja";
  return {
    a: ja ? "格子定数 a (Å)" : "Lattice constant a (Å)",
    x: ja ? "Sn の置換量 x" : "Sn substitution x",
    volume: ja ? "単位胞の体積 (Å³)" : "Cell volume (Å³)",
    mass: ja ? "式量 (g/mol)" : "Formula mass (g/mol)",
    density: ja ? "理論密度 (g/cm³)" : "Theoretical density (g/cm³)",
  };
}

/** HTML の中と同じ式で、ノートに残す結果を作る */
export function crystalResult(lang, a, x) {
  const k = crystalLabels(lang);
  const V = a * a * a;
  const M = 2 * MASS.Mg + (1 - x) * MASS.Si + x * MASS.Sn;
  const rho = (Z * M) / (NA * V * 1e-24);
  return {
    [k.a]: a,
    [k.x]: x,
    [k.volume]: Number(V.toFixed(2)),
    [k.mass]: Number(M.toFixed(3)),
    [k.density]: Number(rho.toFixed(3)),
  };
}

export function crystalBlockName(lang) {
  return lang === "ja" ? "結晶構造と理論密度" : "Crystal structure and theoretical density";
}

export function crystalHtml(lang) {
  const ja = lang === "ja";
  const L = (j, e) => (ja ? j : e);
  const k = crystalLabels(lang);
  const manifest = {
    name: crystalBlockName(lang),
    description: L(
      "逆蛍石型の単位胞を回して見ながら、格子定数から理論密度を出す",
      "Turn an antifluorite unit cell and get the theoretical density from the lattice constant",
    ),
    inputSchema: {
      type: "object",
      properties: {
        a: { type: "number", description: k.a },
        x: { type: "number", description: k.x },
      },
    },
  };
  const text = {
    drag: L("ドラッグで回せます", "Drag to turn"),
    outOfRange: L("a は 5〜8 Å、x は 0〜0.5 の範囲で入れてください", "Enter a between 5 and 8 Å and x between 0 and 0.5"),
    summary: L("理論密度", "Theoretical density"),
  };
  // JSON を <script> に入れるので、</ を崩しておく
  const json = (v) => JSON.stringify(v).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<title>${manifest.name}</title>
<script type="application/json" id="graphium-block">${json(manifest)}</script>
<style>
  body { margin: 0; padding: 12px; }
  .wrap { display: flex; flex-wrap: wrap; gap: 16px; align-items: flex-start; }
  .view { display: flex; flex-direction: column; align-items: center; gap: 4px; }
  canvas { width: 280px; height: 240px; cursor: grab; touch-action: none; }
  canvas.dragging { cursor: grabbing; }
  .legend { display: flex; gap: 12px; font-size: 12px; }
  .dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 4px; vertical-align: -1px; }
  .form { flex: 1; min-width: 240px; display: flex; flex-direction: column; gap: 8px; }
  .gb-row input { width: 7em; }
  .warn { color: var(--gb-warn); font-size: 12px; }
</style>
</head>
<body>
<div class="wrap">
  <div class="view">
    <canvas id="cell" width="560" height="480" aria-label="${manifest.description}"></canvas>
    <div class="legend">
      <span><span class="dot" style="background:#e0863a"></span>Mg</span>
      <span><span class="dot" style="background:#3f7fbf"></span>Si / Sn</span>
    </div>
    <small class="gb-note">${text.drag}</small>
  </div>
  <div class="form">
    <div class="gb-row"><label for="a">${k.a}</label><input id="a" type="number" step="0.001" value="6.349"><span></span></div>
    <div class="gb-row"><label for="x">${k.x}</label><input id="x" type="number" step="0.01" value="0.02"><span></span></div>
    <div class="warn" id="warn" hidden>${text.outOfRange}</div>
    <div class="gb-result">
      <table>
        <tbody>
          <tr><th>${k.volume}</th><td id="v"></td></tr>
          <tr><th>${k.mass}</th><td id="m"></td></tr>
          <tr><th>${k.density}</th><td id="rho"></td></tr>
        </tbody>
      </table>
    </div>
  </div>
</div>
<script>
(() => {
  const K = ${json(k)};
  const MASS = ${json(MASS)};
  const NA = ${NA};
  const Z = ${Z};
  const SUMMARY = ${json(text.summary)};

  // ---- 計算 ----
  const $ = (id) => document.getElementById(id);
  function compute() {
    const a = parseFloat($("a").value);
    const x = parseFloat($("x").value);
    const ok = Number.isFinite(a) && Number.isFinite(x) && a >= 5 && a <= 8 && x >= 0 && x <= 0.5;
    $("warn").hidden = ok;
    if (!ok) { $("v").textContent = $("m").textContent = $("rho").textContent = "-"; return null; }
    const V = a * a * a;
    const M = 2 * MASS.Mg + (1 - x) * MASS.Si + x * MASS.Sn;
    const rho = (Z * M) / (NA * V * 1e-24);
    $("v").textContent = V.toFixed(2);
    $("m").textContent = M.toFixed(3);
    $("rho").textContent = rho.toFixed(3);
    const result = {};
    result[K.a] = a;
    result[K.x] = x;
    result[K.volume] = Number(V.toFixed(2));
    result[K.mass] = Number(M.toFixed(3));
    result[K.density] = Number(rho.toFixed(3));
    return { input: { a, x }, result, rho };
  }

  // ---- 単位胞（分率座標）。Si / Sn は面心立方、Mg は四面体の位置 ----
  const atoms = [];
  for (const p of [[0,0,0],[1,0,0],[0,1,0],[0,0,1],[1,1,0],[1,0,1],[0,1,1],[1,1,1],
                   [0.5,0.5,0],[0.5,0.5,1],[0.5,0,0.5],[0.5,1,0.5],[0,0.5,0.5],[1,0.5,0.5]]) atoms.push({ p, kind: "si" });
  for (const x of [0.25, 0.75]) for (const y of [0.25, 0.75]) for (const z of [0.25, 0.75]) atoms.push({ p: [x, y, z], kind: "mg" });
  const bonds = [];
  for (const m of atoms.filter((t) => t.kind === "mg")) {
    for (const s of atoms.filter((t) => t.kind === "si")) {
      const d = Math.hypot(m.p[0] - s.p[0], m.p[1] - s.p[1], m.p[2] - s.p[2]);
      if (d < 0.44) bonds.push([m, s]);
    }
  }
  const edges = [];
  const corners = [[0,0,0],[1,0,0],[0,1,0],[0,0,1],[1,1,0],[1,0,1],[0,1,1],[1,1,1]];
  for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) {
    const p = corners[i], q = corners[j];
    if (Math.abs(p[0]-q[0]) + Math.abs(p[1]-q[1]) + Math.abs(p[2]-q[2]) === 1) edges.push([p, q]);
  }

  // ---- 描く ----
  const cv = $("cell");
  const g = cv.getContext("2d");
  let yaw = -0.6, pitch = 0.42;
  function project(p) {
    const x = p[0] - 0.5, y = p[1] - 0.5, z = p[2] - 0.5;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const x1 = cy * x + sy * z, z1 = -sy * x + cy * z;
    const y2 = cp * y - sp * z1, z2 = sp * y + cp * z1;
    const s = 3.2 / (3.2 + z2);
    return { x: cv.width / 2 + x1 * 230 * s, y: cv.height / 2 - y2 * 230 * s, z: z2, s };
  }
  function ball(q, r, color) {
    const grd = g.createRadialGradient(q.x - r * 0.35, q.y - r * 0.35, r * 0.15, q.x, q.y, r);
    grd.addColorStop(0, "#ffffff");
    grd.addColorStop(0.35, color);
    grd.addColorStop(1, color);
    g.beginPath(); g.arc(q.x, q.y, r, 0, Math.PI * 2); g.fillStyle = grd; g.fill();
    g.lineWidth = 1.5; g.strokeStyle = "rgba(0,0,0,0.25)"; g.stroke();
  }
  function draw() {
    g.clearRect(0, 0, cv.width, cv.height);
    g.lineWidth = 2; g.strokeStyle = "rgba(128,128,128,0.6)";
    for (const [p, q] of edges) { const u = project(p), w = project(q); g.beginPath(); g.moveTo(u.x, u.y); g.lineTo(w.x, w.y); g.stroke(); }
    g.lineWidth = 3; g.strokeStyle = "rgba(150,150,150,0.55)";
    for (const [m, s] of bonds) { const u = project(m.p), w = project(s.p); g.beginPath(); g.moveTo(u.x, u.y); g.lineTo(w.x, w.y); g.stroke(); }
    const list = atoms.map((t) => ({ t, q: project(t.p) })).sort((u, v) => v.q.z - u.q.z);
    for (const { t, q } of list) ball(q, (t.kind === "si" ? 24 : 15) * q.s, t.kind === "si" ? "#3f7fbf" : "#e0863a");
  }
  let drag = null;
  cv.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, y: e.clientY }; cv.classList.add("dragging"); cv.setPointerCapture(e.pointerId); });
  cv.addEventListener("pointermove", (e) => {
    if (!drag) return;
    yaw += (e.clientX - drag.x) * 0.01;
    pitch = Math.max(-1.4, Math.min(1.4, pitch + (e.clientY - drag.y) * 0.01));
    drag = { x: e.clientX, y: e.clientY };
    draw();
  });
  const stop = () => { drag = null; cv.classList.remove("dragging"); };
  cv.addEventListener("pointerup", stop);
  cv.addEventListener("pointercancel", stop);

  // ---- ホストとのやり取り（MCP Apps）----
  let nextId = 1;
  let ready = false;
  const send = (msg) => window.parent.postMessage(msg, "*");
  function report() {
    const r = compute();
    if (!r || !ready) return;
    send({ jsonrpc: "2.0", id: ++nextId, method: "ui/update-model-context", params: {
      content: [{ type: "text", text: SUMMARY + " " + r.rho.toFixed(3) + " g/cm3" }],
      structuredContent: { input: r.input, result: r.result },
    } });
  }
  window.addEventListener("message", (e) => {
    if (e.source !== window.parent) return;
    const m = e.data;
    if (!m || m.jsonrpc !== "2.0") return;
    if (m.id === 1 && ("result" in m || "error" in m)) {
      ready = true;
      send({ jsonrpc: "2.0", method: "ui/notifications/initialized", params: {} });
      return;
    }
    if (m.method === "ui/notifications/tool-input") {
      const args = (m.params && m.params.arguments) || {};
      if (typeof args.a === "number") $("a").value = String(args.a);
      if (typeof args.x === "number") $("x").value = String(args.x);
      report();
      return;
    }
    if ((m.method === "ui/resource-teardown" || m.method === "ping") && m.id !== undefined) {
      send({ jsonrpc: "2.0", id: m.id, result: {} });
    }
  });
  for (const id of ["a", "x"]) $(id).addEventListener("input", report);
  const size = () => send({ jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { height: document.documentElement.scrollHeight } });
  new ResizeObserver(size).observe(document.body);
  compute();
  draw();
  send({ jsonrpc: "2.0", id: 1, method: "ui/initialize", params: {
    protocolVersion: "2026-01-26", appInfo: { name: ${json(manifest.name)}, version: "1" },
    appCapabilities: { availableDisplayModes: ["inline"] },
  } });
})();
</script>
</body>
</html>
`;
}
