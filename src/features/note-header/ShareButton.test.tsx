// @vitest-environment jsdom
// 右上の共有ボタン。状態ごとに、押したときに起きること。
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ShareButton, type ShareButtonProps } from "./ShareButton";

afterEach(cleanup);

const A = { root: "/nas/a", name: "チーム A" };
const B = { root: "/nas/b", name: "全体" };

function setup(props: Partial<ShareButtonProps>) {
  const handlers = { onShare: vi.fn(), onUpdate: vi.fn(), onCopyCitation: vi.fn(), onOpenShared: vi.fn() };
  render(<ShareButton state="private" folders={[A]} folderRoot={A.root} {...handlers} {...props} t={(k) => k} />);
  return handlers;
}

it("未共有は、押しただけでは共有せず、共有先を見せてから共有する", () => {
  const h = setup({});
  fireEvent.click(screen.getByRole("button", { name: "share.shareToTeam" }));
  expect(h.onShare).not.toHaveBeenCalled();
  expect(screen.getByText("チーム A")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "share.folder.confirm" }));
  expect(h.onShare).toHaveBeenCalledWith(A.root);
});

it("共有フォルダが 2 つあれば、選んだ方へ共有する", () => {
  const h = setup({ folders: [A, B] });
  fireEvent.click(screen.getByRole("button", { name: "share.shareToTeam" }));
  fireEvent.click(screen.getByLabelText("全体"));
  fireEvent.click(screen.getByRole("button", { name: "share.folder.confirm" }));
  expect(h.onShare).toHaveBeenCalledWith(B.root);
});

it("共有後に変更があれば、1 回押すだけで更新する", () => {
  const h = setup({ state: "changed" });
  fireEvent.click(screen.getByRole("button", { name: "share.reshareToTeam" }));
  expect(h.onUpdate).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("共有済みは、引用リンクと更新を出す。置き場がまだ分からなくても開ける", () => {
  const h = setup({ state: "shared", folderRoot: null });
  fireEvent.click(screen.getByRole("button", { name: "share.badge" }));
  fireEvent.click(screen.getByRole("button", { name: "share.copyCitation" }));
  expect(h.onCopyCitation).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "share.reshareToTeam" }));
  expect(h.onUpdate).toHaveBeenCalledTimes(1);
});

it("共有できない理由があるとき・処理中は押せない", () => {
  setup({ disabledReason: "理由" });
  expect((screen.getByRole("button") as HTMLButtonElement).disabled).toBe(true);
  cleanup();
  setup({ busy: true });
  expect((screen.getByRole("button") as HTMLButtonElement).disabled).toBe(true);
});
