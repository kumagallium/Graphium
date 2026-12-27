// 生きているノートの書き出しに、ゴミ箱のノートの ID・題・手順名が出ないことの回帰テスト。
// 一時フォルダの vault だけを使う。

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { buildIndexEntry, INDEX_SCHEMA_VERSION } from "../features/navigation/index-file";
import type { GraphiumDocument } from "../lib/document-types";
import { recordRevision } from "../features/document-provenance/tracker";
import { buildProvJsonLdText } from "./export-prov";
import { isHiddenOrigin, traceLineage } from "./lineage";
import { collectMentionTitles } from "../features/source-trust/mention-mask";
import { restoredTextShows, withoutHiddenRefs, type HiddenRefs } from "./trashed-links";

const NOW = "2026-12-01T00:00:00.000Z";
const SECRETS = /SECRET|zz-trashed/;

let root: string;
const originalRoot = process.env.GRAPHIUM_ROOT;

const block = (id: string, type: string, children: unknown[] = []) => ({
  id,
  type,
  props: {},
  content: [{ type: "text", text: "ふつうの本文", styles: {} }],
  children,
});

function note(title: string, extra: Record<string, unknown> = {}, page: Record<string, unknown> = {}): GraphiumDocument {
  return {
    version: 2,
    title,
    pages: [
      { id: "main", title, blocks: [block("a1", "step", [block("a2", "paragraph")])], labels: {}, provLinks: [], knowledgeLinks: [], ...page },
    ],
    source: "human",
    createdAt: NOW,
    modifiedAt: NOW,
    ...extra,
  } as unknown as GraphiumDocument;
}

/** ノート target への手順の受け渡しと @ のつながりを持つページ */
const linksTo = (target: string, title: string) => ({
  provLinks: [
    {
      id: "pl",
      sourceBlockId: "a1",
      targetBlockId: "s1",
      targetNoteId: target,
      targetEntityId: "ent1",
      targetEntityLabel: `${title} の出力`,
      targetNoteTitle: title,
      targetStepTitle: `${title} の手順`,
      type: "informed_by",
      createdBy: "human",
      layer: "prov",
    },
  ],
  knowledgeLinks: [{ id: "k", sourceBlockId: "a2", targetNoteId: target, targetNoteTitle: title, type: "reference" }],
});

const refersTo = (target: string) => ({
  derivedFromNoteId: target,
  partOfPlanNoteId: target,
  noteLinks: [{ targetNoteId: target, sourceBlockId: "a2", type: "derived_from" }],
});

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "mcp-trashed-links-"));
  process.env.GRAPHIUM_ROOT = root;
  for (const d of ["notes", "wiki", "appdata"]) mkdirSync(join(root, d), { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  if (originalRoot === undefined) delete process.env.GRAPHIUM_ROOT;
  else process.env.GRAPHIUM_ROOT = originalRoot;
});

function setup(docs: Record<string, GraphiumDocument>, trashedIds: string[], captures: unknown[] = []) {
  const notes = Object.entries(docs).map(([id, doc]) => {
    writeFileSync(join(root, "notes", `${id}.json`), JSON.stringify(doc));
    return { ...buildIndexEntry(id, doc), ...(trashedIds.includes(id) ? { deletedAt: NOW } : {}) };
  });
  writeFileSync(join(root, "appdata", "note-index.json"), JSON.stringify({ version: INDEX_SCHEMA_VERSION, updatedAt: NOW, notes }));
  writeFileSync(join(root, "appdata", "captures.json"), JSON.stringify({ version: 1, updatedAt: NOW, captures }));
}

function exclude(noteIds: string[], mediaIds: string[] = []) {
  const marks = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, "excluded"]));
  writeFileSync(
    join(root, "appdata", "ai-trust.json"),
    JSON.stringify({ version: 1, folders: {}, notes: marks(noteIds), media: marks(mediaIds) }),
  );
}

describe("書き出しとゴミ箱のつながり", () => {
  for (const source of ["human", "ai"]) {
    for (const scope of ["note", "plan"] as const) {
      it(`ゴミ箱の相手（source: ${source}）は、scope: ${scope} の書き出しに出ない`, () => {
        const live = note(
          "生きたノート",
          { ...refersTo("zz-trashed"), ...(scope === "plan" ? { kind: "plan" } : {}) },
          linksTo("zz-trashed", "SECRETTITLE"),
        );
        setup({ live, "zz-trashed": note("SECRETTITLE", { source }) }, ["zz-trashed"]);
        const before = JSON.stringify(live);
        const out = buildProvJsonLdText(live, "live", { scope, root })!;
        expect(out).toContain("生きたノート");
        expect(out).not.toMatch(SECRETS);
        // 元の文書は書き換えない
        expect(JSON.stringify(live)).toBe(before);
      });
    }
  }

  it("ゴミ箱のノートに書いたメモは、本文だけ残して付け先を出さない", () => {
    const live = note("生きたノート");
    setup({ live, "zz-trashed": note("SECRETTITLE") }, ["zz-trashed"], [
      {
        id: "m1",
        text: "残るメモ",
        createdAt: NOW,
        sourceNote: { fileId: "zz-trashed", blockId: "s1", blockText: "SECRETBLOCK" },
        usedIn: [{ noteId: "live", blockId: "a2" }],
      },
    ]);
    const out = buildProvJsonLdText(live, "live", { root })!;
    expect(out).toContain("残るメモ");
    expect(out).not.toMatch(SECRETS);
  });

  it("生きた相手へのつながりは今までどおり出る", () => {
    const live = note("生きたノート", {}, linksTo("other", "相手の題"));
    setup({ live, other: note("相手の題") }, []);
    const out = buildProvJsonLdText(live, "live", { root })!;
    expect(out).toContain("graphium:note/other");
    expect(out).toContain("相手の題 の手順");
    // 落とすものが無ければ、同じ文書を使う
    expect(withoutHiddenRefs(live, root)).toBe(live);
  });
});

describe("書き出しと編集の記録の取り込み元", () => {
  for (const scope of ["note", "plan"] as const) {
    it(`ゴミ箱と「参照しない」の取り込み元は、scope: ${scope} の書き出しに出ない`, async () => {
      const live = await recordRevision(
        note("生きたノート", scope === "plan" ? { kind: "plan" } : {}),
        null,
        "human_derivation",
        { sources: ["zz-trashed", "zz-excluded", "pdf:SECRETPDF", "other"] },
      );
      setup({ live, "zz-trashed": note("SECRETTITLE"), "zz-excluded": note("SECRETX"), other: note("相手の題") }, [
        "zz-trashed",
      ]);
      exclude(["zz-excluded"], ["SECRETPDF"]);
      const before = JSON.stringify(live);
      const out = buildProvJsonLdText(live, "live", { scope, root })!;
      expect(out).not.toMatch(/SECRET|zz-trashed|zz-excluded/);
      // 生きた取り込み元は残る
      expect(out).toContain("graphium:note/other");
      expect(JSON.stringify(live)).toBe(before);
    });
  }
});

describe("書き出しと「参照しない」のつながり", () => {
  for (const scope of ["note", "plan"] as const) {
    it(`「参照しない」の相手の ID・題・手順名は、scope: ${scope} の書き出しに出ない`, () => {
      const live = note(
        "生きたノート",
        { ...refersTo("zz-excluded"), ...(scope === "plan" ? { kind: "plan" } : {}) },
        linksTo("zz-excluded", "SECRETTITLE"),
      );
      setup({ live, "zz-excluded": note("SECRETTITLE") }, []);
      exclude(["zz-excluded"]);
      const out = buildProvJsonLdText(live, "live", { scope, root })!;
      expect(out).toContain("生きたノート");
      expect(out).not.toMatch(/SECRET|zz-excluded/);
    });
  }
});

/** 素材の一覧を置く */
function setMedia(media: Record<string, unknown>[]) {
  writeFileSync(
    join(root, "appdata", "media-index.json"),
    JSON.stringify({ version: 1, updatedAt: NOW, media: media.map((m) => ({ uploadedAt: NOW, usedIn: [], ...m })) }),
  );
}

describe("来歴の道具と「参照しない」", () => {
  const upstream = (ids: string[]) => ({
    provLinks: ids.map((target, i) => ({
      id: `pl${i}`,
      sourceBlockId: "a1",
      targetBlockId: "s1",
      targetNoteId: target,
      targetNoteTitle: `SECRET-${target}`,
      targetStepTitle: `SECRETSTEP-${target}`,
      type: "informed_by",
      createdBy: "human",
      layer: "prov",
    })),
  });

  it("ノートの印・フォルダの印・索引に無いノート・大文字小文字違いの ID を、上流に出さない", () => {
    const live = note("生きたノート", {}, upstream(["zz-excluded", "zz-folder", "zz-unlisted", "ZZ-EXCLUDED", "other"]));
    setup(
      { live, "zz-excluded": note("SECRETTITLE"), "zz-folder": note("SECRETF", { noteContexts: ["外"] }), other: note("相手の題") },
      [],
    );
    writeFileSync(join(root, "notes", "zz-unlisted.json"), JSON.stringify(note("SECRETU", { noteContexts: ["外"] })));
    writeFileSync(
      join(root, "appdata", "ai-trust.json"),
      JSON.stringify({ version: 1, folders: { 外: "excluded" }, notes: { "zz-excluded": "excluded" }, media: {} }),
    );
    const result = traceLineage("live", { depth: 3 }, root);
    expect(result.upstream.map((n) => n.noteId)).toEqual(["other"]);
    expect(JSON.stringify(result)).not.toMatch(/SECRET-zz|SECRETSTEP-zz|SECRET-ZZ|SECRETSTEP-ZZ|zz-/i);
    // 起点そのものが外れているときは「見つからない」にする
    expect(isHiddenOrigin("zz-excluded", root)).toBe(true);
    expect(isHiddenOrigin("live", root)).toBe(false);
  });
});

describe("書き出しと外れた素材", () => {
  const sources = {
    sourcePdfFileId: "m-pdf",
    sourcePdfName: "SECRETPDF.pdf",
    sourceDocumentFileId: "m-doc",
    sourceDocumentName: "SECRETDOC.docx",
    sourceUrl: "https://secret.example/SECRETURL",
    sourceTitle: "SECRETURLTITLE",
    sourceTextFileId: "m-pdf",
    citedAssetFileIds: ["m-pdf", "m-doc", "m-live"],
  };
  const tableSource = {
    "a2": {
      source: { kind: "delimited-file", fileName: "SECRETCSV.csv", fileId: "m-csv", importedAt: NOW, options: {} },
    },
  };
  const trashedMark = { deletedAt: NOW, archivedAt: NOW };

  it("「参照しない」とゴミ箱の素材を指す出典の欄は、写しから落とす", () => {
    const live = note("生きたノート", sources, { tableMeta: tableSource });
    setup({ live }, []);
    setMedia([
      { fileId: "m-pdf", type: "pdf", name: "SECRETPDF.pdf" },
      { fileId: "m-doc", type: "document", name: "SECRETDOC.docx", ...trashedMark },
      { fileId: "m-url", type: "url", name: "SECRETURLTITLE", url: sources.sourceUrl },
      { fileId: "m-csv", type: "data", name: "SECRETCSV.csv", ...trashedMark },
      { fileId: "m-live", type: "pdf", name: "生きた資料.pdf" },
    ]);
    exclude([], ["m-pdf", "m-url"]);
    const before = JSON.stringify(live);
    const shown = withoutHiddenRefs(live, root);
    expect(JSON.stringify(shown)).not.toMatch(/SECRET|m-pdf|m-doc|m-csv/);
    expect(shown.citedAssetFileIds).toEqual(["m-live"]);
    expect(buildProvJsonLdText(live, "live", { root })!).not.toMatch(/SECRET|m-pdf|m-doc|m-csv/);
    expect(JSON.stringify(live)).toBe(before);
  });

  it("生きた素材の出典は今までどおり残る", () => {
    const live = note("生きたノート", sources, { tableMeta: tableSource });
    setup({ live }, []);
    setMedia([{ fileId: "m-pdf", type: "pdf", name: "SECRETPDF.pdf" }]);
    expect(withoutHiddenRefs(live, root)).toBe(live);
    expect(buildProvJsonLdText(live, "live", { root })!).toContain("SECRETPDF.pdf");
  });
});

describe("計画の書き出しと、行が指す外れたノート", () => {
  const rows = {
    blocks: [
      {
        id: "t1",
        type: "table",
        props: {},
        content: {
          type: "tableContent",
          rows: [["工程"], ["秘密の行"], ["生きた行"]].map(([text]) => ({ cells: [[{ type: "text", text, styles: {} }]] })),
        },
        children: [],
      },
    ],
    tableMeta: { t1: { columns: { 工程: ["note-link"] }, noteLinks: { 秘密の行: "zz-hidden", 生きた行: "other" } } },
  };

  for (const kind of ["参照しない", "ゴミ箱"]) {
    it(`${kind}の行は名前だけ残し、相手の ID を出さない`, () => {
      const plan = note("生きた計画", { kind: "plan" }, rows);
      setup({ plan, "zz-hidden": note("SECRETTITLE"), other: note("相手の題") }, kind === "ゴミ箱" ? ["zz-hidden"] : []);
      if (kind === "参照しない") exclude(["zz-hidden"]);
      const out = buildProvJsonLdText(plan, "plan", { scope: "plan", root })!;
      expect(out).toContain("秘密の行");
      expect(out).toContain("graphium:note/other");
      expect(out).not.toMatch(/SECRET|zz-hidden/);
    });
  }
});

describe("ナレッジのページの文字の入れ物", () => {
  const url = "https://secret.example/SECRET_PATH";
  const titles = collectMentionTitles([{ noteId: "x", title: "SECRET*A*B" }], [], {
    noteIds: new Set(["x"]),
    mediaIds: new Set(),
    sourceIds: new Set(), sharedIds: new Set(),
  });
  const hidden: HiddenRefs = {
    ref: (id) => id === "x",
    media: () => false,
    url: (value) => value === url,
    mentions: () => titles,
  };
  const text = (value: string, styles: Record<string, unknown> = {}) => ({ type: "text", text: value, styles });
  const block = (content: unknown, props: Record<string, unknown> = {}, type = "paragraph") => ({
    id: "b",
    type,
    props,
    content,
    children: [],
  });
  const clean = (blocks: unknown[]) =>
    withoutHiddenRefs(
      { title: "t", wikiMeta: { kind: "topic" }, pages: [{ id: "main", title: "t", blocks }] } as unknown as GraphiumDocument,
      "/nonexistent",
      hidden,
    );

  it("props の文字列と、素の URL を落とす", () => {
    const out = JSON.stringify(
      clean([
        block([{ type: "inlineMath", props: { latex: "x @SECRET*A*B y" } }, text(`見よ (${url}).`)]),
        block(undefined, { latex: "[[SECRET*A*B⟦P:0⟧]]" }, "math"),
      ]).pages,
    );
    expect(out).not.toMatch(/SECRET/);
    expect(out).toContain("見よ ().");
  });

  it("外れた先へのリンクは、続く引用文と注記ごと落とす", () => {
    const out = clean([
      block([
        text("前 "),
        { type: "link", href: url, content: [text("SECRET の記事")] },
        text(" — SECRET の引用", { italic: true }),
        text("SECRET の注記", { textColor: "gray" }),
        text(" 後"),
      ]),
    ]);
    expect((out.pages[0].blocks[0] as any).content).toEqual([text("前 "), text(" 後")]);
  });

  it("節・リンク・表のセルに分かれた題も切り取る", () => {
    const link = { type: "link", href: "B", content: [text("RETA")] };
    const cell = (value: string) => ({ type: "tableCell", props: { textColor: "default" }, content: [text(value)] });
    const out = JSON.stringify(
      clean([
        block([text("参考 @SEC"), text("RET", { italic: true }), text("A"), text("B を見た")]),
        block([text("@SEC"), link]),
        block({ type: "tableContent", rows: [{ cells: [cell("@SECRET"), cell("AB")] }] }, {}, "table"),
      ]).pages,
    );
    expect(out).not.toMatch(/SEC|RET/);
    expect(out).toContain(" を見た");
  });

  it("落とすものが無ければ同じ参照を返す", () => {
    const blocks = [
      block([text("@ふつうの題 https://live.example/a"), { type: "inlineMath", props: { latex: "a_1" } }]),
      block({ type: "tableContent", rows: [{ cells: [[text("@a")], [text("b")]] }] }, {}, "table"),
    ];
    expect(clean(blocks).pages[0].blocks).toBe(blocks);
  });

  it("短い題で終わる節のあとに、長い題の残りが別の節で続く形も全部落とす", () => {
    const heads = collectMentionTitles(
      [
        { noteId: "x", title: "SECRET_HEAD" },
        { noteId: "y", title: "SECRET_HEAD *SECRET_TAIL*" },
      ],
      [],
      { noteIds: new Set(["x", "y"]), mediaIds: new Set(), sourceIds: new Set(), sharedIds: new Set() },
    );
    const out = withoutHiddenRefs(
      {
        title: "t",
        wikiMeta: { kind: "topic" },
        pages: [{ id: "main", title: "t", blocks: [block([text("@SECRET_HEAD "), text("SECRET_TAIL", { italic: true })])] }],
      } as unknown as GraphiumDocument,
      "/nonexistent",
      { ...hidden, mentions: () => heads },
    );
    expect(JSON.stringify(out.pages)).not.toMatch(/SECRET/);
  });

  it("題のすぐ後ろに別の節が続いても落とす", () => {
    const out = JSON.stringify(clean([block([text("@SECRET"), text("A", { italic: true }), text("B"), text("x")])]).pages);
    expect(out).not.toMatch(/SEC|RET/);
    expect(out).toContain('"x"');
  });
});

describe("restoredTextShows", () => {
  const hidden: HiddenRefs = {
    ref: () => false,
    media: () => false,
    url: () => false,
    mentions: () => ({ excluded: [], longerVisible: [] }),
  };
  const page = (...values: string[]) =>
    ({
      title: "t",
      wikiMeta: { kind: "topic" },
      pages: [
        {
          id: "main",
          title: "t",
          blocks: values.map((text) => ({ id: "SECRETID", type: "paragraph", content: [{ type: "text", text, styles: {} }] })),
        },
      ],
    }) as unknown as GraphiumDocument;
  const shows = (restored: GraphiumDocument, plain: GraphiumDocument, secrets: string[]) =>
    restoredTextShows(restored, plain, "/nonexistent", hidden, secrets);

  it("戻した側に多く出れば true、同じなら false", () => {
    expect(shows(page("a [SECRET"), page("a ["), ["SECRET"])).toBe(true);
    expect(shows(page("SECRET と"), page("SECRET"), ["SECRET"])).toBe(false);
  });
  it("長い一節の一部だけでも true", () => {
    expect(shows(page("cdefghij"), page(""), ["abcdefghijklmn"])).toBe(true);
  });
  it("ID の欄は数えない", () => {
    expect(shows(page("z"), page(), ["SECRETID", "a b"])).toBe(false);
  });
  it("1 文字ごとにも数える（全角半角・大文字小文字はそろえ、空白は数えない）", () => {
    expect(shows(page("Ａ"), page(), ["a b"])).toBe(true);
    expect(shows(page(" 　"), page(), ["a b"])).toBe(false);
  });
});
