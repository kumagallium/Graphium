// @vitest-environment jsdom
// 見本: 一覧と束の対応、読み込み、入口の出し分け、ピークの知らせ。

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider, syncLocale } from "@/i18n";
import { isNonNotePeekId, isReadOnlyPeekId } from "@/lib/peek-ids";
import { canArchiveFromPeek, peekNoteLink } from "../index-table/peek-note-menu";
import { RecordDashboard } from "../record-dashboard/RecordDashboard";
import { EXAMPLES, exampleOfPeekId, examplePeekId, exampleTryUrl, loadExampleDoc } from "./examples";
import { EmptyNoteExamples, HomeExamples } from "./ExamplesIntro";
import { ExamplePeekNotice } from "./ExamplePeekNotice";

const root = resolve(import.meta.dirname, "../../..");
const bundleText = (lang: string) => readFileSync(resolve(root, `public/demo/examples-${lang}.json`), "utf8");

beforeEach(() => {
  localStorage.clear();
  syncLocale("ja");
});
afterEach(cleanup);

const show = (ui: React.ReactNode) => render(<LocaleProvider>{ui}</LocaleProvider>);

describe("見本の一覧", () => {
  it("どの見本も、日英の束と縮小図がある", () => {
    for (const lang of ["ja", "en"]) {
      const ids = JSON.parse(bundleText(lang)).notes.map((n: { id: string }) => n.id);
      expect([...ids].sort()).toEqual(EXAMPLES.map((e) => e.id).sort());
      for (const { key } of EXAMPLES) expect(existsSync(resolve(root, `public/demo/thumbs/${key}-${lang}.jpg`)), `${key}-${lang}`).toBe(true);
    }
  });

  it("見本のピークは読むだけで、ノートとしての操作を持たない", () => {
    const id = examplePeekId("calc");
    expect(exampleOfPeekId(id)?.key).toBe("calc");
    expect(isReadOnlyPeekId(id)).toBe(true);
    expect(isNonNotePeekId(id)).toBe(true);
    expect(isNonNotePeekId("snapshot:n:1")).toBe(false);
    expect(peekNoteLink(id, undefined)).toBeNull();
    expect(canArchiveFromPeek(id, { archived: false, trashed: false })).toBe(false);
    expect(exampleOfPeekId("example-peek:unknown")).toBeNull();
    expect(exampleOfPeekId("n-1")).toBeNull();
  });

  it("韓国語の画面では英語の見本へ移る", () => {
    expect(exampleTryUrl("x", "ko")).toContain("?demo=examples-en#note/x");
    expect(exampleTryUrl("x", "ja")).toContain("?demo=examples-ja#note/x");
  });
});

describe("見本の読み込み", () => {
  it("失敗したら次に取り直し、読めたら束を使い回す。返す本文は毎回別の写し", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockImplementation(async () => new Response(bundleText("ja")));
    await expect(loadExampleDoc(examplePeekId("calc"), "ja", fetchFn)).rejects.toThrow();
    const first = await loadExampleDoc(examplePeekId("calc"), "ja", fetchFn);
    first.title = "書き換え";
    const again = await loadExampleDoc(examplePeekId("calc"), "ja", fetchFn);
    expect(again.title).not.toBe("書き換え");
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
});

describe("見本への入口", () => {
  it("はじめは 3 つ。「見本をすべて見る」で全部になり、押した見本を渡す", () => {
    const onOpen = vi.fn();
    const { container } = show(<HomeExamples onOpen={onOpen} />);
    expect(container.querySelectorAll("[data-example]")).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "見本をすべて見る" }));
    expect(container.querySelectorAll("[data-example]")).toHaveLength(EXAMPLES.length);
    fireEvent.click(container.querySelector('[data-example="reading"]')!);
    expect(onOpen).toHaveBeenCalledWith("reading");
  });

  it("空のノートの見本は、✕ で閉じると次から出ない", () => {
    show(<EmptyNoteExamples onOpen={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "見本を出さない" }));
    expect(screen.queryByTestId("empty-note-examples")).toBeNull();
    cleanup();
    show(<EmptyNoteExamples onOpen={vi.fn()} />);
    expect(screen.queryByTestId("empty-note-examples")).toBeNull();
  });

  it("ホームの見本は、記録が 1 件も無いときだけ「該当なし」の代わりに出る", () => {
    const now = "2026-12-25T00:00:00Z";
    const item = { id: "note:a", kind: "note", title: "記録", at: now, who: { type: "self" } } as never;
    const first = <p>見本の場所</p>;
    show(<RecordDashboard items={[]} now={now} layout="find" firstRun={first} />);
    expect(screen.getByText("見本の場所")).toBeTruthy();
    expect(screen.queryByText(/条件に合う記録はありません/)).toBeNull();
    cleanup();
    show(<RecordDashboard items={[item]} now={now} layout="find" initialQuery="どこにも無い言葉" firstRun={first} />);
    expect(screen.queryByText("見本の場所")).toBeNull();
  });
});

describe("見本のピークの知らせ", () => {
  it("ほかの見本を選ぶと、そのピークを開く", () => {
    const onOpenPeek = vi.fn();
    show(<ExamplePeekNotice peekId={examplePeekId("sem-eds")} onOpenPeek={onOpenPeek} />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "python" } });
    expect(onOpenPeek).toHaveBeenCalledWith("example-peek:python");
  });
});
