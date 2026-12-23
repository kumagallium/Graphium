// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider, syncLocale, t } from "../../i18n";
import { FolderShareDialog, type FolderShareDialogProps } from "./FolderShareDialog";
import type { FolderShareItem } from "./folder-share-plan";

const ITEMS: FolderShareItem[] = [
  { noteId: "n1", title: "試作 4", status: "new" },
  { noteId: "n2", title: "相談メモ", status: "new" },
  { noteId: "n3", title: "試作 3", status: "changed", sharedId: "s3" },
  { noteId: "n4", title: "酵母", status: "current", sharedId: "s4" },
];

function open(props: Partial<FolderShareDialogProps> = {}) {
  syncLocale("ja");
  const onSubmit = vi.fn();
  render(
    <LocaleProvider>
      <FolderShareDialog
        name="食パン"
        folders={[{ root: "/a", name: "工房" }, { root: "/b", name: "店舗" }]}
        initialRoot="/a"
        linked={false}
        items={ITEMS}
        skipped={[]}
        hint=""
        onSubmit={onSubmit}
        onForget={() => {}}
        onClose={() => {}}
        {...props}
      />
    </LocaleProvider>,
  );
  return onSubmit;
}
const submit = (n: number) => screen.getByRole("button", { name: t("share.folderShare.submit", { count: String(n) }) });

afterEach(cleanup);

describe("FolderShareDialog", () => {
  it("未共有と変更ありだけを共有し、選んだ共有先を渡す", () => {
    const onSubmit = open();
    fireEvent.click(screen.getByLabelText("店舗"));
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.click(submit(3));
    expect(onSubmit).toHaveBeenCalledWith({ root: "/b", noteIds: ["n1", "n2", "n3"], off: [] });
  });

  it("外したノートは、未共有でも変更ありでも控えに渡す", () => {
    const onSubmit = open();
    fireEvent.click(screen.getByLabelText("相談メモ"));
    fireEvent.click(screen.getByLabelText("試作 3"));
    fireEvent.click(submit(1));
    expect(onSubmit).toHaveBeenCalledWith({ root: "/a", noteIds: ["n1"], off: ["n2", "n3"] });
  });

  it("前に外したノートは外したまま（変更ありも）", () => {
    const onSubmit = open({ skipped: ["n2", "n3", "gone"], linked: true });
    expect((screen.getByLabelText("相談メモ") as HTMLInputElement).checked).toBe(false);
    expect((screen.getByLabelText("試作 3") as HTMLInputElement).checked).toBe(false);
    fireEvent.click(submit(1));
    expect(onSubmit).toHaveBeenCalledWith({ root: "/a", noteIds: ["n1"], off: ["n2", "n3"] });
  });

  it("調べている間は押せない", () => {
    open({ items: null });
    expect((submit(0) as HTMLButtonElement).disabled).toBe(true);
  });

  it("全部外したら、共有せずに外したことだけを渡せる", () => {
    const onSubmit = open({ items: [ITEMS[0]] });
    fireEvent.click(screen.getByLabelText("試作 4"));
    fireEvent.click(screen.getByRole("button", { name: t("share.folderShare.closeWithoutSharing") }));
    expect(onSubmit).toHaveBeenCalledWith({ root: "/a", noteIds: [], off: ["n1"] });
  });

  it("写しが見つからないノートは一覧に出さず、件数だけ出す", () => {
    const onSubmit = open({ items: [ITEMS[0], { noteId: "m", title: "やめた共有", status: "missing", sharedId: "x" }] });
    expect(screen.queryByText("やめた共有")).toBeNull();
    expect(screen.getByText(t("share.folderShare.missing", { count: "1" }))).toBeTruthy();
    fireEvent.click(submit(1));
    expect(onSubmit).toHaveBeenCalledWith({ root: "/a", noteIds: ["n1"], off: [] });
  });

  it("共有するものが無ければ、閉じるだけを出す", () => {
    open({ items: [ITEMS[3]] });
    expect(screen.getByText(t("share.folderShare.nothing"))).toBeTruthy();
    expect(screen.queryByRole("button", { name: t("common.cancel") })).toBeNull();
  });
});
