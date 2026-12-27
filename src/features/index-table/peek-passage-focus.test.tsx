// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { findPassageBlock, requestPeekPassage, usePeekPassageFocus } from "./peek-passage-focus";

const lines = [
  { blockId: "a", text: "蒸気は最初の 10 分だけ入れた。" },
  { blockId: "b", text: "## 2 回目" },
  { blockId: "c", text: "蒸気は最初の 10 分だけ入れた。" },
  { blockId: "d", text: "とても長い段落で、途中に 側面が割れた原因は乾燥 という文がある。" },
];

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("渡した文のブロックを探す", () => {
  it("同じ文が 2 つあれば、断片の始まりより後ろを選ぶ", () => {
    expect(findPassageBlock(lines, { blockId: "b", text: "蒸気は最初の 10 分だけ入れた。" })).toBe("c");
    expect(findPassageBlock(lines, { text: "蒸気は最初の 10 分だけ入れた。" })).toBe("a");
  });
  it("段落の途中の文でも見つける。書き換えられていれば null", () => {
    expect(findPassageBlock(lines, { text: "側面が割れた原因は乾燥" })).toBe("d");
    expect(findPassageBlock(lines, { blockId: "a", text: "消してしまった文です。ここには無い。" })).toBeNull();
  });
});

describe("ピークへ届ける", () => {
  const root = document.createElement("div");
  const mount = (id: string) => renderHook(() => usePeekPassageFocus(id, root, true, () => lines));

  it("開く前の頼みも、開いている間の頼みも届く。別のノートには効かない", () => {
    requestPeekPassage("n1", { text: "側面が割れた原因は乾燥" });
    expect(mount("other").result.current.css).toBe("");
    const { result } = mount("n1");
    expect(result.current.css).toContain('data-id="d"');
    act(() => requestPeekPassage("n1", { text: "## 2 回目" }));
    expect(result.current.css).toContain('data-id="b"');
  });

  it("見つからなければ知らせ、古い頼みは捨てる", () => {
    requestPeekPassage("n1", { text: "もう無い文がここにあったはず" });
    expect(mount("n1").result.current.missing).toBe(true);
    cleanup();
    vi.useFakeTimers();
    requestPeekPassage("n1", { text: "## 2 回目" });
    vi.advanceTimersByTime(20_000);
    expect(mount("n1").result.current.css).toBe("");
  });
});
