// @vitest-environment jsdom
// 「ファイルを選ぶ」を押しただけでは「中身を確認しています」を出さない。
// 選ぶ窓が閉じ、ブラウザが中身を読んでいて change がまだ来ないときだけ出す。
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "../../i18n";
import { IntakeReceptacle } from "./IntakeReceptacle";

const CHECKING = /Looking through|中身を確認/;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function setup() {
  const onFilesSelected = vi.fn();
  const { container } = render(
    <LocaleProvider>
      <IntakeReceptacle onFilesSelected={onFilesSelected} />
    </LocaleProvider>,
  );
  const input = container.querySelector('input[type="file"][accept]') as HTMLInputElement;
  const press = () => fireEvent.click(screen.getByRole("button", { name: /Choose files|ファイルを選ぶ/ }));
  const windowCloses = () => act(() => void window.dispatchEvent(new Event("focus")));
  const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
  return { onFilesSelected, input, press, windowCloses, wait };
}

describe("IntakeReceptacle の選ぶ窓", () => {
  it("窓を開いている間は、表示を変えない", () => {
    const { press, wait } = setup();
    press();
    wait(60_000);
    expect(screen.queryByText(CHECKING)).toBeNull();
  });

  it("窓が閉じても中身がすぐ来ないときは「確認しています」を出し、来たら消す", () => {
    const { onFilesSelected, input, press, windowCloses, wait } = setup();
    press();
    windowCloses();
    wait(1000);
    expect(screen.queryByText(CHECKING)).not.toBeNull();
    fireEvent.change(input, { target: { files: [new File(["a"], "a.md")] } });
    expect(onFilesSelected).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(CHECKING)).toBeNull();
  });

  it("取り消したときは、何も出さない", () => {
    const { input, press, windowCloses, wait } = setup();
    press();
    windowCloses();
    act(() => void input.dispatchEvent(new Event("cancel")));
    wait(5000);
    expect(screen.queryByText(CHECKING)).toBeNull();
  });
});
