// @vitest-environment jsdom
// スキル一覧の削除のテスト。
//
// 対象の不変条件:
// - スキルの削除はゴミ箱を通らず元に戻せないので、削除ボタンを押すとまず確認を出す
// - 確認で取り消したら消さない。確定したときだけ onDeleteSkill を呼ぶ

import { describe, it, expect, vi, afterEach } from "vitest";
import { render, fireEvent, cleanup, screen, act } from "@testing-library/react";

const confirmAction = vi.fn(async (_message: string, _opts?: unknown) => false);
vi.mock("../../ui/confirm-dialog", () => ({
  confirmAction: (message: string, opts?: unknown) => confirmAction(message, opts),
}));

import { LocaleProvider } from "../../i18n";
import { SkillListView } from "./SkillListView";
import type { SkillMetaSummary } from "./skill-service";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FILES = [{ id: "s-1", name: "s-1.json", modifiedTime: "2026-01-03T00:00:00.000Z", createdTime: "2026-01-03T00:00:00.000Z" }];
const METAS = new Map<string, SkillMetaSummary>([
  ["s-1", { title: "Proofing checklist", description: "Check the dough", availableForIngest: false }],
]);

function renderList(onDeleteSkill: (id: string) => Promise<void>) {
  return render(
    <LocaleProvider>
      <SkillListView
        skillFiles={FILES}
        skillMetas={METAS}
        onOpenSkill={() => {}}
        onBack={() => {}}
        onDeleteSkill={onDeleteSkill}
        onNewSkill={() => {}}
        onEditSkill={() => {}}
      />
    </LocaleProvider>,
  );
}

function deleteButton(): HTMLElement {
  const btn = document.querySelector('button[data-tooltip="Delete"]');
  expect(btn).not.toBeNull();
  return btn as HTMLElement;
}

afterEach(() => {
  cleanup();
  confirmAction.mockReset();
});

describe("スキル一覧の削除", () => {
  it("確認で取り消したら削除しない", async () => {
    confirmAction.mockResolvedValue(false);
    const onDeleteSkill = vi.fn(async (_id: string) => {});
    renderList(onDeleteSkill);
    expect(screen.getByText("Proofing checklist")).toBeTruthy();

    await act(async () => {
      fireEvent.click(deleteButton());
    });

    expect(confirmAction).toHaveBeenCalledTimes(1);
    expect(confirmAction.mock.calls[0][0]).toContain("Proofing checklist");
    expect(onDeleteSkill).not.toHaveBeenCalled();
  });

  it("確認で確定したときだけ削除する", async () => {
    confirmAction.mockResolvedValue(true);
    const onDeleteSkill = vi.fn(async (_id: string) => {});
    renderList(onDeleteSkill);

    await act(async () => {
      fireEvent.click(deleteButton());
    });

    expect(onDeleteSkill).toHaveBeenCalledWith("s-1");
  });
});
