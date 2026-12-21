// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider, syncLocale } from "../../i18n";
import { SkillDialog } from "./SkillDialog";

describe("SkillDialog", () => {
  afterEach(cleanup);
  beforeEach(() => {
    syncLocale("ja");
  });

  it("Knowledge Schemaでは言語選択を表示せず保存言語を維持する", () => {
    const onSubmit = vi.fn();
    render(
      <LocaleProvider>
        <SkillDialog
          mode="edit"
          systemSkillId="knowledge-schema"
          initial={{
            title: "ナレッジスキーマ",
            description: "規約",
            availableForIngest: false,
            language: "ja",
          }}
          onClose={vi.fn()}
          onSubmit={onSubmit}
        />
      </LocaleProvider>,
    );

    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ language: "ja" }));
  });

  it("通常Skillでは言語選択を編集できる", () => {
    render(
      <LocaleProvider>
        <SkillDialog
          mode="edit"
          initial={{
            title: "Skill",
            description: "",
            availableForIngest: true,
            language: "en",
          }}
          onClose={vi.fn()}
          onSubmit={vi.fn()}
        />
      </LocaleProvider>,
    );

    expect(screen.getByRole("combobox")).toBeTruthy();
  });

  it("使う場面: 昔のスキルは触らずに保存しても purposes を返さない", () => {
    const onSubmit = vi.fn();
    render(
      <LocaleProvider>
        <SkillDialog mode="edit" initial={{ title: "Skill", description: "", availableForIngest: true }} onClose={vi.fn()} onSubmit={onSubmit} />
      </LocaleProvider>,
    );
    expect((screen.getByLabelText("チャット") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText("手順の抽出") as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    const values = onSubmit.mock.calls[0][0];
    expect(values.availableForIngest).toBe(true);
    expect("purposes" in values).toBe(false);
  });

  it("使う場面: チェックを変えると purposes を返し、availableForIngest も合わせる", () => {
    const onSubmit = vi.fn();
    render(
      <LocaleProvider>
        <SkillDialog mode="edit" initial={{ title: "Skill", description: "", availableForIngest: true }} onClose={vi.fn()} onSubmit={onSubmit} />
      </LocaleProvider>,
    );
    fireEvent.click(screen.getByLabelText("チャット"));
    fireEvent.click(screen.getByLabelText("ナレッジ"));
    fireEvent.click(screen.getByLabelText("手順の抽出"));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ purposes: ["procedure"], availableForIngest: false }));
  });

  it("Knowledge Schema では使う場面の欄を出さない", () => {
    render(
      <LocaleProvider>
        <SkillDialog mode="edit" systemSkillId="knowledge-schema" initial={{ title: "S", description: "", availableForIngest: false }} onClose={vi.fn()} onSubmit={vi.fn()} />
      </LocaleProvider>,
    );
    expect(screen.queryByText("使う場面")).toBeNull();
  });
});
