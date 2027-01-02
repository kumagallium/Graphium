// @vitest-environment jsdom
// 題の下の日付の 1 行: 「＋ 資料の日付」を出すのは取り込んだ資料のノートだけ
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { isFromSource } from "../../lib/source-date";
import { SourceDateLine } from "./SourceDateLine";

afterEach(cleanup);

const CREATED = "2026-11-22T09:30:00+09:00";
const show = (props: Partial<Parameters<typeof SourceDateLine>[0]>) => {
  const onChange = vi.fn();
  render(
    <LocaleProvider>
      <SourceDateLine createdAt={CREATED} onChange={onChange} {...props} />
    </LocaleProvider>,
  );
  return onChange;
};

it("取り込んだ資料のノートには「＋ 資料の日付」を出す", () => {
  show({ offerSourceDate: true });
  expect(screen.getByRole("button").textContent).toBe("＋ Source date");
});

it("自分で書き始めたノートには出さず、作成日を押して付けられる", () => {
  const onChange = show({ offerSourceDate: false });
  expect(screen.queryByText(/＋/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Press to add a source date/ }));
  const input = screen.getByRole("textbox");
  fireEvent.change(input, { target: { value: "2012-03" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(onChange).toHaveBeenCalledWith("2012-03");
});

it("付いている資料の日付は、どのノートでも押して直せる。作成日は押せない", () => {
  show({ offerSourceDate: false, value: "2016" });
  expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Source date 2016"]);
  expect(screen.getByTestId("source-date-line").textContent).toBe("Source date 2016·Note created 2026-11-22");
});

it("資料の日付が無いノートは、作成日の名前を短いままにする", () => {
  show({ offerSourceDate: false });
  expect(screen.getByTestId("source-date-line").textContent).toBe("Created 2026-11-22");
});

it("作成日がまだ無い空の新しいノートには、何も描かない", () => {
  show({ offerSourceDate: false, createdAt: undefined });
  expect(screen.queryByTestId("source-date-line")).toBeNull();
});

it("直せないノートにはボタンを出さない", () => {
  show({ offerSourceDate: false, editable: false });
  expect(screen.queryByRole("button")).toBeNull();
});

it("外の資料から作ったノートを見分ける", () => {
  expect(isFromSource(null)).toBe(false);
  expect(isFromSource({})).toBe(false);
  expect(isFromSource({ sourceUrl: "https://example.com" })).toBe(true);
  expect(isFromSource({ sourcePdfFileId: "a" })).toBe(true);
  expect(isFromSource({ sourceDocumentFileId: "a" })).toBe(true);
});
