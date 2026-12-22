// @vitest-environment jsdom
// 右上のリンクのアイコン: 押すと onCopy が呼ばれ、1 秒ほどチェックの印になって戻る。

import { describe, it, expect, afterEach, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { syncLocale, t } from "../../i18n";
import { CopyLinkButton } from "./CopyLinkButton";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
syncLocale("ja");

describe("CopyLinkButton", () => {
  it("押すと onCopy が呼ばれ、印が変わって 1 秒後に戻る", () => {
    vi.useFakeTimers();
    const onCopy = vi.fn();
    render(<CopyLinkButton onCopy={onCopy} t={t} />);
    const btn = screen.getByRole("button", { name: t("share.copyLink") });
    expect(btn.getAttribute("data-tooltip")).toBe(t("share.copyLink"));
    fireEvent.click(btn);
    expect(onCopy).toHaveBeenCalledTimes(1);
    expect(btn.getAttribute("data-tooltip")).toBe(t("share.linkCopied"));
    act(() => { vi.advanceTimersByTime(1100); });
    expect(btn.getAttribute("data-tooltip")).toBe(t("share.copyLink"));
  });
});
