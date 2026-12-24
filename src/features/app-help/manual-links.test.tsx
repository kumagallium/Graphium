// @vitest-environment jsdom
// 使い方の画面から、AI に聞かなくてもマニュアルを読める

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider, syncLocale } from "../../i18n";

const openExternalUrl = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../../lib/external-link", () => ({ openExternalUrl }));

import { ManualLinks } from "./ManualLinks";
import { MANUAL_BASE_URL, MANUAL_TOPICS } from "./manual-url";

beforeEach(() => syncLocale("ja"));
afterEach(cleanup);

describe("使い方の画面のマニュアルへのリンク", () => {
  it("章のページが日英のマニュアルに実在する", () => {
    for (const { page } of MANUAL_TOPICS) {
      expect(existsSync(resolve(__dirname, `../../../manual/${page}.md`)), page).toBe(true);
      expect(existsSync(resolve(__dirname, `../../../manual/ja/${page}.md`)), `ja/${page}`).toBe(true);
    }
  });

  it("入口と章を、表示の言語のマニュアルで開く", () => {
    render(
      <LocaleProvider>
        <ManualLinks />
      </LocaleProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "マニュアルを開く" }));
    expect(openExternalUrl).toHaveBeenLastCalledWith(`${MANUAL_BASE_URL}ja/`);
    fireEvent.click(screen.getByRole("button", { name: "AI を設定する" }));
    expect(openExternalUrl).toHaveBeenLastCalledWith(`${MANUAL_BASE_URL}ja/ai-setup`);
  });
});
