// @vitest-environment jsdom
// スキルに保存された言語が表に無い値でも、一覧が描けて保存値がそのまま読めることの確認。

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { SkillListView } from "./SkillListView";
import type { SkillMetaSummary } from "./skill-service";

afterEach(cleanup);

describe("スキル一覧の言語の印", () => {
  it.each(["fr", "constructor"])("言語が %s でも描ける", (language) => {
    const files = [{ id: "s-1", name: "s-1.json", modifiedTime: "2026-01-03T00:00:00.000Z", createdTime: "2026-01-03T00:00:00.000Z" }];
    const metas = new Map<string, SkillMetaSummary>([
      ["s-1", { title: "Checklist", description: "d", availableForIngest: false, language: language as never }],
    ]);
    render(
      <LocaleProvider>
        <SkillListView
          skillFiles={files}
          skillMetas={metas}
          onOpenSkill={() => {}}
          onBack={() => {}}
          onDeleteSkill={async () => {}}
          onNewSkill={() => {}}
          onEditSkill={() => {}}
        />
      </LocaleProvider>,
    );
    expect(screen.getByText(language).getAttribute("data-tooltip")).not.toContain("undefined");
  });
});
