// @vitest-environment jsdom
// 入力欄の口（画像の添付・参照する範囲）は、使わない画面では出さない。

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { LocaleProvider, syncLocale, t } from "../../i18n";
import { AiAssistantProvider } from "./store";
import { AiAssistantPanel, type AiAssistantPanelProps } from "./panel";

afterEach(cleanup);
Element.prototype.scrollIntoView = () => {};

const open = (props: Partial<AiAssistantPanelProps> = {}) => {
  syncLocale("en");
  render(
    <LocaleProvider>
      <AiAssistantProvider>
        <AiAssistantPanel onSubmit={() => {}} {...props} />
      </AiAssistantProvider>
    </LocaleProvider>,
  );
};

describe("チャットの入力欄の口", () => {
  it("ふつうは画像の添付と範囲の切り替えを出す", () => {
    open();
    expect(screen.getByRole("button", { name: t("chatImages.attach") })).toBeTruthy();
    expect(screen.getByLabelText(t("composer.scope.label"))).toBeTruthy();
  });

  it("使わない画面では、どちらも出さない", () => {
    open({ acceptsImages: false, showScope: false });
    expect(screen.queryByRole("button", { name: t("chatImages.attach") })).toBeNull();
    expect(screen.queryByLabelText(t("composer.scope.label"))).toBeNull();
  });
});
