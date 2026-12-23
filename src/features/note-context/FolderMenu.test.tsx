// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FolderMenu } from "./FolderMenu";
import { LocaleProvider, t } from "../../i18n";

afterEach(cleanup);

const open = (deleteBlockedReason?: string) => {
  const onDelete = vi.fn();
  render(
    <LocaleProvider><FolderMenu path="A" name="A" noteCount={1} position={{ top: 0, left: 0 }} onClose={() => {}} onDelete={onDelete} deleteBlockedReason={deleteBlockedReason} /></LocaleProvider>,
  );
  fireEvent.click(screen.getByText(t("nav.deleteFolder")));
  return onDelete;
};

describe("FolderMenu の削除", () => {
  it("消せない理由があれば、確認を出さずに理由を出す", () => {
    const onDelete = open("先に印を外す");
    expect(screen.getByText("先に印を外す")).toBeTruthy();
    expect(screen.queryByText(t("nav.deleteFolder"))).toBeNull();
    expect(onDelete).not.toHaveBeenCalled();
  });
  it("理由が無ければ、確認してから消す", () => {
    const onDelete = open();
    fireEvent.click(screen.getByText(t("nav.deleteFolder")));
    expect(onDelete).toHaveBeenCalledWith("A");
  });
});
