// @vitest-environment jsdom
// 「…」メニュー: 書き出す・共有は押すと開く行。チップがあるときナレッジの項目は出さない。

import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { syncLocale, t } from "../../i18n";
import { NoteHeaderMenu, type NoteHeaderMenuProps } from "./NoteHeaderMenu";

afterEach(() => cleanup());
syncLocale("ja");

const base = (over: Partial<NoteHeaderMenuProps> = {}): NoteHeaderMenuProps => ({
  onSave: vi.fn(),
  saveDisabled: false,
  onExportPdf: vi.fn(),
  pdfExporting: false,
  onExportMarkdown: vi.fn(),
  onExportDocx: vi.fn(),
  onExportProvJsonLd: vi.fn(),
  provExportDisabled: false,
  t,
  ...over,
});

const openMenu = (props: NoteHeaderMenuProps) => {
  render(<NoteHeaderMenu {...props} />);
  fireEvent.click(screen.getByRole("button", { name: t("common.menu") }));
};

describe("NoteHeaderMenu", () => {
  it("書き出すは最初は閉じていて、行を押すと中の項目が出る", () => {
    openMenu(base());
    const row = screen.getByRole("button", { name: t("menu.exportHeading") });
    expect(row.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText(t("markdown.export"))).toBeNull();
    fireEvent.click(row);
    expect(row.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(t("markdown.export"))).toBeTruthy();
    fireEvent.click(row);
    expect(screen.queryByText(t("markdown.export"))).toBeNull();
  });

  it("中の項目を押すとハンドラが呼ばれ、メニューが閉じる", () => {
    const onExportMarkdown = vi.fn();
    openMenu(base({ onExportMarkdown }));
    fireEvent.click(screen.getByRole("button", { name: t("menu.exportHeading") }));
    fireEvent.click(screen.getByText(t("markdown.export")));
    expect(onExportMarkdown).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(t("common.save"))).toBeNull();
  });

  it("開き直すと書き出すは閉じた状態に戻る", () => {
    openMenu(base());
    fireEvent.click(screen.getByRole("button", { name: t("menu.exportHeading") }));
    fireEvent.click(screen.getByRole("button", { name: t("common.menu") }));
    fireEvent.click(screen.getByRole("button", { name: t("common.menu") }));
    expect(screen.getByRole("button", { name: t("menu.exportHeading") }).getAttribute("aria-expanded")).toBe("false");
  });

  it("共有が 2 つ以上なら 1 行にまとめ、押すと開く", () => {
    const onShare = vi.fn();
    openMenu(base({ onShare, onShareTemplate: vi.fn() }));
    expect(screen.queryByText(t("share.shareToTeam"))).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: t("menu.shareHeading") }));
    fireEvent.click(screen.getByText(t("share.shareToTeam")));
    expect(onShare).toHaveBeenCalledTimes(1);
  });

  it("共有が 1 つだけなら束ねず直接出す", () => {
    openMenu(base({ onShare: vi.fn() }));
    expect(screen.queryByRole("button", { name: t("menu.shareHeading") })).toBeNull();
    expect(screen.getByText(t("share.shareToTeam"))).toBeTruthy();
  });

  it("共有が 0 なら行ごと出さない", () => {
    openMenu(base());
    expect(screen.queryByRole("button", { name: t("menu.shareHeading") })).toBeNull();
  });

  it("メニューに「リンクをコピー」は無い（ヘッダーのアイコンにある）", () => {
    openMenu(base({ onShare: vi.fn(), onShareTemplate: vi.fn() }));
    fireEvent.click(screen.getByRole("button", { name: t("menu.shareHeading") }));
    expect(screen.queryByText(t("share.copyLink"))).toBeNull();
  });

  it("追加前は、チップの条件でもメニューに「ナレッジに追加」が出る", () => {
    openMenu(base({ onIngestToWiki: vi.fn(), knowledgeChipShown: true, inKnowledge: false }));
    expect(screen.getByText(t("knowledge.addToKnowledge"))).toBeTruthy();
  });

  it("追加済みでチップが出るときはメニューに出さず、チップが出ない条件では残す", () => {
    openMenu(base({ onIngestToWiki: vi.fn(), knowledgeChipShown: true, inKnowledge: true }));
    expect(screen.queryByText(t("knowledge.alreadyInKnowledge"))).toBeNull();
    cleanup();
    openMenu(base({ onIngestToWiki: vi.fn(), knowledgeChipShown: false, inKnowledge: true }));
    expect(screen.getByText(t("knowledge.alreadyInKnowledge"))).toBeTruthy();
  });

  it("区切り線が続いたり、先頭・末尾に来たりしない", () => {
    openMenu(base({ onDeriveWholeNote: vi.fn(), onArchive: vi.fn(), onDelete: vi.fn(), onShare: vi.fn(), onShareTemplate: vi.fn(), onIngestToWiki: vi.fn() }));
    const panel = screen.getByText(t("common.save")).closest("div[class*=fixed]")!;
    // 区画は <div> で包まれ、区切り線はその先頭にだけ入る。先頭の区画に線は無く、区画は空にならない
    const sections = Array.from(panel.children) as HTMLElement[];
    expect(sections[0].querySelector('[role="separator"]')).toBeNull();
    for (const s of sections) {
      const kids = Array.from(s.children).filter((c) => c.getAttribute("role") !== "separator");
      expect(kids.length).toBeGreaterThan(0);
      expect(s.querySelectorAll('[role="separator"]').length).toBeLessThanOrEqual(1);
    }
  });

  it("共有の行も、開き直すと閉じた状態に戻る", () => {
    openMenu(base({ onShare: vi.fn(), onShareTemplate: vi.fn() }));
    const row = () => screen.getByRole("button", { name: t("menu.shareHeading") });
    fireEvent.click(row());
    expect(row().getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: t("common.menu") }));
    fireEvent.click(screen.getByRole("button", { name: t("common.menu") }));
    expect(row().getAttribute("aria-expanded")).toBe("false");
    expect(row().getAttribute("aria-controls")).toBeNull();
  });

  it("ナレッジ化済みの表示。onOpenKnowledge が無ければ無効、あれば押せる", () => {
    openMenu(base({ onIngestToWiki: vi.fn(), inKnowledge: true }));
    const item = () => screen.getByText(t("knowledge.alreadyInKnowledge")).closest("button")!;
    expect(item().disabled).toBe(true);
    cleanup();
    const onOpenKnowledge = vi.fn();
    openMenu(base({ onIngestToWiki: vi.fn(), inKnowledge: true, onOpenKnowledge }));
    fireEvent.click(item());
    expect(onOpenKnowledge).toHaveBeenCalledTimes(1);
  });

  it("アーカイブ済みは復元と削除、ゴミ箱の中は復元だけ", () => {
    openMenu(base({ archived: true, onArchive: vi.fn(), onRestore: vi.fn(), onDelete: vi.fn() }));
    expect(screen.getByText(t("archive.restore"))).toBeTruthy();
    expect(screen.queryByText(t("editor.archiveNote"))).toBeNull();
    expect(screen.getByText(t("editor.deleteNote"))).toBeTruthy();
    cleanup();
    openMenu(base({ trashed: true, onRestoreFromTrash: vi.fn(), onRestore: vi.fn(), onArchive: vi.fn(), onDelete: vi.fn() }));
    expect(screen.getByText(t("trash.restoreFromTrash"))).toBeTruthy();
    expect(screen.queryByText(t("archive.restore"))).toBeNull();
    expect(screen.queryByText(t("editor.archiveNote"))).toBeNull();
    expect(screen.queryByText(t("editor.deleteNote"))).toBeNull();
  });

  it("ナレッジの項目が消えて区画が空になっても、区切り線は続かず末尾に出ない", () => {
    openMenu(base({ onIngestToWiki: vi.fn(), knowledgeChipShown: true, inKnowledge: true }));
    const panel = screen.getByText(t("common.save")).closest("div[class*=fixed]")!;
    const sections = Array.from(panel.children);
    // 区画は「保存」と「書き出す」の 2 つ。線は 2 区画のあいだの 1 本だけ
    expect(sections.length).toBe(2);
    expect(panel.querySelectorAll('[role="separator"]').length).toBe(sections.length - 1);
    // 最後の区画には、線のほかに項目がある（線で終わらない）
    expect(Array.from(panel.lastElementChild!.children).some((c) => c.getAttribute("role") !== "separator")).toBe(true);
  });
});
