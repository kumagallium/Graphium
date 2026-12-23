import { describe, expect, it, vi } from "vitest";
import { resolveSourceText, type ResolveSourceTextDeps } from "./resolve-source-text";
import { findBlockIdForQuote } from "./quote-match";
import { extractPlainTextFromDoc } from "../wiki/wiki-service";
import type { GraphiumDocument } from "../../lib/document-types";

function noteDoc(title: string): GraphiumDocument {
  return {
    version: 2,
    title,
    pages: [
      {
        id: "p1",
        title: "Main",
        blocks: [
          { id: "b1", type: "paragraph", content: [{ type: "text", text: "1行目" }] },
          { id: "b2", type: "paragraph", content: [{ type: "text", text: "2行目" }] },
        ],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    createdAt: "2026-01-01T00:00:00Z",
    modifiedAt: "2026-01-01T00:00:00Z",
  } as GraphiumDocument;
}

function baseDeps(overrides: Partial<ResolveSourceTextDeps> = {}): ResolveSourceTextDeps {
  return {
    findNote: () => undefined,
    loadNoteDoc: async () => null,
    loadMediaBytes: async () => undefined,
    findCaptureText: () => undefined,
    ...overrides,
  };
}

describe("resolveSourceText - 通常ノート（プレフィックス無し）", () => {
  it("存在するノートは本文とブロックを返す（origin: stored）", async () => {
    const deps = baseDeps({
      findNote: (id) => (id === "note-1" ? {} : undefined),
      loadNoteDoc: async (id) => (id === "note-1" ? noteDoc("あるノート") : null),
    });
    const result = await resolveSourceText("note-1", deps);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.kind).toBe("note");
    expect(result.title).toBe("あるノート");
    expect(result.text).toBe("1行目\n2行目");
    expect(result.origin).toBe("stored");
    expect(result.blocks).toEqual([
      { id: "b1", text: "1行目" },
      { id: "b2", text: "2行目" },
    ]);
  });

  it("step の中身・入れ子の子・表も、取り込みと同じ本文で原文に入る（ブロックは子ごとに id を持つ）", async () => {
    const doc = noteDoc("手順のノート");
    doc.pages[0].blocks = [
      {
        id: "s1",
        type: "step",
        content: [{ type: "text", text: "粉末の秤量" }],
        children: [
          { id: "p1", type: "paragraph", content: [{ type: "text", text: "5 g 秤量する" }], children: [] },
          {
            id: "tb1",
            type: "table",
            content: {
              type: "tableContent",
              rows: [{ cells: [{ type: "tableCell", content: [{ type: "text", text: "温度" }] }, { type: "tableCell", content: [{ type: "text", text: "300 K" }] }] }],
            },
            children: [],
          },
        ],
      },
    ] as any;
    const deps = baseDeps({ findNote: () => ({}), loadNoteDoc: async () => doc });
    const result = await resolveSourceText("note-1", deps);
    if (!result.ok) throw new Error("unreachable");
    expect(result.text).toBe(extractPlainTextFromDoc(doc));
    expect(result.text).toBe("粉末の秤量\n  5 g 秤量する\n  温度 | 300 K");
    expect(result.blocks).toEqual([
      { id: "s1", text: "粉末の秤量" },
      { id: "p1", text: "  5 g 秤量する" },
      { id: "tb1", text: "  温度 | 300 K" },
    ]);
    // 引用は字下げを詰めて照合するので、step の中身の引用はその子ブロックに紐づく
    expect(findBlockIdForQuote(result.blocks, "5 g 秤量する")).toBe("p1");
    expect(findBlockIdForQuote(result.blocks, "温度 | 300 K")).toBe("tb1");
  });

  it("ゴミ箱入りノートは deleted", async () => {
    const deps = baseDeps({ findNote: () => ({ deletedAt: "2026-02-01T00:00:00Z" }) });
    const result = await resolveSourceText("note-1", deps);
    expect(result).toEqual({ ok: false, kind: "note", reason: "deleted" });
  });

  it("存在しないノートは deleted", async () => {
    const deps = baseDeps({ findNote: () => undefined });
    const result = await resolveSourceText("note-1", deps);
    expect(result).toEqual({ ok: false, kind: "note", reason: "deleted" });
  });

  it("Wiki ページの ID が混入していたら unsupported-kind", async () => {
    const deps = baseDeps({ isWikiId: (id) => id === "wiki-1", findNote: () => ({}) });
    const result = await resolveSourceText("wiki-1", deps);
    expect(result).toEqual({ ok: false, kind: "unknown", reason: "unsupported-kind" });
  });

  it("本文が空なら empty", async () => {
    const empty = noteDoc("空ノート");
    empty.pages[0].blocks = [];
    const deps = baseDeps({
      findNote: () => ({}),
      loadNoteDoc: async () => empty,
    });
    const result = await resolveSourceText("note-1", deps);
    expect(result).toEqual({ ok: false, kind: "note", reason: "empty" });
  });
});

describe("resolveSourceText - pdf: / document:", () => {
  it("pdf: は media バイト列から extractPdfText で抽出する（origin: extracted）", async () => {
    const deps = baseDeps({
      loadMediaBytes: async (fileId) => {
        expect(fileId).toBe("file-1");
        return new Uint8Array([1, 2, 3]);
      },
      extractPdfText: async () => ({ title: "論文タイトル", text: "PDF本文" }),
    });
    const result = await resolveSourceText("pdf:file-1", deps);
    expect(result).toEqual({
      ok: true, kind: "pdf", title: "論文タイトル", text: "PDF本文", origin: "extracted",
    });
  });

  it("document: は mammoth 相当の extractDocxText で抽出する", async () => {
    const deps = baseDeps({
      loadMediaBytes: async () => new Uint8Array([1]),
      extractDocxText: async () => ({ value: "Word本文" }),
      findMediaName: () => "資料.docx",
    });
    const result = await resolveSourceText("document:file-2", deps);
    expect(result).toEqual({
      ok: true, kind: "document", title: "資料.docx", text: "Word本文", origin: "extracted",
    });
  });

  it("素材が読めなければ deleted", async () => {
    const deps = baseDeps({ loadMediaBytes: async () => undefined });
    const result = await resolveSourceText("pdf:missing", deps);
    expect(result).toEqual({ ok: false, kind: "pdf", reason: "deleted" });
  });

  it("抽出結果が空文字なら empty", async () => {
    const deps = baseDeps({
      loadMediaBytes: async () => new Uint8Array([1]),
      extractPdfText: async () => ({ title: "", text: "   " }),
    });
    const result = await resolveSourceText("pdf:file-3", deps);
    expect(result).toEqual({ ok: false, kind: "pdf", reason: "empty" });
  });

  it("スキャン PDF（抽出が空）は、取り込みで OCR して素材に残した文字を使う", async () => {
    const ocr = "古い論文の本文。スキャンした画像から文字認識で読み取った文字が、ここに五十字以上並んでいる想定です。";
    const deps = baseDeps({
      loadMediaBytes: async () => new Uint8Array([1]),
      extractPdfText: async () => ({ title: "", text: " \n " }),
      findMediaName: () => "old-paper.pdf",
      findMediaOcrText: (fileId) => (fileId === "scan-1" ? ocr : undefined),
    });
    const result = await resolveSourceText("pdf:scan-1", deps);
    expect(result).toEqual({ ok: true, kind: "pdf", title: "old-paper.pdf", text: ocr, origin: "stored" });
  });

  it("文字の層がある PDF は、OCR の文字があっても抽出した本文を使う", async () => {
    const body = "文字の層のある PDF の本文。".repeat(10);
    const deps = baseDeps({
      loadMediaBytes: async () => new Uint8Array([1]),
      extractPdfText: async () => ({ title: "T", text: body }),
      findMediaOcrText: () => "OCR の文字",
    });
    const result = await resolveSourceText("pdf:file-5", deps);
    expect(result).toMatchObject({ ok: true, text: body, origin: "extracted" });
  });

  it("抽出が例外を投げたら unreadable に degrade する（空なのではなく読めなかった）", async () => {
    const deps = baseDeps({
      loadMediaBytes: async () => new Uint8Array([1]),
      extractPdfText: async () => { throw new Error("corrupt pdf"); },
    });
    const result = await resolveSourceText("pdf:file-4", deps);
    expect(result).toEqual({ ok: false, kind: "pdf", reason: "unreadable" });
  });
});

describe("resolveSourceText - url:", () => {
  it("保存済み原文があれば stored origin でそれを使う（再取得しない）", async () => {
    const fetchUrlText = vi.fn();
    const deps = baseDeps({
      loadStoredUrlText: async () => "保存済み原文",
      fetchUrlText,
    });
    const result = await resolveSourceText("url:https://example.com/a", deps);
    expect(result).toEqual({
      ok: true, kind: "url", title: "https://example.com/a", text: "保存済み原文", origin: "stored",
    });
    expect(fetchUrlText).not.toHaveBeenCalled();
  });

  it("保存済み原文が無ければ再取得する（refetched origin）", async () => {
    const deps = baseDeps({
      fetchUrlText: async () => ({ title: "記事タイトル", text: "取得した本文" }),
    });
    const result = await resolveSourceText("url:https://example.com/b", deps);
    expect(result).toEqual({
      ok: true, kind: "url", title: "記事タイトル", text: "取得した本文", origin: "refetched",
    });
  });

  it("再取得手段が無ければ unreadable", async () => {
    const deps = baseDeps({});
    const result = await resolveSourceText("url:https://example.com/c", deps);
    expect(result).toEqual({ ok: false, kind: "url", reason: "unreadable" });
  });

  it("再取得が失敗（null）すれば unreadable", async () => {
    const deps = baseDeps({ fetchUrlText: async () => null });
    const result = await resolveSourceText("url:https://example.com/d", deps);
    expect(result).toEqual({ ok: false, kind: "url", reason: "unreadable" });
  });

  it("再取得が例外を投げても unreadable に degrade する", async () => {
    const deps = baseDeps({ fetchUrlText: async () => { throw new Error("network"); } });
    const result = await resolveSourceText("url:https://example.com/e", deps);
    expect(result).toEqual({ ok: false, kind: "url", reason: "unreadable" });
  });
});

describe("resolveSourceText - memo:", () => {
  it("capture 本文を返す（先頭行をタイトルに）", async () => {
    const deps = baseDeps({ findCaptureText: () => "見出し行\n続きの本文" });
    const result = await resolveSourceText("memo:cap-1", deps);
    expect(result).toEqual({
      ok: true, kind: "memo", title: "見出し行", text: "見出し行\n続きの本文", origin: "stored",
    });
  });

  it("メモが見つからなければ deleted", async () => {
    const deps = baseDeps({ findCaptureText: () => undefined });
    const result = await resolveSourceText("memo:cap-2", deps);
    expect(result).toEqual({ ok: false, kind: "memo", reason: "deleted" });
  });

  it("空文字メモは empty", async () => {
    const deps = baseDeps({ findCaptureText: () => "   " });
    const result = await resolveSourceText("memo:cap-3", deps);
    expect(result).toEqual({ ok: false, kind: "memo", reason: "empty" });
  });
});

describe("resolveSourceText - claim:（トピックが引く知見, v1.1）", () => {
  it("知見の title + 本文を返す（deps 未指定の note の findNote/loadNoteDoc とは別関数）", async () => {
    const deps = baseDeps({
      findClaim: (id) => (id === "c1" ? {} : undefined),
      loadClaimDoc: async (id) => (id === "c1" ? noteDoc("知見のタイトル") : null),
    });
    const result = await resolveSourceText("claim:c1", deps);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.kind).toBe("claim");
    expect(result.title).toBe("知見のタイトル");
    expect(result.text).toBe("知見のタイトル\n1行目\n2行目");
  });

  it("findClaim/loadClaimDoc が未指定なら unreadable", async () => {
    const result = await resolveSourceText("claim:c1", baseDeps());
    expect(result).toEqual({ ok: false, kind: "claim", reason: "unreadable" });
  });

  it("ゴミ箱入り・アーカイブ済み・存在しない知見は deleted", async () => {
    const deps = baseDeps({
      findClaim: (id) => {
        if (id === "trashed") return { deletedAt: "2026-02-01T00:00:00Z" };
        if (id === "archived") return { archivedAt: "2026-02-01T00:00:00Z" };
        return undefined;
      },
      loadClaimDoc: async () => noteDoc("知見"),
    });
    expect(await resolveSourceText("claim:trashed", deps)).toEqual({ ok: false, kind: "claim", reason: "deleted" });
    expect(await resolveSourceText("claim:archived", deps)).toEqual({ ok: false, kind: "claim", reason: "deleted" });
    expect(await resolveSourceText("claim:missing", deps)).toEqual({ ok: false, kind: "claim", reason: "deleted" });
  });

  it("本文が空なら empty", async () => {
    const empty = noteDoc("空知見");
    empty.pages[0].blocks = [];
    empty.title = "";
    const deps = baseDeps({
      findClaim: () => ({}),
      loadClaimDoc: async () => empty,
    });
    const result = await resolveSourceText("claim:c1", deps);
    expect(result).toEqual({ ok: false, kind: "claim", reason: "empty" });
  });
});

describe("resolveSourceText - chat: / 出典として扱えない ID", () => {
  it("chat: は常に no-reference", async () => {
    const result = await resolveSourceText("chat:2026-01-01T00:00:00Z", baseDeps());
    expect(result).toEqual({ ok: false, kind: "chat", reason: "no-reference" });
  });

  it("shared: は unsupported-kind", async () => {
    const result = await resolveSourceText("shared:entry-1", baseDeps());
    expect(result).toEqual({ ok: false, kind: "unknown", reason: "unsupported-kind" });
  });

  it("data: / image: も unsupported-kind", async () => {
    expect(await resolveSourceText("data:file-1", baseDeps())).toEqual({
      ok: false, kind: "unknown", reason: "unsupported-kind",
    });
    expect(await resolveSourceText("image:file-1", baseDeps())).toEqual({
      ok: false, kind: "unknown", reason: "unsupported-kind",
    });
  });
});

describe("resolveSourceText - リンクした素材", () => {
  it("置き場の URL は再取得せず unreadable で返す", async () => {
    const fetchUrlText = vi.fn();
    const result = await resolveSourceText("url:graphium-place://place-1/docs/a.pdf", baseDeps({ fetchUrlText }));
    expect(result).toEqual({ ok: false, kind: "url", reason: "unreadable" });
    expect(fetchUrlText).not.toHaveBeenCalled();
  });
});

describe("resolveSourceText - conversation:（AI との会話の素材）", () => {
  const FILE_ID = "conv-claude-code-11111111-2222-4333-8444-555555555555";
  const BODY = "- 私（09:00）: 全粒粉は 2 割までにする。3 割だと生地がだれたので\n";

  it("保存済みの本文を text にし、題は findMediaName の値（origin: stored）", async () => {
    const loadConversationText = vi.fn(async () => BODY);
    const result = await resolveSourceText(
      `conversation:${FILE_ID}`,
      baseDeps({ loadConversationText, findMediaName: () => "全粒粉は 2 割までにする" }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.kind).toBe("conversation");
    expect(result.origin).toBe("stored");
    expect(result.title).toBe("全粒粉は 2 割までにする");
    expect(result.text).toBe(BODY.trim());
    expect(loadConversationText).toHaveBeenCalledWith(FILE_ID);
  });

  it("本文が無ければ deleted、空白だけなら empty、読み込みが投げれば unreadable", async () => {
    const run = (load: ResolveSourceTextDeps["loadConversationText"]) =>
      resolveSourceText(`conversation:${FILE_ID}`, baseDeps({ loadConversationText: load }));
    expect(await run(async () => undefined)).toEqual({ ok: false, kind: "conversation", reason: "deleted" });
    expect(await run(async () => " \n\t ")).toEqual({ ok: false, kind: "conversation", reason: "empty" });
    expect(
      await run(async () => {
        throw new Error("read failed");
      }),
    ).toEqual({ ok: false, kind: "conversation", reason: "unreadable" });
  });

  it("依存（loadConversationText）が未指定なら unreadable", async () => {
    expect(await resolveSourceText(`conversation:${FILE_ID}`, baseDeps())).toEqual({
      ok: false,
      kind: "conversation",
      reason: "unreadable",
    });
  });

  it("鍵の形が会話の素材 id でなければ、本文を読みに行かず deleted", async () => {
    const loadConversationText = vi.fn(async () => BODY);
    for (const key of ["preview_abc", "../../x", ""]) {
      const result = await resolveSourceText(`conversation:${key}`, baseDeps({ loadConversationText }));
      expect(result).toEqual({ ok: false, kind: "conversation", reason: "deleted" });
    }
    expect(loadConversationText).not.toHaveBeenCalled();
  });

  it("chat:<timestamp> は今までどおり no-reference（別の種類のまま）", async () => {
    const loadConversationText = vi.fn(async () => BODY);
    const result = await resolveSourceText("chat:1700000000", baseDeps({ loadConversationText }));
    expect(result).toEqual({ ok: false, kind: "chat", reason: "no-reference" });
    expect(loadConversationText).not.toHaveBeenCalled();
  });
});
