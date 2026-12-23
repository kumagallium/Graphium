// @vitest-environment jsdom
// 来歴ラベルをオフにしている画面では欄を出さず、表を隠さない

import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { LabelStoreProvider, ProvLabelsEnabledProvider } from "../../features/context-label/store";
import { StepFieldsView } from "./step-fields-view";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);

const editor = { isEditable: true, document: [{ id: "s", type: "step", content: [], children: [] }], onChange: () => () => {} };

const view = (enabled: boolean) =>
  render(
    <ProvLabelsEnabledProvider enabled={enabled}>
      <LabelStoreProvider>
        <StepFieldsView editor={editor} stepId="s" />
      </LabelStoreProvider>
    </ProvLabelsEnabledProvider>,
  );

describe("StepFieldsView と来歴ラベルのオン・オフ", () => {
  it("オンなら欄を出し、オフなら何も出さない", () => {
    const on = view(true).container;
    expect(on.querySelector("[data-test=step-fields]")).not.toBeNull();
    cleanup();
    expect(view(false).container.innerHTML).toBe("");
  });
});
