// @vitest-environment jsdom
// ⌘K の「AI に聞く」の渡す範囲: ノートを開いていないときは「このノート」を出さない

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { LocaleProvider, t } from "@/i18n";
import { Composer } from "./Composer";
import type { GraphiumIndex } from "../navigation/index-file";

afterEach(cleanup);

const index: GraphiumIndex = { version: 6, updatedAt: "2026-12-18T10:00:00.000Z", notes: [] };

const box = (hasOpenNote: boolean, onSubmit = vi.fn(), open = true) => (
  <LocaleProvider>
    <Composer
      open={open}
      mode="ask"
      prompt="吸水率は？"
      onPromptChange={() => {}}
      onSubmit={onSubmit}
      onClose={() => {}}
      noteIndex={index}
      onNoteSelect={() => {}}
      hasOpenNote={hasOpenNote}
    />
  </LocaleProvider>
);

const chip = (key: string) =>
  [...document.body.querySelectorAll<HTMLButtonElement>('[data-testid="composer-ask-ai-scope"] button')].find(
    (b) => b.textContent === t(key),
  );
const submit = () => fireEvent.keyDown(document.body.querySelector("input")!, { key: "Enter", metaKey: true });

describe("⌘K の渡す範囲", () => {
  it("ノートを開いていないときは「このノート」が無く、内部参照で送る", () => {
    const onSubmit = vi.fn();
    render(box(false, onSubmit));
    expect(chip("composer.scope.notes")).toBeUndefined();
    expect(chip("composer.scope.internal")?.getAttribute("aria-pressed")).toBe("true");
    submit();
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ scope: "internal" }));
  });

  it("ノートを開いているときの既定は「このノート」", () => {
    const onSubmit = vi.fn();
    render(box(true, onSubmit));
    expect(chip("composer.scope.notes")?.getAttribute("aria-pressed")).toBe("true");
    submit();
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ scope: "notes" }));
  });

  it("「このノート」の説明は、添えたものだけを見ることを言う", () => {
    render(box(true));
    expect(chip("composer.scope.notes")?.getAttribute("data-tooltip")).toBe(t("composer.scope.attachedHint"));
  });

  it("開き直すたびに、ノートの有無に合わせる", () => {
    const { rerender } = render(box(false));
    rerender(box(false, vi.fn(), false));
    rerender(box(true));
    expect(chip("composer.scope.notes")?.getAttribute("aria-pressed")).toBe("true");
    rerender(box(true, vi.fn(), false));
    rerender(box(false));
    expect(chip("composer.scope.internal")?.getAttribute("aria-pressed")).toBe("true");
  });
});
