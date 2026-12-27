// カスタムブロック登録の回帰ガード
//
// note-app.tsx / side-peek.tsx の sanitizeBlocks は KNOWN_BLOCK_TYPES に無いブロックを
// 除去し、その結果をそのまま自動保存する。つまり登録漏れ＝ユーザーのデータ損失。
// children を持つブロック（step）では、親が除去されると子孫（表・画像・コード）も
// まとめて消えるため損失が特に大きい。
// 「登録したつもりで漏れていた」を構造的に検出するためのテスト。

import { describe, it, expect, vi } from "vitest";

// registry は pdf-viewer 経由で react-pdf（canvas/DOMMatrix 前提）を読み込むため、
// node 環境のテストでは描画まわりだけモックする。検証したいのは型の登録であって
// PDF 描画ではない。
vi.mock("react-pdf", () => ({
  Document: () => null,
  Page: () => null,
  pdfjs: { GlobalWorkerOptions: {} },
}));
vi.mock("../lib/pdfjs-config", () => ({}));

import { defaultBlockSpecs, defaultStyleSpecs } from "@blocknote/core";
import { inlineLabelStyleSpecs } from "../features/inline-label/styles";
import { scriptStyleSpecs } from "../base/script-styles";
import {
  customBlockEntries,
  CUSTOM_BLOCK_TYPES,
  KNOWN_BLOCK_TYPES,
  CUSTOM_INLINE_TYPES,
  KNOWN_INLINE_TYPES,
  KNOWN_STYLE_KEYS,
  sanitizeBlocksForLoad,
} from "./registry";
import { blockMarkdownConverters } from "./markdown";

describe("block registry", () => {
  it("すべてのカスタムブロックが CUSTOM_BLOCK_TYPES に入る", () => {
    for (const entry of customBlockEntries) {
      expect(CUSTOM_BLOCK_TYPES.has(entry.type)).toBe(true);
    }
  });

  it("すべてのカスタムブロックが KNOWN_BLOCK_TYPES に入る（除去されない）", () => {
    // ここが落ちたら、そのブロックは保存済みノートから除去されて自動保存される
    for (const entry of customBlockEntries) {
      expect(KNOWN_BLOCK_TYPES.has(entry.type)).toBe(true);
    }
  });

  it("sharedCitation（shared:// 引用カード）が登録されている", () => {
    // 登録漏れは、引用入りノートを開いた瞬間にカードが除去され自動保存で恒久消失する
    expect(CUSTOM_BLOCK_TYPES.has("sharedCitation")).toBe(true);
    expect(KNOWN_BLOCK_TYPES.has("sharedCitation")).toBe(true);
  });

  it("meetingTranscript（会議の文字起こし）が登録されている", () => {
    // 登録漏れは、文字起こし入りノートを開いた瞬間にブロックが除去され自動保存で恒久消失する
    expect(CUSTOM_BLOCK_TYPES.has("meetingTranscript")).toBe(true);
    expect(KNOWN_BLOCK_TYPES.has("meetingTranscript")).toBe(true);
  });

  it("diagram（Mermaid の図）が登録され、Markdown 変換もある", () => {
    // 登録漏れは、図入りノートを開いた瞬間にブロックが除去され自動保存で恒久消失する
    expect(CUSTOM_BLOCK_TYPES.has("diagram")).toBe(true);
    expect(KNOWN_BLOCK_TYPES.has("diagram")).toBe(true);
    expect(blockMarkdownConverters.diagram).toBeTypeOf("function");
    const kept = sanitizeBlocksForLoad([{ id: "d", type: "diagram", props: { source: "flowchart TD", kind: "mermaid" }, children: [] }]);
    expect(kept).toHaveLength(1);
    expect(kept[0].props.source).toBe("flowchart TD");
  });

  it("htmlPreview（HTML の画面）が登録され、Markdown 変換もある", () => {
    // 登録漏れは、HTML の画面入りノートを開いた瞬間にブロックが除去され自動保存で恒久消失する
    expect(CUSTOM_BLOCK_TYPES.has("htmlPreview")).toBe(true);
    expect(KNOWN_BLOCK_TYPES.has("htmlPreview")).toBe(true);
    expect(blockMarkdownConverters.htmlPreview).toBeTypeOf("function");
    const kept = sanitizeBlocksForLoad([{ id: "h", type: "htmlPreview", props: { source: "<p>x</p>" }, children: [] }]);
    expect(kept).toHaveLength(1);
    expect(kept[0].props.source).toBe("<p>x</p>");
  });

  it("python（Python ブロック）が登録され、Markdown 変換もある", () => {
    // 登録漏れは、Python ブロック入りノートを開いた瞬間にブロックが除去され自動保存で恒久消失する
    expect(CUSTOM_BLOCK_TYPES.has("python")).toBe(true);
    expect(KNOWN_BLOCK_TYPES.has("python")).toBe(true);
    expect(blockMarkdownConverters.python).toBeTypeOf("function");
    const kept = sanitizeBlocksForLoad([{ id: "p", type: "python", props: { code: "print(1)" }, children: [] }]);
    expect(kept).toHaveLength(1);
    expect(kept[0].props.code).toBe("print(1)");
  });

  it("step コンテナが登録されている", () => {
    // step は children を持つため、除去されると子孫ごとデータが失われる
    expect(CUSTOM_BLOCK_TYPES.has("step")).toBe(true);
    expect(KNOWN_BLOCK_TYPES.has("step")).toBe(true);
    expect(customBlockEntries.some((b) => b.type === "step")).toBe(true);
  });

  it("マルチカラム（columnList / column）が両方登録されている", () => {
    // columnList と column は 2 型セット。どちらか一方でも漏れると
    // sanitizeBlocks がカラムを children ごと除去し、カラム内の
    // 全ブロック（本文・表・画像）が道連れで消える。
    for (const type of ["columnList", "column"]) {
      expect(CUSTOM_BLOCK_TYPES.has(type)).toBe(true);
      expect(KNOWN_BLOCK_TYPES.has(type)).toBe(true);
      expect(customBlockEntries.some((b) => b.type === type)).toBe(true);
    }
  });

  it("既存のカスタムブロックも維持されている", () => {
    for (const type of ["callout", "bookmark", "pdf"]) {
      expect(KNOWN_BLOCK_TYPES.has(type)).toBe(true);
    }
  });

  it("すべてのカスタムブロックが Markdown 変換を持つ", () => {
    // ここが落ちたら、そのブロックは Markdown 書き出しで未知ブロック扱いになる。
    // content: "none" のブロック（チャート・計算・PDF 等）は本文テキストを
    // 持たないので、書き出しから跡形もなく消える。
    // 実際 calc は変換が無いまま、pdf は型名を "pdfViewer" と綴り違えたまま
    // 出荷されていた（どちらもテストが無かったので気づけなかった）。
    for (const entry of customBlockEntries) {
      expect(
        Object.keys(blockMarkdownConverters),
        `${entry.type} の to-markdown.ts を blocks/markdown.ts に登録すること`,
      ).toContain(entry.type);
    }
  });

  it("Markdown 変換レジストリに未登録型が紛れていない", () => {
    // 綴り違い（"pdfViewer"）がここで落ちる
    for (const type of Object.keys(blockMarkdownConverters)) {
      expect(CUSTOM_BLOCK_TYPES.has(type), `${type} は登録済みのブロック型ではない`).toBe(true);
    }
  });

  it("標準ブロック型（step の子になりうるもの）を含む", () => {
    for (const type of ["paragraph", "heading", "table", "image", "codeBlock"]) {
      expect(KNOWN_BLOCK_TYPES.has(type)).toBe(true);
    }
  });

  it("BlockNote の全デフォルトブロック型が KNOWN_BLOCK_TYPES に入る（除去されない）", () => {
    // エディタのスキーマ（base/editor.tsx）は defaultBlockSpecs を丸ごと使う。
    // つまりスキーマで作成・保存できる型は、読み込み時も全て既知でなければ
    // ならない。実際に divider / toggleListItem が手書きリストから漏れて、
    // /div で挿入した区切り線が「保存→再オープン」で消える事故が起きた。
    for (const type of Object.keys(defaultBlockSpecs)) {
      expect(KNOWN_BLOCK_TYPES.has(type), `default block "${type}" が未登録`).toBe(true);
    }
  });

  it("divider / toggleListItem が登録されている（読込消失の回帰ガード）", () => {
    expect(KNOWN_BLOCK_TYPES.has("divider")).toBe(true);
    expect(KNOWN_BLOCK_TYPES.has("toggleListItem")).toBe(true);
  });

  it("未知のブロック型は含まない（除去対象のまま）", () => {
    expect(KNOWN_BLOCK_TYPES.has("sampleScope")).toBe(false);
  });

  it("登録エントリに重複した type が無い", () => {
    const types = customBlockEntries.map((b) => b.type);
    expect(new Set(types).size).toBe(types.length);
  });
});

describe("inline registry", () => {
  it("カスタムインライン型が KNOWN_INLINE_TYPES に入る（除去されない）", () => {
    // ここが落ちたら、そのインライン要素は本文から静かに消えて自動保存される
    for (const type of CUSTOM_INLINE_TYPES) {
      expect(KNOWN_INLINE_TYPES.has(type)).toBe(true);
    }
  });

  it("インライン数式が登録されている", () => {
    // 実際にここが漏れていて、取り込んだ論文の本文から数式だけが消えた
    expect(KNOWN_INLINE_TYPES.has("inlineMath")).toBe(true);
  });

  it("標準のインライン型（text / link）を含む", () => {
    expect(KNOWN_INLINE_TYPES.has("text")).toBe(true);
    expect(KNOWN_INLINE_TYPES.has("link")).toBe(true);
  });

  it("未知のインライン型は含まない（除去対象のまま）", () => {
    expect(KNOWN_INLINE_TYPES.has("mention")).toBe(false);
  });
});

// sanitizeBlocks は note-app.tsx / side-peek.tsx 内の private 関数なので直接は呼べない。
// ここでは同じ判定（KNOWN_BLOCK_TYPES による filter ＋ children 再帰）を再現し、
// step とその子孫が保持されることを確認する。実関数と同じ集合を参照しているので、
// 登録漏れが起きればこのテストも落ちる。
// 実物の読み込みサニタイザ（note-app / SidePeek が使うのと同じ実装）
const sanitizeLike = (blocks: any[]) => sanitizeBlocksForLoad(blocks);

describe("sanitize 相当の挙動（step のデータ保護）", () => {
  const stepWithChildren = {
    id: "s1",
    type: "step",
    content: [{ type: "text", text: "反応 A を実施する", styles: {} }],
    children: [
      { id: "c1", type: "paragraph", content: [], children: [] },
      { id: "c2", type: "table", content: { type: "tableContent", rows: [] }, children: [] },
      { id: "c3", type: "image", props: { url: "x" }, children: [] },
      { id: "c4", type: "codeBlock", content: [], children: [] },
    ],
  };

  it("step が除去されず、子孫もすべて残る", () => {
    const out = sanitizeLike([stepWithChildren]);
    expect(out).toHaveLength(1);
    expect(out[0].type).toBe("step");
    expect(out[0].children.map((c: any) => c.type)).toEqual([
      "paragraph",
      "table",
      "image",
      "codeBlock",
    ]);
  });

  it("step の子にある未知ブロックだけが除去される", () => {
    const out = sanitizeLike([
      {
        ...stepWithChildren,
        children: [
          { id: "c1", type: "paragraph", children: [] },
          { id: "cx", type: "sampleScope", children: [] },
        ],
      },
    ]);
    expect(out[0].children.map((c: any) => c.type)).toEqual(["paragraph"]);
  });

  it("divider が保存→読込サニタイズで温存される", () => {
    // divider は content も children も持たないため、未知型扱いされると
    // 「子の持ち上げ」でも何も残らず跡形なく消える（実際に起きた症状）
    const out = sanitizeLike([
      { id: "p1", type: "paragraph", content: [], children: [] },
      { id: "d1", type: "divider", props: {}, children: [] },
      { id: "p2", type: "paragraph", content: [], children: [] },
    ]);
    expect(out.map((b: any) => b.type)).toEqual(["paragraph", "divider", "paragraph"]);
  });

  it("toggleListItem が children ごと温存される", () => {
    const out = sanitizeLike([
      {
        id: "t1",
        type: "toggleListItem",
        content: [{ type: "text", text: "トグル", styles: {} }],
        children: [{ id: "p1", type: "paragraph", content: [], children: [] }],
      },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].type).toBe("toggleListItem");
    expect(out[0].children.map((c: any) => c.type)).toEqual(["paragraph"]);
  });

  it("入れ子の step も保持される", () => {
    const out = sanitizeLike([
      {
        id: "outer",
        type: "step",
        children: [{ id: "inner", type: "step", children: [{ id: "p", type: "paragraph" }] }],
      },
    ]);
    expect(out[0].children[0].type).toBe("step");
    expect(out[0].children[0].children[0].type).toBe("paragraph");
  });

  it("未知のコンテナ型は children を持ち上げて温存する（道連れ削除しない）", () => {
    const out = sanitizeLike([
      {
        id: "u1",
        type: "futureContainer",
        children: [{ id: "p", type: "paragraph", children: [] }],
      },
    ]);
    expect(out.map((b: any) => b.type)).toEqual(["paragraph"]);
  });
});

describe("sanitize のカラム構造修復（不正構造で BlockNoteEditor.create が throw しない形にする）", () => {
  const para = (id: string) => ({ id, type: "paragraph", children: [] });

  it("正常な 2 カラムはそのまま保持される", () => {
    const out = sanitizeLike([
      {
        id: "cl",
        type: "columnList",
        children: [
          { id: "c1", type: "column", children: [para("p1")] },
          { id: "c2", type: "column", children: [para("p2")] },
        ],
      },
    ]);
    expect(out[0].type).toBe("columnList");
    expect(out[0].children.map((c: any) => c.type)).toEqual(["column", "column"]);
  });

  it("唯一の子が未知型で空になったカラムは drop され、columnList が解消される", () => {
    // column の content は blockContainer+（空を許さない）、columnList は
    // column column+（2 本以上）。修復しないと initialContent で throw する
    const out = sanitizeLike([
      {
        id: "cl",
        type: "columnList",
        children: [
          { id: "c1", type: "column", children: [{ id: "u", type: "futureBlock", children: [] }] },
          { id: "c2", type: "column", children: [para("p2")] },
        ],
      },
    ]);
    // c1 は空になり drop → 単一カラムの columnList は解消され中身が持ち上がる
    expect(out.map((b: any) => b.type)).toEqual(["paragraph"]);
    expect(out[0].id).toBe("p2");
  });

  it("カラムが全滅した columnList は丸ごと消える", () => {
    const out = sanitizeLike([
      {
        id: "cl",
        type: "columnList",
        children: [
          { id: "c1", type: "column", children: [{ id: "u1", type: "futureBlock", children: [] }] },
          { id: "c2", type: "column", children: [{ id: "u2", type: "futureBlock", children: [] }] },
        ],
      },
      para("after"),
    ]);
    expect(out.map((b: any) => b.type)).toEqual(["paragraph"]);
    expect(out[0].id).toBe("after");
  });

  it("columnList 直下の column 以外の子は外に持ち上げる", () => {
    const out = sanitizeLike([
      {
        id: "cl",
        type: "columnList",
        children: [
          { id: "c1", type: "column", children: [para("p1")] },
          { id: "c2", type: "column", children: [para("p2")] },
          para("stray"),
        ],
      },
    ]);
    expect(out.map((b: any) => b.type)).toEqual(["columnList", "paragraph"]);
    expect(out[0].children).toHaveLength(2);
    expect(out[1].id).toBe("stray");
  });
});

describe("sanitize のコードブロックの言語名（描けない名前で BlockNote が throw しない形にする）", () => {
  const code = (language: unknown) => ({
    id: "c1",
    type: "codeBlock",
    props: language === undefined ? {} : { language },
    content: [{ type: "text", text: "ls", styles: {} }],
    children: [],
  });

  it("別名はキーに寄せ、当てはまらない名前は text にする", () => {
    expect(sanitizeLike([code("bash")])[0].props.language).toBe("shellscript");
    expect(sanitizeLike([code("sh")])[0].props.language).toBe("shellscript");
    expect(sanitizeLike([code("env")])[0].props.language).toBe("text");
  });

  it("描ける名前と本文はそのまま", () => {
    const out = sanitizeLike([code("json")])[0];
    expect(out.props.language).toBe("json");
    expect(out.content[0].text).toBe("ls");
  });

  it("入れ子の中のコードブロックも読み替える", () => {
    const parent = { id: "p", type: "bulletListItem", props: {}, content: [], children: [code("bash")] };
    expect(sanitizeLike([parent])[0].children[0].props.language).toBe("shellscript");
  });

  it("コードブロック以外の props.language には触らない", () => {
    const para = { id: "p", type: "paragraph", props: { language: "bash" }, content: [], children: [] };
    expect(sanitizeLike([para])[0].props.language).toBe("bash");
  });
});

describe("KNOWN_STYLE_KEYS と未知 style の除去", () => {
  // BlockNote は styleSchema に無い style キーで throw する（silent drop ではない）。
  // 未来のビルドが新しい永続 style を保存しても、このビルドがノートを開けることを保証する。

  it("schema に渡す全 style（default + inline label + 上付き・下付き）が既知集合に入る", () => {
    for (const key of Object.keys(defaultStyleSpecs)) {
      expect(KNOWN_STYLE_KEYS.has(key), `default style ${key}`).toBe(true);
    }
    for (const key of Object.keys(inlineLabelStyleSpecs)) {
      expect(KNOWN_STYLE_KEYS.has(key), `custom style ${key}`).toBe(true);
    }
    for (const key of Object.keys(scriptStyleSpecs)) {
      expect(KNOWN_STYLE_KEYS.has(key), `script style ${key}`).toBe(true);
    }
  });

  it("上付き・下付きは読込で剥がされない（保存 → 再読込で書式が消えない）", () => {
    const out = sanitizeLike([
      {
        id: "p1",
        type: "paragraph",
        content: [
          { type: "text", text: "10", styles: {} },
          { type: "text", text: "5", styles: { superscript: true } },
          { type: "text", text: " Pa, H", styles: {} },
          { type: "text", text: "2", styles: { subscript: true, bold: true } },
        ],
        children: [],
      },
    ]);
    expect(out[0].content[1].styles).toEqual({ superscript: true });
    expect(out[0].content[3].styles).toEqual({ subscript: true, bold: true });
  });

  it("tableRowIdentity が既知集合に入る（読込で剥がされない）", () => {
    expect(KNOWN_STYLE_KEYS.has("tableRowIdentity")).toBe(true);
  });

  it("段落 inline の未知 style キーだけを剥がし、既知 style は残す", () => {
    const out = sanitizeLike([
      {
        id: "p1",
        type: "paragraph",
        content: [
          { type: "text", text: "hello", styles: { bold: true, futureStyle: "x" } },
        ],
        children: [],
      },
    ]);
    expect(out[0].content[0].styles).toEqual({ bold: true });
  });

  it("テーブルセル内 inline の未知 style キーを剥がす（link のネストも含む）", () => {
    const out = sanitizeLike([
      {
        id: "t1",
        type: "table",
        content: {
          type: "tableContent",
          rows: [
            {
              cells: [
                [{ type: "text", text: "行A", styles: { tableRowIdentity: "row_1", futureStyle: "x" } }],
                {
                  type: "tableCell",
                  content: [
                    {
                      type: "link",
                      href: "https://example.com",
                      styles: { futureStyle: "y" },
                      content: [{ type: "text", text: "リンク", styles: { futureStyle: "z", italic: true } }],
                    },
                  ],
                },
              ],
            },
          ],
        },
        children: [],
      },
    ]);
    const rows = out[0].content.rows;
    expect(rows[0].cells[0][0].styles).toEqual({ tableRowIdentity: "row_1" });
    const link = rows[0].cells[1].content[0];
    expect(link.styles).toEqual({});
    expect(link.content[0].styles).toEqual({ italic: true });
  });

  it("未知 style が無いブロックはオブジェクト同一性を保つ（無駄な再構築をしない）", () => {
    const content = [{ type: "text", text: "そのまま", styles: { bold: true } }];
    const out = sanitizeLike([
      { id: "p1", type: "paragraph", content, children: [] },
    ]);
    expect(out[0].content).toBe(content);
  });
});

describe("読み込みで、文字列・数・真偽でない props を落とす", () => {
  // ノートの JSON は他人が作れる（共有フォルダのノート・取り込んだファイル）。文字列を待つ描画に
  // 配列が渡ると DOM の側で文字列になり（img.src = ["https://…"]）、「文字列か」を見ている検査を
  // すり抜ける。読み込みで既定値に戻す
  const REMOTE_URL = "https://tracker.example/pixel/abc123.png";

  it("配列・オブジェクトの値は消え、ほかの値は残る", () => {
    const [image, para] = sanitizeBlocksForLoad([
      { id: "a", type: "image", props: { url: [REMOTE_URL], name: "fig.png", previewWidth: 320, showPreview: true }, children: [] },
      { id: "b", type: "paragraph", props: { textAlignment: { toString: "x" }, backgroundColor: "default" }, content: [], children: [] },
    ]);
    expect(image.props).toEqual({ name: "fig.png", previewWidth: 320, showPreview: true });
    expect(para.props).toEqual({ backgroundColor: "default" });
  });

  it("変える所が無いブロックの props は、同じオブジェクトのまま返す", () => {
    const props = { url: "local-media://abc", name: "fig.png", caption: "", showPreview: false, previewWidth: 0 };
    const [image] = sanitizeBlocksForLoad([{ id: "a", type: "image", props, children: [] }]);
    expect(image.props).toBe(props);
  });

  it("子ブロック・カラムの中の props も同じに落とす", () => {
    const [parent, list] = sanitizeBlocksForLoad([
      { id: "p", type: "paragraph", props: {}, content: [], children: [{ id: "c", type: "image", props: { url: [REMOTE_URL] }, children: [] }] },
      {
        id: "l",
        type: "columnList",
        props: {},
        children: [
          { id: "c1", type: "column", props: { width: [1] }, children: [{ id: "i1", type: "video", props: { url: [REMOTE_URL] }, children: [] }] },
          { id: "c2", type: "column", props: { width: 1 }, children: [{ id: "i2", type: "paragraph", props: {}, content: [], children: [] }] },
        ],
      },
    ]);
    expect(parent.children[0].props).toEqual({});
    expect(list.children[0].props).toEqual({});
    expect(list.children[0].children[0].props).toEqual({});
    expect(list.children[1].props).toEqual({ width: 1 });
  });

  it("props そのものが配列・文字列のときは空にする", () => {
    const [a, b] = sanitizeBlocksForLoad([
      { id: "a", type: "image", props: [REMOTE_URL], children: [] },
      { id: "b", type: "image", props: "x", children: [] },
    ]);
    expect(a.props).toEqual({});
    expect(b.props).toEqual({});
  });

  it("本文の独自要素と表のセルの props も同じに落とす", () => {
    const [para, table] = sanitizeBlocksForLoad([
      { id: "p", type: "paragraph", props: {}, content: [{ type: "inlineMath", props: { latex: ["x"] } }], children: [] },
      {
        id: "t",
        type: "table",
        props: {},
        content: {
          type: "tableContent",
          rows: [{ cells: [{ type: "tableCell", props: { backgroundColor: ["red"], colspan: 1 }, content: [{ type: "text", text: "c", styles: {} }] }] }],
        },
        children: [],
      },
    ]);
    expect(para.content[0].props).toEqual({});
    expect(table.content.rows[0].cells[0].props).toEqual({ colspan: 1 });
  });

  it("行き先が文字列でないリンクは、中の文字だけ残す（そのまま描くとノートが開けなくなる）", () => {
    const [para, table] = sanitizeBlocksForLoad([
      {
        id: "p",
        type: "paragraph",
        props: {},
        content: [
          { type: "text", text: "a ", styles: {} },
          { type: "link", href: ["javascript:alert(1)"], content: [{ type: "text", text: "x", styles: { bold: true } }, { type: "text", text: "y", styles: {} }] },
          { type: "link", href: "https://example.com/", content: [{ type: "text", text: "ok", styles: {} }] },
          { type: "link", content: [{ type: "text", text: "z", styles: {} }] },
        ],
        children: [],
      },
      {
        id: "t",
        type: "table",
        props: {},
        content: { type: "tableContent", rows: [{ cells: [[{ type: "link", href: { a: 1 }, content: [{ type: "text", text: "c", styles: {} }] }]] }] },
        children: [],
      },
    ]);
    expect(para.content).toEqual([
      { type: "text", text: "a ", styles: {} },
      { type: "text", text: "x", styles: { bold: true } },
      { type: "text", text: "y", styles: {} },
      { type: "link", href: "https://example.com/", content: [{ type: "text", text: "ok", styles: {} }] },
      { type: "text", text: "z", styles: {} },
    ]);
    expect(table.content.rows[0].cells[0]).toEqual([{ type: "text", text: "c", styles: {} }]);
  });

  it("今の版が書く形のノートは、何も変えない", () => {
    const blocks = [
      { id: "h", type: "heading", props: { level: 2, textAlignment: "left", backgroundColor: "default", textColor: "default", isToggleable: false }, content: [{ type: "text", text: "題", styles: {} }], children: [] },
      { id: "i", type: "image", props: { url: "local-media://abc", name: "fig.png", caption: "図", showPreview: true, previewWidth: 512 }, children: [] },
      { id: "p", type: "paragraph", props: {}, content: [{ type: "link", href: "https://example.com/", content: [{ type: "text", text: "ok", styles: {} }] }], children: [] },
    ];
    const out = sanitizeBlocksForLoad(blocks);
    expect(out).toEqual(blocks);
    expect(out[0].props).toBe(blocks[0].props);
    expect(out[2].content).toBe(blocks[2].content);
  });
});

describe("読み込みで、開けなくなる形を整える", () => {
  const text = (t: string, styles = {}) => ({ type: "text", text: t, styles });

  it("見出しの level は 1〜6 でない値だけ外す（\"2\" は描けるので残す）", () => {
    const levels = ["1 x", "<", 99, true, "2", 3].map(
      (level) => sanitizeBlocksForLoad([{ id: "h", type: "heading", props: { level }, content: [] }])[0].props,
    );
    expect(levels).toEqual([{}, {}, {}, {}, { level: "2" }, { level: 3 }]);
  });

  it("オブジェクトの id・styles の値・列幅・セルの props を外す", () => {
    const [para, table] = sanitizeBlocksForLoad([
      { id: { toString: 1 }, type: "paragraph", props: {}, content: [text("a", { textColor: { toString: 1 }, bold: true })] },
      {
        id: "t",
        type: "table",
        props: {},
        content: {
          type: "tableContent",
          columnWidths: [{ toString: 1 }, 120],
          rows: [{ cells: [{ type: "tableCell", content: "a", props: { backgroundColor: { toString: 1 } } }] }],
        },
      },
    ]);
    expect("id" in para).toBe(false);
    expect(para.content).toEqual([text("a", { bold: true })]);
    expect(table.content.columnWidths).toEqual([undefined, 120]);
    expect(table.content.rows[0].cells[0]).toEqual({ type: "tableCell", content: "a", props: {} });
  });

  it("空でない文字列でない id は外す（数・真偽・null・空文字・原型の名前）。入れ子のブロックも同じ", () => {
    for (const id of [5, 0, true, false, null, "", ["x"], { a: 1 }, "constructor", "__proto__"]) {
      const [table] = sanitizeBlocksForLoad([
        { id, type: "table", props: {}, content: { type: "tableContent", rows: [] }, children: [] },
      ]);
      expect("id" in table).toBe(false);
      const [outer] = sanitizeBlocksForLoad([
        { id: "p", type: "paragraph", props: {}, content: [], children: [{ id, type: "paragraph", props: {}, content: [] }] },
      ]);
      expect(outer.id).toBe("p");
      expect("id" in outer.children[0]).toBe(false);
    }
  });

  it("文字列の id は、数字だけでもそのまま通す", () => {
    const blocks = ["0", "5", "b-1", "true"].map((id) => ({ id, type: "paragraph", props: {}, content: [], children: [] }));
    expect(sanitizeBlocksForLoad(blocks).map((b) => b.id)).toEqual(["0", "5", "b-1", "true"]);
  });

  it("配列でない children・cells と、本文の null で例外にならない", () => {
    const mapContent = (content: any) => (Array.isArray(content) ? content.filter((c: any) => c.type !== "unknown") : content);
    const [para, table] = sanitizeBlocksForLoad(
      [
        { id: "p", type: "paragraph", props: {}, content: [null, text("a")], children: { length: 1 } },
        { id: "t", type: "table", props: {}, content: { type: "tableContent", rows: [{ cells: "ab" }] } },
      ],
      mapContent,
    );
    expect(para.content).toEqual([text("a")]);
    expect(para.children).toEqual([]);
    expect(table.content.rows).toEqual([{ cells: [] }]);
  });

  it("cells が空文字・0・false でも空の配列にする（null と無しはそのまま）", () => {
    const [table] = sanitizeBlocksForLoad([
      {
        id: "t",
        type: "table",
        props: {},
        content: { type: "tableContent", rows: [{ cells: "" }, { cells: 0 }, { cells: false }, { cells: null }, {}] },
      },
    ]);
    expect(table.content.rows).toEqual([{ cells: [] }, { cells: [] }, { cells: [] }, { cells: null }, {}]);
  });

  it("行き先の無いリンクの中身が文字列でも、文字は残る", () => {
    const [para] = sanitizeBlocksForLoad([
      { id: "p", type: "paragraph", props: {}, content: [{ type: "link", content: "xyz" }] },
    ]);
    expect(para.content).toEqual([text("xyz")]);
  });
});

describe("読み込みで、文字列の欄に入った文字列でない値を外す", () => {
  // 読み手は url・name を文字列として使う（url.match・name.trim）。数・真偽・null が残ると、
  // 描画のあとの処理（素材の解決・来歴の生成）が投げる
  it("画像の url・name・caption は、文字列でなければ外す（既定値に戻る）", () => {
    for (const bad of [5, 0, true, false, null]) {
      const [image] = sanitizeBlocksForLoad([
        { id: "i", type: "image", props: { url: bad, name: bad, caption: bad, previewWidth: 300, showPreview: true } },
      ]);
      expect(image.props).toEqual({ previewWidth: 300, showPreview: true });
    }
  });

  it("文字列の値・数や真偽の欄・定義に無い欄には触れず、同じオブジェクトのまま返す", () => {
    const blocks = [
      { id: "i", type: "image", props: { url: "", name: "a.png", caption: "c", previewWidth: 300, showPreview: false } },
      { id: "h", type: "heading", props: { level: 2, textColor: "red", textAlignment: "center" }, content: [] },
      { id: "c", type: "checkListItem", props: { checked: true }, content: [] },
      { id: "n", type: "numberedListItem", props: { start: 3 }, content: [] },
      { id: "p", type: "paragraph", props: { futureProp: 5, another: true }, content: [] },
      { id: "f", type: "file", props: { url: "local-media://m1", name: "a.pdf" } },
    ];
    const out = sanitizeBlocksForLoad(blocks);
    out.forEach((b, i) => expect(b.props).toBe(blocks[i].props));
  });

  it("ほかのブロックの文字列の欄も同じ（色・コードの言語名・自作のブロック）", () => {
    const [para, code, file] = sanitizeBlocksForLoad([
      { id: "p", type: "paragraph", props: { textColor: 5, backgroundColor: null, textAlignment: "left" }, content: [] },
      { id: "c", type: "codeBlock", props: { language: 5 }, content: [] },
      { id: "f", type: "file", props: { url: true, name: 0 } },
    ]);
    expect(para.props).toEqual({ textAlignment: "left" });
    expect(typeof (code.props.language ?? "")).toBe("string");
    expect(file.props).toEqual({});
  });

  it("どのブロック型も、定義から文字列の欄が読める（メディアは url と name を持つ）", () => {
    // 定義の形（spec.config.propSchema）が変わって一覧が空になると、この守りは黙って効かなくなる
    for (const type of ["image", "video", "audio", "file"]) {
      const [block] = sanitizeBlocksForLoad([{ id: "x", type, props: { url: 5, name: 5 } }]);
      expect(block.props).toEqual({});
    }
    // 自作のブロックは「定義を作る関数」で登録している（スキーマを組む base/editor.tsx と同じ読み方）
    const schemaOf = (entry: (typeof customBlockEntries)[number]): Record<string, any> =>
      (typeof entry.spec === "function" ? entry.spec() : entry.spec)?.config?.propSchema ?? {};
    const withStringProp = customBlockEntries.filter((entry) =>
      Object.values<any>(schemaOf(entry)).some((prop) => typeof prop?.default === "string" || prop?.type === "string"),
    );
    expect(withStringProp.length).toBeGreaterThan(5);
    for (const entry of withStringProp) {
      const schema = schemaOf(entry);
      const name = Object.keys(schema).find((k) => typeof schema[k]?.default === "string" || schema[k]?.type === "string")!;
      if (entry.type === "column" || entry.type === "columnList") continue;
      const [block] = sanitizeBlocksForLoad([{ id: "x", type: entry.type, props: { [name]: 5 } }]);
      expect(block.props, entry.type).toEqual({});
    }
  });
});

describe("読み込みで、表のセルの結合数を表の中に収める", () => {
  const text = (t: string) => ({ type: "text", text: t, styles: {} });
  const cell = (props: Record<string, unknown>, s = "a") => ({ type: "tableCell", props, content: [text(s)] });
  const table = (rows: any[][], extra: Record<string, unknown> = {}) => ({
    id: "t",
    type: "table",
    props: {},
    content: { type: "tableContent", rows: rows.map((cells) => ({ cells })), ...extra },
  });
  const spans = (block: any) =>
    block.content.rows.map((row: any) => row.cells.map((c: any) => [c.props?.colspan, c.props?.rowspan]));

  it("表からはみ出す結合数・整数でない値・1 未満・数でない値は外す（1 になる）", () => {
    for (const bad of [50000, 2_000_000, 3, 0, -1, 1.5, "2", true, null]) {
      const [out] = sanitizeBlocksForLoad([
        table([[cell({ colspan: bad, rowspan: bad, textColor: "red" }), cell({})], [cell({}), cell({})]], {
          columnWidths: [null, null],
        }),
      ]);
      expect(spans(out)[0][0], String(bad)).toEqual([undefined, undefined]);
      expect(out.content.rows[0].cells[0].props.textColor).toBe("red");
    }
  });

  it("表の中に収まる結合は、同じオブジェクトのまま通す（今の版が書く形）", () => {
    // 3 列 × 3 行。1 行目は 2 列をつないだセル＋縦に 3 行つないだセル、2 行目は 2 行つないだセル
    const blocks = [
      table(
        [
          [cell({ colspan: 2, rowspan: 1 }), cell({ colspan: 1, rowspan: 3 })],
          [cell({ colspan: 1, rowspan: 2 }), cell({ colspan: 1, rowspan: 1 })],
          [cell({ colspan: 1, rowspan: 1 })],
        ],
        { columnWidths: [100, null, 80] },
      ),
      // すべての行を 3 列ぶんつないだ表（セルの数より列が多い）
      table([[cell({ colspan: 3 })], [cell({ colspan: 3 })]], { columnWidths: [null, null, null] }),
    ];
    const out = sanitizeBlocksForLoad(blocks);
    out.forEach((b, i) => expect(b.content).toBe(blocks[i].content));
  });

  it("列幅の無い表は、いちばんセルの多い行のセルの数までの colspan を通す", () => {
    const [out] = sanitizeBlocksForLoad([
      table([[cell({ colspan: 3 }), cell({ colspan: 4 })], [cell({}), cell({}), cell({})]]),
    ]);
    expect(spans(out)[0]).toEqual([[3, undefined], [undefined, undefined]]);
  });

  it("rowspan は残りの行数まで", () => {
    const [out] = sanitizeBlocksForLoad([
      table([[cell({ rowspan: 2 }), cell({ rowspan: 3 })], [cell({ rowspan: 1 }), cell({ rowspan: 2 })]], {
        columnWidths: [null, null],
      }),
    ]);
    expect(spans(out)).toEqual([
      [[undefined, 2], [undefined, undefined]],
      [[undefined, 1], [undefined, undefined]],
    ]);
  });

  it("見出しの行数・列数は、表の中に収まる 0 以上の整数だけを通す", () => {
    const rows = [[cell({}), cell({})], [cell({}), cell({})], [cell({}), cell({})]];
    for (const bad of [1_000_000_000, 4_294_967_295, 1e21, 4, -1, 1.5, Number.MAX_SAFE_INTEGER]) {
      const [out] = sanitizeBlocksForLoad([
        table(rows, { columnWidths: [null, null], headerRows: bad, headerCols: bad, futureField: "keep" }),
      ]);
      expect("headerRows" in out.content, String(bad)).toBe(false);
      expect("headerCols" in out.content, String(bad)).toBe(false);
      expect(out.content.futureField).toBe("keep");
      expect(out.content.rows.map((row: any) => row.cells)).toEqual(rows);
    }
    // 片方だけ外す
    const [half] = sanitizeBlocksForLoad([table(rows, { columnWidths: [null, null], headerRows: 1, headerCols: 3 })]);
    expect(half.content.headerRows).toBe(1);
    expect("headerCols" in half.content).toBe(false);
  });

  it("収まる見出しの行数・列数と、数でない値は、同じオブジェクトのまま通す", () => {
    const rows = [[cell({}), cell({})], [cell({}), cell({})], [cell({}), cell({})]];
    const blocks = [
      table(rows, { columnWidths: [null, null], headerRows: 1, headerCols: 1 }),
      table(rows, { columnWidths: [null, null], headerRows: 0, headerCols: 0 }),
      table(rows, { columnWidths: [null, null], headerRows: 3, headerCols: 2 }),
      table(rows, { columnWidths: [null, null] }),
      table(rows, { columnWidths: [null, null], headerRows: null, headerCols: undefined }),
      table(rows, { columnWidths: [null, null], headerRows: true, headerCols: "1" }),
    ];
    const out = sanitizeBlocksForLoad(blocks);
    out.forEach((b, i) => expect(b.content, String(i)).toBe(blocks[i].content));
  });

  it("行がとても多い表でも投げない（列数を数える所で引数の上限に当たらない）", () => {
    const rows = Array.from({ length: 200_000 }, () => [[text("a")]]);
    expect(() => sanitizeBlocksForLoad([table(rows as any)])).not.toThrow();
  });
});

describe("columnList の直下でない column", () => {
  const p = (id: string) => ({ id, type: "paragraph", props: {}, content: [], children: [] });
  const column = (...children: any[]) => ({ type: "column", props: {}, children });
  const types = (blocks: any[]) => blocks.map((b) => b.type);

  it("最上位と、知らない型から持ち上がった column は中身だけを残す", async () => {
    const { sanitizeBlocksForLoad } = await import("./registry");
    expect(types(sanitizeBlocksForLoad([column(p("a"))]))).toEqual(["paragraph"]);
    const wrapped = [{ type: "columnGridV2", children: [column(p("a")), column(p("b"))] }];
    expect(types(sanitizeBlocksForLoad(wrapped))).toEqual(["paragraph", "paragraph"]);
  });

  it("columnList の中の column は残る（知らない型で包まれていても）", async () => {
    const { sanitizeBlocksForLoad } = await import("./registry");
    const list = [{ type: "columnList", props: {}, children: [column(p("a")), { type: "x", children: [column(p("b"))] }] }];
    const out = sanitizeBlocksForLoad(list);
    expect(types(out)).toEqual(["columnList"]);
    expect(types(out[0].children)).toEqual(["column", "column"]);
  });
});

describe("sanitizeBlocksForLoad（子が非常に多いブロック）", () => {
  it("持ち上げる子が 20 万件あっても例外にならない", () => {
    const kids = () => Array.from({ length: 200_000 }, (_, i) => ({ id: "k" + i, type: "paragraph" }));
    const t = performance.now();
    for (const block of [
      { type: "unknownType", children: kids() },
      { type: "column", children: kids() },
      { type: "columnList", children: [{ type: "column", children: kids() }] },
      { type: "columnList", children: kids() },
    ]) {
      const out = sanitizeBlocksForLoad([block]);
      expect(out).toHaveLength(200_000);
      expect([out[0].id, out[199_999].id]).toEqual(["k0", "k199999"]);
    }
    expect(performance.now() - t).toBeLessThan(15_000);
  }, 60_000);
});
