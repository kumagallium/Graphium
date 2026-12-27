// @vitest-environment jsdom
// 清書・要約の二重実行の回帰ガード
//
// 清書の実行中にノートを開き直す（ブロックが描き直される）と、新しい画面からもう一度
// 「清書する」を押せて、同じ録音の清書が 2 本同時に AI へ送られていた。ローカルの LLM
// （LM Studio など）では 2 本が同じ文脈の枠を取り合い、両方とも失敗する。
// 録音ごとに実行中を 1 か所で覚え、開き直した画面にも進み具合を出す。

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("../../lib/platform", async (orig) => ({
  ...(await orig<typeof import("../../lib/platform")>()),
  isTauri: () => true,
}));

const transcript = JSON.stringify({
  segments: [
    { track: "system", startMs: 0, endMs: 2000, text: "はじめます" },
    { track: "mic", startMs: 3000, endMs: 5000, text: "よろしくお願いします" },
  ],
});
const invokeMock = vi.fn(async (cmd: string, _args?: unknown) => {
  if (cmd === "read_media_transcript") return transcript;
  if (cmd === "read_media_sidecar") return null;
  return undefined;
});
vi.mock("@tauri-apps/api/core", () => ({ invoke: (cmd: string, args?: unknown) => invokeMock(cmd, args) }));

vi.mock("../../features/ai-assistant/store", async (orig) => ({
  ...(await orig<typeof import("../../features/ai-assistant/store")>()),
  useOptionalAiAvailable: () => true,
}));

// 清書は終わらせずに止めておく（実行中にブロックを描き直す）
let finishCleanup: ((v: unknown) => void) | null = null;
const cleanupMock = vi.fn(
  (params: { onProgress?: (d: number, t: number) => void }) =>
    new Promise((resolve) => {
      params.onProgress?.(0, 3);
      finishCleanup = resolve;
    }),
);
// 展開した発言の要約（結果は空で返す）
const summarizeMock = vi.fn(async (_params: unknown) => ({ overview: "", topics: [], decisions: [], todos: [], issues: [], model: "m" }));
vi.mock("../../features/meeting-recorder/summary-service", async (orig) => ({
  ...(await orig<typeof import("../../features/meeting-recorder/summary-service")>()),
  summarizeMeeting: (p: unknown) => summarizeMock(p),
}));

// 清書のモデルの読み込み中のコンテキスト長（null = ローカルでない・確かめられない）
const contextMock = vi.fn(async (): Promise<number | null> => null);
vi.mock("../../features/meeting-recorder/cleanup-service", async (orig) => ({
  ...(await orig<typeof import("../../features/meeting-recorder/cleanup-service")>()),
  cleanupMeeting: (p: never) => cleanupMock(p),
  fetchMeetingModelContext: () => contextMock(),
}));

import { syncLocale, t } from "../../i18n";
import { PeekNoteIdContext } from "../../lib/peek-note-id";
import { __resetAiGateForTest, setAiGateIndexes } from "../../features/source-trust/ai-gate";
import { emptyTrustFile } from "../../features/source-trust/trust-file-format";
import { __setTrustFileForTest } from "../../features/source-trust/trust-store";
import { setMeetingNoteActions, type MeetingNoteActions } from "../../features/meeting-recorder/note-actions";
import { setCurrentNoteTitle } from "../../features/meeting-recorder/store";
import { MeetingTranscriptView } from "./view";
import { __resetRunsForTest } from "./runs";

const block = {
  id: "mt-1",
  type: "meetingTranscript",
  props: {
    recordingId: "rec-1",
    fileId: "file-1",
    startedAt: "2026-10-21T14:00:00+09:00",
    durationMs: 5000,
    collapsed: false,
    expanded: false,
    showAll: false,
    expandedBlockIds: "",
    summaryBlockIds: "",
    summaryHash: "",
    writtenBlockIds: "",
    maskSensitive: false,
  },
};
const editor = {
  isEditable: true,
  document: [block],
  getBlock: (id: string) => (id === block.id ? block : undefined),
  updateBlock: vi.fn(),
};

/** 押したあとの非同期（コンテキスト長の問い合わせ・AI に渡してよいかの確かめ）を進める */
async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => __setTrustFileForTest(emptyTrustFile()));
afterEach(() => {
  __resetAiGateForTest();
  __setTrustFileForTest(null);
});

async function mountAndOpenCleanupTab() {
  const view = render(<MeetingTranscriptView block={block} editor={editor} />);
  // 文字起こしを読み終えるまで待つ
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  fireEvent.click(await screen.findByRole("tab", { name: t("meetingBlock.tabCleanup") }));
  return view;
}

describe("清書の二重実行", () => {
  beforeEach(() => {
    syncLocale("ja");
    cleanupMock.mockClear();
    contextMock.mockReset();
    contextMock.mockResolvedValue(null);
    finishCleanup = null;
    __resetRunsForTest();
  });
  afterEach(() => {
    finishCleanup?.({ paragraphs: [], fixes: [], model: "m", masked: false });
    cleanup();
  });

  it("実行中に描き直したブロックからは、同じ録音の清書をもう一度送らない", async () => {
    const first = await mountAndOpenCleanupTab();
    fireEvent.click(screen.getByRole("button", { name: t("meetingBlock.cleanupRun") }));
    await flush();
    expect(cleanupMock).toHaveBeenCalledTimes(1);

    // ノートを開き直す（ブロックが外れて、もう一度描かれる）
    first.unmount();
    await mountAndOpenCleanupTab();

    // 開き直した画面で押せても（押せないのが正しい）、2 本目は送らない
    const again = screen.queryByRole("button", { name: t("meetingBlock.cleanupRun") });
    if (again) fireEvent.click(again);
    await flush();
    expect(cleanupMock).toHaveBeenCalledTimes(1);
    // 開き直した画面にも進み具合が出て、もう一度は押せない
    expect(again).toBeNull();
    expect(screen.getAllByRole("status").map((e) => e.textContent).join("\n")).toContain(
      t("meetingBlock.cleanupRunning", { done: "0", total: "3" }),
    );
    expect(cleanupMock).toHaveBeenCalledTimes(1);
  });

  it("実行中に開き直した画面にも、終わった清書が届く", async () => {
    const first = await mountAndOpenCleanupTab();
    fireEvent.click(screen.getByRole("button", { name: t("meetingBlock.cleanupRun") }));
    await flush();
    first.unmount();
    await mountAndOpenCleanupTab();

    await act(async () => {
      finishCleanup?.({ paragraphs: [{ text: "はじめます。", sources: ["s1"] }], fixes: [], model: "m", masked: false });
      finishCleanup = null;
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(await screen.findByText(/はじめます。/)).toBeTruthy();
    // 清書を保存した（素材のそばの cleanup.json）
    expect(invokeMock).toHaveBeenCalledWith("save_media_sidecar", expect.objectContaining({ fileId: "file-1", kind: "cleanup" }));
    expect(cleanupMock).toHaveBeenCalledTimes(1);
  });
});

describe("送る前のコンテキスト長の確認", () => {
  beforeEach(() => {
    syncLocale("ja");
    cleanupMock.mockClear();
    contextMock.mockReset();
    finishCleanup = null;
    __resetRunsForTest();
  });
  afterEach(() => {
    finishCleanup?.({ paragraphs: [], fixes: [], model: "m", masked: false });
    cleanup();
  });

  it("LM Studio の長さが足りなそうなら、確かめてから送る（このまま実行 / やめる）", async () => {
    contextMock.mockResolvedValue(2048);
    await mountAndOpenCleanupTab();
    fireEvent.click(screen.getByRole("button", { name: t("meetingBlock.cleanupRun") }));
    await flush();
    expect(cleanupMock).not.toHaveBeenCalled();
    expect(screen.getByText(/2,048 トークンで読み込まれています/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: t("meetingBlock.contextCancel") }));
    expect(screen.queryByText(/2,048 トークンで読み込まれています/)).toBeNull();
    expect(cleanupMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: t("meetingBlock.cleanupRun") }));
    await flush();
    fireEvent.click(screen.getByRole("button", { name: t("meetingBlock.contextProceed") }));
    await flush();
    expect(cleanupMock).toHaveBeenCalledTimes(1);
  });

  it("足りていれば何も聞かずに送る", async () => {
    contextMock.mockResolvedValue(65536);
    await mountAndOpenCleanupTab();
    fireEvent.click(screen.getByRole("button", { name: t("meetingBlock.cleanupRun") }));
    await flush();
    expect(cleanupMock).toHaveBeenCalledTimes(1);
  });
});

describe("メモを取る", () => {
  beforeEach(() => {
    syncLocale("ja");
    __resetRunsForTest();
  });
  afterEach(async () => {
    const { setMeetingNoteActions } = await import("../../features/meeting-recorder/note-actions");
    setMeetingNoteActions(null);
    cleanup();
  });

  it("メモのノートを作り、ブロックの下に @ リンクを入れ、派生の線を足し、サイドピークで開く", async () => {
    const { setMeetingNoteActions } = await import("../../features/meeting-recorder/note-actions");
    const created: string[] = [];
    const opened: string[] = [];
    const derived: Array<[string, string]> = [];
    const ed = {
      ...editor,
      insertBlocks: vi.fn(() => [{ id: "link-1" }]),
      updateBlock: vi.fn(),
    };
    setMeetingNoteActions({
      isMainEditor: (e) => e === ed,
      createLinkedNote: async (title) => {
        created.push(title);
        return "memo-1";
      },
      openInSidePeek: (id) => opened.push(id),
      linkDerived: (id, from) => derived.push([id, from]),
      loadNoteText: async () => null,
      currentNote: () => null,
      isCurrentNoteExcludedFromAi: () => false,
      appendToNote: async () => true,
    });
    render(<MeetingTranscriptView block={block} editor={ed} />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: t("meetingBlock.takeMemo") }));
    await flush();
    expect(created).toHaveLength(1);
    expect(ed.insertBlocks).toHaveBeenCalledWith(
      [{ type: "paragraph", content: [{ type: "text", text: `@${created[0]}`, styles: { textColor: "blue" } }] }],
      block,
      "after",
    );
    expect(derived).toEqual([["memo-1", "link-1"]]);
    expect(ed.updateBlock).toHaveBeenCalledWith(block, { props: { memoNoteIds: JSON.stringify(["memo-1"]) } });
    expect(opened).toEqual(["memo-1"]);
  });

  it("サイドピークの中のブロック（メインエディタでない）には出さない", async () => {
    const { setMeetingNoteActions } = await import("../../features/meeting-recorder/note-actions");
    setMeetingNoteActions({
      isMainEditor: () => false,
      createLinkedNote: async () => null,
      openInSidePeek: () => {},
      linkDerived: () => {},
      loadNoteText: async () => null,
      currentNote: () => null,
      isCurrentNoteExcludedFromAi: () => false,
      appendToNote: async () => true,
    });
    render(<MeetingTranscriptView block={block} editor={editor} />);
    await flush();
    expect(screen.queryByRole("button", { name: t("meetingBlock.takeMemo") })).toBeNull();
  });

  it("清書の手がかりは、メモのノートの本文 → ページの本文の順", async () => {
    const { setMeetingNoteActions } = await import("../../features/meeting-recorder/note-actions");
    const { collectMeetingHints } = await import("./view");
    setMeetingNoteActions({
      isMainEditor: () => true,
      createLinkedNote: async () => null,
      openInSidePeek: () => {},
      linkDerived: () => {},
      loadNoteText: async (id) => (id === "memo-1" ? "XRD は金曜" : null),
      currentNote: () => null,
      isCurrentNoteExcludedFromAi: () => false,
      appendToNote: async () => true,
    });
    const withMemo = { ...block, props: { ...block.props, memoNoteIds: JSON.stringify(["memo-1"]) } };
    const page = {
      document: [{ id: "p1", type: "paragraph", content: [{ type: "text", text: "議題: 焼成温度" }], children: [] }, withMemo],
      getBlock: (id: string) => (id === withMemo.id ? withMemo : undefined),
    };
    expect(await collectMeetingHints(page, withMemo)).toBe("XRD は金曜\n議題: 焼成温度");
  });
});

describe("「参照しない」の録音・ノートと、清書・要約", () => {
  const noteActions = (over: Partial<MeetingNoteActions> = {}): MeetingNoteActions => ({
    isMainEditor: () => true,
    createLinkedNote: async () => null,
    openInSidePeek: () => {},
    linkDerived: () => {},
    loadNoteText: async (id) => `メモ ${id}`,
    currentNote: () => ({ id: "page-1", title: "定例" }),
    isCurrentNoteExcludedFromAi: () => false,
    appendToNote: async () => true,
    ...over,
  });
  const page = { id: "p1", type: "paragraph", content: [{ type: "text", text: "議題: 焼成温度" }], children: [] };
  const withMemos = {
    ...block,
    props: { ...block.props, memoNoteIds: JSON.stringify(["memo-ok", "memo-ex", "memo-trash"]) },
  };
  const pageEditor = { ...editor, document: [page, withMemos], getBlock: (id: string) => (id === withMemos.id ? withMemos : undefined) };
  const mark = (over: Partial<ReturnType<typeof emptyTrustFile>>) => __setTrustFileForTest({ ...emptyTrustFile(), ...over });

  beforeEach(() => {
    syncLocale("ja");
    cleanupMock.mockClear();
    summarizeMock.mockClear();
    contextMock.mockReset();
    contextMock.mockResolvedValue(null);
    finishCleanup = null;
    __resetRunsForTest();
    setMeetingNoteActions(noteActions());
    setCurrentNoteTitle("定例の題");
    setAiGateIndexes({
      notes: [
        { noteId: "memo-ok" },
        { noteId: "memo-ex" },
        { noteId: "memo-trash", deletedAt: "2026-12-01T00:00:00Z" },
        { noteId: "peek-ex" },
      ],
      media: [{ fileId: "file-1" }],
      memos: [],
    });
  });
  afterEach(() => {
    finishCleanup?.({ paragraphs: [], fixes: [], model: "m", masked: false });
    setMeetingNoteActions(null);
    setCurrentNoteTitle("");
    cleanup();
  });

  const cleanUp = async (peekNoteId: string | null = null) => {
    render(
      <PeekNoteIdContext.Provider value={peekNoteId}>
        <MeetingTranscriptView block={withMemos} editor={pageEditor} />
      </PeekNoteIdContext.Provider>,
    );
    await flush();
    fireEvent.click(await screen.findByRole("tab", { name: t("meetingBlock.tabCleanup") }));
    fireEvent.click(screen.getByRole("button", { name: t("meetingBlock.cleanupRun") }));
    await flush();
  };
  const sent = () => cleanupMock.mock.calls[0][0] as { notes?: string; vocabulary?: string };

  it("「参照しない」の録音は送らず、理由を出す", async () => {
    mark({ media: { "file-1": "excluded" } });
    await cleanUp();
    expect(cleanupMock).not.toHaveBeenCalled();
    expect(screen.getByText(t("trust.materialBlocked"))).toBeTruthy();
  });

  it("印が無ければ、メモとページの本文と題を今までどおり手がかりにする（ゴミ箱のメモは読まない）", async () => {
    await cleanUp();
    expect(sent().notes).toBe("メモ memo-ok\nメモ memo-ex\n議題: 焼成温度");
    expect(sent().vocabulary).toContain("定例の題");
  });

  it("「参照しない」のメモは読まない", async () => {
    mark({ notes: { "memo-ex": "excluded" } });
    await cleanUp();
    expect(sent().notes).toBe("メモ memo-ok\n議題: 焼成温度");
  });

  it("「参照しない」のノートの中では、ページの本文と題を渡さない", async () => {
    setMeetingNoteActions(noteActions({ isCurrentNoteExcludedFromAi: () => true }));
    await cleanUp();
    expect(sent().notes).toBe("メモ memo-ok\nメモ memo-ex");
    expect(sent().vocabulary ?? "").not.toContain("定例の題");
  });

  it("サイドピークの中では、横のノート自身の印で決める", async () => {
    mark({ notes: { "peek-ex": "excluded" } });
    await cleanUp("peek-ex");
    expect(sent().notes).toBe("メモ memo-ok\nメモ memo-ex");
  });

  describe("ノートに展開した発言のまとめ", () => {
    const line = { id: "u1", type: "paragraph", props: {}, content: [{ type: "text", text: "[00:00] 相手: はじめます", styles: {} }], children: [] };
    const expanded = { ...block, props: { ...block.props, expanded: true, expandedBlockIds: JSON.stringify(["u1"]) } };
    const summarize = async () => {
      const ed = {
        ...editor,
        document: [expanded, line],
        getBlock: (id: string) => (id === "u1" ? line : id === expanded.id ? expanded : undefined),
        insertBlocks: vi.fn(() => []),
      };
      render(<MeetingTranscriptView block={expanded} editor={ed} />);
      await flush();
      fireEvent.click(screen.getByRole("button", { name: t("meetingBlock.summarize") }));
      await flush();
    };

    it("印が無ければ送る", async () => {
      await summarize();
      expect(summarizeMock).toHaveBeenCalledTimes(1);
    });

    it("「参照しない」の録音は送らず、理由を出す", async () => {
      mark({ media: { "file-1": "excluded" } });
      await summarize();
      expect(summarizeMock).not.toHaveBeenCalled();
      expect(screen.getByText(t("trust.materialBlocked"))).toBeTruthy();
    });

    it("「参照しない」のノートの発言は送らず、理由を出す", async () => {
      setMeetingNoteActions(noteActions({ isCurrentNoteExcludedFromAi: () => true }));
      await summarize();
      expect(summarizeMock).not.toHaveBeenCalled();
      expect(screen.getByText(t("trust.chatBlocked"))).toBeTruthy();
    });
  });
});

describe("新しいノート（議事録）に書き出す", () => {
  beforeEach(() => {
    syncLocale("ja");
    __resetRunsForTest();
  });
  afterEach(async () => {
    const { setMeetingNoteActions } = await import("../../features/meeting-recorder/note-actions");
    setMeetingNoteActions(null);
    cleanup();
  });

  it("1 回目は議事録のノートを作り、先頭に元のノートへの @ リンク、このノートにも議事録への @ リンクを入れる", async () => {
    const { setMeetingNoteActions } = await import("../../features/meeting-recorder/note-actions");
    const appended: Array<{ noteId: string; blocks: any[]; links: unknown[] }> = [];
    const created: string[] = [];
    const derived: Array<[string, string]> = [];
    const opened: string[] = [];
    const ed = { ...editor, insertBlocks: vi.fn(() => [{ id: "link-2" }]), updateBlock: vi.fn() };
    setMeetingNoteActions({
      isMainEditor: (e) => e === ed,
      createLinkedNote: async (title) => {
        created.push(title);
        return "minutes-1";
      },
      openInSidePeek: (id) => opened.push(id),
      linkDerived: (id, from) => derived.push([id, from]),
      loadNoteText: async () => null,
      currentNote: () => ({ id: "page-1", title: "定例" }),
      isCurrentNoteExcludedFromAi: () => false,
      appendToNote: async (noteId, blocks, links = []) => {
        appended.push({ noteId, blocks, links });
        return true;
      },
    });
    render(<MeetingTranscriptView block={block} editor={ed} />);
    await flush();
    // 1 段目で「文字起こし」、2 段目で「新しいノートに」
    fireEvent.click(screen.getByRole("button", { name: t("meetingBlock.writeOut") }));
    fireEvent.click(screen.getByRole("menuitem", { name: new RegExp(t("meetingBlock.writeOutTranscript").replace(/[()（）]/g, ".")) }));
    fireEvent.click(screen.getByRole("menuitem", { name: t("meetingBlock.writeOutToNewNote") }));
    await flush();
    await flush();
    expect(created).toEqual([t("meetingBlock.minutesNoteTitle", { title: "定例" })]);
    expect(appended).toHaveLength(1);
    const [first, ...rest] = appended[0].blocks;
    expect(first.content[0].text).toBe("@定例");
    expect(appended[0].links).toEqual([{ sourceBlockId: first.id, targetNoteId: "page-1" }]);
    // 文字起こし（見出し + 2 発言）。ファイルに書くので id・props・children が付いている
    expect(rest).toHaveLength(3);
    expect(rest.every((b) => typeof b.id === "string" && b.props && Array.isArray(b.children))).toBe(true);
    expect(derived).toEqual([["minutes-1", "link-2"]]);
    expect(ed.updateBlock).toHaveBeenCalledWith(block, { props: { minutesNoteId: "minutes-1" } });
    expect(opened).toEqual(["minutes-1"]);
  });

  it("2 回目からは同じ議事録のノートに足す（新しく作らない）", async () => {
    const { setMeetingNoteActions } = await import("../../features/meeting-recorder/note-actions");
    const appended: string[] = [];
    const createLinkedNote = vi.fn(async () => "other");
    const withMinutes = { ...block, props: { ...block.props, minutesNoteId: "minutes-1" } };
    const ed = { ...editor, getBlock: () => withMinutes, insertBlocks: vi.fn(() => []), updateBlock: vi.fn() };
    setMeetingNoteActions({
      isMainEditor: () => true,
      createLinkedNote,
      openInSidePeek: () => {},
      linkDerived: () => {},
      loadNoteText: async () => null,
      currentNote: () => ({ id: "page-1", title: "定例" }),
      isCurrentNoteExcludedFromAi: () => false,
      appendToNote: async (noteId) => {
        appended.push(noteId);
        return true;
      },
    });
    render(<MeetingTranscriptView block={withMinutes} editor={ed} />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: t("meetingBlock.writeOut") }));
    fireEvent.click(screen.getByRole("menuitem", { name: new RegExp(t("meetingBlock.writeOutTranscript").replace(/[()（）]/g, ".")) }));
    // 2 回目からは行き先が「議事録のノートに」
    fireEvent.click(screen.getByRole("menuitem", { name: t("meetingBlock.writeOutToMinutes") }));
    await flush();
    expect(appended).toEqual(["minutes-1"]);
    expect(createLinkedNote).not.toHaveBeenCalled();
    expect(ed.insertBlocks).not.toHaveBeenCalled();
  });
});

