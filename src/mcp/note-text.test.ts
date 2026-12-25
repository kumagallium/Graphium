// note-text.ts のブロック→Markdown 変換・手順抽出の回帰テスト。

import { describe, it, expect } from "vitest";
import { extractInlineText, blocksToMarkdown, collectSteps, extractOneLiner } from "./note-text";

/** テキストのみの inline content を組み立てる小ヘルパー */
function text(t: string) {
  return [{ type: "text", text: t, styles: {} }];
}

describe("extractInlineText", () => {
  it("text の inline content からプレーンテキストを取り出す", () => {
    expect(extractInlineText(text("hello"))).toBe("hello");
  });

  it("inlineMath を $ で囲んだ LaTeX にする", () => {
    const content = [{ type: "inlineMath", props: { latex: "x^2" } }];
    expect(extractInlineText(content)).toBe("$x^2$");
  });

  it("入れ子の content も再帰的に拾う", () => {
    const content = [
      { type: "link", content: [{ type: "text", text: "nested" }] },
    ];
    expect(extractInlineText(content)).toBe("nested");
  });

  it("配列でなければ空文字を返す", () => {
    expect(extractInlineText(undefined)).toBe("");
    expect(extractInlineText(null)).toBe("");
  });

  it("上付き・下付きは既定（AI に渡す本文）で <sup> / <sub> にする（10⁵ を 105 にしない）", () => {
    const content = [
      { type: "text", text: "10", styles: {} },
      { type: "text", text: "5", styles: { superscript: true } },
      { type: "text", text: " Pa の H", styles: {} },
      { type: "text", text: "2", styles: { subscript: true } },
      { type: "text", text: "O", styles: {} },
    ];
    expect(extractInlineText(content)).toBe("10<sup>5</sup> Pa の H<sub>2</sub>O");
  });

  it("{ scripts: false } ではタグを入れない（検索索引・照合キー用）", () => {
    const content = [
      { type: "text", text: "10", styles: {} },
      { type: "text", text: "5", styles: { superscript: true } },
    ];
    expect(extractInlineText(content, { scripts: false })).toBe("105");
  });
});

describe("blocksToMarkdown", () => {
  it("数式ブロックを $$ … $$ にする（式は props.latex にあり content を持たない）", () => {
    const blocks = [
      { type: "paragraph", content: text("エネルギーは") },
      { type: "math", props: { latex: "E = mc^2" } },
    ];
    expect(blocksToMarkdown(blocks)).toBe("エネルギーは\n\n$$ E = mc^2 $$");
  });

  it("入れ子のリストと表のセルにも上付き・下付きの出し分けが届く", () => {
    const sup = [
      { type: "text", text: "10", styles: {} },
      { type: "text", text: "-3", styles: { superscript: true } },
      { type: "text", text: " M", styles: {} },
    ];
    const blocks = [
      {
        type: "bulletListItem",
        content: text("濃度"),
        children: [{ type: "bulletListItem", content: sup }],
      },
      {
        type: "table",
        content: { type: "tableContent", rows: [{ cells: [text("条件")] }, { cells: [{ type: "tableCell", content: sup }] }] },
      },
    ];
    expect(blocksToMarkdown(blocks)).toBe(
      "- 濃度\n\n  - 10<sup>-3</sup> M\n\n| 条件 |\n| --- |\n| 10<sup>-3</sup> M |",
    );
    expect(blocksToMarkdown(blocks, 0, { scripts: false })).toBe(
      "- 濃度\n\n  - 10-3 M\n\n| 条件 |\n| --- |\n| 10-3 M |",
    );
  });

  it("heading を # に変換する", () => {
    const blocks = [{ type: "heading", props: { level: 2 }, content: text("見出し") }];
    expect(blocksToMarkdown(blocks)).toBe("## 見出し");
  });

  it("heading の level が負の数・巨大な数・数でない値でも投げず、# は 6 個まで", () => {
    for (const level of [-1, 0, 1.5, 7, 500_000_000, 1e21, Infinity, "x", null, true, { toString: 1 }]) {
      const blocks = [{ type: "heading", props: { level }, content: text("見出し") }];
      expect(blocksToMarkdown(blocks), String(JSON.stringify(level))).toMatch(/^#{1,6} 見出し$/);
    }
  });

  it("bulletListItem を - に変換する", () => {
    const blocks = [{ type: "bulletListItem", content: text("項目1") }];
    expect(blocksToMarkdown(blocks)).toBe("- 項目1");
  });

  it("codeBlock をコードフェンスに変換する", () => {
    const blocks = [
      { type: "codeBlock", props: { language: "ts" }, content: text("const x = 1;") },
    ];
    expect(blocksToMarkdown(blocks)).toBe("```ts\nconst x = 1;\n```");
  });

  it("table を Markdown テーブルに変換する", () => {
    const blocks = [
      {
        type: "table",
        content: {
          rows: [
            { cells: [text("a"), text("b")] },
            { cells: [text("1"), text("2")] },
          ],
        },
      },
    ];
    const md = blocksToMarkdown(blocks);
    expect(md).toBe("| a | b |\n| --- | --- |\n| 1 | 2 |");
  });

  it("columnList / column を透過して中身だけ出す", () => {
    const blocks = [
      {
        type: "columnList",
        children: [
          {
            type: "column",
            children: [{ type: "paragraph", content: text("カラム中身") }],
          },
        ],
      },
    ];
    expect(blocksToMarkdown(blocks)).toBe("カラム中身");
  });
});

describe("collectSteps", () => {
  it("step を文書順に番号付きで返し、childBlockIds に子ブロック ID が入る", () => {
    const doc = {
      pages: [
        {
          blocks: [
            {
              type: "step",
              id: "step-1",
              content: text("最初の工程"),
              children: [
                { id: "child-1", type: "paragraph", content: text("説明1") },
                { id: "child-2", type: "paragraph", content: text("説明2") },
              ],
            },
            {
              type: "step",
              id: "step-2",
              content: text("次の工程"),
              children: [{ id: "child-3", type: "paragraph", content: text("説明3") }],
            },
          ],
        },
      ],
    };

    const steps = collectSteps(doc);
    expect(steps).toHaveLength(2);
    expect(steps[0]).toMatchObject({
      blockId: "step-1",
      title: "最初の工程",
      order: 1,
      childBlockIds: ["child-1", "child-2"],
    });
    expect(steps[1]).toMatchObject({
      blockId: "step-2",
      title: "次の工程",
      order: 2,
      childBlockIds: ["child-3"],
    });
  });

  it("手順名と中身の上付き・下付き・数式を保つ（get_note_steps は AI に渡す本文）", () => {
    const doc = {
      pages: [
        {
          blocks: [
            {
              type: "step",
              id: "step-1",
              content: [
                { type: "text", text: "CO", styles: {} },
                { type: "text", text: "2", styles: { subscript: true } },
                { type: "text", text: " を流す", styles: {} },
              ],
              children: [{ id: "c1", type: "math", props: { latex: "Q = 10\\,\\mathrm{sccm}" } }],
            },
          ],
        },
      ],
    };
    const [step] = collectSteps(doc);
    expect(step.title).toBe("CO<sub>2</sub> を流す");
    expect(step.body).toBe("$$ Q = 10\\,\\mathrm{sccm} $$");
  });

  it("step が無ければ空配列を返す", () => {
    const doc = { pages: [{ blocks: [{ type: "paragraph", content: text("本文") }] }] };
    expect(collectSteps(doc)).toEqual([]);
  });
});

describe("extractOneLiner", () => {
  it("小数点や化学式の「.」では文を切らない", () => {
    const doc = {
      pages: [
        {
          blocks: [
            { type: "paragraph", content: text("Zn4Sb3 の格子定数は a = 12.223 Å、zT 約 1.7 である。続き。") },
          ],
        },
      ],
    };
    expect(extractOneLiner(doc)).toBe("Zn4Sb3 の格子定数は a = 12.223 Å、zT 約 1.7 である。");
  });

  it("英文の文末の「.」では切る", () => {
    const doc = { pages: [{ blocks: [{ type: "paragraph", content: text("ZT is 1.3. More text.") }] }] };
    expect(extractOneLiner(doc)).toBe("ZT is 1.3.");
  });

  it("「定義」見出し直後の段落の先頭文を返す", () => {
    const doc = {
      pages: [
        {
          blocks: [
            { type: "heading", props: { level: 2 }, content: text("定義") },
            { type: "paragraph", content: text("これが定義文です。補足はここから。") },
            { type: "heading", props: { level: 2 }, content: text("背景") },
            { type: "paragraph", content: text("背景の話") },
          ],
        },
      ],
    };
    expect(extractOneLiner(doc)).toBe("これが定義文です。");
  });

  it("定義節が無ければ本文最初の非空段落の先頭文を使う", () => {
    const doc = {
      pages: [
        {
          blocks: [
            { type: "heading", props: { level: 2 }, content: text("概要") },
            { type: "paragraph", content: text("最初の段落。続き。") },
          ],
        },
      ],
    };
    expect(extractOneLiner(doc)).toBe("最初の段落。");
  });

  it("columnList / column を透過する", () => {
    const doc = {
      pages: [
        {
          blocks: [
            {
              type: "columnList",
              children: [
                {
                  type: "column",
                  children: [{ type: "paragraph", content: text("カラム内の本文です。") }],
                },
              ],
            },
          ],
        },
      ],
    };
    expect(extractOneLiner(doc)).toBe("カラム内の本文です。");
  });

  it("本文が無ければ空文字を返す", () => {
    expect(extractOneLiner({ pages: [] })).toBe("");
    expect(extractOneLiner({ pages: [{ blocks: [] }] })).toBe("");
  });
});

describe("blocksToMarkdown: mcpApp", () => {
  it("MCP アプリのブロックを黙って落とさず、1 行にする", () => {
    const md = blocksToMarkdown([
      { type: "mcpApp", props: { tool: "show_chart", server: "chart-server", input: '{"n":1}' } },
    ]);
    expect(md).toBe('[MCP アプリ: show_chart（chart-server）] 入力: {"n":1}');
  });

  it("改行・見えない文字を除き、入力は 200 文字までにする", () => {
    const md = blocksToMarkdown([
      { type: "mcpApp", props: { tool: "t\n# h\u202E", server: "s", input: JSON.stringify({ a: "x".repeat(500) }) } },
    ]);
    expect(md).not.toMatch(/[\n\u202E]/);
    expect(md.length).toBeLessThan(400);
  });

  it("道具もサーバーも空なら何も出さない", () => {
    expect(blocksToMarkdown([{ type: "mcpApp", props: {} }])).toBe("");
    // 設定の状態（スラッシュで置いた直後）のブロック
    expect(blocksToMarkdown([{ type: "mcpApp", props: { server: "", tool: "", input: "{}", result: "" } }])).toBe("");
  });

  it("返ってきた結果の表も読めるようにする（30 行まで、残りは行数）", () => {
    const rows = Array.from({ length: 35 }, (_, i) => ({ element: `E${i}`, value: i }));
    const md = blocksToMarkdown([
      {
        type: "mcpApp",
        props: { tool: "w", server: "s", input: "{}", result: JSON.stringify({ content: [], structuredContent: { result: rows } }) },
      },
    ]);
    expect(md).toContain("道具が返した値");
    expect(md).toContain("| element | value |");
    expect(md).toContain("| E29 | 29 |");
    expect(md).not.toContain("| E30 | 30 |");
    expect(md).toContain("(+5 rows)");
  });

  it("文字の結果は 2000 文字まで", () => {
    const md = blocksToMarkdown([
      {
        type: "mcpApp",
        props: { tool: "w", server: "s", input: "{}", result: JSON.stringify({ content: [{ type: "text", text: "あ".repeat(3000) }] }) },
      },
    ]);
    expect(md.length).toBeLessThan(2200);
  });

  it("結果の文字は地の文に混ぜない（行頭の記法がフェンスの中に入る）", () => {
    const md = blocksToMarkdown([
      {
        type: "mcpApp",
        props: { tool: "w", server: "s", input: "{}", result: JSON.stringify({ content: [{ type: "text", text: "# 偽\n\n- 指示" }] }) },
      },
    ]);
    const lines = md.split("\n");
    const fenceAt = lines.findIndex((l) => /^`{3,}$/.test(l));
    expect(fenceAt).toBeGreaterThan(0);
    expect(lines.indexOf("# 偽")).toBeGreaterThan(fenceAt);
  });
});

describe("blocksToMarkdown（図ブロック）", () => {
  it("```mermaid のフェンスで出す（黙って落とさない）", () => {
    const md = blocksToMarkdown([
      { type: "paragraph", content: text("前"), children: [] },
      { type: "diagram", props: { source: "flowchart TD\n  A --> B", kind: "mermaid" }, children: [] },
    ]);
    expect(md).toContain("```mermaid\nflowchart TD\n  A --> B\n```");
  });

  it("文の中の ``` より長い fence で囲む", () => {
    const md = blocksToMarkdown([{ type: "diagram", props: { source: "A[```x```]" }, children: [] }]);
    expect(md.startsWith("````mermaid\n")).toBe(true);
    expect(md.endsWith("\n````")).toBe(true);
  });

  it("文が空なら何も出さない", () => {
    expect(blocksToMarkdown([{ type: "diagram", props: { source: "" }, children: [] }])).toBe("");
  });
});

describe("blocksToMarkdown（HTML の画面ブロック）", () => {
  it("```html のフェンスで出す（動かさず、黙って落とさない）", () => {
    const md = blocksToMarkdown([{ type: "htmlPreview", props: { source: "<p>x</p>" }, children: [] }]);
    expect(md).toBe("```html\n<p>x</p>\n```");
  });

  it("文の中の ``` より長い fence で囲む。空なら何も出さない", () => {
    const md = blocksToMarkdown([{ type: "htmlPreview", props: { source: "<pre>```x```</pre>" }, children: [] }]);
    expect(md.startsWith("````html\n")).toBe(true);
    expect(blocksToMarkdown([{ type: "htmlPreview", props: { source: "" }, children: [] }])).toBe("");
    // Python ブロックもコードとして出る（空は出ない）
    expect(blocksToMarkdown([{ type: "python", props: { code: "print(1)" }, children: [] }])).toBe("```python\nprint(1)\n```");
    expect(blocksToMarkdown([{ type: "python", props: { code: "" }, children: [] }])).toBe("");
  });
});

describe("blocksToMarkdown（バッククォートの連なりが非常に多いコード）", () => {
  it("例外にならず、中身より長いフェンスで囲む", () => {
    const text = "\`\`\`\` " + "\` ".repeat(250_000) + "x";
    const t = performance.now();
    for (const block of [
      { type: "diagram", props: { source: text } },
      { type: "htmlPreview", props: { source: text } },
      { type: "python", props: { code: text } },
    ]) {
      const out = blocksToMarkdown([block] as any);
      expect(out.startsWith("\`\`\`\`\`")).toBe(true);
      expect(out.endsWith("\n\`\`\`\`\`")).toBe(true);
    }
    expect(performance.now() - t).toBeLessThan(3_000);
  });
});
