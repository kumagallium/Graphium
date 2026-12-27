import { describe, expect, it } from "vitest";
import { claimHashBody, computeClaimHash } from "./claim-hash";
import { extractPlainTextFromDoc } from "../wiki/wiki-service";
import type { GraphiumDocument } from "../../lib/document-types";

function docWithBlocks(blocks: any[]): GraphiumDocument {
  return {
    version: 2,
    title: "知見",
    pages: [{ id: "p1", title: "Main", blocks, labels: {}, provLinks: [], knowledgeLinks: [] }],
    createdAt: "2026-01-01T00:00:00Z",
    modifiedAt: "2026-01-01T00:00:00Z",
  } as GraphiumDocument;
}

describe("claimHashBody - 照合済みページの指紋は v1 の抽出に固定する", () => {
  // リンク・数式・上付き・数式ブロックを含む知見。AI に渡す本文はこれらを保つようになったが、
  // 指紋が変わると照合済みのページが本文を触らずに「本文が変わった」扱いになる
  const blocks = [
    {
      id: "b1",
      type: "paragraph",
      content: [
        { type: "text", text: "圧力 10", styles: {} },
        { type: "text", text: "5", styles: { superscript: true } },
        { type: "text", text: " Pa で ", styles: {} },
        { type: "inlineMath", props: { latex: "\\Delta G" } },
        { type: "text", text: " が負になる（", styles: {} },
        { type: "link", href: "https://example.com", content: [{ type: "text", text: "出典", styles: {} }] },
        { type: "text", text: "）", styles: {} },
      ],
      children: [],
    },
    { id: "b2", type: "math", props: { latex: "E = mc^2" }, children: [] },
  ];

  it("v1 と同じ文字列を返す（リンクは [object Object]・数式と上付きは見ない・数式ブロックは空）", () => {
    expect(claimHashBody(docWithBlocks(blocks))).toBe("圧力 105 Pa で  が負になる（[object Object]）");
  });

  it("AI に渡す本文とは別物になる（本文側は上付き・数式・リンクの文字を保つ）", () => {
    const doc = docWithBlocks(blocks);
    expect(extractPlainTextFromDoc(doc)).toBe(
      "圧力 10<sup>5</sup> Pa で $\\Delta G$ が負になる（出典）\n$$ E = mc^2 $$",
    );
    expect(claimHashBody(doc)).not.toBe(extractPlainTextFromDoc(doc));
  });

  it("step の中身・入れ子の子・新しい形の表を AI に渡す本文が読むようになっても、指紋は v1 のまま", () => {
    // v1: 本文を持つブロックの子は読まない・新しい形の表セルは空・本文の無い親は子を「, 」で繋ぐ
    const doc = docWithBlocks([
      {
        id: "s1",
        type: "step",
        content: [{ type: "text", text: "秤量", styles: {} }],
        children: [{ id: "p1", type: "paragraph", content: [{ type: "text", text: "5 g", styles: {} }], children: [] }],
      },
      {
        id: "tb1",
        type: "table",
        content: {
          type: "tableContent",
          rows: [{ cells: [{ type: "tableCell", content: [{ type: "text", text: "温度", styles: {} }] }] }],
        },
        children: [],
      },
      {
        id: "cl1",
        type: "columnList",
        children: [
          { id: "c1", type: "column", children: [{ id: "p2", type: "paragraph", content: [{ type: "text", text: "左", styles: {} }], children: [] }] },
          { id: "c2", type: "column", children: [{ id: "p3", type: "paragraph", content: [{ type: "text", text: "右", styles: {} }], children: [] }] },
        ],
      },
    ]);
    expect(claimHashBody(doc)).toBe("秤量\n左, 右");
    expect(extractPlainTextFromDoc(doc)).toBe("秤量\n  5 g\n温度\n左\n右");
  });

  it("文字だけの本文なら AI に渡す本文と同じ（ほとんどの既存ページはどちらでも同じ値）", () => {
    const doc = docWithBlocks([
      { id: "b1", type: "paragraph", content: [{ type: "text", text: "本文の段落", styles: {} }], children: [] },
      { id: "b2", type: "bulletListItem", content: [{ type: "text", text: "箇条書き", styles: {} }], children: [] },
    ]);
    expect(claimHashBody(doc)).toBe("本文の段落\n箇条書き");
    expect(claimHashBody(doc)).toBe(extractPlainTextFromDoc(doc));
  });
});

describe("computeClaimHash", () => {
  it("sha256: プレフィックス付きの決定的な文字列を返す", async () => {
    const h1 = await computeClaimHash("タイトル", "本文");
    const h2 = await computeClaimHash("タイトル", "本文");
    expect(h1).toBe(h2);
    expect(h1.startsWith("sha256:")).toBe(true);
  });

  it("本文が変わればハッシュも変わる", async () => {
    const before = await computeClaimHash("タイトル", "本文A");
    const after = await computeClaimHash("タイトル", "本文B");
    expect(before).not.toBe(after);
  });

  it("タイトルが変わればハッシュも変わる", async () => {
    const before = await computeClaimHash("タイトルA", "本文");
    const after = await computeClaimHash("タイトルB", "本文");
    expect(before).not.toBe(after);
  });

  it("区切り文字を挟むことで title/body の境界が異なる組み合わせと衝突しない", async () => {
    // "AB" + "" と "A" + "B" のような境界のずれが、区切り無しの単純結合だと衝突しうる
    const a = await computeClaimHash("AB", "");
    const b = await computeClaimHash("A", "B");
    expect(a).not.toBe(b);
  });
});

// ── 壊れた本文（他人の JSON）──

/**
 * 比較用の素朴な実装（突き合わせにだけ使う）。型の合わない値で投げる。
 * 本体の実装は、これが計算できた本文では同じ文字列を返し、これが投げる本文では投げない
 */
function referenceBody(doc: any): string {
  const page = doc.pages[0];
  if (!page) return "";
  const restore = refRepairedByBlock(page.knowledgeLinks);
  const lines: string[] = [];
  for (const block of page.blocks || []) {
    const text = refBlockText(restore.size > 0 ? refRestoreRepaired(block, restore) : block);
    if (text) lines.push(text);
  }
  return lines.join("\n");
}
function refRepairedByBlock(links: any): Map<string, any[]> {
  const map = new Map<string, any[]>();
  for (const l of links ?? []) {
    if (!l?.repaired) continue;
    const list = map.get(l.sourceBlockId) ?? [];
    list.push(l.repaired);
    map.set(l.sourceBlockId, list);
  }
  return map;
}
function refRestoreRepaired(block: any, restore: Map<string, any[]>): any {
  const queue = [...(restore.get(block.id) ?? [])];
  let content = block.content;
  if (queue.length > 0 && Array.isArray(content)) {
    content = content.map((c: any) => {
      if (c?.styles?.textColor !== "blue" || queue.length === 0 || c.text !== queue[0].after) return c;
      return { ...c, text: queue.shift()!.before };
    });
  }
  const children = block.children?.length ? block.children.map((c: any) => refRestoreRepaired(c, restore)) : block.children;
  return { ...block, content, children };
}
function refBlockText(block: any): string {
  let text = refInlineText(block.content);
  if (text) return text;
  if (block.props?.text) return block.props.text;
  if (block.children?.length) {
    text = block.children
      .map((child: any) => refBlockText(child))
      .filter(Boolean)
      .join(", ");
    if (text) return text;
  }
  return "";
}
function refInlineText(content: any): string {
  if (!content) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((c: any) => c.text ?? c.content ?? "").join("");
  }
  if (content.type === "tableContent" && Array.isArray(content.rows)) {
    return content.rows
      .map((row: any) => (row.cells ?? []).map((cell: any) => refInlineText(cell)).join(" "))
      .join(" ")
      .trim();
  }
  return "";
}

const t = (text: unknown, styles: unknown = {}) => ({ type: "text", text, styles });

/** いろいろなブロックを持つ文書（修復した引用つき） */
function variedDoc(): any {
  return {
    version: 6,
    title: "知見",
    createdAt: "2026-01-01T00:00:00Z",
    modifiedAt: "2026-01-01T00:00:00Z",
    pages: [
      {
        id: "p1",
        title: "Main",
        blocks: [
          {
            id: "b1",
            type: "paragraph",
            props: {},
            content: [
              t("圧力 "),
              t("直した後", { textColor: "blue" }),
              { type: "link", href: "https://example.com", content: [t("出典")] },
              { type: "inlineMath", props: { latex: "x" } },
            ],
            children: [],
          },
          { id: "b2", type: "legacy", props: { text: "props の文字" }, children: [] },
          {
            id: "b3",
            type: "step",
            props: {},
            content: [],
            children: [
              { id: "c1", type: "paragraph", props: {}, content: [t("子 1")], children: [] },
              { id: "c2", type: "paragraph", props: {}, content: "文字列の本文", children: [] },
            ],
          },
          {
            id: "tb1",
            type: "table",
            props: {},
            content: {
              type: "tableContent",
              rows: [
                { cells: [[t("名前")], [t("量")]] },
                { cells: [{ type: "tableCell", content: [t("新しい形")] }, "文字のセル"] },
              ],
            },
            children: [],
          },
        ],
        labels: {},
        provLinks: [],
        knowledgeLinks: [
          { id: "l1", sourceBlockId: "b1", targetBlockId: "x", type: "reference", repaired: { before: "直す前", after: "直した後" } },
          { id: "l2", sourceBlockId: "b1", targetBlockId: "y", type: "reference" },
        ],
      },
    ],
  };
}

/** 置き換える値。文字にできないオブジェクト（toString が関数でない）を含む */
const BAD: unknown[] = [
  null, 5, 0, true, false, "", "x", [], ["a"], [null], [[null]], {}, { a: 1 },
  { toString: 1 }, { toString: 1, valueOf: 1 }, [{ toString: 1 }], { text: { toString: 1 } }, { content: [{ toString: 1 }] },
  { type: "tableContent", rows: [null, { cells: 5 }, { cells: "x" }, { cells: [null, [{ toString: 1 }]] }] },
];

type Path = (string | number)[];
function pathsOf(value: unknown, prefix: Path = [], out: Path[] = []): Path[] {
  if (value === null || typeof value !== "object") return out;
  for (const key of Array.isArray(value) ? value.keys() : Object.keys(value)) {
    const path = [...prefix, key];
    out.push(path);
    pathsOf((value as any)[key], path, out);
  }
  return out;
}
function withValue(doc: unknown, path: Path, value: unknown): any {
  const copy = structuredClone(doc) as any;
  let at = copy;
  for (const key of path.slice(0, -1)) at = at[key];
  at[path[path.length - 1]] = structuredClone(value);
  return copy;
}

describe("claimHashBody - 壊れた本文（他人の JSON）でも落とさない", () => {
  it("比較用の素朴な実装が投げる形を、空として読む", () => {
    const body = (blocks: any[]) => claimHashBody(docWithBlocks(blocks));
    // 本文の中の null
    expect(body([{ id: "b", type: "paragraph", content: [t("a"), null, t("b")], children: [] }])).toBe("ab");
    // 文字にできない値
    expect(body([{ id: "b", type: "paragraph", content: [t("a"), t({ toString: 1 }), t("b")], children: [] }])).toBe("ab");
    expect(body([{ id: "b", type: "legacy", props: { text: { toString: 1 } }, children: [] }, { id: "c", type: "paragraph", content: [t("c")] }])).toBe("\nc");
    // 表の行が null・cells が配列でない
    const table = (rows: unknown) => ({ id: "tb", type: "table", content: { type: "tableContent", rows }, children: [] });
    expect(body([table([null, { cells: 5 }, { cells: "x" }, { cells: [[t("x")]] }])])).toBe("x");
    // ブロック・子が null、children が配列でない
    expect(body([null, { id: "b", type: "step", content: [], children: [null, { id: "c", content: [t("子")] }] }])).toBe("子");
    expect(body([{ id: "b", type: "step", content: [], children: "abc" }])).toBe("");
    // 骨組みの型違い
    expect(claimHashBody(null as never)).toBe("");
    expect(claimHashBody({} as never)).toBe("");
    expect(claimHashBody({ pages: [{ blocks: 5, knowledgeLinks: 5 }] } as never)).toBe("");
  });

  it("比較用の素朴な実装が計算できる本文は 1 文字も変わらず、それが投げる本文でも投げない（総当たり）", () => {
    const base = variedDoc();
    // 元の文書は、修復した引用を直す前の文字に戻して読む
    expect(claimHashBody(base)).toBe(referenceBody(base));
    expect(claimHashBody(base)).toContain("直す前");

    let same = 0;
    let threw = 0;
    const paths = pathsOf(base);
    for (const path of paths) {
      for (const bad of BAD) {
        const doc = withValue(base, path, bad);
        let expected: string | undefined;
        try {
          expected = referenceBody(doc);
        } catch {
          threw++;
        }
        const actual = claimHashBody(doc);
        expect(typeof actual, `${path.join(".")} = ${JSON.stringify(bad)}`).toBe("string");
        if (expected !== undefined) {
          expect(actual, `${path.join(".")} = ${JSON.stringify(bad)}`).toBe(expected);
          same++;
        }
      }
    }
    // 空振りでないこと（計算できる変異も、投げていた変異も通っている）
    expect(same).toBeGreaterThan(1000);
    expect(threw).toBeGreaterThan(100);
  });
});
