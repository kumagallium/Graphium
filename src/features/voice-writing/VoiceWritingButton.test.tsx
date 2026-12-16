// @vitest-environment jsdom
// 声で書くの入口: 表示条件・ショートカットの判定・▾ の有無
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider, syncLocale } from "../../i18n";
import { VoiceWritingButton, VoiceWritingButtonView, canUseVoiceWriting, isMeetingBusy, isVoiceWritingShortcut } from "./VoiceWritingButton";

vi.mock("./controller", () => ({ startVoiceWriting: vi.fn(), stopVoiceWriting: vi.fn() }));
vi.mock("../meeting-recorder/use-meeting-recorder", () => ({ useMeetingRecorder: () => ({ phase: "idle" }) }));

afterEach(cleanup);
syncLocale("ja");
const show = (ui: React.ReactElement) => render(<LocaleProvider>{ui}</LocaleProvider>);

describe("canUseVoiceWriting", () => {
  const ok = { tauri: true, isWikiDoc: false, isSkillDoc: false, archived: false, trashed: false };
  it("デスクトップ版の普通のノートでは出す", () => {
    expect(canUseVoiceWriting(ok)).toBe(true);
  });
  it.each([
    { tauri: false }, { isWikiDoc: true }, { isSkillDoc: true }, { archived: true }, { trashed: true },
  ])("%o のときは出さない", (over) => {
    expect(canUseVoiceWriting({ ...ok, ...over })).toBe(false);
  });
});

describe("isVoiceWritingShortcut", () => {
  const base = { metaKey: true, ctrlKey: false, shiftKey: true, altKey: false, key: "d", code: "KeyD" };
  it("⌘⇧D と Ctrl+Shift+D を受ける", () => {
    expect(isVoiceWritingShortcut(base)).toBe(true);
    expect(isVoiceWritingShortcut({ ...base, metaKey: false, ctrlKey: true, key: "D" })).toBe(true);
  });
  it("code だけでも受ける", () => {
    expect(isVoiceWritingShortcut({ ...base, key: "∂" })).toBe(true);
  });
  it("Shift が無い・Alt が付く・別のキーは受けない", () => {
    expect(isVoiceWritingShortcut({ ...base, shiftKey: false })).toBe(false);
    expect(isVoiceWritingShortcut({ ...base, altKey: true })).toBe(false);
    expect(isVoiceWritingShortcut({ ...base, key: "m", code: "KeyM" })).toBe(false);
    expect(isVoiceWritingShortcut({ ...base, metaKey: false })).toBe(false);
  });
});

describe("isMeetingBusy", () => {
  it("録音中と止めている最中だけ true", () => {
    expect(isMeetingBusy("recording")).toBe(true);
    expect(isMeetingBusy("stopping")).toBe(true);
    expect(isMeetingBusy("idle")).toBe(false);
  });
});

describe("VoiceWritingButtonView", () => {
  const props = { active: false, error: null, showMenuButton: false, onToggle: vi.fn() };

  it("▾ は showMenuButton のときだけ出る", () => {
    const { rerender } = show(<VoiceWritingButtonView {...props} />);
    expect(screen.queryByLabelText("声で書くのメニュー")).toBeNull();
    rerender(<LocaleProvider><VoiceWritingButtonView {...props} showMenuButton onImport={() => {}} /></LocaleProvider>);
    expect(screen.getByLabelText("声で書くのメニュー")).toBeTruthy();
  });

  it("マイクで切り替わり、使用中は終えるの名前になる", () => {
    const onToggle = vi.fn();
    show(<VoiceWritingButtonView {...props} active onToggle={onToggle} />);
    fireEvent.click(screen.getByLabelText("声で書くのを終える"));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("押せないときは切り替えず、理由を tooltip に出す", () => {
    const onToggle = vi.fn();
    show(<VoiceWritingButtonView {...props} disabledReason="録音中は使えません" onToggle={onToggle} />);
    const btn = screen.getByLabelText("声で書く");
    fireEvent.click(btn);
    expect(onToggle).not.toHaveBeenCalled();
    expect(btn.getAttribute("data-tooltip")).toBe("録音中は使えません");
  });

  it("▾ のメニューに「録音から入れる…」が出て、押すと開く。出せないときは出ない", () => {
    const onImport = vi.fn();
    const { unmount } = show(<VoiceWritingButtonView {...props} showMenuButton onImport={onImport} canImport={() => true} />);
    fireEvent.click(screen.getByLabelText("声で書くのメニュー"));
    fireEvent.click(screen.getByText("録音から入れる…"));
    expect(onImport).toHaveBeenCalledTimes(1);
    unmount();
    show(<VoiceWritingButtonView {...props} showMenuButton onImport={onImport} canImport={() => false} />);
    fireEvent.click(screen.getByLabelText("声で書くのメニュー"));
    expect(screen.queryByText("録音から入れる…")).toBeNull();
    expect(screen.getAllByRole("menuitem")).toHaveLength(1);
  });

  it("終わった理由を 1 行で出す", () => {
    show(<VoiceWritingButtonView {...props} error="busy" />);
    expect(screen.getByRole("status").textContent).toBe("ほかの場所で声の入力を使っています");
  });
});

describe("VoiceWritingButton（保存前の新しいノート）", () => {
  it("id が無いときは先に保存を頼み、id が付いてからそのノートで始める。待つあいだに押し直しても 1 回だけ", async () => {
    const { startVoiceWriting } = await import("./controller");
    const start = vi.mocked(startVoiceWriting);
    start.mockClear();
    let resolveId: (id: string | null) => void = () => {};
    const ensureNoteId = vi.fn(() => new Promise<string | null>((r) => (resolveId = r)));
    show(<VoiceWritingButton noteId={null} getEditor={() => null} ensureNoteId={ensureNoteId} />);
    fireEvent.click(screen.getByLabelText("声で書く"));
    fireEvent.click(screen.getByLabelText("声で書く"));
    expect(ensureNoteId).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
    await act(async () => resolveId("n1"));
    expect(start).toHaveBeenCalledTimes(1);
    expect(start.mock.calls[0][0]).toMatchObject({ noteId: "n1" });
  });

  it("保存できなかった（null）ときは始めない", async () => {
    const { startVoiceWriting } = await import("./controller");
    const start = vi.mocked(startVoiceWriting);
    start.mockClear();
    show(<VoiceWritingButton noteId={null} getEditor={() => null} ensureNoteId={async () => null} />);
    await act(async () => {
      fireEvent.click(screen.getByLabelText("声で書く"));
    });
    expect(start).not.toHaveBeenCalled();
  });

  it("id があるときは保存を待たずにすぐ始める", async () => {
    const { startVoiceWriting } = await import("./controller");
    const start = vi.mocked(startVoiceWriting);
    start.mockClear();
    const ensureNoteId = vi.fn(async () => "x");
    show(<VoiceWritingButton noteId="n2" getEditor={() => null} ensureNoteId={ensureNoteId} />);
    fireEvent.click(screen.getByLabelText("声で書く"));
    expect(ensureNoteId).not.toHaveBeenCalled();
    expect(start.mock.calls[0][0]).toMatchObject({ noteId: "n2" });
  });
});
