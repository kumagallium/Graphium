// Mermaid の図を描く共通の部品（ノートの diagram ブロックとチャットの回答の両方が使う）
//
// 他人のノートや LLM の出力を描くため、守りをここ 1 か所に集める。
// mermaid には、図の中からの HTML / CSS の差し込みや無限ループの穴が繰り返し出ている。
//   1. mermaid は最初の描画まで読み込まない。専用 bundle（lib/mermaid-frame-entry.ts）として別ファイルになり、
//      最初の描画のときだけ、CSP の付いた見えない iframe の中で読まれる
//   2. mermaid は描画の間、SVG を生きた DOM に置いて測る。その間に画像・CSS の url() などが外へ読み込みに
//      行く穴がある。書き方は多すぎて字面では塞げないので、mermaid を丸ごと「外への読み込みを全部止める
//      CSP」を付けた同一オリジンの iframe の中で動かし、止めた件数を blockedExternal で知らせる
//   3. initialize は strict・文字数と辺の上限・htmlLabels なし。図の文から設定を変えられないよう
//      secure に設定のキーを足し、文の側でも frontmatter と %%{ }%% の指示を取り除く。設定は親が作って枠へ渡す
//   4. 描いた SVG はページの DOM に差し込まない。data URL にして <img> で表示する
//      （画像として表示した SVG は、スクリプトも外への読み込みも動かない）
//   5. 描画は 1 つずつ直列。同じ文の結果は覚える（上限付き）。固まる大きな文は描かない（上限。同じスレッドなので
//      上限でしか抑えられない）。時間切れのときは枠を捨てて作り直す
//   6. 失敗は短い文字列で返す（呼び出し側が文字として出す。HTML としては解釈しない）

import { createFrameHandler, type FrameMermaid } from "./mermaid-frame-core";

/** 文の長さの上限（文字数）。mermaid の maxTextSize と同じ。大きな文は描画が分単位で固まる図の種類がある */
export const MERMAID_MAX_SOURCE_CHARS = 8000;
/** 文の行数の上限 */
export const MERMAID_MAX_LINES = 300;
/** 文の数の上限（改行と `;` で区切った空でない片の数） */
export const MERMAID_MAX_STATEMENTS = 300;
/** 描画が重い図の種類の行数の上限 */
export const MERMAID_HEAVY_MAX_LINES = 120;
/** 描画が重い図の種類の文の数の上限 */
export const MERMAID_HEAVY_MAX_STATEMENTS = 120;
/** mindmap の行数の上限（子 148 個で 1 秒を超える） */
export const MERMAID_MINDMAP_MAX_LINES = 100;
/** block-beta の上限: トークン数・space:N の合計・columns の値（space 幅の合計に比例して二乗的に遅い） */
export const MERMAID_BLOCK_MAX_TOKENS = 120;
export const MERMAID_BLOCK_MAX_SPACE = 100;
export const MERMAID_BLOCK_MAX_COLUMNS = 50;
/** venn-beta の行数の上限（100 行で十数秒固まる） */
export const MERMAID_VENN_MAX_LINES = 40;
/** 描いた SVG の大きさの上限（文字数）。超えたら捨てる */
export const MERMAID_MAX_SVG_CHARS = 2_000_000;
/** 覚えておく結果の合計の文字数の上限 */
const CACHE_TOTAL_CHARS = 16_000_000;
/** 辺の数の上限 */
const MERMAID_MAX_EDGES = 150;
/** 結果を覚えておく件数の上限 */
const CACHE_LIMIT = 50;
/** 1 回の描画を待つ上限（ms）。固まってもあとの図を止めない */
const RENDER_TIMEOUT_MS = 20000;
/** エラーの文の長さの上限 */
const MAX_ERROR_CHARS = 200;

export type MermaidTheme = "light" | "dark";

export type MermaidRenderResult =
  | {
      ok: true;
      /** <img src> にそのまま使える data URL */
      dataUrl: string;
      /** 図の大きさ（viewBox から。取れなければ null） */
      width: number | null;
      height: number | null;
      /** 描く間に、枠の CSP が外への読み込みを 1 件以上止めた（図は出す。画面は「外部の画像は読み込んでいません」を添える） */
      blockedExternal?: boolean;
    }
  | {
      ok: false;
      /** tooLarge: 文や図が上限を超えた / failed: 描けなかった */
      reason: "tooLarge" | "failed";
      /** failed のときの短いエラー文（文字として出す） */
      message: string;
      /** 外部の画像を止めたせいで描けなかった（画面は「外部の画像は読み込んでいません」の案内を出す） */
      blockedExternal?: boolean;
    };

/** 先頭の BOM */
const BOM = /^\uFEFF/g;

/**
 * 図の文から削る「設定を変える書き方」。この順で、変わらなくなるまで当てる。
 * 行番号の引き直し（mermaidSourceLine）も同じ並びを使う
 */
const CONFIG_PATTERNS = [
  /^\s*---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/g,
  /%%\{[\s\S]*?\}%%/g,
  // 閉じ }%% が無い指示は mermaid では文末まで続く（directiveRegex は閉じが省略可能）。文末まで消す
  /%%\{[\s\S]*$/g,
];

/**
 * 図の文から設定を変える書き方を取り除く。
 *   - 先頭の frontmatter（--- で囲んだ config: など）
 *   - %%{ ... }%% の指示（init / initialize / wrap など。複数行も）
 * 取り除いた結果に新しく指示が現れることがあるので、変わらなくなるまで繰り返す。
 */
export function stripMermaidConfig(source: string): string {
  // 改行は \r\n・\r・U+2028・U+2029 も \n にそろえる（mermaid は \r だけの改行も改行として読む）
  let text = normalizeNewlines(source).replace(BOM, "");
  // 変わらなくなるまで繰り返す（除去は文を縮めるだけなので必ず止まる）
  for (;;) {
    const before = text;
    for (const pattern of CONFIG_PATTERNS) text = text.replace(pattern, "");
    if (text.length >= before.length) break;
  }
  return text;
}

/**
 * 解析器の言う行番号（1 始まり）を、書いた文の行番号に直す。
 *
 * 解析器が数えるのは、削ったあとの文の行。どの文字が書いた文の何行目かを控えながら、
 * 描画の前（stripMermaidConfig）と解析器の中（mermaid の注釈の除去など）と同じ順で削って引き直す。
 */
export function mermaidSourceLine(source: string, parsedLine: number): number {
  let text = normalizeNewlines(source);
  let lines: number[] = [];
  for (let i = 0, line = 1; i < text.length; i++) {
    lines.push(line);
    if (text[i] === "\n") line++;
  }
  const cut = (pattern: RegExp) => {
    let kept = "";
    let keptLines: number[] = [];
    let from = 0;
    const keep = (to: number) => {
      kept += text.slice(from, to);
      keptLines = keptLines.concat(lines.slice(from, to));
    };
    for (const match of text.matchAll(pattern)) {
      keep(match.index);
      from = match.index + match[0].length;
    }
    keep(text.length);
    text = kept;
    lines = keptLines;
  };

  cut(BOM);
  for (;;) {
    const before = text.length;
    for (const pattern of CONFIG_PATTERNS) cut(pattern);
    if (text.length >= before) break;
  }
  // mermaid の cleanupComments と同じ: %% の注釈の行は前の空行ごと落ち、文の先頭の空白も落ちる
  cut(/^\s*%%(?!\{)[^\n]+\n?/gm);
  cut(/^\s+/g);
  // flowchart の解析器は、} の後ろの空行も詰めてから数える
  if (/^(flowchart|graph|swimlane)/.test(diagramKind(text))) cut(/(?<=\})\s*(?=\n)/g);

  let start = 0;
  for (let n = 1; n < parsedLine && start < text.length; n++) {
    const next = text.indexOf("\n", start);
    start = next < 0 ? text.length : next + 1;
  }
  // 文の終わりより後ろを指されたら、書いた最後の行にする
  return lines[start] ?? lines[lines.length - 1] ?? parsedLine;
}

/** 改行（\r\n・\r・\n・U+2028・U+2029）を \n にそろえる */
export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n|[\r\u2028\u2029]/g, "\n");
}

/** 描画が重い図の種類（先頭の語）。文の数の上限を低くする */
const HEAVY_KINDS = /^(mindmap|block(?:-beta)?|erDiagram|classDiagram(?:-v2)?|stateDiagram(?:-v2)?|gitGraph|architecture(?:-beta)?|C4\w*|packet(?:-beta)?|sankey(?:-beta)?|kanban|treemap(?:-beta)?|requirementDiagram)\b/i;

/** 図の種類（コメント・空行を飛ばした最初の行の先頭の語。小文字）。無ければ "" */
export function diagramKind(cleaned: string): string {
  for (const line of cleaned.split("\n")) {
    const t = line.trim();
    if (t === "" || t.startsWith("%%")) continue;
    return (/^[A-Za-z][\w-]*/.exec(t)?.[0] ?? "").toLowerCase();
  }
  return "";
}

/** 先頭の語（コメント・空行を飛ばした最初の行）が重い図の種類か */
export function isHeavyDiagram(cleaned: string): boolean {
  for (const line of cleaned.split("\n")) {
    const t = line.trim();
    if (t === "" || t.startsWith("%%")) continue;
    return HEAVY_KINDS.test(t);
  }
  return false;
}

/**
 * 文の数。改行（\r・U+2028・U+2029 も）と `;` で区切った、空でない片の数。
 * 1 行に `;` で何百も詰めた文（`n0;n1;n2;…`）は、行数では少なく見えても描画は文の数に比例して重くなる。
 */
export function countStatements(text: string): number {
  let n = 0;
  for (const piece of normalizeNewlines(text).split(/[\n;]/)) if (piece.trim() !== "") n += 1;
  return n;
}

/** block-beta の入力の重さ: 空白区切りのトークン数・space:N の N の合計・columns の最大値 */
export function blockWeight(cleaned: string): { tokens: number; space: number; columns: number } {
  const body = cleaned.split("\n").slice(1).join("\n");
  let space = 0;
  for (const m of body.matchAll(/\bspace\s*:\s*(\d+)/gi)) space += Number(m[1]);
  let columns = 0;
  for (const m of body.matchAll(/\bcolumns\s+(\d+)/gi)) columns = Math.max(columns, Number(m[1]));
  return { tokens: (body.match(/\S+/g) ?? []).length, space, columns };
}

/**
 * 文が大きすぎるか。描画は同じスレッドで走り、時間切れでは止められないので、描く前に止める。
 * 文字数・行数・文の数（`;` 区切りも）・重い図の種類の上限・図の種類ごとの上限（venn / mindmap / block）。
 * 改行は \r\n・\r・U+2028・U+2029 も数える。
 */
export function isTooLargeSource(source: string, cleaned: string = source): boolean {
  if (source.length > MERMAID_MAX_SOURCE_CHARS) return true;
  const text = normalizeNewlines(cleaned);
  const lines = text.split("\n").length;
  if (lines > MERMAID_MAX_LINES) return true;
  const statements = countStatements(text);
  if (statements > MERMAID_MAX_STATEMENTS) return true;
  const kind = diagramKind(text);
  if (lines > MERMAID_VENN_MAX_LINES && /^venn(?:-beta)?$/.test(kind)) return true;
  if (lines > MERMAID_MINDMAP_MAX_LINES && kind === "mindmap") return true;
  if (/^block(?:-beta)?$/.test(kind)) {
    const w = blockWeight(text);
    if (w.tokens > MERMAID_BLOCK_MAX_TOKENS || w.space > MERMAID_BLOCK_MAX_SPACE || w.columns > MERMAID_BLOCK_MAX_COLUMNS) return true;
  }
  return (lines > MERMAID_HEAVY_MAX_LINES || statements > MERMAID_HEAVY_MAX_STATEMENTS) && isHeavyDiagram(text);
}

/** SVG の文字列 → data URL（<img> 用） */
export function svgToDataUrl(svg: string): string {
  // 孤立サロゲートは encodeURIComponent が throw する。U+FFFD に置き換えてから符号化する
  const withWellFormed = svg as string & { toWellFormed?: () => string };
  const wellFormed = typeof withWellFormed.toWellFormed === "function"
    ? withWellFormed.toWellFormed()
    : svg.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD");
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(wellFormed)}`;
}

/** SVG の viewBox から図の大きさを取る（取れなければ null） */
export function svgViewBoxSize(svg: string): { width: number; height: number } | null {
  const m = /viewBox="\s*[-\d.eE]+[\s,]+[-\d.eE]+[\s,]+([\d.eE]+)[\s,]+([\d.eE]+)\s*"/.exec(svg);
  if (!m) return null;
  const width = Number(m[1]);
  const height = Number(m[2]);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  return { width, height };
}

/** エラーを短い 1 つの文字列にする（改行と見えない文字を除く） */
export function shortErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const oneLine = raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return oneLine.length > MAX_ERROR_CHARS ? `${oneLine.slice(0, MAX_ERROR_CHARS)}…` : oneLine;
}

/** 図の中の指示で変えさせない設定のキー（mermaid 既定の secure に足す） */
const SECURE_KEYS = [
  "secure",
  "securityLevel",
  "startOnLoad",
  "maxTextSize",
  "maxEdges",
  "suppressErrorRendering",
  "themeCSS",
  "themeVariables",
  "fontFamily",
  "htmlLabels",
  "flowchart",
  "theme",
  "darkMode",
  "look",
];

/** mermaid に渡す設定（アプリの見た目に合わせる） */
export function buildMermaidConfig(theme: MermaidTheme): Record<string, unknown> {
  return {
    startOnLoad: false,
    securityLevel: "strict",
    maxTextSize: MERMAID_MAX_SOURCE_CHARS,
    maxEdges: MERMAID_MAX_EDGES,
    htmlLabels: false,
    flowchart: { htmlLabels: false },
    suppressErrorRendering: true,
    theme: theme === "dark" ? "dark" : "default",
    fontFamily: "ui-sans-serif, system-ui, -apple-system, sans-serif",
    secure: SECURE_KEYS,
  };
}

/**
 * 図の配色。アプリが暗い表示でも明るいまま（チャートと同じく「白い紙の上の図」として扱う）。
 * 描いた SVG は印刷・Word の書き出しにもそのまま載るので、画面の明暗を持ち込まない。
 */
export function currentMermaidTheme(): MermaidTheme {
  return "light";
}

// ── 状態（モジュール内に 1 つ） ──

/** 枠（描画の受け口）。既定は iframe の中の mermaid。テストは擬したものに差し替える */
export type FrameRenderer = {
  render(source: string, config: Record<string, unknown>): Promise<{ svg: string; blocked?: boolean }>;
  /** 枠を捨てる（時間切れのあと、固まった枠へ次を送らない） */
  dispose(): void;
};
export type FrameFactory = () => Promise<FrameRenderer>;

/** 枠の中の文書に入れる CSP。専用 bundle（同じオリジンの script）と、data: / blob: の画像・フォントと、インライン style だけ許す */
export const MERMAID_FRAME_CSP =
  "default-src 'none'; script-src 'self'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'";

/** 枠が「準備できた」を知らせるのを待つ上限（ms） */
const FRAME_READY_TIMEOUT_MS = 15000;

type FrameMessage =
  | { type: "ready" }
  | { type: "result"; id: number; svg: string; blocked: boolean }
  | { type: "error"; id: number; message: string; blocked: boolean };

/** 枠が返した描画の失敗（外部の画像を止めたせいかどうかを持つ） */
export class FrameRenderError extends Error {
  constructor(message: string, readonly blocked: boolean) {
    super(message);
  }
}

/** 既定の枠: 同一オリジンの見えない iframe（about:blank。sandbox は付けない）に CSP を入れ、専用 bundle を読ませる */
const createIframeRenderer: FrameFactory = async () => {
  if (typeof document === "undefined" || !document.body) throw new Error("no document");
  const { default: frameUrl } = await import("./mermaid-frame-url");
  const iframe = document.createElement("iframe");
  // display:none にしない（配置の計算が要る）。画面の外に置き、見えず・触れず・読み上げない
  iframe.setAttribute("aria-hidden", "true");
  iframe.tabIndex = -1;
  iframe.title = "";
  // popup・フォーム・top のナビゲーションを止める（スクリプトと同じオリジンは保つ。親が文書に書き、postMessage で話すため）
  iframe.setAttribute("sandbox", "allow-scripts allow-same-origin");
  iframe.style.cssText =
    "position:fixed;left:-10000px;top:0;width:1200px;height:800px;border:0;visibility:hidden;pointer-events:none;";
  document.body.appendChild(iframe);
  const win = iframe.contentWindow;
  const doc = iframe.contentDocument;
  if (!win || !doc) {
    iframe.remove();
    throw new Error("frame unavailable");
  }

  let nextId = 0;
  const pending = new Map<number, { resolve: (v: { svg: string; blocked: boolean }) => void; reject: (e: Error) => void }>();
  let readyResolve: () => void = () => {};
  let readyReject: (e: Error) => void = () => {};
  const ready = new Promise<void>((resolve, reject) => { readyResolve = resolve; readyReject = reject; });

  const onMessage = (event: MessageEvent) => {
    // この枠の window からだけ受ける
    if (event.source !== win || event.origin !== window.origin) return;
    const data = event.data as FrameMessage | null;
    if (!data || typeof data !== "object") return;
    if (data.type === "ready") {
      readyResolve();
    } else if (data.type === "result" && typeof data.svg === "string") {
      const p = pending.get(data.id);
      pending.delete(data.id);
      p?.resolve({ svg: data.svg, blocked: data.blocked === true });
    } else if (data.type === "error") {
      const p = pending.get(data.id);
      pending.delete(data.id);
      p?.reject(new FrameRenderError(String(data.message ?? ""), data.blocked === true));
    }
  };
  window.addEventListener("message", onMessage);

  const dispose = () => {
    window.removeEventListener("message", onMessage);
    iframe.remove();
    for (const p of pending.values()) p.reject(new Error("frame disposed"));
    pending.clear();
  };

  // CSP は、専用 bundle を読ませる前に入れる（入れたあとの読み込みから効く）
  const meta = doc.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = MERMAID_FRAME_CSP;
  doc.head.appendChild(meta);
  const script = doc.createElement("script");
  script.type = "module";
  script.src = new URL(frameUrl, window.location.href).href;
  // 専用 bundle が読めない（オフライン・配信の失敗）ときは、15 秒待たずにすぐ失敗にする
  script.addEventListener("error", () => readyReject(new Error("frame bundle failed to load")));
  doc.head.appendChild(script);
  try {
    await withTimeout(ready, FRAME_READY_TIMEOUT_MS);
  } catch (err) {
    dispose();
    throw err;
  }

  return {
    render(source, config) {
      return new Promise((resolve, reject) => {
        nextId += 1;
        pending.set(nextId, { resolve, reject });
        win.postMessage({ type: "render", id: nextId, source, config }, window.origin);
      });
    },
    dispose,
  };
};

let factory: FrameFactory = createIframeRenderer;
let renderer: Promise<FrameRenderer> | null = null;
let queue: Promise<unknown> = Promise.resolve();
const cache = new Map<string, MermaidRenderResult>();
let cacheChars = 0;

/** テスト用: 擬した mermaid（initialize / render）を、枠の受け口の本体（createFrameHandler）の上に載せた枠にする */
function frameFromMermaid(mermaid: FrameMermaid): FrameRenderer {
  const handle = createFrameHandler(mermaid, () => 0, () => Promise.resolve());
  let nextId = 0;
  return {
    async render(source, config) {
      nextId += 1;
      const res = await handle({ type: "render", id: nextId, source, config });
      if (res.type === "result") return { svg: res.svg, blocked: res.blocked };
      throw res.type === "error" ? new FrameRenderError(res.message, res.blocked) : new Error("unexpected");
    },
    dispose() {},
  };
}

/** テスト用: 状態を戻し、枠を差し替える（擬した mermaid を返す読み込み関数。新しい枠を作るたびに呼ばれる） */
export function __resetMermaidRenderForTest(testLoader?: () => Promise<FrameMermaid>): void {
  void renderer?.then((r) => r.dispose(), () => {});
  factory = testLoader ? async () => frameFromMermaid(await testLoader()) : createIframeRenderer;
  renderer = null;
  queue = Promise.resolve();
  cache.clear();
  cacheChars = 0;
}

/** テスト用: 枠の工場そのものを差し替える（FrameRenderError を返す枠など） */
export function __setMermaidFrameFactoryForTest(testFactory: FrameFactory): void {
  __resetMermaidRenderForTest();
  factory = testFactory;
}

/** テスト用: 覚えている件数 */
export function __mermaidCacheSizeForTest(): number {
  return cache.size;
}

function sizeOf(value: MermaidRenderResult): number {
  return value.ok ? value.dataUrl.length : value.message.length + 64;
}

/** 件数と合計の文字数の両方で制限し、古いものから捨てる */
function remember(key: string, value: MermaidRenderResult): void {
  const old = cache.get(key);
  if (old) {
    cache.delete(key);
    cacheChars -= sizeOf(old);
  }
  cache.set(key, value);
  cacheChars += sizeOf(value);
  while (cache.size > CACHE_LIMIT || cacheChars > CACHE_TOTAL_CHARS) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = cache.get(oldestKey);
    cache.delete(oldestKey);
    if (oldest) cacheChars -= sizeOf(oldest);
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); },
    );
  });
}

/** 図の種類ごとの chunk の読み込み失敗（オフライン・配信の失敗）。決定的な失敗ではないので覚えない */
const TRANSIENT_MESSAGE = /dynamically imported module|importing a module script failed|load failed|failed to fetch|networkerror/i;

/** 描いた結果と、覚えてよいか。読み込みの失敗・時間切れは覚えない（次は描き直せるように）。構文エラーなど決定的な失敗だけ覚える */
async function renderOne(source: string, theme: MermaidTheme): Promise<{ result: MermaidRenderResult; cacheable: boolean }> {
  try {
    if (!renderer) renderer = factory();
    let frame: FrameRenderer;
    try {
      frame = await renderer;
    } catch (err) {
      renderer = null; // 枠が作れなかったことは覚えない（次の描画でやり直す）
      throw err;
    }
    let out: { svg: string; blocked?: boolean };
    try {
      out = await withTimeout(frame.render(source, buildMermaidConfig(theme)), RENDER_TIMEOUT_MS);
    } catch (err) {
      // 時間切れ（固まった枠）は捨てて作り直す。次の描画を固まった枠に送らない
      if (err instanceof Error && err.message === "timeout") {
        frame.dispose();
        renderer = null;
      }
      throw err;
    }
    const svg = out.svg;
    if (svg.length > MERMAID_MAX_SVG_CHARS) return { result: { ok: false, reason: "tooLarge", message: "" }, cacheable: true };
    const size = svgViewBoxSize(svg);
    return {
      result: {
        ok: true,
        dataUrl: svgToDataUrl(svg),
        width: size?.width ?? null,
        height: size?.height ?? null,
        ...(out.blocked ? { blockedExternal: true } : {}),
      },
      cacheable: true,
    };
  } catch (err) {
    const message = shortErrorMessage(err);
    // 枠が返した描画の失敗（構文エラーなど）だけ決定的。枠が作れない・時間切れ・読み込み失敗は覚えない
    const deterministic = err instanceof FrameRenderError && !TRANSIENT_MESSAGE.test(err.message);
    const blocked = err instanceof FrameRenderError && err.blocked;
    return {
      result: { ok: false, reason: "failed", message, ...(blocked ? { blockedExternal: true } : {}) },
      cacheable: deterministic,
    };
  }
}

/**
 * Mermaid の文を描く。結果は SVG の data URL（<img src> 用）か、短いエラー。
 * 例外は投げない。呼び出しは内部で直列に並ぶ。
 */
export function renderMermaid(
  source: string,
  theme: MermaidTheme = currentMermaidTheme(),
): Promise<MermaidRenderResult> {
  if (source.length > MERMAID_MAX_SOURCE_CHARS || normalizeNewlines(source).split("\n").length > MERMAID_MAX_LINES) {
    return Promise.resolve({ ok: false, reason: "tooLarge", message: "" });
  }
  const cleaned = stripMermaidConfig(source);
  if (cleaned.trim() === "") {
    return Promise.resolve({ ok: false, reason: "failed", message: "" });
  }
  if (isTooLargeSource(source, cleaned)) {
    return Promise.resolve({ ok: false, reason: "tooLarge", message: "" });
  }
  const key = `${theme}\n${cleaned}`;
  const hit = cache.get(key);
  if (hit) {
    remember(key, hit); // 新しいほうへ
    return Promise.resolve(hit);
  }
  const run = queue.then(async () => {
    // 並んでいる間に同じ文が描かれていたらそれを使う
    const again = cache.get(key);
    if (again) return again;
    const { result, cacheable } = await renderOne(cleaned, theme);
    if (cacheable) remember(key, result);
    return result;
  });
  queue = run.catch(() => undefined);
  return run;
}
