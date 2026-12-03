import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  __mermaidCacheSizeForTest,
  __resetMermaidRenderForTest,
  buildMermaidConfig,
  MERMAID_MAX_SOURCE_CHARS,
  renderMermaid,
  shortErrorMessage,
  stripMermaidConfig,
  isTooLargeSource,
  MERMAID_MAX_LINES,
  MERMAID_HEAVY_MAX_LINES,
  MERMAID_VENN_MAX_LINES,
  MERMAID_MINDMAP_MAX_LINES,
  MERMAID_BLOCK_MAX_TOKENS,
  MERMAID_BLOCK_MAX_SPACE,
  MERMAID_BLOCK_MAX_COLUMNS,
  MERMAID_MAX_STATEMENTS,
  MERMAID_HEAVY_MAX_STATEMENTS,
  countStatements,
  blockWeight,
  diagramKind,
  MERMAID_FRAME_CSP,
  FrameRenderError,
  __setMermaidFrameFactoryForTest,
  normalizeNewlines,
  MERMAID_MAX_SVG_CHARS,
  svgToDataUrl,
  svgViewBoxSize,
} from "./mermaid-render";
import type { FrameMermaid as MermaidApi } from "./mermaid-frame-core";

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60"><text>a</text></svg>';

function fakeApi(render?: MermaidApi["render"]): MermaidApi & { initialize: ReturnType<typeof vi.fn> } {
  return {
    initialize: vi.fn(),
    render: render ?? (async () => ({ svg: SVG })),
  } as any;
}

describe("stripMermaidConfig（設定を変える書き方の除去）", () => {
  it("先頭の frontmatter を取り除く", () => {
    const src = "---\nconfig:\n  securityLevel: loose\n  theme: base\n---\nflowchart TD\nA-->B";
    expect(stripMermaidConfig(src)).toBe("flowchart TD\nA-->B");
  });

  it("%%{ }%% の指示（複数行・途中）を取り除く", () => {
    const src = "flowchart TD\n%%{init: {'securityLevel':'loose',\n 'themeCSS':'x'}}%%\nA-->B";
    const out = stripMermaidConfig(src);
    expect(out).not.toContain("%%{");
    expect(out).toContain("A-->B");
  });

  it("取り除いた結果に現れる指示も取り除く（入れ子）", () => {
    const src = "%%{ %%{x}%%init: {'securityLevel':'loose'}}%%\nflowchart TD\nA-->B";
    expect(stripMermaidConfig(src)).not.toMatch(/%%\{/);
  });

  it("frontmatter が 2 重でも残さない", () => {
    const src = "---\na: 1\n---\n---\nconfig:\n  theme: dark\n---\nflowchart TD\nA-->B";
    expect(stripMermaidConfig(src)).not.toContain("config:");
  });

  it("ふつうの文はそのまま", () => {
    const src = "flowchart TD\n  A[開始] --> B[終了]\n%% コメント";
    expect(stripMermaidConfig(src)).toBe(src);
  });

  it("本文中の --- は触らない", () => {
    const src = "sequenceDiagram\nA->>B: x\n---\nB->>A: y";
    expect(stripMermaidConfig(src)).toBe(src);
  });
});

describe("data URL 化・大きさ・エラー", () => {
  it("SVG を data URL（エンコード済み）にする", () => {
    const url = svgToDataUrl(SVG);
    expect(url.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
    expect(url).not.toContain("<");
    expect(decodeURIComponent(url.split(",").slice(1).join(","))).toBe(SVG);
  });

  it("viewBox から大きさを取る", () => {
    expect(svgViewBoxSize(SVG)).toEqual({ width: 120, height: 60 });
    expect(svgViewBoxSize("<svg></svg>")).toBeNull();
  });

  it("エラーは 1 行・短くする", () => {
    const msg = shortErrorMessage(new Error("line1\nline2‮" + "x".repeat(500)));
    expect(msg).not.toMatch(/[\n‮]/);
    expect(msg.length).toBeLessThanOrEqual(201);
  });
});

describe("設定", () => {
  it("strict・上限・htmlLabels なし・secure に設定のキーを足す", () => {
    const c = buildMermaidConfig("light") as any;
    expect(c.securityLevel).toBe("strict");
    expect(c.startOnLoad).toBe(false);
    expect(c.maxTextSize).toBe(8000);
    expect(c.maxEdges).toBe(150);
    expect(c.htmlLabels).toBe(false);
    expect(c.flowchart.htmlLabels).toBe(false);
    expect(c.suppressErrorRendering).toBe(true);
    for (const k of ["themeCSS", "themeVariables", "fontFamily", "htmlLabels", "flowchart", "theme", "darkMode", "securityLevel"]) {
      expect(c.secure).toContain(k);
    }
  });

  it("テーマをアプリの見た目に合わせる", () => {
    expect((buildMermaidConfig("dark") as any).theme).toBe("dark");
    expect((buildMermaidConfig("light") as any).theme).toBe("default");
  });
});

describe("renderMermaid", () => {
  beforeEach(() => __resetMermaidRenderForTest());

  it("描いた SVG を data URL で返し、initialize は 1 回だけ", async () => {
    const api = fakeApi();
    __resetMermaidRenderForTest(async () => api);
    const a = await renderMermaid("flowchart TD\nA-->B", "light");
    const b = await renderMermaid("flowchart TD\nC-->D", "light");
    expect(a.ok && a.dataUrl.startsWith("data:image/svg+xml")).toBe(true);
    expect(a.ok && a.width).toBe(120);
    expect(b.ok).toBe(true);
    expect(api.initialize).toHaveBeenCalledTimes(1);
  });

  it("設定を変える書き方を除いた文を mermaid に渡す", async () => {
    const render = vi.fn(async () => ({ svg: SVG }));
    __resetMermaidRenderForTest(async () => fakeApi(render));
    await renderMermaid("---\nconfig:\n  theme: base\n---\n%%{init: {}}%%\nflowchart TD\nA-->B", "light");
    const text = (render.mock.calls[0] as unknown as [string, string])[1];
    expect(text).not.toMatch(/config:|%%\{/);
    expect(text).toContain("A-->B");
  });

  it("上限を超えたら描かずに tooLarge", async () => {
    const render = vi.fn(async () => ({ svg: SVG }));
    __resetMermaidRenderForTest(async () => fakeApi(render));
    const r = await renderMermaid("a".repeat(MERMAID_MAX_SOURCE_CHARS + 1), "light");
    expect(r).toMatchObject({ ok: false, reason: "tooLarge" });
    expect(render).not.toHaveBeenCalled();
  });

  it("描画は直列（同時に 2 つ走らない）", async () => {
    let running = 0;
    let maxRunning = 0;
    const render = vi.fn(async () => {
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((r) => setTimeout(r, 5));
      running -= 1;
      return { svg: SVG };
    });
    __resetMermaidRenderForTest(async () => fakeApi(render));
    await Promise.all([1, 2, 3, 4].map((n) => renderMermaid(`flowchart TD\nA${n}-->B`, "light")));
    expect(render).toHaveBeenCalledTimes(4);
    expect(maxRunning).toBe(1);
  });

  it("同じ文は 1 回だけ描き、結果を覚える", async () => {
    const render = vi.fn(async () => ({ svg: SVG }));
    __resetMermaidRenderForTest(async () => fakeApi(render));
    await Promise.all([renderMermaid("flowchart TD\nA-->B", "light"), renderMermaid("flowchart TD\nA-->B", "light")]);
    await renderMermaid("flowchart TD\nA-->B", "light");
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("覚える件数に上限がある", async () => {
    __resetMermaidRenderForTest(async () => fakeApi());
    for (let i = 0; i < 70; i++) await renderMermaid(`flowchart TD\nA${i}-->B`, "light");
    expect(__mermaidCacheSizeForTest()).toBeLessThanOrEqual(50);
  });

  it("失敗は例外にせず短い文字で返し、次の図は描ける", async () => {
    let n = 0;
    const render = vi.fn(async () => {
      n += 1;
      if (n === 1) throw new Error("Parse error\n<img src=x onerror=alert(1)>");
      return { svg: SVG };
    });
    __resetMermaidRenderForTest(async () => fakeApi(render));
    const bad = await renderMermaid("flowchart TD\nbad", "light");
    expect(bad).toMatchObject({ ok: false, reason: "failed" });
    expect(bad.ok === false && bad.message).not.toContain("\n");
    expect((await renderMermaid("flowchart TD\nA-->B", "light")).ok).toBe(true);
  });

  it("読み込みに失敗しても覚えず、次でやり直す", async () => {
    let calls = 0;
    __resetMermaidRenderForTest(async () => {
      calls += 1;
      if (calls === 1) throw new Error("chunk failed");
      return fakeApi();
    });
    expect((await renderMermaid("flowchart TD\nA-->B", "light")).ok).toBe(false);
    // 失敗の結果は覚えるので、別の文で確かめる
    expect((await renderMermaid("flowchart TD\nC-->D", "light")).ok).toBe(true);
  });

  it("空の文は描かない", async () => {
    const render = vi.fn(async () => ({ svg: SVG }));
    __resetMermaidRenderForTest(async () => fakeApi(render));
    expect((await renderMermaid("---\na: 1\n---\n", "light")).ok).toBe(false);
    expect(render).not.toHaveBeenCalled();
  });
});

describe("設定の除去（追加）", () => {
  it("閉じ }%% の無い指示は文末まで消す", () => {
    const out = stripMermaidConfig("flowchart TD\nA-->B\n%%{init: {'theme':'x'}\nC-->D");
    expect(out).not.toContain("%%{");
    expect(out).not.toContain("C-->D");
    expect(out).toContain("A-->B");
  });

  it("繰り返しの回数に上限を置かず、変わらなくなるまで消す（30 重の入れ子）", () => {
    let src = "flowchart TD\nA-->B";
    for (let i = 0; i < 30; i++) src = `%%{${i}${src}}%%`;
    expect(stripMermaidConfig("---\n".repeat(0) + src + "\nflowchart TD")).not.toContain("%%{");
  });
});

describe("大きさの上限", () => {
  it("文字数 8,000・行数 300 を超えたら tooLarge。重い図の種類は 150 行", () => {
    expect(MERMAID_MAX_SOURCE_CHARS).toBe(8000);
    const lines = (n: number, head: string) => [head, ...Array.from({ length: n - 1 }, (_, i) => `  n${i}`)].join("\n");
    expect(isTooLargeSource(lines(MERMAID_MAX_LINES, "flowchart TD"))).toBe(false);
    expect(isTooLargeSource(lines(MERMAID_MAX_LINES + 1, "flowchart TD"))).toBe(true);
    expect(isTooLargeSource(lines(MERMAID_HEAVY_MAX_LINES, "erDiagram"))).toBe(false);
    expect(isTooLargeSource(lines(MERMAID_HEAVY_MAX_LINES + 1, "mindmap"))).toBe(true);
    expect(isTooLargeSource(lines(MERMAID_HEAVY_MAX_LINES + 1, "erDiagram"))).toBe(true);
    expect(isTooLargeSource(lines(MERMAID_HEAVY_MAX_LINES + 1, "%% c\nclassDiagram"))).toBe(true);
  });

  it("兄弟 2000 個の mindmap は描かずに tooLarge", async () => {
    const render = vi.fn(async () => ({ svg: SVG }));
    __resetMermaidRenderForTest(async () => fakeApi(render));
    const src = "mindmap\n  root\n" + Array.from({ length: 2000 }, (_, i) => `    c${i}`).join("\n");
    expect(await renderMermaid(src, "light")).toMatchObject({ ok: false, reason: "tooLarge" });
    expect(render).not.toHaveBeenCalled();
  });

  it("描いた SVG が 2MB を超えたら捨てて tooLarge", async () => {
    const big = `<svg viewBox="0 0 1 1">${"a".repeat(MERMAID_MAX_SVG_CHARS)}</svg>`;
    __resetMermaidRenderForTest(async () => fakeApi(async () => ({ svg: big })));
    expect(await renderMermaid("flowchart TD\nA-->B", "light")).toMatchObject({ ok: false, reason: "tooLarge" });
  });

  it("覚える結果は合計の文字数でも制限する（古いものから捨てる）", async () => {
    const svg = `<svg viewBox="0 0 1 1">${"a".repeat(1_500_000)}</svg>`;
    __resetMermaidRenderForTest(async () => fakeApi(async () => ({ svg })));
    for (let i = 0; i < 30; i++) await renderMermaid(`flowchart TD\nA${i}-->B`, "light");
    // 1 件 約 1.5M 文字 → 16M 文字までなら 10 件ほど
    expect(__mermaidCacheSizeForTest()).toBeLessThanOrEqual(11);
  });
});

describe("data URL・直列（追加）", () => {
  it("孤立サロゲートがあっても throw せず U+FFFD にする", () => {
    const url = svgToDataUrl("<svg>\uD800</svg>");
    expect(decodeURIComponent(url.split(",")[1])).toBe("<svg>\uFFFD</svg>");
  });

  it("時間切れのときは枠を捨てて作り直す（次の描画を固まった枠に送らない）", async () => {
    vi.useFakeTimers();
    try {
      let loads = 0;
      const renderA = vi.fn(() => new Promise<{ svg: string }>(() => {})); // 返ってこない（固まった枠）
      const renderB = vi.fn(async () => ({ svg: SVG }));
      __resetMermaidRenderForTest(async () => {
        loads += 1;
        return fakeApi(loads === 1 ? renderA : renderB);
      });
      const first = renderMermaid("flowchart TD\nA-->B", "light");
      const second = renderMermaid("flowchart TD\nC-->D", "light");
      await vi.advanceTimersByTimeAsync(21000);
      expect((await first).ok).toBe(false); // 時間切れ
      expect((await second).ok).toBe(true); // 新しい枠で描けた
      expect(loads).toBe(2);
      expect(renderA).toHaveBeenCalledTimes(1);
      expect(renderB).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("secure に look も入る", () => {
    expect((buildMermaidConfig("light") as any).secure).toContain("look");
  });
});

describe("行数の数え方・重い図（追加）", () => {
  it("改行は \\r\\n・\\r・\\n・U+2028・U+2029 のどれも数える", () => {
    expect(normalizeNewlines("a\r\nb\rc\nd\u2028e\u2029f").split("\n")).toHaveLength(6);
    const mk = (sep: string) => "mindmap" + sep + Array.from({ length: MERMAID_HEAVY_MAX_LINES + 1 }, (_, i) => `  c${i}`).join(sep);
    for (const sep of ["\r", "\r\n", "\n", "\u2028", "\u2029"]) {
      expect(isTooLargeSource(mk(sep))).toBe(true);
    }
  });

  it("\\r だけの mindmap は tooLarge で mermaid に渡さない", async () => {
    const render = vi.fn(async () => ({ svg: SVG }));
    __resetMermaidRenderForTest(async () => fakeApi(render));
    const src = "mindmap\r  root\r" + Array.from({ length: 300 }, (_, i) => `    c${i}`).join("\r");
    expect(await renderMermaid(src, "light")).toMatchObject({ ok: false, reason: "tooLarge" });
    expect(render).not.toHaveBeenCalled();
  });

  it("stateDiagram（-v2 も）は重い図。venn-beta は 40 行まで", () => {
    const mk = (head: string, n: number) => [head, ...Array.from({ length: n - 1 }, (_, i) => `  s${i}`)].join("\n");
    expect(isTooLargeSource(mk("stateDiagram-v2", MERMAID_HEAVY_MAX_LINES + 1))).toBe(true);
    expect(isTooLargeSource(mk("stateDiagram", MERMAID_HEAVY_MAX_LINES + 1))).toBe(true);
    expect(isTooLargeSource(mk("venn-beta", MERMAID_VENN_MAX_LINES))).toBe(false);
    expect(isTooLargeSource(mk("venn-beta", MERMAID_VENN_MAX_LINES + 1))).toBe(true);
  });
});

describe("文の数の上限（同じスレッドで固まる入力を描く前に止める）", () => {
  const L = (n: number, f: (i: number) => string, sep = "\n") => Array.from({ length: n }, (_, i) => f(i)).join(sep);

  it("文の数は改行と ; で区切った空でない片", () => {
    expect(countStatements("a;b;;c\n\n d ; e\r\nf\rg\u2028h")).toBe(8);
  });

  it("1 行に ; で詰めた flowchart は、行数が少なくても tooLarge（n0;…;n1989 / n0;…;n1199）", () => {
    expect(isTooLargeSource("flowchart LR\n" + L(1990, (i) => `n${i}`, ";"))).toBe(true);
    expect(isTooLargeSource("flowchart LR\n" + L(1200, (i) => `n${i}`, ";"))).toBe(true);
    expect(isTooLargeSource("flowchart LR\n" + L(MERMAID_MAX_STATEMENTS - 1, (i) => `n${i}`, ";"))).toBe(false);
  });

  it("299 行 × 各行 3 ノード（; 区切り）は tooLarge", () => {
    expect(isTooLargeSource("flowchart LR\n" + L(299, (i) => `a${i};b${i};c${i}`))).toBe(true);
  });

  it("重い図は文の数 120 まで（; 区切りも）", () => {
    expect(isTooLargeSource("stateDiagram-v2\n" + L(MERMAID_HEAVY_MAX_STATEMENTS + 1, (i) => `s${i}`, ";"))).toBe(true);
    expect(isTooLargeSource("erDiagram\n" + L(MERMAID_HEAVY_MAX_STATEMENTS - 1, (i) => `E${i} ||--o{ F${i} : r`))).toBe(false);
  });

  it("mindmap は 100 行まで（子 148 個は tooLarge）", () => {
    expect(isTooLargeSource("mindmap\n root\n" + L(148, (i) => `  n${i}`))).toBe(true);
    expect(isTooLargeSource("mindmap\n root\n" + L(MERMAID_MINDMAP_MAX_LINES - 3, (i) => `  n${i}`))).toBe(false);
    expect(isTooLargeSource("mindmap\n root\n" + L(150, (i) => `  n${i}`, "\r"))).toBe(true);
  });

  it("block-beta: トークン数・space:N の合計・columns を数える", () => {
    expect(diagramKind("%% c\nblock-beta\n a")).toBe("block-beta");
    expect(blockWeight("block-beta\n columns 7\n space:3 a space:4 b")).toEqual({ tokens: 6, space: 7, columns: 7 });
    // 点検の例: columns 100000 + 1 行に space:1 … space:N
    for (const n of [40, 80, 160, 320]) {
      expect(isTooLargeSource("block-beta\n columns 100000\n" + L(n, (i) => `space:${i + 1}`, " "))).toBe(true);
    }
    // 1 行に b0…b1199
    expect(isTooLargeSource("block-beta\n columns 3\n" + L(1200, (i) => `b${i}`, " "))).toBe(true);
    expect(MERMAID_BLOCK_MAX_COLUMNS).toBe(50);
    expect(isTooLargeSource(`block-beta\n columns ${MERMAID_BLOCK_MAX_COLUMNS + 1}\n a b`)).toBe(true);
    expect(isTooLargeSource("block-beta\n columns 3\n" + L(MERMAID_BLOCK_MAX_SPACE + 1, () => "space:1", " "))).toBe(true);
    expect(isTooLargeSource("block-beta\n columns 50\n" + L(MERMAID_BLOCK_MAX_TOKENS - 3, (i) => `b${i}`, " "))).toBe(false);
  });

  it("ふつうの図は通る", () => {
    expect(isTooLargeSource("flowchart TD\n A[Docker image: nginx] --> B\n B --> C;")).toBe(false);
    expect(isTooLargeSource("sequenceDiagram\n A->>B: GET https://api.example.com/users")).toBe(false);
    expect(isTooLargeSource("block-beta\n columns 3\n a b c\n d e f")).toBe(false);
  });
});

describe("失敗の覚え方・枠の設定（追加）", () => {
  it("枠の CSP に form-action 'none'・base-uri 'none' が入る", () => {
    expect(MERMAID_FRAME_CSP).toContain("form-action 'none'");
    expect(MERMAID_FRAME_CSP).toContain("base-uri 'none'");
    expect(MERMAID_FRAME_CSP).toContain("default-src 'none'");
  });

  it("枠が作れない・読み込めない失敗は覚えず、次は描き直せる", async () => {
    let loads = 0;
    __resetMermaidRenderForTest(async () => {
      loads += 1;
      if (loads === 1) throw new Error("frame bundle failed to load");
      return fakeApi();
    });
    expect((await renderMermaid("flowchart TD\nA-->B", "light")).ok).toBe(false);
    expect(__mermaidCacheSizeForTest()).toBe(0);
    expect((await renderMermaid("flowchart TD\nA-->B", "light")).ok).toBe(true);
  });

  it("時間切れは覚えない", async () => {
    vi.useFakeTimers();
    try {
      let loads = 0;
      __resetMermaidRenderForTest(async () => {
        loads += 1;
        return fakeApi(loads === 1 ? () => new Promise<{ svg: string }>(() => {}) : undefined);
      });
      const first = renderMermaid("flowchart TD\nA-->B", "light");
      await vi.advanceTimersByTimeAsync(21000);
      expect((await first).ok).toBe(false);
      expect(__mermaidCacheSizeForTest()).toBe(0);
      const second = renderMermaid("flowchart TD\nA-->B", "light");
      await vi.advanceTimersByTimeAsync(10);
      expect((await second).ok).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("構文エラーなど決定的な失敗は覚える（同じ文を 2 度描かない）", async () => {
    const render = vi.fn(async () => { throw new Error("Parse error"); });
    __resetMermaidRenderForTest(async () => fakeApi(render));
    expect((await renderMermaid("flowchart TD\nbad", "light")).ok).toBe(false);
    expect((await renderMermaid("flowchart TD\nbad", "light")).ok).toBe(false);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("図の種類の chunk の読み込み失敗は覚えない", async () => {
    let n = 0;
    const render = vi.fn(async () => {
      n += 1;
      if (n === 1) throw new Error("Failed to fetch dynamically imported module: https://x/assets/mermaid-frame/a.js");
      return { svg: SVG };
    });
    __resetMermaidRenderForTest(async () => fakeApi(render));
    expect((await renderMermaid("flowchart TD\nA-->B", "light")).ok).toBe(false);
    expect((await renderMermaid("flowchart TD\nA-->B", "light")).ok).toBe(true);
  });

  it("外部の画像を止めたせいで描けなかったときは blockedExternal が付く", async () => {
    __setMermaidFrameFactoryForTest(async () => ({
      render: async () => { throw new FrameRenderError("The source image cannot be decoded.", true); },
      dispose() {},
    }));
    const r = await renderMermaid("flowchart TD\nA-->B", "light");
    expect(r).toMatchObject({ ok: false, reason: "failed", blockedExternal: true });
  });
});
