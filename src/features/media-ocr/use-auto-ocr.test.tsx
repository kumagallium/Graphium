// @vitest-environment jsdom
// useAutoImageOcr（貼付画像の自動 OCR フック）のテスト。
//
// 対象の不変条件（DnD × 大容量 IPC のフリーズ対策で入れた防御 3 点を含む）:
// - ノートを開いた直後の既存画像は OCR しない（既知集合の初期化）
// - 貼付直後に File が預けてあれば URL でなく File を runOcrForImage に渡す
//   （デスクトップの invoke Base64 往復 = 大容量 IPC を跳ばす）
// - ドラッグセッション中はジョブを開始せず、dragend 後に再開する
// - 画像を差し替えたら、前の画像の文字を消して読み直す（文字はブロックに付いていて、共有にも入る）
// - ジョブが失敗（タイムアウト含む）したら failed として数えて先へ進む（文字が無い empty とは分ける）
//   （「文字認識中…」トーストが永久に残らない。タイムアウト自体は lib/ocr 側）
//
// runOcrForImage はモック（実 Tesseract には触れない）。

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, cleanup } from "@testing-library/react";
import { useAutoImageOcr, clearScannedAssets } from "./use-auto-ocr";
import { registerPendingOcrFile, takePendingOcrFile } from "./pending-files";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => ({
  runOcrForImage: vi.fn(),
  setEntry: vi.fn(),
  entries: new Map<string, { text: string }>(),
  /** 素材インデックス（fileId → 読み取り済みテキスト）の代役 */
  media: [] as { fileId: string; ocrText?: string; uploadedAt?: string }[],
}));

vi.mock("./run-ocr", () => ({ runOcrForImage: h.runOcrForImage }));
// 素材側への写しは別テストの担当（ここでは呼ばれても何もしない）
vi.mock("./mirror-to-media-index", () => ({ mirrorOcrToMediaIndex: vi.fn() }));
vi.mock("../asset-browser/media-index", () => ({
  getLatestMediaIndex: () => ({ media: h.media }),
  isLocalPreviewRef: () => false,
}));
vi.mock("../../lib/storage/registry", () => ({
  getActiveProvider: () => ({
    extractFileId: (url: string) => url.replace("file-media://", "") || null,
  }),
}));
vi.mock("./store", () => ({
  useMediaOcrStore: () => ({
    setEntry: h.setEntry,
    getEntry: (id: string) => h.entries.get(id),
  }),
}));

function makeEditorRef(imageIds: string[]): { current: any } {
  return {
    current: {
      document: imageIds.map((id) => ({
        id,
        type: "image",
        props: { url: `file-media://${id}` },
        children: [],
      })),
    },
  };
}

/** マイクロタスクを吐き切る（fake timers 中でも安全） */
async function flush() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

beforeEach(() => {
  h.runOcrForImage.mockReset();
  h.setEntry.mockReset();
  h.entries.clear();
  h.media = [];
  // 「読み終えた素材」はモジュールシングルトンなのでテストごとに捨てる
  clearScannedAssets();
  // 前のテストが預けた File を掃除（レジストリはモジュールシングルトン）
  for (const id of ["a", "b", "c", "new"]) takePendingOcrFile(`file-media://${id}`);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useAutoImageOcr", () => {
  it("ノートを開いた直後の既存画像は OCR しない", async () => {
    const editorRef = makeEditorRef(["a", "b"]);
    const { result } = renderHook(() =>
      useAutoImageOcr({ editorRef, noteKey: "note-1" }),
    );
    await act(async () => {
      result.current.scan();
      await flush();
    });
    expect(h.runOcrForImage).not.toHaveBeenCalled();
  });

  it("新しく入った画像だけ OCR し、預けた File があれば URL でなく File を渡す", async () => {
    h.runOcrForImage.mockResolvedValue({
      text: "hello",
      confidence: 90,
      lang: "jpn+eng",
      extractedAt: "2026-01-01T00:00:00Z",
    });
    const editorRef = makeEditorRef(["a"]);
    const { result } = renderHook(() =>
      useAutoImageOcr({ editorRef, noteKey: "note-1" }),
    );
    await act(async () => {
      result.current.scan(); // 既知集合を初期化
      await flush();
    });

    const pasted = new File(["x"], "pasted.png", { type: "image/png" });
    registerPendingOcrFile("file-media://new", pasted);
    editorRef.current = makeEditorRef(["a", "new"]).current;

    await act(async () => {
      result.current.scan();
      await flush();
    });

    expect(h.runOcrForImage).toHaveBeenCalledTimes(1);
    // File 実体が渡る（URL 経由の読み戻し = デスクトップの invoke 往復を跳ばす）
    expect(h.runOcrForImage).toHaveBeenCalledWith(pasted);
    expect(h.setEntry).toHaveBeenCalledWith("new", expect.objectContaining({ text: "hello" }));
    // 預けた File は 1 回きりで消費される
    expect(takePendingOcrFile("file-media://new")).toBeUndefined();
  });

  it("PP-OCR の text が空でも別の読み（altText）があればエントリを残す", async () => {
    h.runOcrForImage.mockResolvedValue({
      text: "",
      confidence: 0,
      lang: "jpn+eng",
      extractedAt: "2026-01-01T00:00:00Z",
      altText: "焼結温度を上げた",
      altEngine: "apple-vision",
    });
    const editorRef = makeEditorRef([]);
    const { result } = renderHook(() => useAutoImageOcr({ editorRef, noteKey: "note-1" }));
    await act(async () => {
      result.current.scan();
      await flush();
    });
    editorRef.current = makeEditorRef(["new"]).current;
    await act(async () => {
      result.current.scan();
      await flush();
    });
    expect(h.setEntry).toHaveBeenCalledWith("new", expect.objectContaining({ altText: "焼結温度を上げた" }));
  });

  it("File が預けられていない画像は従来どおり URL で OCR する", async () => {
    h.runOcrForImage.mockResolvedValue({
      text: "",
      confidence: 0,
      lang: "jpn+eng",
      extractedAt: "2026-01-01T00:00:00Z",
    });
    const editorRef = makeEditorRef([]);
    const { result } = renderHook(() =>
      useAutoImageOcr({ editorRef, noteKey: "note-1" }),
    );
    await act(async () => {
      result.current.scan();
      await flush();
    });
    editorRef.current = makeEditorRef(["new"]).current;
    await act(async () => {
      result.current.scan();
      await flush();
    });
    expect(h.runOcrForImage).toHaveBeenCalledWith("file-media://new");
  });

  it("ドラッグ中はジョブを開始せず、dragend 後に再開する", async () => {
    h.runOcrForImage.mockResolvedValue({
      text: "t",
      confidence: 90,
      lang: "jpn+eng",
      extractedAt: "2026-01-01T00:00:00Z",
    });
    const editorRef = makeEditorRef([]);
    const { result } = renderHook(() =>
      useAutoImageOcr({ editorRef, noteKey: "note-1" }),
    );
    await act(async () => {
      result.current.scan();
      await flush();
    });

    // ドラッグセッション開始（画像ブロックを掴んだ状態）
    window.dispatchEvent(new Event("dragstart"));

    editorRef.current = makeEditorRef(["new"]).current;
    await act(async () => {
      result.current.scan();
      await flush();
    });
    // ドラッグが続いている間は開始しない（IPC 競合ウィンドウを閉じる）
    expect(h.runOcrForImage).not.toHaveBeenCalled();

    await act(async () => {
      window.dispatchEvent(new Event("dragend"));
      await flush();
    });
    expect(h.runOcrForImage).toHaveBeenCalledTimes(1);
  });

  it("ライブラリに前からある素材（アップロードが古い）は自動 OCR しない", async () => {
    // 素材ピッカーから挿した既存素材にまで OCR が走ると「すでにあるのに毎回読む」
    // 体験になる。既存素材は素材ギャラリーの一括読み取りに委ねる
    h.media = [
      { fileId: "old", uploadedAt: new Date(Date.now() - 3600_000).toISOString() },
      { fileId: "just-up", uploadedAt: new Date().toISOString() },
    ];
    h.runOcrForImage.mockResolvedValue({
      text: "t",
      confidence: 90,
      lang: "jpn+eng",
      extractedAt: "2026-01-01T00:00:00Z",
    });
    const editorRef = makeEditorRef([]);
    const { result } = renderHook(() =>
      useAutoImageOcr({ editorRef, noteKey: "note-1" }),
    );
    await act(async () => {
      result.current.scan();
      await flush();
    });
    editorRef.current = makeEditorRef(["old", "just-up"]).current;
    await act(async () => {
      result.current.scan();
      await flush();
    });
    // アップロード直後の素材だけ読む
    expect(h.runOcrForImage).toHaveBeenCalledTimes(1);
    expect(h.runOcrForImage).toHaveBeenCalledWith("file-media://just-up");
  });

  it("素材側に読み取り済みのテキストがあれば、読み直さず結果だけ写す", async () => {
    h.media = [{ fileId: "new", ocrText: "すでに読んだ文字" }];
    const editorRef = makeEditorRef([]);
    const { result } = renderHook(() =>
      useAutoImageOcr({ editorRef, noteKey: "note-1" }),
    );
    await act(async () => {
      result.current.scan();
      await flush();
    });
    editorRef.current = makeEditorRef(["new"]).current;
    await act(async () => {
      result.current.scan();
      await flush();
    });
    expect(h.runOcrForImage).not.toHaveBeenCalled();
    expect(h.setEntry).toHaveBeenCalledWith(
      "new",
      expect.objectContaining({ text: "すでに読んだ文字" }),
    );
  });

  it("一度読んだ素材は、ブロックが作り直されても読み直さない", async () => {
    // テーブルへの出し入れで画像ブロックは作り直され、id が変わる。文字が無かった
    // 画像でも、そのたびに読み直すと「出し入れごとに文字認識が走る」ことになる
    h.runOcrForImage.mockResolvedValue({
      text: "",
      confidence: 0,
      lang: "jpn+eng",
      extractedAt: "2026-01-01T00:00:00Z",
    });
    const editorRef = makeEditorRef([]);
    const { result } = renderHook(() =>
      useAutoImageOcr({ editorRef, noteKey: "note-1" }),
    );
    await act(async () => {
      result.current.scan();
      await flush();
    });
    editorRef.current = makeEditorRef(["new"]).current;
    await act(async () => {
      result.current.scan();
      await flush();
    });
    expect(h.runOcrForImage).toHaveBeenCalledTimes(1);

    // 同じ素材が別のブロック id で戻ってくる（セルから出した直後の状態）
    editorRef.current = {
      document: [
        { id: "new-again", type: "image", props: { url: "file-media://new" }, children: [] },
      ],
    };
    await act(async () => {
      result.current.scan();
      await flush();
    });
    expect(h.runOcrForImage).toHaveBeenCalledTimes(1);
  });

  it("文字の記録がもうある画像（切り取って貼り直したもの）は読まない", async () => {
    const editorRef = makeEditorRef([]);
    const { result } = renderHook(() => useAutoImageOcr({ editorRef, noteKey: "note-1" }));
    const scan = () =>
      act(async () => {
        result.current.scan();
        await flush();
      });
    await scan();
    h.entries.set("new", { text: "読んである文字" });
    editorRef.current = makeEditorRef(["new"]).current;
    await scan();
    expect(h.runOcrForImage).not.toHaveBeenCalled();
    expect(h.setEntry).not.toHaveBeenCalled();
  });

  it("失敗（タイムアウト含む）したジョブは failed として数えて先へ進み、トーストが完了する", async () => {
    // 宙吊りの検知（タイムアウト）と worker の作り直しは lib/ocr の recognizeImage が
    // 持つ（ocr.test.ts）。hook から見えるのは「reject された」ことだけ
    let rejectJob: (e: unknown) => void = () => {};
    h.runOcrForImage.mockReturnValue(new Promise((_, rej) => { rejectJob = rej; }));
    const editorRef = makeEditorRef([]);
    const { result } = renderHook(() =>
      useAutoImageOcr({ editorRef, noteKey: "note-1" }),
    );
    await act(async () => {
      result.current.scan();
      await flush();
    });
    editorRef.current = makeEditorRef(["new"]).current;
    await act(async () => {
      result.current.scan();
      await flush();
    });
    expect(result.current.toast).toEqual(expect.objectContaining({ running: 1 }));

    await act(async () => {
      rejectJob(new Error("OCR がタイムアウトしました"));
      await flush();
    });

    // トーストは完了状態（running: 0, failed: 1）になり、永久に残らない
    expect(result.current.toast).toEqual(expect.objectContaining({ running: 0, empty: 0, failed: 1 }));
  });
});

describe("useAutoImageOcr: 画像を差し替えたとき", () => {
  const read = (text: string) => ({ text, confidence: 90, lang: "jpn+eng", extractedAt: "2026-01-01T00:00:00Z" });
  const imageAt = (url: string) => [{ id: "img", type: "image", props: { url }, children: [] }];
  /** 1 つの画像ブロックに、url を順に入れていく。openedBlocks は、ノートを開いた時点の本文 */
  async function setup(url: string, openedBlocks: any[] = imageAt(url)) {
    const editorRef: { current: any } = { current: null };
    const { result, rerender } = renderHook((props) => useAutoImageOcr({ editorRef, ...props }), { initialProps: { noteKey: "1", openedBlocks } });
    const show = async (next: string) => {
      editorRef.current = { document: imageAt(next) };
      await act(async () => {
        result.current.scan();
        await flush();
      });
    };
    await show(url);
    return { show, rerender };
  }

  it("前の画像の文字を消して、新しい画像を読む（開いた直後からある画像でも）", async () => {
    h.entries.set("img", { text: "前の画像の文字" });
    h.runOcrForImage.mockResolvedValue(read("新しい画像の文字"));
    const { show } = await setup("file-media://a");
    expect(h.setEntry).not.toHaveBeenCalled();

    await show("file-media://b");
    expect(h.setEntry.mock.calls).toEqual([
      ["img", null],
      ["img", read("新しい画像の文字")],
    ]);
    expect(h.runOcrForImage.mock.calls).toEqual([["file-media://b"]]);
  });

  it("開いて最初の変更が差し替えでも、前の画像の文字を消して、新しい画像を読む", async () => {
    h.entries.set("img", { text: "前の画像の文字" });
    h.runOcrForImage.mockResolvedValue(read("新しい画像の文字"));
    const { rerender, show } = await setup("file-media://b", imageAt("file-media://a"));
    const swapped = [
      ["img", null],
      ["img", read("新しい画像の文字")],
    ];
    expect(h.setEntry.mock.calls).toEqual(swapped);

    // 次に開いたノートでは、そのノートを開いた時点と比べる
    rerender({ noteKey: "2", openedBlocks: imageAt("file-media://c") });
    await show("file-media://c");
    expect(h.setEntry.mock.calls).toEqual(swapped);
    rerender({ noteKey: "3", openedBlocks: imageAt("file-media://b") });
    await show("file-media://c");
    expect(h.setEntry.mock.calls).toEqual([...swapped, ...swapped]);
    expect(h.runOcrForImage.mock.calls).toEqual([["file-media://b"], ["file-media://c"]]);
  });

  it("id の無い古い本文の画像は、開いた時点からあるものとして扱い、読まない", async () => {
    await setup("file-media://a", imageAt("file-media://a").map(({ id: _id, ...block }) => block));
    expect(h.runOcrForImage).not.toHaveBeenCalled();
    expect(h.setEntry).not.toHaveBeenCalled();
  });

  it("新しい画像に文字が無くても、前の画像の文字は残らない", async () => {
    h.entries.set("img", { text: "前の画像の文字" });
    h.runOcrForImage.mockResolvedValue(read(""));
    const { show } = await setup("file-media://a");
    await show("file-media://b");
    expect(h.setEntry.mock.calls).toEqual([["img", null]]);
  });

  it("取り消しで前の画像に戻ったら、消した文字を戻し、読み直さない。やり直しても同じ", async () => {
    const before = { text: "前の画像の文字" };
    h.entries.set("img", before);
    h.setEntry.mockImplementation((id, entry) => void (entry ? h.entries.set(id, entry) : h.entries.delete(id)));
    h.runOcrForImage.mockResolvedValue(read("新しい画像の文字"));
    const { show, rerender } = await setup("file-media://a");
    await show("file-media://b");
    await show("file-media://a");
    expect(h.entries.get("img")).toBe(before);
    await show("file-media://b");
    expect(h.entries.get("img")).toEqual(read("新しい画像の文字"));
    expect(h.runOcrForImage.mock.calls).toEqual([["file-media://b"]]);

    // 別のノートでは使わない
    rerender({ noteKey: "2", openedBlocks: imageAt("file-media://b") });
    await show("file-media://b");
    await show("file-media://a");
    expect(h.entries.get("img")).not.toBe(before);
  });

  it("外部の画像に差し替えたら、前の文字は消すが読みには行かない。手元に取り込まれたら読む", async () => {
    h.entries.set("img", { text: "前の画像の文字" });
    h.runOcrForImage.mockResolvedValue(read("取り込んだ画像の文字"));
    const { show } = await setup("file-media://a");
    await show("https://example.com/photo.png");
    expect(h.setEntry.mock.calls).toEqual([["img", null]]);
    expect(h.runOcrForImage).not.toHaveBeenCalled();

    h.entries.delete("img");
    await show("file-media://b");
    expect(h.runOcrForImage.mock.calls).toEqual([["file-media://b"]]);
    expect(h.setEntry).toHaveBeenLastCalledWith("img", read("取り込んだ画像の文字"));
  });

  it("はじめから外部の画像は、読みに行かない", async () => {
    const editorRef = makeEditorRef([]);
    const { result } = renderHook(() => useAutoImageOcr({ editorRef, noteKey: "note-1" }));
    const scan = () =>
      act(async () => {
        result.current.scan();
        await flush();
      });
    await scan();
    editorRef.current = { document: [{ id: "x", type: "image", props: { url: "https://example.com/photo.png" }, children: [] }] };
    await scan();
    expect(h.runOcrForImage).not.toHaveBeenCalled();
    expect(h.setEntry).not.toHaveBeenCalled();
  });

  it("読んでいる間に差し替えられたら、前の画像の結果は書かない", async () => {
    const jobs: Record<string, (result: unknown) => void> = {};
    h.runOcrForImage.mockImplementation((url: string) => new Promise((resolve) => (jobs[url] = resolve)));
    const { show } = await setup("https://example.com/photo.png");
    await show("file-media://a");
    await show("file-media://b");
    await act(async () => {
      jobs["file-media://a"](read("前の画像の文字"));
      await flush();
    });
    expect(h.setEntry).not.toHaveBeenCalled();
    await act(async () => {
      jobs["file-media://b"](read("新しい画像の文字"));
      await flush();
    });
    expect(h.setEntry.mock.calls).toEqual([["img", read("新しい画像の文字")]]);
  });
});
