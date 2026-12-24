// @vitest-environment jsdom
import { StrictMode } from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { answerInsertTarget, usePendingAnswerInsert, type PendingAnswerInsert } from "./answer-insert";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const notes = [
  { noteId: "n" },
  { noteId: "w", source: "ai" },
  { noteId: "s", source: "skill" },
  { noteId: "t", deletedAt: "d" },
  { noteId: "a", archivedAt: "d" },
  { noteId: "m" },
];

describe("answerInsertTarget", () => {
  it("自分のノートを 1 件だけ添えているときに行き先になる", () => {
    expect(answerInsertTarget(["n"], notes)).toBe("n");
  });

  it("0 件・2 件・ナレッジ・スキル・索引に無い・ゴミ箱・アーカイブは行き先にしない", () => {
    for (const ids of [undefined, [], ["n", "m"], ["w"], ["s"], ["shared:x"], ["t"], ["a"]]) {
      expect(answerInsertTarget(ids, notes)).toBeNull();
    }
  });
});

function Probe(props: { pending: PendingAnswerInsert | null; noteId: string; insert: (m: string) => void }) {
  usePendingAnswerInsert({ ...props, ready: true, restored: () => true, onConsumed: () => {} });
  return null;
}

describe("usePendingAnswerInsert", () => {
  it("依頼先のノートで 1 回だけ入れる（StrictMode・描き直しでも 2 回入らない）", () => {
    vi.useFakeTimers();
    const insert = vi.fn();
    const pending = { noteId: "n", markdown: "答え" };
    const view = (noteId: string) => (
      <StrictMode>
        <Probe pending={pending} noteId={noteId} insert={insert} />
      </StrictMode>
    );
    const { rerender } = render(view("other"));
    vi.advanceTimersByTime(100);
    expect(insert).not.toHaveBeenCalled();
    rerender(view("n"));
    vi.advanceTimersByTime(100);
    rerender(view("other"));
    rerender(view("n"));
    vi.advanceTimersByTime(100);
    expect(insert.mock.calls).toEqual([["答え"]]);
  });
});
