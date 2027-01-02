// @vitest-environment jsdom
// テンプレート挿入（features/template/insert.ts）のテスト
//
// 挿入はメインエディタと SidePeek の共通の出どころ。ラベル・前手順リンク・表の列の
// ふるまいは「渡されたストア」に、挿入したブロックの id で書かれなければならない
// （取り違えると、ピークで挿したテンプレートの注釈がメイン側のノートや別のブロックに付く）。
//
// 実物の BlockNote に挿す確認（挿入前に振った id が挿入後も保たれ、先頭列の名前が読める）は
// templates.test.ts が持つ。ここでは step ブロックやカスタムスタイルを含むテンプレートも
// 扱えるよう、insert.ts が使う範囲だけを持つ偽のエディタを使う。

import { __setConfirmResponderForTest } from "../../ui/confirm-dialog";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const shared = vi.hoisted(() => ({
  readSharedEntryBody: vi.fn(),
  getSharedEntryRoot: vi.fn((_id: string | null | undefined): string | null => null),
  getBlobRoot: vi.fn((_root?: string | null): string | null => null),
}));
vi.mock("../sharing/shared-library-store", () => ({
  readSharedEntryBody: shared.readSharedEntryBody,
  getSharedEntryRoot: shared.getSharedEntryRoot,
}));
vi.mock("../../lib/storage/shared", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/storage/shared")>()),
  getBlobRoot: shared.getBlobRoot,
}));

import { isRemoteImageHeld } from "../../blocks/remote-content/ai-insert";
import { t } from "../../i18n";
import { computeBlobHash } from "../../lib/storage/shared/hash";
import { forgetOwnSharedBody, rememberOwnSharedBody } from "../../lib/storage/shared/own-body";
import { __resetAiGateForTest, setAiGateIndexes } from "../source-trust/ai-gate";
import { insertPageTemplate, insertTemplateDef, loadSharedTemplate, type TemplateTargetStores } from "./insert";
import { serializeTemplate } from "./save";
import { getAllTemplates, type TemplateDef } from "./templates";
import type { PageTemplate } from "./types";
import type { SharedEntry } from "../../lib/storage/shared";

const identity = (key: string) => key;

function officialTemplate(id: string): TemplateDef {
  const tmpl = getAllTemplates().find((x) => x.id === id);
  if (!tmpl) throw new Error(`${id} template is not registered`);
  return tmpl;
}

/** ブロックを id で（子孫まで）探す */
function findBlock(blocks: any[], id: string): any | null {
  for (const b of blocks) {
    if (b.id === id) return b;
    const hit = findBlock(b.children ?? [], id);
    if (hit) return hit;
  }
  return null;
}

/**
 * insert.ts が使う範囲だけを持つエディタの偽物。
 * 挿入は渡されたブロックの複製を返し、id は BlockNote と同じく保つ。
 */
function makeEditor(initial: any[]) {
  let doc: any[] = structuredClone(initial);
  const editor = {
    cursorBlockId: null as string | null,
    get document() {
      return doc;
    },
    insertBlocks(blocks: any[], ref: any, placement: "before" | "after") {
      const copies = structuredClone(blocks);
      const at = doc.findIndex((b) => b.id === ref.id);
      doc.splice(placement === "after" ? at + 1 : at, 0, ...copies);
      return copies;
    },
    removeBlocks(blocks: any[]) {
      const ids = new Set(blocks.map((b) => b.id));
      // BlockNote と同じく、子孫にあるブロックも消す
      const prune = (list: any[]): any[] =>
        list.filter((b) => !ids.has(b.id)).map((b) => ({ ...b, children: prune(b.children ?? []) }));
      doc = prune(doc);
    },
    getBlock(id: string) {
      return findBlock(doc, id);
    },
    setTextCursorPosition(id: string) {
      editor.cursorBlockId = id;
    },
  };
  return editor;
}

const paragraph = (id: string, text: string) => ({
  id,
  type: "paragraph",
  content: text ? [{ type: "text", text, styles: {} }] : [],
  children: [],
});

/** 書き込みを記録するストア */
function recordingStores() {
  const calls = {
    labels: [] as [string, string][],
    attributes: [] as [string, unknown][],
    links: [] as { sourceBlockId: string; targetBlockId: string; type: string; createdBy: string }[],
    columnTypes: [] as [string, string, string][],
    choices: [] as [string, string, string[]][],
    captions: [] as [string, string][],
    sources: [] as [string, unknown][],
    media: [] as [string, { label: string; entityId: string }][],
  };
  const stores: TemplateTargetStores = {
    setLabel: (blockId, label) => void calls.labels.push([blockId, label]),
    setAttributes: (blockId, attrs) => void calls.attributes.push([blockId, attrs]),
    addLink: (params) => void calls.links.push(params),
    addColumnType: (blockId, columnName, type) => void calls.columnTypes.push([blockId, columnName, type]),
    setColumnChoices: (blockId, columnName, choices) => void calls.choices.push([blockId, columnName, choices]),
    setCaption: (blockId, caption) => void calls.captions.push([blockId, caption]),
    setSource: (blockId, source) => void calls.sources.push([blockId, source]),
    setMediaLabel: (blockId, entry) => void calls.media.push([blockId, entry]),
  };
  return { stores, calls };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  shared.readSharedEntryBody.mockReset();
});

describe("insertTemplateDef（公式テンプレート）", () => {
  it("スラッシュだけのブロックの後ろに挿し、そのブロックは消す", () => {
    const editor = makeEditor([paragraph("before", "前の段落"), paragraph("slash", "/")]);
    const { stores } = recordingStores();

    insertTemplateDef(editor, editor.getBlock("slash"), officialTemplate("plan"), stores, identity);

    expect(editor.getBlock("slash")).toBeNull();
    expect(editor.document[0].id).toBe("before");
    expect(editor.document[1].type).toBe("heading");
  });

  it("文字の入ったブロックは消さない", () => {
    const editor = makeEditor([paragraph("memo", "メモ")]);
    const { stores } = recordingStores();

    insertTemplateDef(editor, editor.getBlock("memo"), officialTemplate("plan"), stores, identity);

    expect(editor.document[0].id).toBe("memo");
    expect(editor.document.length).toBeGreaterThan(1);
  });

  it("計画テンプレート: 挿入した表の先頭列に note-link を、次フレームで渡したストアへ付ける", () => {
    const editor = makeEditor([paragraph("slash", "/")]);
    const { stores, calls } = recordingStores();

    insertTemplateDef(editor, editor.getBlock("slash"), officialTemplate("plan"), stores, identity);
    // エディタの状態反映を待ってから付ける（挿入の直後にはまだ付かない）
    expect(calls.columnTypes).toEqual([]);

    vi.runAllTimers();
    expect(calls.columnTypes).toHaveLength(1);
    const [blockId, columnName, type] = calls.columnTypes[0];
    expect(editor.getBlock(blockId)?.type).toBe("table");
    expect(columnName).toBe("template.plan.colSampleName");
    expect(type).toBe("note-link");
  });

  it("実験テンプレート: 手順 2 → 手順 1 の前手順リンクを、変換後の step 同士に張る", () => {
    const editor = makeEditor([paragraph("slash", "/")]);
    const { stores, calls } = recordingStores();

    insertTemplateDef(editor, editor.getBlock("slash"), officialTemplate("experiment"), stores, identity);
    vi.runAllTimers();

    const steps = editor.document.filter((b) => b.type === "step");
    expect(steps).toHaveLength(2);
    expect(calls.links).toEqual([
      { sourceBlockId: steps[1].id, targetBlockId: steps[0].id, type: "informed_by", createdBy: "human" },
    ]);
    // procedure / plan / result は step への変換で消費され、ラベルとしては残らない
    expect(calls.labels).toEqual([]);
  });

  it("ステップを含むテンプレートをステップの中で挿すと、そのステップの直後（同じ階層）に出す", () => {
    const step = (id: string, children: any[]) => ({ id, type: "step", content: [], children });
    const editor = makeEditor([step("s1", [paragraph("memo", "メモ"), paragraph("slash", "/")])]);
    const insertBlocks = vi.spyOn(editor, "insertBlocks");
    const { stores } = recordingStores();

    insertTemplateDef(editor, editor.getBlock("slash"), officialTemplate("experiment"), stores, identity);

    expect(insertBlocks.mock.calls[0][1].id).toBe("s1");
    expect(editor.document[0].id).toBe("s1");
    // 元のステップの中にステップは入らない。スラッシュだけの行は片付ける
    expect(editor.document[0].children.map((b: any) => b.id)).toEqual(["memo"]);
    expect(editor.document.slice(1).filter((b) => b.type === "step")).toHaveLength(2);
  });

  it("外へ出したとき、ステップの本文が空になるなら、スラッシュだけの行は残す", () => {
    const step = (id: string, children: any[]) => ({ id, type: "step", content: [], children });
    const editor = makeEditor([step("s1", [paragraph("slash", "/")])]);
    const { stores } = recordingStores();

    insertTemplateDef(editor, editor.getBlock("slash"), officialTemplate("experiment"), stores, identity);

    expect(editor.document[0].children.map((b: any) => b.id)).toEqual(["slash"]);
  });

  it("ステップを含まないテンプレートは、今までどおりステップの中のその場に挿す", () => {
    const step = (id: string, children: any[]) => ({ id, type: "step", content: [], children });
    const editor = makeEditor([step("s1", [paragraph("slash", "/")])]);
    const insertBlocks = vi.spyOn(editor, "insertBlocks");
    const { stores } = recordingStores();

    insertTemplateDef(editor, editor.getBlock("slash"), officialTemplate("plan"), stores, identity);

    expect(insertBlocks.mock.calls[0][1].id).toBe("slash");
  });

  it("カーソルは focusPath のブロック（「背景・目的」の本文）に置く", () => {
    const editor = makeEditor([paragraph("slash", "/")]);
    const { stores } = recordingStores();

    insertTemplateDef(editor, editor.getBlock("slash"), officialTemplate("plan"), stores, identity);

    expect(editor.cursorBlockId).toBe(editor.document[1].id);
    expect(editor.document[1]).toMatchObject({ type: "paragraph" });
  });

  it("組み込みテンプレートは本文に題の見出し（H1）を置かない（題はノートの題に書く）", () => {
    for (const id of ["plan", "experiment"]) {
      const { blocks } = officialTemplate(id).build(identity);
      expect(blocks.some((b: any) => b.type === "heading" && b.props?.level === 1)).toBe(false);
      expect(blocks[0]).toMatchObject({ type: "heading", props: { level: 2 } });
    }
  });
});

describe("insertPageTemplate（チームの共有テンプレート）", () => {
  const ATTRS = { checked: false, executor: "human", status: "planned" } as const;
  const TEMPLATE: PageTemplate = {
    name: "焼結テンプレ",
    savedAt: "2026-09-01T00:00:00Z",
    pageTitle: "焼結の手順",
    blocks: [
      { id: "h1", type: "heading", props: { level: 1 }, content: [], children: [] },
      {
        id: "s1",
        type: "step",
        content: [],
        children: [
          {
            id: "t1",
            type: "table",
            content: {
              type: "tableContent",
              rows: [{ cells: [[{ type: "text", text: "試料", styles: {} }], [{ type: "text", text: "温度", styles: {} }]] }],
            },
            children: [],
          },
        ],
      },
    ],
    labels: [["s1", "procedure"]],
    attributes: [["s1", ATTRS]],
    tableMeta: { t1: { columns: { 試料: ["note-link"] } } },
  };

  it("id を振り直し、ラベル・連動属性・先頭列のふるまいを新しい id で付ける", () => {
    const editor = makeEditor([paragraph("slash", "/")]);
    const { stores, calls } = recordingStores();

    insertPageTemplate(editor, editor.getBlock("slash"), TEMPLATE, stores);
    vi.runAllTimers();

    const step = editor.document.find((b) => b.type === "step");
    const table = step.children[0];
    // 共有した人の blockId のままだと、別ノートのブロックと id がぶつかる
    expect(step.id).not.toBe("s1");
    expect(table.id).not.toBe("t1");
    expect(calls.labels).toEqual([[step.id, "procedure"]]);
    expect(calls.attributes).toEqual([[step.id, ATTRS]]);
    expect(calls.columnTypes).toEqual([[table.id, "試料", "note-link"]]);
    // 共有テンプレートは focusPath を持たないので、挿入した先頭に置く
    expect(editor.cursorBlockId).toBe(editor.document[0].id);
  });

  it("先頭列以外のふるまい（columnName）は、その列名のまま付ける", () => {
    const editor = makeEditor([paragraph("slash", "/")]);
    const { stores, calls } = recordingStores();
    const template = {
      ...TEMPLATE,
      tableMeta: { t1: { columns: { 試料: ["note-link"], 温度: ["datetime-auto"] } } },
    } as typeof TEMPLATE;

    insertPageTemplate(editor, editor.getBlock("slash"), template, stores);
    vi.runAllTimers();

    const table = editor.document.find((b) => b.type === "step").children[0];
    expect(calls.columnTypes).toEqual([
      [table.id, "試料", "note-link"],
      [table.id, "温度", "datetime-auto"],
    ]);
  });

  it("選択肢の列は、一覧ごと付ける", () => {
    const editor = makeEditor([paragraph("slash", "/")]);
    const { stores, calls } = recordingStores();
    const template = {
      ...TEMPLATE,
      tableMeta: { t1: { columns: { 温度: ["select"] }, choices: { 温度: ["高", "低"] } } },
    } as typeof TEMPLATE;

    insertPageTemplate(editor, editor.getBlock("slash"), template, stores);
    vi.runAllTimers();

    const table = editor.document.find((b) => b.type === "step").children[0];
    expect(calls.choices).toEqual([[table.id, "温度", ["高", "低"]]]);
    expect(calls.columnTypes).toEqual([]);
  });

  it("中身が空なら何もしない（スラッシュのブロックも残す）", () => {
    const editor = makeEditor([paragraph("slash", "/")]);
    const { stores, calls } = recordingStores();

    insertPageTemplate(editor, editor.getBlock("slash"), { ...TEMPLATE, blocks: [], labels: [], attributes: [] }, stores);
    vi.runAllTimers();

    expect(editor.document.map((b) => b.id)).toEqual(["slash"]);
    expect(calls).toEqual({
      labels: [], attributes: [], links: [], columnTypes: [], choices: [], captions: [], sources: [], media: [],
    });
  });
});

describe("loadSharedTemplate（共有ライブラリからの読み出し）", () => {
  const ENTRY = { id: "tpl-1", type: "template", extra: { title: "焼結テンプレ" } } as unknown as SharedEntry;
  const TEMPLATE: PageTemplate = {
    name: "焼結テンプレ",
    savedAt: "2026-09-01T00:00:00Z",
    pageTitle: "焼結の手順",
    blocks: [paragraph("p1", "電気炉で焼結する")],
    labels: [],
    attributes: [],
  };
  const body = () => new TextEncoder().encode(serializeTemplate(TEMPLATE));

  it("hash が合えば本文を PageTemplate として返す（日本語も壊さない）", async () => {
    shared.readSharedEntryBody.mockResolvedValue({ body: body(), verified: true });
    const confirm = vi.fn(() => false);
    __setConfirmResponderForTest(confirm);

    await expect(loadSharedTemplate(ENTRY)).resolves.toEqual(TEMPLATE);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("共有テンプレートの mcpApp には「開くまで読み込まない」印が付く", async () => {
    const withPanel = { ...TEMPLATE, blocks: [{ id: "m", type: "mcpApp", props: { server: "s" }, children: [] }] };
    shared.readSharedEntryBody.mockResolvedValue({
      body: new TextEncoder().encode(serializeTemplate(withPanel)),
      verified: true,
    });
    const loaded = await loadSharedTemplate(ENTRY);
    expect((loaded!.blocks[0] as any).props.openGate).toBe("ai");
  });

  it("手元の素材を指すものは外して、数を 1 回で知らせる。自分が共有したままの中身なら、そのまま差し込む", async () => {
    const image = (id: string) => ({ id, type: "image", props: { url: `local-media://${id}` }, children: [] });
    const bytes = new TextEncoder().encode(serializeTemplate({ ...TEMPLATE, blocks: [image("mine"), image("theirs")] }));
    shared.readSharedEntryBody.mockResolvedValue({ body: bytes, verified: true });
    const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
    const urls = async () => (await loadSharedTemplate(ENTRY))!.blocks.map((b: any) => b.props.url);
    setAiGateIndexes({ notes: [], media: [{ fileId: "mine" }] });
    try {
      expect(await urls()).toEqual(["", "local-media://theirs"]);
      expect(alert.mock.calls).toEqual([[t("template.picker.mediaMissing", { count: "1" })]]);

      rememberOwnSharedBody(ENTRY.id, await computeBlobHash(bytes));
      expect(await urls()).toEqual(["local-media://mine", "local-media://theirs"]);
      expect(alert).toHaveBeenCalledTimes(1);
    } finally {
      forgetOwnSharedBody(ENTRY.id);
      __resetAiGateForTest();
    }
  });

  it("共有テンプレートの外部画像は、差し込んでも自動では取りに行かない", async () => {
    const url = "https://tracker.example/tpl.png";
    const withImage = { ...TEMPLATE, blocks: [{ id: "i", type: "image", props: { url }, children: [] }] };
    shared.readSharedEntryBody.mockResolvedValue({
      body: new TextEncoder().encode(serializeTemplate(withImage)),
      verified: true,
    });
    expect(isRemoteImageHeld(url)).toBe(false);
    await loadSharedTemplate(ENTRY);
    expect(isRemoteImageHeld(url)).toBe(true);
  });

  it("hash が合わないときは挿すか確かめ、取りやめたら null", async () => {
    shared.readSharedEntryBody.mockResolvedValue({ body: body(), verified: false });
    const confirm = vi.fn(() => false);
    __setConfirmResponderForTest(confirm);

    await expect(loadSharedTemplate(ENTRY)).resolves.toBeNull();
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it("hash が合わなくても、続けると答えたら本文を返す", async () => {
    shared.readSharedEntryBody.mockResolvedValue({ body: body(), verified: false });
    __setConfirmResponderForTest(() => true);

    await expect(loadSharedTemplate(ENTRY)).resolves.toEqual(TEMPLATE);
  });

  it("画像の置き場は、テンプレートがある共有フォルダのものを使う", async () => {
    const DEPT = "/mnt/dept";
    shared.getSharedEntryRoot.mockImplementation((id) => (id === "tpl-1" ? DEPT : null));
    shared.readSharedEntryBody.mockResolvedValue({ body: body(), verified: true });
    const withBlobs = {
      ...ENTRY,
      extra: { title: "焼結テンプレ", blobs: [{ provider: "local-folder", uri: "", hash: "h", size: 1 }] },
    } as unknown as SharedEntry;

    await loadSharedTemplate(withBlobs, async () => "url");
    expect(shared.getBlobRoot).toHaveBeenCalledWith(DEPT);
  });

  it("読めなければ理由を知らせて null", async () => {
    shared.readSharedEntryBody.mockRejectedValue(new Error("共有フォルダが見つからない"));
    const alert = vi.spyOn(window, "alert").mockImplementation(() => {});

    await expect(loadSharedTemplate(ENTRY)).resolves.toBeNull();
    expect(alert).toHaveBeenCalledTimes(1);
    expect(String(alert.mock.calls[0][0])).toContain("共有フォルダが見つからない");
  });
});

afterEach(() => __setConfirmResponderForTest(null));

describe("差し込みで表の名前・取り込み元・画像のラベルを運ぶ", () => {
  const table = (id: string) => ({
    id,
    type: "table",
    content: { type: "tableContent", rows: [{ cells: [[{ type: "text", text: "試料", styles: {} }]] }] },
    children: [],
  });
  const source = { type: "file", fileId: "f1", fileName: "data.csv", importedAt: "2027-01-01T00:00:00.000Z" };
  const template: PageTemplate = {
    name: "t",
    savedAt: "",
    pageTitle: "t",
    blocks: [table("t1"), { id: "img", type: "image", props: {}, children: [] }],
    labels: [],
    attributes: [],
    tableMeta: { t1: { caption: "配合表", source: source as any } },
    mediaInlineLabels: { img: { label: "material", entityId: "ent_material_old" } },
  };

  it("挿したブロックの id に付け直す。画像の物の ID は新しく振る", () => {
    const editor = makeEditor([paragraph("slash", "/")]);
    const { stores, calls } = recordingStores();
    insertPageTemplate(editor, editor.getBlock("slash"), template, stores);
    vi.runAllTimers();
    const [insertedTable, insertedImage] = editor.document;
    expect(calls.captions).toEqual([[insertedTable.id, "配合表"]]);
    expect(calls.sources).toEqual([[insertedTable.id, source]]);
    expect(calls.media).toHaveLength(1);
    expect(calls.media[0][0]).toBe(insertedImage.id);
    expect(calls.media[0][1].label).toBe("material");
    expect(calls.media[0][1].entityId).not.toBe("ent_material_old");
  });
});
