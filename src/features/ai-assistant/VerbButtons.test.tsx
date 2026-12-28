// @vitest-environment jsdom
// 「引用について AI に聞く」ボタン: 引用があるときだけ 6 つ出て、押すとそのプロンプトが渡る

import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { cleanup, render, fireEvent } from "@testing-library/react";
import { LocaleProvider, syncLocale } from "@/i18n";
import { VerbButtons } from "./VerbButtons";

beforeEach(() => syncLocale("ja"));
afterEach(cleanup);

function setup(count: number, onPick = vi.fn()) {
  const utils = render(
    <LocaleProvider>
      <VerbButtons citationCount={count} onPick={onPick} />
    </LocaleProvider>,
  );
  return { ...utils, onPick };
}

describe("VerbButtons", () => {
  it("引用が 0 件なら何も出さない", () => {
    const { container } = setup(0);
    expect(container.textContent).toBe("");
  });

  it("引用があれば見出しと 6 つのボタンが出る", () => {
    const { container } = setup(2);
    expect(container.textContent).toContain("引用 2 件");
    expect(container.querySelectorAll("button").length).toBe(6);
  });

  it("押すと、その動詞のプロンプトが渡る", () => {
    const { getByText, onPick } = setup(2);
    fireEvent.click(getByText("矛盾を探す"));
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick.mock.calls[0][0]).toContain("矛盾");
    expect(onPick.mock.calls[0][1].id).toBe("contradiction");
  });
});
