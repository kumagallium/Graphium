// @vitest-environment jsdom
//
// markdown-import（[[wikilink]] の 2 パス解決）のユニットテスト
//
// - buildWikiLinkResolver: 「今回のインポート → 既存ノート」の解決順
// - applyWikiLinkResolution: 全件未解決でも必ず updates に含める
//   （pass 1 で保存した本文にプレースホルダが残るのを防ぐ）
// - エクスポート → 再インポートのラウンドトリップ（[[タイトル]] の対称性）

import { describe, it, expect } from "vitest";
import {
  importMarkdownToGraphiumDoc,
  rewriteImageReferences,
  buildWikiLinkResolver,
  applyWikiLinkResolution,
  resolveWikiLinks,
  type WikiLinkRef,
} from "./import";
import type { GraphiumDocument } from "../../lib/document-types";
import { applyNewNoteWidth } from "../paper-mode/new-note-draft";
import { graphiumDocToMarkdown } from "../markdown-export/doc-to-markdown";

// pass 1 の出力相当（センチネル入り本文）のテスト用 doc
function makeDoc(texts: string[], mentions: { text: string; styles?: Record<string, unknown> }[] = []): GraphiumDocument {
  const now = "2026-08-04T00:00:00.000Z";
  const blocks = texts.map((t, i) => ({
    id: `b${i}`,
    type: "paragraph",
    props: {},
    content: [{ type: "text", text: t, styles: {} }],
    children: [],
  }));
  if (mentions.length > 0) {
    blocks.push({
      id: `b${texts.length}`,
      type: "paragraph",
      props: {},
      content: mentions.map((m) => ({ type: "text", text: m.text, styles: m.styles ?? {} })) as any,
      children: [],
    });
  }
  return {
    version: 5,
    title: "Imported",
    pages: [{
      id: "p1",
      title: "Imported",
      blocks,
      labels: {},
      provLinks: [],
      knowledgeLinks: [],
    }],
    createdAt: now,
    modifiedAt: now,
    source: "human",
  } as unknown as GraphiumDocument;
}

describe("buildWikiLinkResolver", () => {
  it("今回のインポート分を最優先で解決する", () => {
    const resolver = buildWikiLinkResolver(
      new Map([["note a", "imported-1"]]),
      [{ noteId: "existing-1", title: "Note A" }],
    );
    expect(resolver("Note A")).toBe("imported-1");
  });

  it("インポート分に無ければ既存ノートへフォールバックする（大文字小文字・前後空白を無視）", () => {
    const resolver = buildWikiLinkResolver(new Map(), [
      { noteId: "existing-1", title: "  Note A " },
    ]);
    expect(resolver("note a")).toBe("existing-1");
  });

  it("同名の既存ノートは modifiedAt が最新のものを選ぶ", () => {
    const resolver = buildWikiLinkResolver(new Map(), [
      { noteId: "old", title: "Dup", modifiedAt: "2026-01-01T00:00:00.000Z" },
      { noteId: "newer", title: "Dup", modifiedAt: "2026-06-01T00:00:00.000Z" },
    ]);
    expect(resolver("Dup")).toBe("newer");
  });

  it("どこにも一致が無ければ null を返す", () => {
    const resolver = buildWikiLinkResolver(new Map(), [{ noteId: "n", title: "Other" }]);
    expect(resolver("Nowhere")).toBeNull();
  });

  it("macOS の NFD ファイル名（濁点分解）と NFC の [[リンク]] を照合できる", () => {
    // macOS の File.name は「が」を「か + ゙」に分解した NFD で返す
    const nfdBaseName = "論理が正しくても、間違えている可能性を受け入れる姿勢が必要である".normalize("NFD");
    const resolver = buildWikiLinkResolver(
      new Map([[nfdBaseName.toLowerCase(), "imported-1"]]),
      [],
    );
    const nfcTarget = "論理が正しくても、間違えている可能性を受け入れる姿勢が必要である".normalize("NFC");
    expect(nfdBaseName).not.toBe(nfcTarget); // 前提: 素の比較では不一致
    expect(resolver(nfcTarget)).toBe("imported-1");
  });

  it("既存ノートの NFD タイトルにも NFC の [[リンク]] が一致する", () => {
    const resolver = buildWikiLinkResolver(new Map(), [
      { noteId: "n1", title: "人に届けるには論理と情理が必要である".normalize("NFD") },
    ]);
    expect(resolver("人に届けるには論理と情理が必要である".normalize("NFC"))).toBe("n1");
  });
});

describe("表とコードの中の [[ ]]", () => {
  const load = (md: string) => importMarkdownToGraphiumDoc(new File([md], "a.md", { type: "text/markdown" }));

  it("表のセルのリンクも、解決できれば @ のリンクに、できなければ元の文字に戻す", async () => {
    const { doc, wikilinks } = await load("| 試料 | 備考 |\n| --- | --- |\n| [[Alpha]] | [[Beta]] の続き |\n");
    const resolved = resolveWikiLinks(doc, wikilinks, (t) => (t === "Alpha" ? "n1" : null));
    const text = JSON.stringify(resolved.pages[0].blocks);
    expect(text).not.toContain("GWLINK");
    expect(text).toContain("@Alpha");
    expect(text).toContain("[[Beta]]");
    expect(resolved.pages[0].knowledgeLinks).toMatchObject([{ targetNoteId: "n1" }]);
  });

  it("画像の説明にコードや [[ ]] があっても、内部の目印が名前に残らない", async () => {
    const url = "https://example.com/b.png";
    const { doc, wikilinks } = await load(`本文 ![装置 \`A-1\`](${url}) の写真\n\n| 像 |\n| --- |\n| ![\`x\` の像](${url}) |\n\n![[[Alpha]] の像](${url})\n\n![ふつう](${url})\n`);
    const names: string[] = [];
    const visit = (b: any) => { if (b.type === "image") names.push(b.props.name); b.children?.forEach(visit); };
    resolveWikiLinks(doc, wikilinks, () => "n1").pages[0].blocks.forEach(visit);
    expect(names).toEqual(["装置 `A-1`", "`x` の像", "[[Alpha]] の像", "ふつう"]);
  });

  it("コードの中の [[ ]] は 1 文字も変えない", async () => {
    const code = 'if [[ -f "$f" ]]; then\n  if [[ ${#a} -gt 0 ]]; then echo "![[x]] ![a](b.png)"; fi\nfi';
    const { doc, wikilinks } = await load(`本文 [[Alpha]] と \`[[ -z $x ]]\`\n\n\`\`\`bash\n${code}\n\`\`\`\n`);
    expect(wikilinks).toEqual([{ target: "Alpha", display: "Alpha" }]);
    const blocks = resolveWikiLinks(doc, wikilinks, () => "n1").pages[0].blocks as any[];
    expect(blocks.find((b) => b.type === "codeBlock").content[0].text).toBe(code);
    expect(JSON.stringify(blocks[0].content)).toContain("[[ -z $x ]]");
  });

  it("リンクの表示名に付いた ` は、そのまま残る", async () => {
    const { wikilinks } = await load("[[Alpha|`a`]]");
    expect(wikilinks).toEqual([{ target: "Alpha", display: "`a`" }]);
  });
});

describe("importMarkdownToGraphiumDoc のタイトル正規化", () => {
  it("本文にリンクの目印と同じ文字があっても、リンクに化けない", async () => {
    const file = new File(["{{GWLINK_0}} と [[別ノート]]"], "a.md", { type: "text/markdown" });
    const { doc, wikilinks } = await importMarkdownToGraphiumDoc(file);
    const resolved = JSON.stringify(resolveWikiLinks(doc, wikilinks, () => null));
    expect(resolved).toContain("{{GWLINK_0}}");
    expect(resolved.split("[[別ノート]]")).toHaveLength(2);
  });

  it("パースの途中で目印と同じ形になった文字があっても、リンクを複製しない", async () => {
    const file = new File([`[[別ノート]]\n\n${"{{GWLINK&#95;0}}".repeat(50)}`], "a.md", { type: "text/markdown" });
    const { doc, wikilinks } = await importMarkdownToGraphiumDoc(file);
    const resolved = resolveWikiLinks(doc, wikilinks, () => "n1");
    expect(resolved.pages[0].knowledgeLinks).toHaveLength(1);
    expect(JSON.stringify(resolved).split("@別ノート")).toHaveLength(2);
    // 渡した配列は変えない
    expect(wikilinks).toHaveLength(1);
    expect(wikilinks[0].target).toBe("別ノート");
  });

  it("NFD のファイル名から作るタイトルは NFC に正規化される", async () => {
    const nfdName = "時間の向きがない".normalize("NFD");
    const file = new File(["# heading\n\nbody"], `${nfdName}.md`, { type: "text/markdown" });
    const { doc } = await importMarkdownToGraphiumDoc(file);
    expect(doc.title).toBe("時間の向きがない".normalize("NFC"));
    expect(doc.title).not.toBe(nfdName);
  });
});

describe("applyWikiLinkResolution", () => {
  it("全件未解決でも updates に含め、プレースホルダを [[リンク]] テキストへ戻す", () => {
    const wikilinks: WikiLinkRef[] = [{ target: "Missing", display: "Missing" }];
    const doc = makeDoc(["see {{GWLINK_0}}"]);
    const { updates, resolvedCount, unresolvedCount } = applyWikiLinkResolution(
      new Map([["n1", { doc, wikilinks }]]),
      () => null,
    );
    expect(updates.has("n1")).toBe(true);
    const blocks = updates.get("n1")!.pages[0].blocks as any[];
    const joined = blocks[0].content.map((c: any) => c.text).join("");
    expect(joined).toBe("see [[Missing]]");
    expect(joined).not.toContain("GWLINK");
    expect(resolvedCount).toBe(0);
    expect(unresolvedCount).toBe(1);
  });

  it("エイリアス付きの未解決リンクは [[target|display]] に戻す", () => {
    const wikilinks: WikiLinkRef[] = [{ target: "Real Name", display: "alias" }];
    const doc = makeDoc(["{{GWLINK_0}}"]);
    const { updates } = applyWikiLinkResolution(new Map([["n1", { doc, wikilinks }]]), () => null);
    const blocks = updates.get("n1")!.pages[0].blocks as any[];
    expect(blocks[0].content.map((c: any) => c.text).join("")).toBe("[[Real Name|alias]]");
  });

  it("解決できたリンクは青字 @表示 + knowledgeLinks になる", () => {
    const wikilinks: WikiLinkRef[] = [{ target: "Other", display: "Other" }];
    const doc = makeDoc(["see {{GWLINK_0}}"]);
    const { updates, resolvedCount } = applyWikiLinkResolution(
      new Map([["n1", { doc, wikilinks }]]),
      (t) => (t === "Other" ? "other-id" : null),
    );
    const page = updates.get("n1")!.pages[0] as any;
    const mention = page.blocks[0].content.find((c: any) => c.text === "@Other");
    expect(mention?.styles?.textColor).toBe("blue");
    expect(page.knowledgeLinks).toHaveLength(1);
    expect(page.knowledgeLinks[0]).toMatchObject({
      sourceBlockId: "b0",
      targetNoteId: "other-id",
      type: "reference",
      layer: "knowledge",
      createdBy: "system",
    });
    expect(resolvedCount).toBe(1);
  });

  it("wikilinks の無いノートは updates に含めない", () => {
    const doc = makeDoc(["plain text"]);
    const { updates } = applyWikiLinkResolution(new Map([["n1", { doc, wikilinks: [] }]]), () => null);
    expect(updates.size).toBe(0);
  });

  // 取り込みは 1 パス目で幅を足した doc を 2 パス目（リンク解決の上書き保存）へそのまま渡す。
  // 2 パス目の出力に幅が残らないと、リンクを含むノートだけ標準に戻る。
  it("取り込み時に足した A4 の幅は、リンク解決後の doc にも残る", () => {
    const wikilinks: WikiLinkRef[] = [{ target: "Other", display: "Other" }];
    const a4 = applyNewNoteWidth(makeDoc(["see {{GWLINK_0}}"]), true);
    const { updates } = applyWikiLinkResolution(
      new Map([["n1", { doc: a4, wikilinks }]]),
      (t) => (t === "Other" ? "other-id" : null),
    );
    expect((updates.get("n1") as any).paperSize).toBe("a4");
  });

  it("設定オフなら、リンク解決後の doc にも幅の項目は付かない", () => {
    const wikilinks: WikiLinkRef[] = [{ target: "Other", display: "Other" }];
    const std = applyNewNoteWidth(makeDoc(["see {{GWLINK_0}}"]), false);
    const { updates } = applyWikiLinkResolution(new Map([["n1", { doc: std, wikilinks }]]), () => null);
    expect((updates.get("n1") as any).paperSize).toBeUndefined();
  });
});

describe("エクスポート → 再インポートのラウンドトリップ", () => {
  const mentionDoc = () =>
    makeDoc(["intro"], [
      { text: "see " },
      { text: "@Other Note", styles: { textColor: "blue" } },
    ]);

  it("エクスポートはメンションをエスケープ無しの [[タイトル]] で書き出す", async () => {
    const md = await graphiumDocToMarkdown(mentionDoc());
    expect(md).toContain("[[Other Note]]");
    expect(md).not.toContain("\\[");
  });

  it("エクスポートした Markdown を再インポートするとリンクが復元される", async () => {
    const md = await graphiumDocToMarkdown(mentionDoc());
    const file = new File([md], "Imported.md", { type: "text/markdown" });
    const { doc, wikilinks } = await importMarkdownToGraphiumDoc(file);
    expect(wikilinks).toEqual([{ target: "Other Note", display: "Other Note" }]);

    const resolver = buildWikiLinkResolver(new Map(), [
      { noteId: "other-1", title: "Other Note" },
    ]);
    const { updates } = applyWikiLinkResolution(new Map([["n1", { doc, wikilinks }]]), resolver);
    const page = updates.get("n1")!.pages[0] as any;
    expect(page.knowledgeLinks).toHaveLength(1);
    expect(page.knowledgeLinks[0].targetNoteId).toBe("other-1");
    const allText = JSON.stringify(page.blocks);
    expect(allText).toContain("@Other Note");
    expect(allText).not.toContain("GWLINK");
  });
});

describe("importMarkdownToGraphiumDoc の画像参照走査（細工入力）", () => {
  const opts = {
    resolveImage: async () => null,
    uploadImage: async () => "u",
  };

  it("閉じない `![` の繰り返しでも短時間で返る（2 次の計算量にならない）", async () => {
    const t = Date.now();
    await rewriteImageReferences("![".repeat(100_000), opts);
    expect(Date.now() - t).toBeLessThan(2000);
  });

  it("閉じない `![a](` の繰り返しでも短時間で返る", async () => {
    const t = Date.now();
    await rewriteImageReferences("![a](".repeat(50_000), opts);
    expect(Date.now() - t).toBeLessThan(2000);
  });

  it("長い data: URL の画像があっても、後ろの通常画像とずれない", async () => {
    const data = "data:image/png;base64," + "A".repeat(5000);
    const md = `![a](${data})\n\n![b](pic.png)`;
    const { doc } = await importMarkdownToGraphiumDoc(new File([md], "x.md"), {
      resolveImage: async () => new File(["x"], "pic.png"),
      uploadImage: async () => "uploaded://pic",
    });
    expect((doc.pages[0].blocks as any[]).map((b) => b.props.url)).toEqual([data, "uploaded://pic"]);
  });

  it("alt・title が長くても従来どおり当たる（従来の正規表現と同じ結果）", async () => {
    const cases = [
      `![${"x".repeat(500)}](a.png "${"t".repeat(500)}")`,
      '![a](b.png "t")![c](d.png)',
      "![a]( b.png)",
      "![a](b.png  \n \"t\"  )",
      "![[x]](y) ![a](b c)",
      "![a![b](c.png)",
      "text ![](x.png) tail",
    ];
    const old = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
    for (const md of cases) {
      const expected = [...md.matchAll(old)].map((m) => m[2]);
      const got: string[] = [];
      await rewriteImageReferences(
        md,
        {
          resolveImage: async (u: string) => {
            got.push(u);
            return null;
          },
          uploadImage: async () => "u",
        },
      );
      expect(got).toEqual([...new Set(expected)].filter((u) => !/^[a-z]+:\/\//i.test(u)));
    }
  });

  it("空白の前で止まる `![a](x` の繰り返しでも短時間で返る", async () => {
    const t = Date.now();
    await rewriteImageReferences("![a](x".repeat(30_000) + " ".repeat(30_000) + '"', opts);
    expect(Date.now() - t).toBeLessThan(2000);
  });

  it("壊れたパーセント符号の画像 URL で取り込み全体が落ちない", async () => {
    const file = new File(["![a](%E0%A4%A.png)\n\nbody"], "x.md", { type: "text/markdown" });
    await expect(importMarkdownToGraphiumDoc(file, opts)).resolves.toBeTruthy();
  });
});
