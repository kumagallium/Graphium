// @vitest-environment jsdom
// 変換を確定する Enter の取り違え（デスクトップ版 = WebKit）が戻らないようにする。
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { McpAppAskRow } from "../blocks/mcp-app/setup";
import { IME_CONFIRM_KEY_WINDOW_MS } from "./ime-enter";

afterEach(cleanup);

it("WebKit 順（compositionend → 普通に見える Enter）では送らず、次の Enter で送る", async () => {
  const onAsk = vi.fn();
  render(<McpAppAskRow modelLabel="m" status={{ kind: "idle" }} onAsk={onAsk} />);
  const el = screen.getByRole("textbox");
  fireEvent.compositionStart(el);
  fireEvent.change(el, { target: { value: "図を描いて" } });
  fireEvent.compositionEnd(el);
  fireEvent.keyDown(el, { key: "Enter", keyCode: 13 });
  expect(onAsk).not.toHaveBeenCalled();
  await new Promise((r) => setTimeout(r, IME_CONFIRM_KEY_WINDOW_MS + 30));
  fireEvent.keyDown(el, { key: "Enter", keyCode: 13 });
  expect(onAsk).toHaveBeenCalledWith("図を描いて");
});

it("React の入力欄で Enter を isComposing だけで見分けていない（useImeEnterGuard を使う）", () => {
  const files = (readdirSync("src", { recursive: true }) as string[])
    .filter((f) => f.endsWith(".tsx") && !/\.(test|stories)\.tsx$/.test(f));
  const bad = files.flatMap((f) =>
    readFileSync(join("src", f), "utf8")
      .split("\n")
      // ⌘Enter は変換の確定と重ならない
      .flatMap((line, i) => (/["']Enter["'].*nativeEvent.*isComposing/.test(line) && !/metaKey/.test(line) ? [`${f}:${i + 1}`] : [])),
  );
  expect(bad).toEqual([]);
});
