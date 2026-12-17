/**
 * 見本集の 7 本のノート本文（日本語・英語）を組み立てる。
 *
 * ノートの題材はすべて架空（架空の Mg–Si 系熱電材料の粉末。ボールミル → 焼結 → 評価）。
 * 画像・数値はすべて見本用に作った値で、実際の測定ではない。
 * ブロック id・印の id は、キーと連番から決まる固定の値（再生成しても同じ束になる）。
 *
 * 使い方: build.mjs が buildNotes(lang, ctx) を呼ぶ。ctx は { images, calcResults }。
 */
import { createHash } from "crypto";

// ---- 共通の小物 ----

/** キーと連番から UUID 形式の固定 id を作る */
function uid(...parts) {
  const h = createHash("sha1").update(parts.join("|")).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const BLOCK_PROPS = { backgroundColor: "default", textColor: "default", textAlignment: "left" };

/** 本文の断片を BlockNote の inline content にする。文字列・{ t, s }・{ math } を受ける */
function inl(items) {
  return items.map((it) => {
    if (typeof it === "string") return { type: "text", text: it, styles: {} };
    if (it.math !== undefined) return { type: "inlineMath", props: { latex: it.math } };
    return { type: "text", text: it.t, styles: it.s ?? {} };
  });
}

const B = (t) => ({ t, s: { bold: true } });
const M = (latex) => ({ math: latex });

/** 来歴の印（材料・道具・結果・条件）。id は文字列から決まる。条件は親の工程に直結する（@activity） */
function mark(kind, key, text) {
  const style = { material: "inlineMaterial", tool: "inlineTool", output: "inlineOutput", attribute: "inlineAttribute" }[kind];
  const id = `ent_${kind}_${createHash("sha1").update(`${key}|${text}`).digest("hex").slice(0, 8)}`;
  return { t: text, s: { [style]: kind === "attribute" ? `${id}@activity` : id } };
}

function makeCtx(noteKey) {
  let n = 0;
  const id = () => uid(noteKey, "block", String(n++));
  const blk = (type, props, content, children = []) => ({ id: id(), type, props, content, children });
  return {
    id,
    p: (...items) => blk("paragraph", { ...BLOCK_PROPS }, inl(items)),
    h: (level, text) => blk("heading", { ...BLOCK_PROPS, level, isToggleable: false }, inl([text])),
    ul: (...items) => blk("bulletListItem", { ...BLOCK_PROPS }, inl(Array.isArray(items[0]) ? items[0] : items)),
    ol: (...items) => blk("numberedListItem", { ...BLOCK_PROPS }, inl(Array.isArray(items[0]) ? items[0] : items)),
    check: (checked, ...items) => blk("checkListItem", { ...BLOCK_PROPS, checked }, inl(items)),
    quote: (...items) => blk("quote", { backgroundColor: "default", textColor: "default" }, inl(items)),
    callout: (variant, ...items) => blk("callout", { textAlignment: "left", variant }, inl(items)),
    toggle: (items, children) => blk("toggleListItem", { ...BLOCK_PROPS }, inl(items), children),
    divider: () => blk("divider", {}, undefined),
    math: (latex) => blk("math", { latex }, undefined),
    diagram: (source) => blk("diagram", { kind: "mermaid", source }, undefined),
    python: (code) => blk("python", { code }, undefined),
    calc: (props) => blk("calc", props, undefined),
    chart: (config) => blk("chart", { config: JSON.stringify(config), sourceBlockId: "" }, undefined),
    image: (url, name, caption) => blk("image", { backgroundColor: "default", textAlignment: "left", name, url, caption, showPreview: true }, undefined),
    step: (title, children) => blk("step", { textAlignment: "left", variant: "step" }, inl([title]), children),
    /** step の中の 1 行（段落）。印を付けた断片を渡す */
    line: (...items) => ({ id: id(), type: "paragraph", props: { ...BLOCK_PROPS }, content: inl(items), children: [] }),
    columns: (...cols) =>
      blk(
        "columnList",
        {},
        undefined,
        cols.map((children) => blk("column", { width: 1 }, undefined, children)),
      ),
    /** 表。rows は文字列の二次元配列（1 行目が見出し） */
    table: (rows) => ({
      id: id(),
      type: "table",
      props: { textColor: "default" },
      content: {
        type: "tableContent",
        columnWidths: rows[0].map(() => null),
        headerRows: 1,
        rows: rows.map((r) => ({
          cells: r.map((c) => ({
            type: "tableCell",
            content: [{ type: "text", text: String(c), styles: {} }],
            props: { colspan: 1, rowspan: 1, backgroundColor: "default", textColor: "default", textAlignment: "left" },
          })),
        })),
      },
      children: [],
    }),
  };
}

function makeDoc(noteKey, title, blocks, extra = {}, pageExtra = {}, createdAt, version = 6) {
  return {
    version,
    title,
    pages: [
      {
        id: uid(noteKey, "page"),
        title,
        blocks,
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
        ...pageExtra,
      },
    ],
    createdAt,
    modifiedAt: createdAt,
    source: "human",
    kind: "note",
    ...extra,
  };
}

// 画像の注釈の部品（座標は 0〜1）
const aText = (id, x, y, text, o = {}) => ({ id, color: o.color ?? "black", kind: "text", x, y, text, size: o.size ?? "m", ...(o.box ? { box: o.box } : {}) });
const aArrow = (id, x1, y1, x2, y2, color = "vermillion", o = {}) => ({ id, color, kind: "arrow", x1, y1, x2, y2, ...o });
const aScalebar = (id, x, y, value, unit, fieldWidth, o = {}) => ({ id, color: o.color ?? "white", kind: "scalebar", x, y, value, unit, fieldWidth, ...(o.box ? { box: o.box } : {}) });
const aShape = (id, kind, x, y, w, h, color, o = {}) => ({ id, color, kind, x, y, w, h, ...o });

// 注釈で指す粒子の位置（synth-images.mjs の FEATURES と同じ。視野に対する比率）
const OXIDE = { x: 0.28, y: 0.4, rx: 0.0625, ry: 0.083 };
const SN = { x: 0.7, y: 0.3 };

// ---- 1. SEM / EDS ----
function semEds(L, ctx) {
  const c = makeCtx("sem-eds");
  const semId = uid("sem-eds", "image", "sem");
  const edsId = uid("sem-eds", "image", "eds");
  const tableBlock = c.table([
    [L("測定箇所", "Spot"), "Mg", "Si", "O", "Sn"],
    [L("粒子 A（正常）", "Particle A (normal)"), "62.1", "31.4", "5.8", "0.7"],
    [L("粒子 B（酸化）", "Particle B (oxidized)"), "46.5", "7.2", "46.3", "0.0"],
    [L("粒子 C（Sn 偏析）", "Particle C (Sn-rich)"), "12.4", "6.1", "8.0", "73.5"],
  ]);
  const blocks = [
    c.callout("warning", L("このノートの画像・数値はすべて見本用に合成したものです（実際の測定ではありません）。", "Every image and number in this note is synthetic, made for this sample (not a real measurement).")),
    c.h(2, L("目的", "Purpose")),
    c.p(L("ボールミル後の MS-3 粉末の粒子の形と、元素の分布を確かめます。Sn が均一に入っているか、酸化した粒子がないかが気になっています。", "Check the particle shape and the element distribution of the MS-3 powder after ball milling. I want to know whether Sn is evenly mixed and whether any particles are oxidized.")),
    c.h(2, L("観察条件", "Conditions")),
    c.ul(L("試料: MS-3 粉末（ミル 10 時間）をカーボンテープに散布", "Sample: MS-3 powder (10 h milling) scattered on carbon tape")),
    c.ul(L("加速電圧 15 kV、二次電子像、視野の幅 約 2.5 µm", "15 kV, secondary-electron image, field width about 2.5 µm")),
    c.ul(L("EDS は同じ視野で Mg・Si・O・Sn の 4 元素をマッピング", "EDS maps Mg, Si, O and Sn in the same field")),
    c.h(2, L("結果", "Results")),
    c.p(L("粒子は 0.3〜1 µm の丸い形が中心で、小さな粒子が表面に付いています（図 1）。", "Most particles are round, 0.3 to 1 µm, with small particles stuck on their surface (Fig. 1).")),
    { id: semId, type: "image", props: { backgroundColor: "default", textAlignment: "left", name: "sem-synthetic.jpg", url: ctx.images.sem, caption: L("図 1 SEM 像（二次電子、合成）", "Fig. 1 SEM image (secondary electrons, synthetic)"), showPreview: true }, children: [] },
    c.p(L("EDS では、左寄りの大きな粒子（粒子 B）で O が強く、Mg も残っています。MgO に近い酸化した粒子です。右上寄りの小さな粒子（粒子 C）の集まりでは Sn だけが強く出ています（図 2）。", "In EDS, the large particle on the left (particle B) is strong in O and still has Mg, so it is close to MgO. The small cluster at the upper right (particle C) shows only Sn (Fig. 2).")),
    { id: edsId, type: "image", props: { backgroundColor: "default", textAlignment: "left", name: "eds-synthetic.jpg", url: ctx.images.eds, caption: L("図 2 EDS 元素マップ（左上 Mg、右上 Si、左下 O、右下 Sn。合成）", "Fig. 2 EDS element maps (Mg top left, Si top right, O bottom left, Sn bottom right; synthetic)"), showPreview: true }, children: [] },
    c.p(L("3 つの粒子の組成（原子 %）を表にまとめました。", "The composition of three particles (atomic %) is in the table.")),
    tableBlock,
    c.h(2, L("考察", "Discussion")),
    c.ul(L("大半の粒子は Mg₂Si に近い組成で、Sn は 1 % 未満でした。", "Most particles are close to Mg₂Si, with less than 1 % Sn.")),
    c.ul(L("O が多い粒子が 1 割ほどあります。ミル容器を開けたときの酸化が疑われます。", "About one in ten particles is rich in O. Oxidation when the mill jar was opened is suspected.")),
    c.ul(L("Sn は小さな粒子に偏っています。ミル時間を延ばすか、Sn を先に Si と混ぜる手順を試します。", "Sn is concentrated in small particles. Next I will try a longer milling time, or mixing Sn with Si first.")),
  ];
  const imageAnnotations = {
    [semId]: [
      // スケールバー: 画像の幅 2.5 µm に対して棒 500 nm
      aScalebar("sem-bar", 0.05, 0.94, 500, "nm", 2500, { color: "white", box: "black" }),
      aText("sem-b", 0.04, 0.08, L("粒子 B（酸化）", "Particle B (oxidized)"), { color: "black", box: "white", size: "m" }),
      aArrow("sem-b-arrow", 0.11, 0.16, OXIDE.x - 0.045, OXIDE.y - 0.062, "vermillion"),
      aText("sem-c", 0.58, 0.07, L("粒子 C（Sn 偏析）", "Particle C (Sn-rich)"), { color: "black", box: "white", size: "m" }),
      aArrow("sem-c-arrow", 0.74, 0.15, SN.x + 0.005, SN.y - 0.045, "vermillion"),
    ],
    [edsId]: [
      aText("eds-mg", 0.015, 0.02, "Mg", { color: "black", box: "white", size: "m" }),
      aText("eds-si", 0.515, 0.02, "Si", { color: "black", box: "white", size: "m" }),
      aText("eds-o", 0.015, 0.52, "O", { color: "black", box: "white", size: "m" }),
      aText("eds-sn", 0.515, 0.52, "Sn", { color: "black", box: "white", size: "m" }),
      aShape("eds-o-circle", "ellipse", 0.5 * OXIDE.x - 0.055, 0.5 + 0.5 * OXIDE.y - 0.07, 0.11, 0.14, "white", { fill: "tint", dash: "dashed" }),
      aShape("eds-sn-circle", "ellipse", 0.5 + 0.5 * SN.x - 0.065, 0.5 + 0.5 * SN.y - 0.065, 0.13, 0.15, "white", { fill: "tint", dash: "dashed" }),
      aText("eds-sn-note", 0.78, 0.76, L("Sn 偏析", "Sn-rich"), { color: "black", box: "white", size: "s" }),
    ],
  };
  const tableMeta = { [tableBlock.id]: { caption: L("組成（原子 %、合成値）", "Composition (atomic %, synthetic)") } };
  return makeDoc(
    "sem-eds",
    L("SEM / EDS の観察報告：MS-3 粉末（見本）", "SEM / EDS report: MS-3 powder (sample)"),
    blocks,
    {},
    { imageAnnotations, tableMeta },
    "2026-04-14T09:30:00.000Z",
  );
}

// ---- 2. XRD 走査 ----
/** 合成の XRD パターン（2θ = 20.0〜60.0°、0.1° ごと・401 行。乱数の種は固定）。ピークは擬フォークト（半値幅 0.2〜0.3°） */
function xrdData() {
  // 簡単な線形合同法（再現性のため）
  let s = 123456789;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  // [位置, 高さ, 半値幅]
  const peaks = [
    [24.26, 420, 0.26],
    [40.14, 1000, 0.24],
    [42.9, 190, 0.3],
    [47.46, 350, 0.25],
    [58.07, 120, 0.3],
  ];
  const pv = (x, pos, h, w) => {
    const g = Math.exp(-4 * Math.LN2 * ((x - pos) / w) ** 2);
    const l = 1 / (1 + 4 * ((x - pos) / w) ** 2);
    return h * (0.5 * g + 0.5 * l);
  };
  const rows = [];
  for (let i = 0; i <= 400; i++) {
    const tt = 20 + i / 10;
    // なだらかな背景（高角側へゆるく下がる曲線）+ 小さなノイズ
    let y = 55 + 60 * Math.exp(-(tt - 20) / 14);
    for (const [pos, h, w] of peaks) y += pv(tt, pos, h, w);
    y += (rnd() - 0.5) * 14;
    rows.push([tt.toFixed(1), String(Math.round(y))]);
  }
  return rows;
}

function xrdScan(L) {
  const c = makeCtx("xrd-scan");
  const hdrTheta = "2θ (°)";
  const hdrI = L("強度 (cps)", "Intensity (cps)");
  const data = xrdData();
  const table = c.table([[hdrTheta, hdrI], ...data]);
  const config = {
    chartType: "line",
    series: [{ sourceBlockId: table.id, xColumn: hdrTheta, yColumn: hdrI, label: "MS-3", showSymbol: false, lineWidth: "medium" }],
    caption: L("図 1 MS-3 粉末の X 線回折パターン（合成データ）", "Fig. 1 X-ray diffraction pattern of the MS-3 powder (synthetic data)"),
    xAxisName: hdrTheta,
    yAxisName: hdrI,
    xAxisKind: "value",
    xMin: "20",
    xMax: "60",
    yMin: "0",
    yMax: "1300",
    aspect: "wide",
    showLegend: false,
    marks: [{ kind: "x-band", value: "38", to: "50", label: L("格子定数の解析範囲", "Range for the lattice fit") }],
    annotations: [
      { id: "an-111", color: "black", kind: "text", at: { x: 27.5, y: 700 }, text: "(111)", size: "m", box: "white" },
      { id: "an-111-arrow", color: "vermillion", kind: "arrow", from: { x: 27.2, y: 680 }, to: { x: 24.4, y: 540 } },
      { id: "an-220", color: "black", kind: "text", at: { x: 33.5, y: 1200 }, text: "(220)", size: "m", box: "white" },
      { id: "an-220-arrow", color: "vermillion", kind: "arrow", from: { x: 37.6, y: 1180 }, to: { x: 40.0, y: 1110 } },
      { id: "an-311", color: "black", kind: "text", at: { x: 50.5, y: 620 }, text: "(311)", size: "m", box: "white" },
      { id: "an-311-arrow", color: "vermillion", kind: "arrow", from: { x: 50.2, y: 600 }, to: { x: 47.6, y: 460 } },
      { id: "an-mgo", color: "black", kind: "text", at: { x: 43.6, y: 820 }, text: L("不純物 MgO", "MgO impurity"), size: "m", box: "white" },
      { id: "an-mgo-arrow", color: "orange", kind: "arrow", from: { x: 44.6, y: 800 }, to: { x: 42.9, y: 300 } },
    ],
  };
  const blocks = [
    c.callout("warning", L("このノートの画像・数値はすべて見本用に合成したものです（実際の測定ではありません）。", "Every image and number in this note is synthetic, made for this sample (not a real measurement).")),
    c.h(2, L("目的", "Purpose")),
    c.p(L("ボールミル後の MS-3 粉末の結晶相を、粉末 X 線回折で確かめます。", "Check the crystal phases of the MS-3 powder after ball milling by powder X-ray diffraction.")),
    c.h(2, L("測定条件", "Conditions")),
    c.ul(L("Cu Kα 線（波長 1.5406 Å）、2θ = 20〜60°、0.1° ごと", "Cu Kα (1.5406 Å), 2θ = 20 to 60°, 0.1° steps")),
    c.ul(L("試料: MS-3 粉末（ミル 10 時間）、Ar 雰囲気のホルダーで測定", "Sample: MS-3 powder (10 h milling), measured in an Ar-filled holder")),
    c.h(2, L("測定データ", "Data")),
    c.p(L("装置が書き出した CSV（ms3-xrd.csv）を取り込んだ表です。長いので畳んであります。下のグラフはこの表を読んで描いています。", "The table below was brought in from the CSV the instrument wrote (ms3-xrd.csv). It is long, so it is folded. The chart reads this table.")),
    table,
    c.h(2, L("グラフ", "Chart")),
    c.chart(config),
    c.h(2, L("考察", "Discussion")),
    c.ul(L("24.3°・40.1°・47.5°・58.1° のピークは立方晶の Mg₂Si の (111)・(220)・(311)・(400) に当たります。", "The peaks at 24.3°, 40.1°, 47.5° and 58.1° match (111), (220), (311) and (400) of cubic Mg₂Si.")),
    c.ul(L("42.9° の小さなピークは MgO です。SEM / EDS で見た酸化した粒子と合います。", "The small peak at 42.9° is MgO. It agrees with the oxidized particles seen by SEM / EDS.")),
    c.ul(L("ピークの幅が広いのは、ミルで結晶子が小さくなったためです。", "The broad peaks come from small crystallites made by milling.")),
  ];
  // 装置の CSV から取り込んだ表、という見本（取り込み元を付けると、長い表は 7 行まで畳まれる。
  // fileId は付けない: 見本には素材の実体が無く、「元データが変わっています」の照合を走らせないため）
  const tableMeta = {
    [table.id]: {
      caption: L("XRD 測定データ（合成）", "XRD data (synthetic)"),
      source: {
        kind: "delimited-file",
        fileName: "ms3-xrd.csv",
        importedAt: "2026-04-15T10:00:00.000Z",
        options: { headerRow: 1, endRow: data.length + 1, delimiter: "comma", collapseConsecutive: false },
      },
    },
  };
  return makeDoc("xrd-scan", L("XRD 走査の報告：MS-3 粉末（見本）", "XRD scan report: MS-3 powder (sample)"), blocks, {}, { tableMeta }, "2026-04-15T10:00:00.000Z");
}

// ---- 3. 手順と来歴 ----
function procedure(L, ctx, lang) {
  const c = makeCtx("procedure");
  const k = "procedure";
  // 印の id は 1 つずつ別（同じ文字でも連番で分ける。再生成しても同じ値）
  let u = 0;
  const m = (t) => mark("material", `${k}${u++}`, t);
  const tl = (t) => mark("tool", `${k}${u++}`, t);
  const o = (t) => mark("output", `${k}${u++}`, t);
  const a = (t) => mark("attribute", `${k}${u++}`, t);
  // 手順の行は、言語ごとに文として組む（印を付けた断片を文の中に置く）
  const line = (ja, en) => c.line(...(lang === "ja" ? ja : en));
  const s1 = c.step(L("秤量", "Weighing"), [
    line(
      [m("Mg 粉末"), "、", m("Si 粉末"), "、", m("Sn 粉末"), " を ", tl("電子天秤"), " で、", a("Mg : Si : Sn = 2.00 : 0.98 : 0.02"), " のモル比で合計 10 g 秤量した。"],
      ["Weighed ", m("Mg powder"), ", ", m("Si powder"), " and ", m("Sn powder"), " on an ", tl("electronic balance"), " to 10 g in total at a molar ratio of ", a("Mg : Si : Sn = 2.00 : 0.98 : 0.02"), "."],
    ),
    line(
      [o("秤量済みの原料"), " を Ar 雰囲気のグローブボックスで容器に入れた。"],
      [o("Weighed raw powders"), " were put into a jar in an Ar glove box."],
    ),
  ]);
  const s2 = c.step(L("ボールミル", "Ball milling"), [
    line(
      [m("秤量済みの原料"), " を ", tl("遊星ボールミル"), " のジルコニア容器で、", a("300 rpm"), "、", a("10 時間"), " 粉砕した。"],
      ["Milled the ", m("weighed raw powders"), " in the zirconia jar of a ", tl("planetary ball mill"), " at ", a("300 rpm"), " for ", a("10 h"), "."],
    ),
    line(
      [o("MS-3 粉末"), " ができた。粒径は 0.3〜1 µm。"],
      [o("MS-3 powder"), " was obtained, with particles of 0.3 to 1 µm."],
    ),
  ]);
  const s3 = c.step(L("焼結", "Sintering"), [
    line(
      [m("MS-3 粉末"), " を ", tl("放電プラズマ焼結装置"), " で、", a("750 ℃"), "、", a("30 MPa"), "、", a("10 分"), " 焼結した。"],
      ["Sintered the ", m("MS-3 powder"), " in a ", tl("spark plasma sintering unit"), " at ", a("750 ℃"), " and ", a("30 MPa"), " for ", a("10 min"), "."],
    ),
    line(
      [o("焼結体（直径 10 mm）"), " ができた。相対密度は 96 %。"],
      [o("Sintered disk (10 mm diameter)"), " was obtained, with a relative density of 96 %."],
    ),
  ]);
  const s4 = c.step(L("評価", "Evaluation"), [
    line(
      [m("焼結体（直径 10 mm）"), " の相を ", tl("XRD 装置"), " で確かめ、", a("550 ℃"), " で熱電特性を測った。"],
      ["Checked the phases of the ", m("sintered disk (10 mm diameter)"), " with an ", tl("XRD instrument"), " and measured its thermoelectric properties at ", a("550 ℃"), "."],
    ),
    line([o("ZT = 0.42"), "（550 ℃）を得た。"], [o("ZT = 0.42"), " was obtained (at 550 ℃)."]),
  ]);
  const blocks = [
    c.callout("warning", L("このノートの画像・数値はすべて見本用に合成したものです（実際の測定ではありません）。", "Every image and number in this note is synthetic, made for this sample (not a real measurement).")),
    c.h(2, L("目的", "Purpose")),
    c.p(L("架空の Mg–Si–Sn 系材料 MS-3 を、粉末から焼結体まで作る手順の記録です。", "A record of making the fictional Mg–Si–Sn material MS-3, from powder to sintered body.")),
    c.p(L("材料・道具・条件・結果に印を付けておくと、手順どうしのつながりが来歴の図になります。", "Marking materials, tools, conditions and results turns the links between steps into a provenance graph.")),
    c.h(2, L("手順", "Steps")),
    s1,
    s2,
    s3,
    s4,
    c.h(2, L("考察", "Discussion")),
    c.p(L("ZT は 0.42 でした。次は、ミル時間を 15 時間にして、同じ手順をくり返します。", "ZT was 0.42. Next I will repeat the same steps with a 15 h milling time.")),
  ];
  const provLinks = [[s2, s1], [s3, s2], [s4, s3]].map(([src, tgt], i) => ({
    id: `link-${uid(k, "link", String(i))}`,
    sourceBlockId: src.id,
    targetBlockId: tgt.id,
    type: "informed_by",
    layer: "prov",
    createdBy: "system",
  }));
  return makeDoc(k, L("実験手順の記録：MS-3 を作る（見本）", "Experiment steps: making MS-3 (sample)"), blocks, {}, { provLinks }, "2026-04-10T08:00:00.000Z");
}

// ---- 4. 計算 ----
function calcNote(L, ctx) {
  const c = makeCtx("calc");
  const tableName = L("配合表", "Mix table");
  const colMol = L("モル比", "Molar ratio");
  const colM = L("式量 (g/mol)", "Molar mass (g/mol)");
  const colMass = L("質量", "Mass");
  const table = c.table([
    [L("原料", "Material"), colMol, colM, colMass],
    ["Mg", "2.00", "24.305", ctx.calc.mass[0]],
    ["Si", "0.98", "28.086", ctx.calc.mass[1]],
    ["Sn", "0.02", "118.71", ctx.calc.mass[2]],
  ]);
  const calcBlock = c.calc({
    name: L("原料の質量", "Mass of each material"),
    source: ctx.calc.source,
    results: JSON.stringify(ctx.calc.lines),
    targets: JSON.stringify({ mass: { tableBlockId: table.id, column: colMass } }),
  });
  const blocks = [
    c.callout("warning", L("このノートの画像・数値はすべて見本用に合成したものです（実際の測定ではありません）。", "Every image and number in this note is synthetic, made for this sample (not a real measurement).")),
    c.h(2, L("目的", "Purpose")),
    c.p(L("MS-3 を合計 10 g 作るために、Mg・Si・Sn の質量を求めます。", "Find the masses of Mg, Si and Sn needed to make 10 g of MS-3.")),
    c.h(2, L("配合表", "Mix table")),
    c.p(L("モル比と式量を表に入れます。「質量」の列は、下の計算ブロックが書き込みます。", "The molar ratio and the molar mass go in the table. The Mass column is filled in by the calculation block below.")),
    table,
    c.h(2, L("計算", "Calculation")),
    c.p(L("計算ブロックは、表の列を読んで質量を出します。表の値を変えると、結果も変わります。", "The calculation block reads columns of the table and works out the masses. Change a value in the table and the result follows.")),
    calcBlock,
    c.h(2, L("メモ", "Notes")),
    c.ul(L("合計が 10 g になることを確かめました（「合計の確認」の値）。", "The total comes to 10 g (the Total check value).")),
    c.ul(L("Sn は 0.3 g と少ないので、秤量の誤差に注意します。", "Sn is only 0.3 g, so I need to watch the weighing error.")),
  ];
  const tableMeta = { [table.id]: { caption: tableName } };
  return makeDoc("calc", L("配合の計算：MS-3 を 10 g 作る（見本）", "Mix calculation: making 10 g of MS-3 (sample)"), blocks, {}, { tableMeta }, "2026-04-09T08:30:00.000Z");
}

// ---- 5. Python ----
function pythonNote(L) {
  const c = makeCtx("python");
  const code = L(
    `# 回折ピークの位置から、立方晶の格子定数 a を求める
import math

wavelength = 1.5406  # Cu Kα 線の波長（Å）

# (h, k, l) と、測った 2θ（°）
peaks = [
    ((1, 1, 1), 24.26),
    ((2, 2, 0), 40.14),
    ((3, 1, 1), 47.46),
    ((4, 0, 0), 58.07),
]

values = []
for (h, k, l), two_theta in peaks:
    theta = math.radians(two_theta / 2)
    d = wavelength / (2 * math.sin(theta))          # ブラッグの式
    a = d * math.sqrt(h * h + k * k + l * l)         # 立方晶の d と a の関係
    values.append(a)
    print(f"({h}{k}{l})  2θ = {two_theta:.2f}°  a = {a:.4f} Å")

mean = sum(values) / len(values)
print(f"平均 a = {mean:.4f} Å")
`,
    `# Find the cubic lattice constant a from the positions of the diffraction peaks
import math

wavelength = 1.5406  # wavelength of Cu K-alpha (Å)

# (h, k, l) and the measured 2θ (degrees)
peaks = [
    ((1, 1, 1), 24.26),
    ((2, 2, 0), 40.14),
    ((3, 1, 1), 47.46),
    ((4, 0, 0), 58.07),
]

values = []
for (h, k, l), two_theta in peaks:
    theta = math.radians(two_theta / 2)
    d = wavelength / (2 * math.sin(theta))          # Bragg's law
    a = d * math.sqrt(h * h + k * k + l * l)         # d and a for a cubic cell
    values.append(a)
    print(f"({h}{k}{l})  2θ = {two_theta:.2f}°  a = {a:.4f} Å")

mean = sum(values) / len(values)
print(f"mean a = {mean:.4f} Å")
`,
  );
  const table = c.table([
    ["(hkl)", "2θ (°)"],
    ["(111)", "24.26"],
    ["(220)", "40.14"],
    ["(311)", "47.46"],
    ["(400)", "58.07"],
  ]);
  const blocks = [
    c.callout("warning", L("このノートの画像・数値はすべて見本用に合成したものです（実際の測定ではありません）。", "Every image and number in this note is synthetic, made for this sample (not a real measurement).")),
    c.h(2, L("目的", "Purpose")),
    c.p(L("XRD のピーク位置から、MS-3 の格子定数を求めます。", "Find the lattice constant of MS-3 from the XRD peak positions.")),
    c.h(2, L("ピーク位置", "Peak positions")),
    c.p(L("XRD 走査の報告（別ノート）で読んだ 4 本のピークです。", "These are the four peaks read in the XRD scan report (another note).")),
    table,
    c.h(2, L("解析", "Analysis")),
    c.p(L("下の Python ブロックで計算します。実行ボタンを押すと、結果がブロックの下に出ます。実行するのは利用者です。", "The Python block below does the calculation. Press Run and the output appears under the block. Only you run it.")),
    c.python(code),
    c.h(2, L("メモ", "Notes")),
    c.ul(L("4 本のピークの a が近い値なら、立方晶として矛盾しません。", "If a is close for all four peaks, a cubic cell is consistent.")),
    c.ul(L("a の値は、ミル時間を変えた試料と比べます。", "I will compare a with samples milled for other times.")),
  ];
  const tableMeta = { [table.id]: { caption: L("ピーク位置（合成）", "Peak positions (synthetic)") } };
  // Python ブロックは、v0.195.0 より後に足した形（版 7）
  return makeDoc("python", L("格子定数を求める：MS-3（見本）", "Finding the lattice constant: MS-3 (sample)"), blocks, {}, { tableMeta }, "2026-04-16T09:00:00.000Z", 7);
}

// ---- 6. 式と図 ----
function mathDiagram(L) {
  const c = makeCtx("math-diagram");
  const diagram = L(
    `flowchart LR
  A["秤量"] --> B["ボールミル"]
  B --> C["焼結"]
  C --> D["評価"]
  D --> E{"ZT は目標以上?"}
  E -- "はい" --> F["完了"]
  E -- "いいえ" --> B`,
    `flowchart LR
  A["Weighing"] --> B["Ball milling"]
  B --> C["Sintering"]
  C --> D["Evaluation"]
  D --> E{"ZT at or above target?"}
  E -- "yes" --> F["Done"]
  E -- "no" --> B`,
  );
  const blocks = [
    c.callout("warning", L("このノートの画像・数値はすべて見本用に合成したものです（実際の測定ではありません）。", "Every image and number in this note is synthetic, made for this sample (not a real measurement).")),
    c.h(2, L("目的", "Purpose")),
    c.p(L("MS-3 の性能を表す式と、作る工程の流れを 1 つのノートにまとめます。", "Put the formula that describes the performance of MS-3 and the flow of making it in one note.")),
    c.h(2, L("性能指数", "Figure of merit")),
    c.p(L("熱電材料の性能は、無次元の性能指数 ", "The performance of a thermoelectric material is given by the dimensionless figure of merit "), M("ZT"), L(" で表します。大きいほどよい材料です。", ". The larger, the better.")),
    c.math("ZT = \\frac{S^{2}\\sigma T}{\\kappa}"),
    c.columns(
      [
        c.h(3, L("記号", "Symbols")),
        c.ul(M("S"), L("：ゼーベック係数（V/K）", ": Seebeck coefficient (V/K)")),
        c.ul(M("\\sigma"), L("：電気伝導率（S/m）", ": electrical conductivity (S/m)")),
        c.ul(M("T"), L("：絶対温度（K）", ": absolute temperature (K)")),
        c.ul(M("\\kappa"), L("：熱伝導率（W/m/K）", ": thermal conductivity (W/m/K)")),
      ],
      [
        c.h(3, L("関連する式", "Related formulas")),
        c.p(L("出力因子（分子の部分）", "Power factor (the numerator part)")),
        c.math("PF = S^{2}\\sigma"),
        c.p(L("熱伝導率は、電子と格子の和", "Thermal conductivity is the sum of electrons and lattice")),
        c.math("\\kappa = \\kappa_{e} + \\kappa_{l}"),
      ],
    ),
    c.h(2, L("工程の流れ", "Process flow")),
    c.p(L("ZT が目標に届かなければ、ミルの条件を変えてやり直します。", "If ZT does not reach the target, change the milling conditions and start again.")),
    c.diagram(diagram),
    c.h(2, L("メモ", "Notes")),
    c.ul(L("今回の MS-3 は ZT = 0.42（550 ℃）で、目標の 0.6 に届いていません。", "MS-3 gave ZT = 0.42 (at 550 ℃), short of the target of 0.6.")),
    c.ul(L("κ を下げるには、粒径を小さくして格子の熱伝導を抑える手があります。", "To lower κ, smaller grains can suppress the lattice thermal conductivity.")),
  ];
  return makeDoc("math-diagram", L("式と工程の図：MS-3 の性能指数（見本）", "Formulas and process diagram: figure of merit of MS-3 (sample)"), blocks, {}, {}, "2026-04-17T09:00:00.000Z");
}

// ---- 7. 論文の読書メモ ----
function reading(L) {
  const c = makeCtx("reading");
  const blocks = [
    c.callout("warning", L("これは架空の論文についての見本のメモです。論文も数値もすべて作ったもので、実在のものではありません。", "This is a sample memo about a fictional paper. The paper and every number are made up and do not exist.")),
    c.h(2, L("読んだもの", "What I read")),
    c.p(L("架空の論文「Sn 置換した Mg–Si 系材料の粒径と熱伝導率」（架空）", "A fictional paper, \"Grain size and thermal conductivity of Sn-substituted Mg–Si materials\" (fictional)")),
    c.p(L("読んだ日：2026-04-18　　目的：MS-3 の κ を下げる手がかりを探す", "Read on: 2026-04-18    Aim: find a way to lower κ of MS-3")),
    c.h(2, L("要点", "Key points")),
    c.quote(L("粒径を 1 µm から 0.3 µm に小さくすると、室温の格子熱伝導率が約 4 割下がった。", "Reducing the grain size from 1 µm to 0.3 µm lowered the lattice thermal conductivity at room temperature by about 40 %.")),
    c.ul(L("Sn は 2 % 置換が最もよく、それ以上では第 2 相が出る。", "2 % Sn substitution is best; above that a second phase appears.")),
    c.ul(L("焼結の温度が高すぎると粒が育ち、効果が消える。", "If the sintering temperature is too high, the grains grow and the effect is lost.")),
    c.ul(L("ZT は 550 ℃ で最大になる。", "ZT peaks at 550 ℃.")),
    c.callout("info", L("MS-3 の Sn 置換は 2 %、焼結は 750 ℃ です。この論文の言う範囲に入っています。", "MS-3 uses 2 % Sn and sintering at 750 ℃. Both are inside the range this paper recommends.")),
    c.h(2, L("自分の実験に使うこと", "What to use in my experiments")),
    c.check(true, L("Sn 置換は 2 % のまま変えない", "Keep Sn substitution at 2 %")),
    c.check(true, L("粒径を SEM で確かめる（見本：SEM / EDS の観察報告）", "Check the grain size by SEM (see the SEM / EDS report sample)")),
    c.check(false, L("焼結温度を 700 ℃・750 ℃・800 ℃ で比べる", "Compare sintering at 700, 750 and 800 ℃")),
    c.check(false, L("ミル時間を 15 時間にして κ を測る", "Mill for 15 h and measure κ")),
    c.h(2, L("補足", "Side notes")),
    c.toggle([L("用語メモ（クリックで開く）", "Glossary (click to open)")], [
      c.p(B(L("格子熱伝導率", "Lattice thermal conductivity")), L("：結晶の振動（フォノン）が運ぶ熱。粒界で散乱されると下がります。", ": heat carried by crystal vibrations (phonons). It drops when phonons are scattered at grain boundaries.")),
      c.p(B(L("第 2 相", "Second phase")), L("：主な相とは別に出る相。ここでは Sn を入れすぎたときの析出物です。", ": a phase that appears besides the main one. Here it is a precipitate when too much Sn is added.")),
    ]),
    c.h(2, L("疑問", "Questions")),
    c.ul(L("0.3 µm より小さくすると、さらに κ は下がるのか。", "Does κ fall further below 0.3 µm?")),
    c.ul(L("粒径を小さくすると、電気伝導率はどれだけ落ちるのか。", "How much does electrical conductivity drop with smaller grains?")),
  ];
  return makeDoc("reading", L("論文メモ：Sn 置換した Mg–Si 系材料の粒径と熱伝導率（架空の論文）", "Paper memo: grain size and thermal conductivity of Sn-substituted Mg–Si materials (fictional paper)"), blocks, {}, {}, "2026-04-18T20:00:00.000Z");
}

/** 1 つの言語のノート一式。順番は notes.json と同じ */
export function buildNotes(lang, ctx) {
  const L = (ja, en) => (lang === "ja" ? ja : en);
  return {
    "sem-eds": semEds(L, ctx),
    "xrd-scan": xrdScan(L, ctx),
    procedure: procedure(L, ctx, lang),
    calc: calcNote(L, ctx),
    python: pythonNote(L, ctx),
    "math-diagram": mathDiagram(L, ctx),
    reading: reading(L, ctx),
  };
}

/** 計算ブロックの式（言語ごと）と、評価に渡す表の中身。build.mjs が評価して結果を ctx.calc に入れる */
export function calcInputs(lang) {
  const L = (ja, en) => (lang === "ja" ? ja : en);
  const tableName = L("配合表", "Mix table");
  const colMol = L("モル比", "Molar ratio");
  const colM = L("式量 (g/mol)", "Molar mass (g/mol)");
  const source = L(
    `total = 10 g  # 目標の全質量
# 配合表の列を読む
mol = col("${tableName}", "${colMol}")  # ${colMol}
M = col("${tableName}", "${colM}")  # ${colM}
# 質量 = モル比 × 式量を、合計が 10 g になるよう割り振る
w = mol .* M  # モル比 × 式量
mass = round(w / sum(w) * total / 1 g, 3) g  # 質量
sum(mass)  # 合計の確認`,
    `total = 10 g  # Target total mass
# Read the columns of the mix table
mol = col("${tableName}", "${colMol}")  # ${colMol}
M = col("${tableName}", "${colM}")  # ${colM}
# Mass = molar ratio x molar mass, scaled so the total is 10 g
w = mol .* M  # Ratio x molar mass
mass = round(w / sum(w) * total / 1 g, 3) g  # Mass
sum(mass)  # Total check`,
  );
  return {
    source,
    tables: {
      [tableName]: {
        headers: [L("原料", "Material"), colMol, colM],
        body: [
          ["Mg", "2.00", "24.305"],
          ["Si", "0.98", "28.086"],
          ["Sn", "0.02", "118.71"],
        ],
      },
    },
    exportNames: ["mass"],
  };
}
