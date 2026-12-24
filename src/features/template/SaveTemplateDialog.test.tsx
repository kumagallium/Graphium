// @vitest-environment jsdom
// 「テンプレートとして保存」の窓は Esc で閉じる（変換中と保存中は閉じない）
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider, syncLocale } from "../../i18n";
import { SaveTemplateDialog } from "./SaveTemplateDialog";

afterEach(cleanup);

function setup(resolveSource: () => Promise<null> = async () => null) {
  syncLocale("en");
  const onClose = vi.fn();
  render(
    <LocaleProvider>
      <SaveTemplateDialog open defaultTitle="Recipe" resolveSource={resolveSource} onClose={onClose} />
    </LocaleProvider>,
  );
  return onClose;
}

describe("SaveTemplateDialog の Esc", () => {
  it("Esc で閉じる", () => {
    const onClose = setup();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("日本語変換中の Esc では閉じない", () => {
    const onClose = setup();
    fireEvent.keyDown(window, { key: "Escape", isComposing: true });
    fireEvent.keyDown(window, { key: "Escape", keyCode: 229 });
    fireEvent.compositionStart(screen.getByDisplayValue("Recipe"));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("保存中は閉じない", async () => {
    const onClose = setup(() => new Promise<null>(() => {}));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /save/i }));
    });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });
});
