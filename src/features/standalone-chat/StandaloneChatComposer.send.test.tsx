// @vitest-environment jsdom
// 送ったら入力欄が空になることのテスト。AI が未設定でも質問は会話に残るので、入力欄には残さない。

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { StandaloneChatComposer } from "./StandaloneChatComposer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);

describe("StandaloneChatComposer の送信", () => {
  it("送ると本文を渡して入力欄を空にする", async () => {
    const onSend = vi.fn();
    const { container } = render(
      <LocaleProvider>
        <StandaloneChatComposer onSend={onSend} />
      </LocaleProvider>,
    );
    const textarea = container.querySelector("textarea")!;
    fireEvent.change(textarea, { target: { value: "玉ねぎの炒め時間は？" } });
    await act(async () => {
      fireEvent.keyDown(textarea, { key: "Enter", metaKey: true });
    });
    expect(onSend).toHaveBeenCalledWith("玉ねぎの炒め時間は？", undefined);
    expect(textarea.value).toBe("");
  });
});
