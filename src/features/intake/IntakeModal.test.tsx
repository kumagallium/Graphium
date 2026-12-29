// @vitest-environment jsdom
// 取り込み完了画面の「次に」のボタンのテスト
//
// 対象の不変条件:
// - 取り込んだものが 1 件なら、主ボタンは「開く」で、押すとその 1 件が渡る
// - 1 件のときは探す・つながりを出さない（入れたばかりの 1 件には用が無い）
// - 登録済みの素材を入れ直しても、初回と同じボタンが出る（ナレッジ化が消えない）
// - 複数なら、AI があれば主ボタンは「まとめてナレッジ化」で、登録済みも対象に含む

import { describe, it, expect, vi, afterEach } from "vitest";
import { render, fireEvent, cleanup } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { IntakeModal, singleIntakeTarget, type IntakeState } from "./IntakeModal";
import { summarizeIntake } from "./preflight";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => cleanup());

type DoneState = Extract<IntakeState, { kind: "done" }>;

function doneState(over: Partial<DoneState> = {}): DoneState {
  return {
    kind: "done",
    notes: 0,
    notesExisting: 0,
    materials: 0,
    materialsExisting: 0,
    linksResolved: 0,
    linksUnresolved: 0,
    failed: [],
    skipped: 0,
    skippedByExt: {},
    folders: 0,
    createdNoteIds: [],
    mediaFileIds: [],
    ocrPending: 0,
    officeDerived: 0,
    officeSkipped: 0,
    aiAvailable: true,
    ...over,
  };
}

function renderDone(state: DoneState) {
  const handlers = {
    onOpen: vi.fn(),
    onIngestAll: vi.fn(),
    onSearch: vi.fn(),
    onShowGraph: vi.fn(),
    onAskAi: vi.fn(),
    onSetupAi: vi.fn(),
  };
  const utils = render(
    <LocaleProvider>
      <IntakeModal open onClose={() => {}} onFilesSelected={() => {}} state={state} {...handlers} />
    </LocaleProvider>,
  );
  return { ...utils, ...handlers };
}

/** モーダル内のボタンの文言を、画面に並んだ順で返す（主ボタンが先頭に来るかを見る） */
function buttonLabels(container: HTMLElement): string[] {
  return Array.from(container.ownerDocument.querySelectorAll("[role='dialog'] button, .fixed button"))
    .map((b) => b.textContent?.trim() ?? "")
    .filter((s) => s.length > 0);
}

describe("singleIntakeTarget", () => {
  it("素材がちょうど 1 件ならその素材", () => {
    expect(singleIntakeTarget({ createdNoteIds: [], notesExisting: 0, mediaFileIds: ["f1"] })).toEqual({
      kind: "media",
      id: "f1",
    });
  });
  it("ノートがちょうど 1 件ならそのノート", () => {
    expect(singleIntakeTarget({ createdNoteIds: ["n1"], notesExisting: 0, mediaFileIds: [] })).toEqual({
      kind: "note",
      id: "n1",
    });
  });
  it("2 件以上・既存ノートだけ・0 件なら null", () => {
    expect(singleIntakeTarget({ createdNoteIds: ["n1"], notesExisting: 0, mediaFileIds: ["f1"] })).toBeNull();
    expect(singleIntakeTarget({ createdNoteIds: [], notesExisting: 1, mediaFileIds: [] })).toBeNull();
    expect(singleIntakeTarget({ createdNoteIds: [], notesExisting: 0, mediaFileIds: [] })).toBeNull();
  });
});

describe("IntakeModal の完了画面", () => {
  it("PDF 1 本: 主ボタンは「開く」で、押すとその素材が渡る。探す・つながりは出さない", () => {
    const { getByRole, queryByRole, onOpen } = renderDone(doneState({ materials: 1, mediaFileIds: ["pdf-1"] }));
    fireEvent.click(getByRole("button", { name: "Open" }));
    expect(onOpen).toHaveBeenCalledWith({ kind: "media", id: "pdf-1" });
    expect(queryByRole("button", { name: "Search your notes" })).toBeNull();
    expect(queryByRole("button", { name: "See connections" })).toBeNull();
  });

  it("登録済みの PDF を入れ直しても「開く」と「ナレッジ化」が出る", () => {
    const { getByRole, onIngestAll } = renderDone(
      doneState({ materials: 1, materialsExisting: 1, mediaFileIds: ["pdf-1"] }),
    );
    expect(getByRole("button", { name: "Open" })).toBeTruthy();
    fireEvent.click(getByRole("button", { name: "Add to knowledge" }));
    expect(onIngestAll).toHaveBeenCalledWith([], ["pdf-1"]);
  });

  it("1 件でも AI 未設定なら、ナレッジ化は出さず「AI を設定する」に任せる", () => {
    const { getByRole, queryByRole } = renderDone(
      doneState({ materials: 1, mediaFileIds: ["pdf-1"], aiAvailable: false }),
    );
    expect(getByRole("button", { name: "Open" })).toBeTruthy();
    expect(queryByRole("button", { name: "Add to knowledge" })).toBeNull();
    expect(getByRole("button", { name: "Set up AI" })).toBeTruthy();
  });

  it("複数: 主ボタンは「まとめてナレッジ化」で先頭に来て、登録済みの素材も対象に含む", () => {
    const { getByRole, queryByRole, onIngestAll, container } = renderDone(
      doneState({
        notes: 2,
        materials: 3,
        materialsExisting: 1,
        createdNoteIds: ["n1", "n2"],
        mediaFileIds: ["f1", "f2", "f-existing"],
      }),
    );
    expect(queryByRole("button", { name: "Open" })).toBeNull();
    const labels = buttonLabels(container);
    expect(labels.indexOf("Add all to knowledge")).toBeLessThan(labels.indexOf("Search your notes"));
    fireEvent.click(getByRole("button", { name: "Add all to knowledge" }));
    expect(onIngestAll).toHaveBeenCalledWith(["n1", "n2"], ["f1", "f2", "f-existing"]);
  });
});

describe("完了画面の「探す」の文言", () => {
  const state = doneState({ materials: 2, mediaFileIds: ["f1", "f2"] });
  const labels = (searchEntry?: "notes" | "everything") => {
    const { container, unmount } = render(
      <LocaleProvider>
        <IntakeModal open onClose={() => {}} onFilesSelected={() => {}} state={state} searchEntry={searchEntry} />
      </LocaleProvider>,
    );
    const out = buttonLabels(container);
    unmount();
    return out;
  };

  it("既定は「ノートを検索する」のまま。案では文言だけが変わり、ボタンの並びは同じ", () => {
    const now = labels();
    expect(now).toContain("Search your notes");
    expect(labels("everything")).toEqual(
      now.map((l) => (l === "Search your notes" ? "Search notes and materials" : l)),
    );
  });
});

describe("完了画面の「AI に聞く」", () => {
  const state = doneState({ notes: 1, materials: 1, createdNoteIds: ["n1"], mediaFileIds: ["f1"] });

  it("押すと呼び出し側へ知らせる", () => {
    const { getByRole, onAskAi } = renderDone(state);
    fireEvent.click(getByRole("button", { name: "Ask AI" }));
    expect(onAskAi).toHaveBeenCalledTimes(1);
  });

  it("添えるものが無いとき（渡されないとき）は出さない。AI の設定への案内も出さない", () => {
    const { queryByRole } = render(
      <LocaleProvider>
        <IntakeModal open onClose={() => {}} onFilesSelected={() => {}} state={state} />
      </LocaleProvider>,
    );
    expect(queryByRole("button", { name: "Ask AI" })).toBeNull();
    expect(queryByRole("button", { name: "Set up AI" })).toBeNull();
  });
});

describe("IntakeModal の AI との会話の区画", () => {
  type Conv = NonNullable<React.ComponentProps<typeof IntakeModal>["conversation"]>;
  function conv(state: Conv["state"], section: Conv["section"] = "conversations"): Conv {
    return {
      state,
      section,
      onSectionChange: vi.fn(),
      onToggle: vi.fn(),
      onToggleAll: vi.fn(),
      onImport: vi.fn(),
      onRetry: vi.fn(),
      onViewMaterials: vi.fn(),
    };
  }
  function renderIdle(conversation?: Conv) {
    return render(
      <LocaleProvider>
        <IntakeModal open onClose={() => {}} onFilesSelected={() => {}} state={{ kind: "idle" }} conversation={conversation} />
      </LocaleProvider>,
    );
  }
  const ITEM = {
    workdir: "/Users/example/bakery-notes",
    sessions: 3,
    unattendedSessions: 0,
    candidateSessions: 1,
    ownTurns: 10,
    ownChars: 1200,
    startedAt: "2026-03-04T09:12:00",
    endedAt: "2026-03-05T09:12:00",
    sessionRefs: [{ dirName: "d", fileName: "a.jsonl" }],
  };

  it("conversation を渡さないとタブが出ない", () => {
    renderIdle();
    expect(document.querySelector("[role='tablist']")).toBeNull();
  });

  it("渡すとタブが出る", () => {
    renderIdle(conv({ kind: "idle" }, "files"));
    expect(document.querySelector("[role='tablist']")).not.toBeNull();
  });

  it("ready で何も選んでいないと「取り込む」が押せない", () => {
    renderIdle(conv({ kind: "ready", items: [ITEM], selected: new Set(), searchedPath: "~/x" }));
    const btn = Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Bring in");
    expect(btn).toBeDefined();
    expect((btn as HTMLButtonElement).disabled).toBe(true);
  });

  it("unavailable で 1 行が出る", () => {
    renderIdle(conv({ kind: "unavailable" }));
    expect(document.body.textContent).toContain("desktop app");
  });

  it("申し出: 候補があれば本数の 1 行とボタンが出て、押すまで呼ばれない", () => {
    const onIngest = vi.fn();
    renderIdle({ ...conv({ kind: "done", created: 3, updated: 0, unchanged: 0, failed: 0, importedIds: [], changedIds: [] }), offer: { total: 3, candidates: 2, onIngest } });
    expect(document.body.textContent).toContain("2");
    expect(onIngest).not.toHaveBeenCalled();
    const btn = Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Add all to knowledge");
    expect(btn).toBeDefined();
    fireEvent.click(btn as HTMLButtonElement);
    expect(onIngest).toHaveBeenCalledTimes(1);
  });

  it("申し出: 候補が 0 本ならボタンを出さない", () => {
    renderIdle({ ...conv({ kind: "done", created: 1, updated: 0, unchanged: 0, failed: 0, importedIds: [], changedIds: [] }), offer: { total: 1, candidates: 0, onIngest: vi.fn() } });
    const labels = Array.from(document.querySelectorAll("button")).map((b) => b.textContent?.trim());
    expect(labels).not.toContain("Add all to knowledge");
  });

  it("done で 4 行と「素材で見る」が出て、「まとめてナレッジ化」は出ない", () => {
    const c = conv({ kind: "done", created: 2, updated: 1, unchanged: 0, failed: 1, importedIds: [], changedIds: [] });
    renderIdle(c);
    expect(document.querySelectorAll("dl > div")).toHaveLength(4);
    const labels = Array.from(document.querySelectorAll("button")).map((b) => b.textContent?.trim());
    expect(labels).toContain("See them in Materials");
    expect(document.body.textContent).not.toContain("knowledge");
    expect(document.body.textContent).not.toContain("まとめてナレッジ化");
  });
});

describe("IntakeModal の確認の画面", () => {
  const files = (names: Array<[string, number]>) =>
    names.map(([name, size]) => ({
      path: name,
      name,
      type: "",
      size,
      getFile: async () => new File([], name),
    }));

  function renderConfirm(over: { freeBytes?: number | null; sizing?: boolean } = {}) {
    const onConfirm = vi.fn();
    const onCancelConfirm = vi.fn();
    const state: IntakeState = {
      kind: "confirm",
      summary: summarizeIntake(
        files([
          ["a.pdf", 600 * 1024 * 1024],
          ["b.png", 100 * 1024 * 1024],
          ["c.mp4", 2 * 1024 ** 3],
        ]),
      ),
      freeBytes: over.freeBytes === undefined ? 100 * 1024 ** 3 : over.freeBytes,
      sizing: over.sizing ?? false,
    };
    const utils = render(
      <LocaleProvider>
        <IntakeModal
          open
          onClose={() => {}}
          onFilesSelected={() => {}}
          state={state}
          onConfirm={onConfirm}
          onCancelConfirm={onCancelConfirm}
        />
      </LocaleProvider>,
    );
    return { ...utils, onConfirm, onCancelConfirm };
  }

  it("種類ごとの行が容量の大きい順に並び、全部選んだ件数のボタンが出る", () => {
    const { container, getByRole } = renderConfirm();
    const labels = Array.from(container.ownerDocument.querySelectorAll("li label")).map((l) => l.textContent ?? "");
    expect(labels[0]).toContain("Videos");
    expect(labels[1]).toContain("Documents");
    expect(labels[2]).toContain("Images");
    expect(getByRole("button", { name: "Bring in 3 files" })).toBeTruthy();
  });

  it("種類を外すと件数が減り、押すと選んだ種類が渡る", () => {
    const { getByRole, getByLabelText, onConfirm } = renderConfirm();
    fireEvent.click(getByLabelText(/Videos/));
    fireEvent.click(getByRole("button", { name: "Bring in 2 files" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(Array.from(onConfirm.mock.calls[0][0] as Set<string>).sort()).toEqual(["document", "image"]);
  });

  it("空きが足りないと警告になるが、始められる（登録済みのファイルはコピーしないので止めない）", () => {
    const { getByRole, getByText } = renderConfirm({ freeBytes: 1024 ** 3 });
    expect(getByText(/^There may not be enough free space \(.+ needed, .+ free\)/)).toBeTruthy();
    expect((getByRole("button", { name: "Bring in 3 files" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("「やめる」で取りやめが伝わる", () => {
    const { getByRole, onCancelConfirm } = renderConfirm();
    fireEvent.click(getByRole("button", { name: "Cancel" }));
    expect(onCancelConfirm).toHaveBeenCalled();
  });
});

describe("IntakeModal の実行中の残り時間", () => {
  const running = (remainingMs?: number | null): IntakeState => ({
    kind: "running",
    done: 5,
    total: 10,
    failed: [],
    remainingMs,
  });
  const show = (state: IntakeState) =>
    render(
      <LocaleProvider>
        <IntakeModal open onClose={() => {}} onFilesSelected={() => {}} state={state} />
      </LocaleProvider>,
    );

  it("見積もりがあれば「残り」を出し、null なら出さない", () => {
    const a = show(running(30 * 60_000));
    expect(a.getByText("About 30 min left")).toBeTruthy();
    cleanup();
    const b = show(running(null));
    expect(b.queryByText(/left$/)).toBeNull();
  });
});

describe("完了画面の一覧", () => {
  it("入ったものを先頭 8 件まで並べ、押すと開く。失敗が 0 なら失敗の行は出さない", () => {
    const onOpen = vi.fn();
    const ids = Array.from({ length: 10 }, (_, i) => `n${i}`);
    render(
      <LocaleProvider>
        <IntakeModal
          open
          onClose={() => {}}
          onFilesSelected={() => {}}
          state={doneState({ notes: 10, createdNoteIds: ids })}
          onOpen={onOpen}
          describeItem={({ id }) => ({ name: `ノート ${id}`, type: "note" })}
        />
      </LocaleProvider>,
    );
    const rows = Array.from(document.querySelectorAll("ul button"));
    expect(rows).toHaveLength(8);
    expect(document.body.textContent).toMatch(/2 more|ほか 2 件|외 2건/);
    expect(document.body.textContent).not.toMatch(/Failed|失敗|실패/);
    fireEvent.click(rows[0]);
    expect(onOpen).toHaveBeenCalledWith({ kind: "note", id: "n0" });
  });
});
