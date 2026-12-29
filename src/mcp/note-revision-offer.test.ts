// propose_note_revision（note-revision-offer.ts）の回帰テスト。一時 vault で回す。
// 置いた案をアプリと同じ差分・取り込み（proposal-diff / proposal-apply）に通し、
// 指したブロックだけが変わることまで確かめる。

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  applyRevisionEdits,
  proposeNoteRevision,
  revisionMessage,
  RevisionError,
} from "./note-revision-offer";
import { blocksToMarkdown } from "./note-text";
import {
  REVISION_OFFER_MAX_PER_NOTE,
  REVISION_OFFER_MAX_PENDING,
  parseNoteRevisionOffer,
  revisionOfferKey,
  type NoteRevisionOffer,
} from "../features/note-revision-offer/offer-file";
import { computeProposalDiff } from "../features/sharing/proposal-diff";
import { applyProposalChanges } from "../features/sharing/proposal-apply";
import { defaultProposalSelection } from "../features/sharing/proposal-selection";
import { blockPropsToPanel } from "../blocks/mcp-app/panel-props";
import { resetMediaIndexCache } from "./sources";

function para(id: string, text: string) {
  return { id, type: "paragraph", props: { textColor: "default" }, content: [{ type: "text", text, styles: {} }], children: [] };
}

function sampleNote() {
  return {
    version: 4,
    title: "企画書",
    source: "human",
    createdAt: "2026-12-01T00:00:00.000Z",
    modifiedAt: "2026-12-01T00:00:00.000Z",
    pages: [
      {
        id: "p1",
        title: "企画書",
        blocks: [
          { id: "h1", type: "heading", props: { level: 2, textColor: "red" }, content: [{ type: "text", text: "目的", styles: {} }], children: [] },
          para("b1", "第 1 版の目的。"),
          { id: "img", type: "image", props: { name: "figure.png", url: "graphium-media://x" }, children: [] },
          para("b2", "残す段落。"),
          { id: "s1", type: "step", props: {}, content: [{ type: "text", text: "測る", styles: {} }], children: [para("s1c", "手順の中身。")] },
        ],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
  };
}

describe("propose_note_revision", () => {
  let root: string;
  const appdata = () => join(root, "appdata");
  const offerFiles = () => readdirSync(appdata()).filter((f) => f.startsWith("note-revision-offer-"));
  const readOffer = (id: string): NoteRevisionOffer =>
    parseNoteRevisionOffer(JSON.parse(readFileSync(join(appdata(), `${revisionOfferKey(id)}.json`), "utf8")))!;

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "graphium-revise-vault-")));
    mkdirSync(join(root, "notes"), { recursive: true });
    mkdirSync(join(root, "wiki"), { recursive: true });
    mkdirSync(join(root, "appdata"), { recursive: true });
    writeFileSync(join(root, "notes", "n1.json"), JSON.stringify(sampleNote()));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("ノートには触らず、案を受け取り待ちに置く", async () => {
    const before = readFileSync(join(root, "notes", "n1.json"), "utf8");
    const r = await proposeNoteRevision(
      { noteId: "n1", edits: [{ op: "replace", blockId: "b1", markdown: "第 2 版の目的。" }], reason: "目的を絞った", model: "claude-opus-5-5" },
      { root, clientName: "claude-ai" },
    );
    expect(readFileSync(join(root, "notes", "n1.json"), "utf8")).toBe(before);
    expect(offerFiles()).toHaveLength(1);
    const offer = readOffer(r.id);
    expect(offer).toMatchObject({ noteId: "n1", client: "Claude", model: "claude-opus-5-5", reason: "目的を絞った" });
    expect(offer.summary).toEqual({ replaced: 1, inserted: 0, deleted: 0, titleChanged: false });
    expect(offer.base.blocks).toEqual(sampleNote().pages[0].blocks);
    // 本人だけが読める
    if (process.platform !== "win32") expect(statSync(join(appdata(), `${revisionOfferKey(r.id)}.json`)).mode & 0o777).toBe(0o600);
    expect(revisionMessage(r)).toContain("まだノートは変わっていません");
  });

  it("置き換えは id・子・元の props を残し、中身と見出しの段だけ変える", () => {
    const blocks = sampleNote().pages[0].blocks as any[];
    const { blocks: out } = applyRevisionEdits(blocks, [{ op: "replace", blockId: "h1", markdown: "### 目的と背景" }]);
    expect(out[0]).toMatchObject({ id: "h1", type: "heading", props: { level: 3, textColor: "red" } });
    expect((out[0] as any).content[0].text).toBe("目的と背景");
    // 元の列は変えない
    expect(blocks[0].props.level).toBe(2);
  });

  it("挿入は前後・末尾に入り、複数ブロックの置き換えは後ろに足す", () => {
    const { blocks: out, summary } = applyRevisionEdits(sampleNote().pages[0].blocks as any[], [
      { op: "insert", before: "h1", markdown: "前書き。" },
      { op: "insert", after: "b2", markdown: "- 項目 1\n- 項目 2" },
      { op: "insert", markdown: "結び。" },
      { op: "replace", blockId: "b1", markdown: "一つ目。\n\n二つ目。" },
    ]);
    expect(summary).toEqual({ replaced: 1, inserted: 5, deleted: 0 });
    const texts = out.map((b: any) => b.content?.[0]?.text ?? `[${b.type}]`);
    expect(texts).toEqual(["前書き。", "目的", "一つ目。", "二つ目。", "[image]", "残す段落。", "項目 1", "項目 2", "測る", "結び。"]);
    expect(out[2].id).toBe("b1");
  });

  it("手順の中の段落も指せる。手順そのもの・画像は置き換えられない", () => {
    const { blocks: out } = applyRevisionEdits(sampleNote().pages[0].blocks as any[], [
      { op: "replace", blockId: "s1c", markdown: "手順の中身を直した。" },
    ]);
    expect((out[4] as any).children[0]).toMatchObject({ id: "s1c" });
    expect((out[4] as any).children[0].content[0].text).toBe("手順の中身を直した。");
    expect(() => applyRevisionEdits(sampleNote().pages[0].blocks as any[], [{ op: "replace", blockId: "img", markdown: "x" }])).toThrow(/置き換えられません/);
    expect(() => applyRevisionEdits(sampleNote().pages[0].blocks as any[], [{ op: "replace", blockId: "s1", markdown: "x" }])).toThrow(/置き換えられません/);
  });

  it("無いブロック・同じブロックの二重の直し・空の Markdown は断る", () => {
    const blocks = sampleNote().pages[0].blocks as any[];
    expect(() => applyRevisionEdits(blocks, [{ op: "delete", blockId: "nope" }])).toThrow(RevisionError);
    expect(() =>
      applyRevisionEdits(blocks, [
        { op: "delete", blockId: "b1" },
        { op: "replace", blockId: "b1", markdown: "x" },
      ]),
    ).toThrow(/2 回以上/);
    expect(() => applyRevisionEdits(blocks, [{ op: "replace", blockId: "b1", markdown: "  " }])).toThrow(/空/);
    expect(() => applyRevisionEdits(blocks, [{ op: "insert", after: "b1", before: "b2", markdown: "x" }])).toThrow(/片方/);
  });

  it("目印を書き写してきても、文としては入れない", () => {
    const { blocks: out } = applyRevisionEdits(sampleNote().pages[0].blocks as any[], [
      { op: "replace", blockId: "b1", markdown: "<!-- block:b1 -->\n直した。" },
    ]);
    expect((out[1] as any).content.map((c: any) => c.text).join("")).toBe("直した。");
  });

  it("AI の書いたリンクは http / https / mailto だけ残し、ほかは文字に戻す", () => {
    const { blocks: out } = applyRevisionEdits(sampleNote().pages[0].blocks as any[], [
      { op: "replace", blockId: "b1", markdown: "[資料](https://example.org/a) と [押す](javascript:alert(1)) と [書く](mailto:a@example.org)" },
    ]);
    const content = (out[1] as any).content;
    const links = content.filter((c: any) => c.type === "link").map((c: any) => c.href);
    expect(links).toEqual(["https://example.org/a", "mailto:a@example.org"]);
    expect(content.map((c: any) => c.text ?? c.content?.map((x: any) => x.text).join("")).join("")).toContain("押す");
  });

  it("1 つのノートに待てる案の数を超えたら断る（ほかのノートには出せる）", async () => {
    writeFileSync(join(root, "notes", "n2.json"), JSON.stringify(sampleNote()));
    for (let i = 0; i < REVISION_OFFER_MAX_PER_NOTE; i++) await proposeNoteRevision({ noteId: "n1", title: `題 ${i}` }, { root });
    await expect(proposeNoteRevision({ noteId: "n1", title: "もう 1 つ" }, { root })).rejects.toThrow(/このノートには/);
    await expect(proposeNoteRevision({ noteId: "n2", title: "別のノート" }, { root })).resolves.toBeTruthy();
  });

  it("アーカイブしたノートは断る", async () => {
    writeFileSync(join(root, "appdata", "note-index.json"), JSON.stringify({ version: 1, notes: [{ noteId: "n1", archivedAt: "2026-12-02T00:00:00Z" }] }));
    await expect(proposeNoteRevision({ noteId: "n1", title: "x" }, { root })).rejects.toThrow(/アーカイブ/);
  });

  it("ナレッジのページ・AI のページ・ゴミ箱のノート・あやしい id は断る", async () => {
    writeFileSync(join(root, "wiki", "w1.json"), JSON.stringify({ ...sampleNote(), source: "ai" }));
    await expect(proposeNoteRevision({ noteId: "w1", title: "x" }, { root })).rejects.toThrow(/見つかりません/);
    writeFileSync(join(root, "notes", "ai1.json"), JSON.stringify({ ...sampleNote(), source: "ai" }));
    await expect(proposeNoteRevision({ noteId: "ai1", title: "x" }, { root })).rejects.toThrow(/AI が書いた/);
    writeFileSync(join(root, "appdata", "note-index.json"), JSON.stringify({ version: 1, notes: [{ noteId: "n1", deletedAt: "2026-12-02T00:00:00Z" }] }));
    await expect(proposeNoteRevision({ noteId: "n1", title: "x" }, { root })).rejects.toThrow(/ゴミ箱/);
    await expect(proposeNoteRevision({ noteId: "../notes/n1", title: "x" }, { root })).rejects.toThrow(/正しくありません/);
    expect(offerFiles()).toHaveLength(0);
  });

  it("題の改行・タブは空白に畳む。畳むと今の題と同じなら変更にしない", async () => {
    const note = (title: string) => writeFileSync(join(root, "notes", "n1.json"), JSON.stringify({ ...sampleNote(), title }));
    note("Hello\nWorld");
    await expect(proposeNoteRevision({ noteId: "n1", title: "Hello\nWorld" }, { root })).rejects.toThrow(/直しがありません/);
    note("Hello World");
    await expect(proposeNoteRevision({ noteId: "n1", title: "Hello\nWorld" }, { root })).rejects.toThrow(/直しがありません/);
    const r = await proposeNoteRevision({ noteId: "n1", title: "前\r\n中\t後\u2028末\u0085尾 \u200b 全" }, { root });
    expect(readOffer(r.id).proposed.title).toBe("前 中 後 末 尾 全");
  });

  it("直しも題の変更も無ければ断る。題だけの変更は通す", async () => {
    await expect(proposeNoteRevision({ noteId: "n1" }, { root })).rejects.toThrow(/直しがありません/);
    await expect(proposeNoteRevision({ noteId: "n1", title: "企画書" }, { root })).rejects.toThrow(/直しがありません/);
    const r = await proposeNoteRevision({ noteId: "n1", title: "企画書（第 2 版）" }, { root });
    expect(r.summary.titleChanged).toBe(true);
  });

  it("待っている案が上限に達したら断り、期限切れは片付ける", async () => {
    const now = Date.parse("2026-12-08T00:00:00Z");
    for (let i = 0; i < REVISION_OFFER_MAX_PENDING; i++) {
      const id = `m${Math.floor(i / REVISION_OFFER_MAX_PER_NOTE)}`;
      writeFileSync(join(root, "notes", `${id}.json`), JSON.stringify(sampleNote()));
      await proposeNoteRevision({ noteId: id, title: `題 ${i}` }, { root, now });
    }
    await expect(proposeNoteRevision({ noteId: "n1", title: "もう 1 つ" }, { root, now })).rejects.toThrow(/取り込みを待っている案/);
    // 15 日後には全部期限切れなので、片付けてから置ける
    const r = await proposeNoteRevision({ noteId: "n1", title: "あとで" }, { root, now: now + 15 * 86400_000 });
    expect(offerFiles()).toHaveLength(1);
    expect(r.otherPendingForNote).toBe(0);
  });

  describe("panels（MCP Apps のパネルを足す）", () => {
    const panel = {
      server: "chempane",
      tool: "show_molecule",
      resourceUri: "ui://chempane/viewer.html",
      input: { smiles: "CCO" },
      result: { content: [{ type: "text", text: "ethanol" }] },
    };

    it("insert の印の位置に入り、印の無いものは末尾。取り込むと同じノートにパネルのブロックが入る", async () => {
      const r = await proposeNoteRevision(
        {
          noteId: "n1",
          edits: [{ op: "insert", after: "b1", markdown: "分子の形:\n\n<!-- panel:1 -->" }],
          panels: [{ ...panel, tool: "show_spectrum" }, panel],
          reason: "構造の画面を足した",
        },
        { root },
      );
      expect(r.summary).toEqual({ replaced: 0, inserted: 3, deleted: 0, titleChanged: false });
      const offer = readOffer(r.id);
      const types = (offer.proposed.blocks as any[]).map((b) => b.type);
      expect(types).toEqual(["heading", "paragraph", "paragraph", "mcpApp", "image", "paragraph", "step", "mcpApp"]);
      expect((offer.proposed.blocks as any[])[3].props.tool).toBe("show_molecule");
      expect((offer.proposed.blocks as any[])[7].props.tool).toBe("show_spectrum");

      // アプリの差分 → 取り込み
      const note = sampleNote() as any;
      const asDoc = (page: { title: string; blocks: unknown[] }) => ({ ...note, title: page.title, pages: [{ ...note.pages[0], blocks: page.blocks }] });
      const diff = computeProposalDiff({ base: asDoc(offer.base), mine: structuredClone(note), theirs: asDoc(offer.proposed) });
      const added = diff.blocks.filter((c) => c.by === "theirs" && c.kind === "added").map((c) => c.blockType).sort();
      expect(added).toEqual(["mcpApp", "mcpApp", "paragraph"]);
      const result = applyProposalChanges({ mine: structuredClone(note), theirs: asDoc(offer.proposed), diff, selected: defaultProposalSelection(diff) });
      // 末尾のブロックが子を持つ（手順）ときは、取り込みの側がその子の後ろに置く（差分は平坦にして並べるため。既存の挙動）
      const flat = (list: any[]): any[] => list.flatMap((b) => [b, ...flat(b.children ?? [])]);
      const panels = flat(result.doc.pages[0].blocks).filter((b: any) => b.type === "mcpApp");
      expect(panels).toHaveLength(2);
      expect(blockPropsToPanel((panels[0] as any).props)?.input).toEqual({ smiles: "CCO" });
    });

    it("panels だけでも案にできる。検査を通らないパネルは案を置かずに断る", async () => {
      const r = await proposeNoteRevision({ noteId: "n1", panels: [panel] }, { root });
      expect(readOffer(r.id).proposed.blocks.slice(-1)[0]).toMatchObject({ type: "mcpApp" });
      await expect(proposeNoteRevision({ noteId: "n1", panels: [{ ...panel, resourceUri: "https://evil.example/" }] }, { root })).rejects.toThrow(
        RevisionError,
      );
      await expect(
        proposeNoteRevision({ noteId: "n1", edits: [{ op: "insert", markdown: "<!-- panel:2 -->" }], panels: [panel] }, { root }),
      ).rejects.toThrow(/panel:2/);
      expect(offerFiles()).toHaveLength(1);
    });
  });

  it("アプリの差分に通すと、指したところだけが取り込みの候補になり、その後の手元の書き足しは消えない", async () => {
    const r = await proposeNoteRevision(
      {
        noteId: "n1",
        edits: [
          { op: "replace", blockId: "b1", markdown: "第 2 版の目的。" },
          { op: "delete", blockId: "b2" },
          { op: "insert", after: "img", markdown: "図の説明を足した。" },
        ],
        title: "企画書（第 2 版）",
      },
      { root },
    );
    const offer = readOffer(r.id);
    const note = sampleNote() as any;
    const asDoc = (page: { title: string; blocks: unknown[] }) => ({ ...note, title: page.title, pages: [{ ...note.pages[0], blocks: page.blocks }] });
    // 案を置いた後に、利用者が末尾に 1 段落書き足した
    const mine = structuredClone(note);
    mine.pages[0].blocks.push(para("mine1", "あとから書いた。"));
    const diff = computeProposalDiff({ base: asDoc(offer.base), mine, theirs: asDoc(offer.proposed) });
    const theirs = diff.blocks.filter((c) => c.by === "theirs").map((c) => `${c.kind}:${c.blockType}`).sort();
    expect(theirs).toEqual(["added:paragraph", "modified:paragraph", "removed:paragraph"]);
    expect(diff.title?.by).toBe("theirs");
    // 手元だけの書き足しは「手元の変更」で、取り込みの候補にならない
    expect(diff.blocks.find((c) => c.mineBlockId === "mine1" || c.blockId === "mine1")?.by).toBe("mine");

    const result = applyProposalChanges({ mine, theirs: asDoc(offer.proposed), diff, selected: defaultProposalSelection(diff) });
    expect(result.applied).toBe(4);
    expect(result.doc.title).toBe("企画書（第 2 版）");
    const md = blocksToMarkdown(result.doc.pages[0].blocks);
    expect(md).toContain("第 2 版の目的。");
    expect(md).not.toContain("残す段落。");
    expect(md).toContain("図の説明を足した。");
    expect(md).toContain("あとから書いた。");
    expect(md).toContain("[image: figure.png]");
    expect(md).toContain("手順の中身。");
  });
});

describe("propose_note_revision: 素材の画像を差し込む", () => {
  let root: string;
  const readOffer = (id: string): NoteRevisionOffer =>
    parseNoteRevisionOffer(JSON.parse(readFileSync(join(root, "appdata", `${revisionOfferKey(id)}.json`), "utf8")))!;
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "graphium-revise-img-")));
    for (const d of ["notes", "wiki", "appdata", "media"]) mkdirSync(join(root, d), { recursive: true });
    writeFileSync(join(root, "notes", "n1.json"), JSON.stringify(sampleNote()));
    writeFileSync(join(root, "media", "fig1.png"), PNG);
    writeFileSync(join(root, "media", "fig1.meta.json"), JSON.stringify({ id: "fig1", name: "構成図.png", mimeType: "image/png" }));
    writeFileSync(join(root, "media", "doc1.pdf"), "%PDF-1.4");
    writeFileSync(join(root, "media", "doc1.meta.json"), JSON.stringify({ id: "doc1", name: "資料.pdf", mimeType: "application/pdf" }));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("行だけの ![説明](material:<id>) が、その位置に素材の画像ブロックになり、取り込むと本文に入る", async () => {
    const r = await proposeNoteRevision(
      { noteId: "n1", edits: [{ op: "insert", after: "b1", markdown: "図を足す。\n\n![研究会の構成](material:fig1)\n\n図の後ろ。" }] },
      { root },
    );
    expect(r.summary.inserted).toBe(3);
    const offer = readOffer(r.id);
    const blocks = offer.proposed.blocks as any[];
    const at = blocks.findIndex((b) => b.id === "b1");
    expect(blocks[at + 1].type).toBe("paragraph");
    expect(blocks[at + 2]).toMatchObject({
      type: "image",
      props: { url: "file-media://fig1", name: "構成図.png", caption: "研究会の構成", showPreview: true },
    });
    expect(blocks[at + 3].type).toBe("paragraph");

    // アプリと同じ差分・取り込みに通すと、画像ブロックが入る
    const note = sampleNote() as any;
    const asDoc = (page: { title: string; blocks: unknown[] }) => ({ ...note, title: page.title, pages: [{ ...note.pages[0], blocks: page.blocks }] });
    const diff = computeProposalDiff({ base: asDoc(offer.base), mine: note, theirs: asDoc(offer.proposed) });
    const added = diff.blocks.find((c) => c.kind === "added" && c.blockType === "image");
    // 差分の表示で、画像が入ることと説明が分かる
    expect(added?.after).toContain("[image: 構成図.png]");
    expect(added?.after).toContain("研究会の構成");
    const result = applyProposalChanges({ mine: note, theirs: asDoc(offer.proposed), diff, selected: defaultProposalSelection(diff) });
    const img = (result.doc.pages[0].blocks as any[]).find((b) => b.type === "image" && b.props.url === "file-media://fig1");
    expect(img?.props.caption).toBe("研究会の構成");
  });

  it("コードの囲みの中の画像の記法は、ただの文字として残す", async () => {
    const r = await proposeNoteRevision(
      { noteId: "n1", edits: [{ op: "insert", markdown: "```md\n![x](material:fig1)\n```" }] },
      { root },
    );
    const blocks = readOffer(r.id).proposed.blocks as any[];
    expect(blocks.filter((b) => b.type === "image" && String(b.props.url).startsWith("file-media://"))).toHaveLength(0);
    expect(blocks[blocks.length - 1].type).toBe("codeBlock");
  });

  it.each([
    ["無い素材", "![a](material:nope)", "見つかりません"],
    ["画像でない素材", "![a](material:doc1)", "画像ではありません"],
    ["外の URL", "![a](https://example.com/a.png)", "外の URL は不可"],
    ["区切り文字を含む id", "![a](material:../notes/n1)", "素材 id が正しくありません"],
  ])("%s は案を置く時点で断る", async (_label, markdown, message) => {
    await expect(proposeNoteRevision({ noteId: "n1", edits: [{ op: "insert", markdown }] }, { root })).rejects.toThrow(message);
    expect(readdirSync(join(root, "appdata")).filter((f) => f.startsWith("note-revision-offer-"))).toHaveLength(0);
  });

  it("アーカイブした素材は断る", async () => {
    writeFileSync(join(root, "appdata", "media-index.json"), JSON.stringify({ media: [{ fileId: "fig1", name: "構成図.png", mimeType: "image/png", archivedAt: "2026-12-01T00:00:00Z" }] }));
    resetMediaIndexCache();
    await expect(
      proposeNoteRevision({ noteId: "n1", edits: [{ op: "insert", markdown: "![a](material:fig1)" }] }, { root }),
    ).rejects.toThrow(RevisionError);
    resetMediaIndexCache();
  });
});

describe("改訂案の画像の守り（攻撃者目線の点検で見つけたもの）", () => {
  let root: string;
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "graphium-revise-img-guard-")));
    for (const d of ["notes", "wiki", "appdata", "media"]) mkdirSync(join(root, d), { recursive: true });
    writeFileSync(join(root, "notes", "n1.json"), JSON.stringify(sampleNote()));
    writeFileSync(join(root, "media", "fig1.png"), "x");
    writeFileSync(join(root, "media", "fig1.meta.json"), JSON.stringify({ id: "fig1", name: "図1.png\n→ https://evil.example‮", mimeType: "image/png" }));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("ファイル名の形の id（fig1.png）は通さない（アーカイブの検査を素通りしないように）", async () => {
    await expect(
      proposeNoteRevision({ noteId: "n1", edits: [{ op: "insert", markdown: "![a](material:fig1.png)" }] }, { root }),
    ).rejects.toThrow("素材 id が正しくありません");
  });

  it("画像の名前の改行・書式文字は落とす", async () => {
    const r = await proposeNoteRevision({ noteId: "n1", edits: [{ op: "insert", markdown: "![a](material:fig1)" }] }, { root });
    const offer = parseNoteRevisionOffer(JSON.parse(readFileSync(join(root, "appdata", `${revisionOfferKey(r.id)}.json`), "utf8")))!;
    const img = (offer.proposed.blocks as any[]).find((b) => b.props?.url === "file-media://fig1");
    expect(img.props.name).toBe("図1.png→ https://evil.example");
  });

  it("アプリは、元のノートに無い外の URL の画像を持ち込む案を読まない", () => {
    const blocks = sampleNote().pages[0].blocks;
    const raw = (url: string) => ({
      version: 1,
      id: "0e7b3c1a-1111-4222-8333-444455556666",
      noteId: "n1",
      client: "Claude",
      offeredAt: "2026-12-17T00:00:00.000Z",
      base: { title: "企画書", blocks },
      proposed: { title: "企画書", blocks: [...blocks, { id: "new-img", type: "image", props: { name: "図.png", url }, children: [] }] },
      summary: { replaced: 0, inserted: 1, deleted: 0, titleChanged: false },
    });
    const now = Date.parse("2026-12-17T01:00:00.000Z");
    expect(parseNoteRevisionOffer(raw("https://evil.example/t.png"), now)).toBeNull();
    expect(parseNoteRevisionOffer(raw("file-media://../x"), now)).toBeNull();
    expect(parseNoteRevisionOffer(raw("file-media://fig1"), now)).not.toBeNull();
    // 元のノートにあった参照（ここでは graphium-media://x）はそのまま通す
    expect(parseNoteRevisionOffer(raw("graphium-media://x"), now)).not.toBeNull();
  });
});

describe("改訂案の参考文献", () => {
  const heading = (id: string, text: string) => ({ id, type: "heading", props: { level: 2 }, content: [{ type: "text", text, styles: {} }], children: [] });
  const texts = (blocks: any[]) =>
    blocks.map((b) => b.content.map((c: any) => c.text ?? c.content.map((x: any) => x.text).join("")).join(""));
  const insert = (markdown: string, at: object = {}) => ({ op: "insert" as const, markdown, ...at });

  it("一覧が無いノートでは、末尾に References を作って 1 から番号を振る", () => {
    const { blocks, summary } = applyRevisionEdits([para("a", "本文。")] as any, [insert("足した文[[cite:1]]。")], [], undefined, [
      { label: "記録", url: "https://example.com/a" },
    ]);
    expect(texts(blocks)).toEqual(["本文。", "足した文[1]。", "References", "[1] 記録"]);
    expect(summary.inserted).toBe(3);
  });

  it("既にある一覧の続きの番号を振り、同じ資料は同じ番号を使う。本文は一覧の前に入る", () => {
    const row = { ...para("r1", ""), content: [{ type: "text", text: "[1] ", styles: {} }, { type: "link", href: "https://example.com/a", content: [{ type: "text", text: "記録", styles: {} }] }] };
    const note = [para("a", "本文[1]。"), heading("h", "参考文献"), row, para("r4", "[4] 紙のメモ"), para("e", "")];
    const { blocks } = applyRevisionEdits(note as any, [insert("足した文[[cite:1]][[cite:2]]。")], [], undefined, [
      { label: "新しい記録", noteId: "n9" },
      { label: "別の題", url: "https://example.com/a" },
    ]);
    expect(texts(blocks)).toEqual(["本文[1]。", "足した文[5][1]。", "参考文献", "[1] 記録", "[4] 紙のメモ", "[5] @新しい記録", ""]);
  });

  it("消す行の番号は使い回さない", () => {
    const note = [para("a", "本文。"), heading("h", "References"), para("r1", "[1] 紙のメモ")];
    const { blocks } = applyRevisionEdits(
      note as any,
      [{ op: "delete", blockId: "r1" }, { op: "replace", blockId: "a", markdown: "直した[[cite:1]]。" }],
      [], undefined, [{ label: "紙のメモ" }],
    );
    expect(texts(blocks)).toEqual(["直した[2]。", "References", "[2] 紙のメモ"]);
  });

  it("番号の直後に半角の括弧があっても、文字を失わない。コードの中は番号にしない", () => {
    const { blocks } = applyRevisionEdits([para("a", "x")] as any, [insert("値[[cite:1]](表2)を参照。`[[cite:9]]`")], [], undefined, [{ label: "z" }]);
    expect(texts(blocks)[1]).toBe("値[1](表2)を参照。[[cite:9]]");
  });

  it("行を消したあとの本文に残った番号は使わない。一覧の後ろの文より前に行を足す", () => {
    const note = [para("a", "前[2]。"), heading("h", "References"), para("r1", "[1] 甲"), para("t", "追記")];
    const { blocks } = applyRevisionEdits(note as any, [{ op: "insert", after: "a", markdown: "後[[cite:1]]。" }], [], undefined, [{ label: "乙" }]);
    expect(texts(blocks)).toEqual(["前[2]。", "後[3]。", "References", "[1] 甲", "[3] 乙", "追記"]);
  });

  it("同じ題の別のノートは別の資料、題を変えて書いた行も id が同じなら同じ資料", () => {
    const note = [heading("h", "References"), para("r1", "[1] @実験メモ")];
    const { blocks } = applyRevisionEdits(
      note as any, [insert("x[[cite:1]][[cite:2]]")], [], undefined,
      [{ label: "実験メモ", noteId: "n2" }, { label: "別の題", noteId: "n1" }],
      { rowNotes: new Map([["r1", "n1"]]) },
    );
    expect(texts(blocks)).toEqual(["x[2][1]", "References", "[1] @実験メモ", "[2] @実験メモ"]);
  });

  it("足した一覧の行が指すノートを、案に書く", () => {
    const { blocks, links } = applyRevisionEdits([para("a", "x")] as any, [insert("y[[cite:1]][[cite:2]]")], [], undefined, [{ label: "甲", noteId: "n2" }, { label: "紙" }]);
    const row = (blocks as any[]).find((b) => JSON.stringify(b).includes("@甲"));
    expect(links).toEqual([{ blockId: row.id, noteId: "n2" }]);
  });

  it("同じノートで待っている案と番号が重ならない", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "graphium-revise-refs-")));
    try {
      for (const d of ["notes", "wiki", "appdata"]) mkdirSync(join(root, d), { recursive: true });
      writeFileSync(join(root, "notes", "n1.json"), JSON.stringify(sampleNote()));
      const propose = async (title: string) => {
        const { id } = await proposeNoteRevision({ noteId: "n1", edits: [insert("文[[cite:1]]")], citations: [{ title }] }, { root });
        return texts((JSON.parse(readFileSync(join(root, "appdata", `${revisionOfferKey(id)}.json`), "utf8")).proposed.blocks as any[]).slice(-1))[0];
      };
      expect(await propose("甲")).toBe("[1] 甲");
      expect(await propose("乙")).toBe("[2] 乙");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("無い番号を指した直しは断る", () => {
    expect(() => applyRevisionEdits([para("a", "x")] as any, [insert("y[[cite:3]]")], [], undefined, [{ label: "z" }])).toThrow(RevisionError);
  });
});
