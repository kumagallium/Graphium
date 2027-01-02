// @vitest-environment jsdom
// スキル一覧の「例から作る」: 押すと例の内容を渡すだけで、勝手には作らない。
// 自分で作ったスキルがあるときは 1 つのボタンに畳む。

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { SkillListView } from "./SkillListView";
import { SkillDialog } from "./SkillDialog";
import type { SkillMetaSummary } from "./skill-service";

afterEach(cleanup);

const FILE = { id: "s-1", name: "s-1.json", modifiedTime: "2026-01-03T00:00:00Z", createdTime: "2026-01-03T00:00:00Z" };

function renderList(own: boolean) {
  const onNewSkill = vi.fn();
  const metas = new Map<string, SkillMetaSummary>(
    own ? [["s-1", { title: "Mine", description: "", availableForIngest: true }]] : [],
  );
  render(
    <LocaleProvider>
      <SkillListView
        skillFiles={own ? [FILE] : []}
        skillMetas={metas}
        onOpenSkill={() => {}}
        onBack={() => {}}
        onDeleteSkill={async () => {}}
        onNewSkill={onNewSkill}
        onEditSkill={() => {}}
      />
    </LocaleProvider>,
  );
  return onNewSkill;
}

describe("同梱のスキルの説明", () => {
  it("前の版の既定の説明が残っていても、今の説明を出す。書き換えた説明はそのまま", () => {
    const show = (description: string) =>
      render(
        <LocaleProvider>
          <SkillListView
            skillFiles={[FILE]}
            skillMetas={new Map([["s-1", { title: "Default Writing Voice (日本語)", description, availableForIngest: true, systemSkillId: "default-voice-ja" } as SkillMetaSummary]])}
            onOpenSkill={() => {}}
            onBack={() => {}}
            onDeleteSkill={async () => {}}
            onNewSkill={() => {}}
            onEditSkill={() => {}}
          />
        </LocaleProvider>,
      );
    show("ノート生成と AI チャットの日本語文体ガイド（敬体・em dash 不使用・リズム）");
    expect(screen.getByText(/How AI writes in Japanese/)).toBeTruthy();
    cleanup();
    show("自分の説明");
    expect(screen.getByText("自分の説明")).toBeTruthy();
  });
});

describe("スキルの例", () => {
  it("自分のスキルが無ければ 3 つを並べ、押すと内容を渡す", () => {
    const onNewSkill = renderList(false);
    fireEvent.click(screen.getByRole("button", { name: "Answer briefly, conclusion first" }));
    expect(onNewSkill).toHaveBeenCalledWith(expect.objectContaining({ purposes: ["chat"], prompt: expect.stringContaining("conclusion") }));
  });

  it("自分のスキルがあれば「例から作る」1 つに畳み、押すと開く", () => {
    renderList(true);
    expect(screen.queryByRole("button", { name: "Keep technical terms consistent" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Start from an example" }));
    expect(screen.getByRole("button", { name: "Keep technical terms consistent" })).toBeTruthy();
  });

  it("作成ダイアログは本文を書き換えて返せる", () => {
    const onSubmit = vi.fn();
    render(
      <LocaleProvider>
        <SkillDialog
          mode="create"
          initial={{ title: "T", description: "D", availableForIngest: true, purposes: ["chat"], prompt: "- a" }}
          onClose={() => {}}
          onSubmit={onSubmit}
        />
      </LocaleProvider>,
    );
    fireEvent.change(screen.getByLabelText("Body (the instructions the AI reads)"), { target: { value: "- b" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ title: "T", purposes: ["chat"], prompt: "- b" }));
  });
});
