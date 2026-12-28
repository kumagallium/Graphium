// @vitest-environment jsdom
// 小窓の「この語には印を付けない」
import type { ReactElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "../../i18n";
import { TermPopover } from "./term-mention-text";

const term = { id: "sour", title: "サワー種" };
const renderPopover = (ui: ReactElement) => render(<LocaleProvider>{ui}</LocaleProvider>);
const anchor = () => document.body.appendChild(document.createElement("span"));

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("TermPopover", () => {
  it("onMuteTerm を渡さなければボタンを出さない", () => {
    renderPopover(<TermPopover term={term} anchor={anchor()} onOpenTerm={() => {}} onClose={() => {}} />);
    expect(screen.queryByText(/印を付けない|mark this term/)).toBeNull();
  });

  it("押すと語の id を伝えて閉じる（「開く」が無くても出る）", () => {
    const onMuteTerm = vi.fn();
    const onClose = vi.fn();
    renderPopover(<TermPopover term={term} anchor={anchor()} onMuteTerm={onMuteTerm} onClose={onClose} />);
    fireEvent.click(screen.getByText(/印を付けない|mark this term/));
    expect(onMuteTerm).toHaveBeenCalledWith("sour");
    expect(onClose).toHaveBeenCalled();
  });
});
