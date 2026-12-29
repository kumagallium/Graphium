// @vitest-environment jsdom
// 欄で選んだ共有先は、閉じるまで外の状態で上書きしない。選んでいなければ押せない
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ShareButton } from "./ShareButton";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);

const onShare = vi.fn();
const base = {
  folders: [{ root: "/A", name: "org" }, { root: "/B", name: "team" }],
  onShare,
  onUpdate() {},
  onCopyCitation() {},
  onOpenShared() {},
  t: (k: string) => k,
};
const open = () => fireEvent.click(screen.getByRole("button", { name: "share.shareToTeam" }));
const confirm = () => screen.getByRole("button", { name: "share.folder.confirm" }) as HTMLButtonElement;

describe("ShareButton の共有先", () => {
  it("状態が往復しても、選んだ共有先へ出す", () => {
    const view = render(<ShareButton {...base} state="private" folderRoot="/A" />);
    open();
    fireEvent.click(screen.getByRole("radio", { name: "team" }));
    view.rerender(<ShareButton {...base} state="shared" folderRoot={null} />);
    view.rerender(<ShareButton {...base} state="private" folderRoot="/A" />);
    fireEvent.click(confirm());
    expect(onShare).toHaveBeenLastCalledWith("/B");
  });

  it("前の出し先が分からなければ、選ぶまで押せない", () => {
    render(<ShareButton {...base} state="private" folderRoot={null} />);
    open();
    expect(confirm().disabled).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "org" }));
    expect(confirm().disabled).toBe(false);
  });
});
