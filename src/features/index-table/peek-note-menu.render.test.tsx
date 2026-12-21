// @vitest-environment jsdom
// ピークの ⋯ メニュー: ナレッジに追加は渡したときだけ・リンクの項目は無い・区切り線は連続しない。

import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider, syncLocale, t } from "../../i18n";
import { PeekNoteMenu } from "./peek-note-menu";
import type { ReactElement } from "react";

// useT は LocaleProvider の中でだけ使える
const renderMenu = (ui: ReactElement) => render(<LocaleProvider>{ui}</LocaleProvider>);

afterEach(cleanup);
syncLocale("ja");

const openMenu = () => fireEvent.click(screen.getByRole("button", { name: t("common.menu") }));

describe("PeekNoteMenu", () => {
  it("ナレッジに追加は渡したときだけ出る", () => {
    const { unmount } = renderMenu(<PeekNoteMenu onExportMarkdown={vi.fn()} />);
    openMenu();
    expect(screen.queryByRole("button", { name: t("knowledge.addToKnowledge") })).toBeNull();
    unmount();
    renderMenu(<PeekNoteMenu onExportMarkdown={vi.fn()} onAddToKnowledge={vi.fn()} />);
    openMenu();
    expect(screen.getByRole("button", { name: t("knowledge.addToKnowledge") })).toBeTruthy();
  });

  it("ナレッジに追加を押すと呼ばれ、メニューは閉じる", () => {
    const onAdd = vi.fn();
    renderMenu(<PeekNoteMenu onAddToKnowledge={onAdd} />);
    openMenu();
    fireEvent.click(screen.getByRole("button", { name: t("knowledge.addToKnowledge") }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: t("knowledge.addToKnowledge") })).toBeNull();
  });

  it("リンクをコピーの項目は無い", () => {
    renderMenu(<PeekNoteMenu onExportMarkdown={vi.fn()} onExportDocx={vi.fn()} onAddToKnowledge={vi.fn()} onArchive={vi.fn()} onTrash={vi.fn()} />);
    openMenu();
    expect(screen.queryByRole("button", { name: t("share.copyLink") })).toBeNull();
  });

  it("何も渡さなければ ⋯ が出ない", () => {
    renderMenu(<PeekNoteMenu />);
    expect(screen.queryByRole("button", { name: t("common.menu") })).toBeNull();
  });

  it("区切り線は項目の区画のあいだにだけ引く（連続せず、端にも出ない）", () => {
    const { unmount } = renderMenu(
      <PeekNoteMenu onExportMarkdown={vi.fn()} onAddToKnowledge={vi.fn()} onArchive={vi.fn()} onTrash={vi.fn()} />,
    );
    openMenu();
    expect(screen.getAllByRole("separator")).toHaveLength(2);
    unmount();
    // 書き出しとナレッジに追加だけ → 区切りは 1 本（末尾に出さない）
    const r2 = renderMenu(<PeekNoteMenu onExportMarkdown={vi.fn()} onAddToKnowledge={vi.fn()} />);
    openMenu();
    expect(screen.getAllByRole("separator")).toHaveLength(1);
    r2.unmount();
    // ナレッジに追加だけ → 区切りなし
    renderMenu(<PeekNoteMenu onAddToKnowledge={vi.fn()} />);
    openMenu();
    expect(screen.queryAllByRole("separator")).toHaveLength(0);
  });
});
