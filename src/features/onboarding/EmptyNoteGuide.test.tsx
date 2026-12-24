// @vitest-environment jsdom
// 空ノートの案内は、押すと何かが起きるチップだけを出す。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider, syncLocale } from "@/i18n";
import { EmptyNoteGuide } from "./EmptyNoteGuide";

beforeEach(() => syncLocale("ja"));
afterEach(cleanup);

function setup(props: Partial<Parameters<typeof EmptyNoteGuide>[0]> = {}) {
  const handlers = { onAskAi: vi.fn(), onOpenSearch: vi.fn(), onOpenIntake: vi.fn() };
  render(
    <LocaleProvider>
      <EmptyNoteGuide visible {...handlers} {...props} />
    </LocaleProvider>,
  );
  return handlers;
}

const chip = (name: RegExp) => screen.queryByRole("button", { name });

describe("空ノートの案内", () => {
  it("ステップを書くは、口を渡したときだけ出る", () => {
    const onRecordStep = vi.fn();
    setup({ onRecordStep });
    fireEvent.click(chip(/ステップを書く/)!);
    expect(onRecordStep).toHaveBeenCalledTimes(1);
  });

  it("取り込み・AI に頼む・検索を出し、押せないチップは出さない", () => {
    setup();
    expect(screen.getAllByRole("button")).toHaveLength(3);
    for (const button of screen.getAllByRole("button")) {
      expect((button as HTMLButtonElement).disabled).toBe(false);
    }
    expect(chip(/ノートを繋ぐ/)).toBeNull();
    expect(chip(/スラッシュメニュー/)).toBeNull();
  });

  it("AI に頼むはチャット、検索は検索の箱を開く。⌘K の表示は検索の側に付く", () => {
    const handlers = setup();
    expect(chip(/AI に頼む/)?.textContent).not.toMatch(/K/);
    fireEvent.click(chip(/AI に頼む/)!);
    expect(handlers.onAskAi).toHaveBeenCalledTimes(1);
    expect(handlers.onOpenSearch).not.toHaveBeenCalled();
    expect(chip(/検索/)?.textContent).toMatch(/K/);
    fireEvent.click(chip(/検索/)!);
    expect(handlers.onOpenSearch).toHaveBeenCalledTimes(1);
  });

  it("AI が使えないときは AI に頼むを出さず、検索は残る", () => {
    setup({ aiEnabled: false });
    expect(chip(/AI に頼む/)).toBeNull();
    expect(chip(/検索/)).not.toBeNull();
  });
});
