// @vitest-environment jsdom
// ピークの本文の扱い: 自分のノートのピークは、他人の中身を描く画面の中で開いても自分の中身のまま。
// テンプレートのピークだけが、外側の指定に従う
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { useContext } from "react";
import { McpAppAutoLoadContext } from "../../blocks/mcp-app/auto-load";
import { DiagramAutoLoadContext } from "../../blocks/diagram/auto-load";
import { EXAMPLE_PEEK_PREFIX, TEMPLATE_PEEK_PREFIX } from "../../lib/peek-ids";
import { usePeekNoteId } from "../../lib/peek-note-id";
import { PeekContentScope } from "./peek-content-scope";

afterEach(cleanup);

function Probe({ onValue }: { onValue: (v: { panels: boolean; diagrams: boolean }) => void }) {
  onValue({ panels: useContext(McpAppAutoLoadContext), diagrams: useContext(DiagramAutoLoadContext) });
  return null;
}

/** outer: 外側の画面の指定（false は他人の中身を描く画面）。undefined は指定なし（既定） */
function scopeOf(noteId: string, outer?: boolean) {
  let seen: { panels: boolean; diagrams: boolean } | null = null;
  const inner = (
    <PeekContentScope noteId={noteId}>
      <Probe onValue={(v) => (seen = v)} />
    </PeekContentScope>
  );
  render(
    outer === undefined ? (
      inner
    ) : (
      <McpAppAutoLoadContext.Provider value={outer}>
        <DiagramAutoLoadContext.Provider value={outer}>{inner}</DiagramAutoLoadContext.Provider>
      </McpAppAutoLoadContext.Provider>
    ),
  );
  return seen;
}

describe("PeekContentScope", () => {
  it.each(["note-1", "wiki:topic-1", "snapshot:note-1:3", `${EXAMPLE_PEEK_PREFIX}calc`])(
    "%s のピークは、他人の中身を描く画面の中で開いても自分の中身として扱う",
    (noteId) => {
      expect(scopeOf(noteId, false)).toEqual({ panels: true, diagrams: true });
      expect(scopeOf(noteId, true)).toEqual({ panels: true, diagrams: true });
      expect(scopeOf(noteId)).toEqual({ panels: true, diagrams: true });
    },
  );

  it("中のブロックと道具に、開いている id をそのまま知らせる（ピークの外では null）", () => {
    const seen: (string | null)[] = [];
    const IdProbe = () => {
      seen.push(usePeekNoteId());
      return null;
    };
    render(<IdProbe />);
    render(<PeekContentScope noteId="wiki:topic-1"><IdProbe /></PeekContentScope>);
    expect(seen).toEqual([null, "wiki:topic-1"]);
  });

  it("テンプレートのピークは、外側の指定に従う（共有のものは他人の中身）", () => {
    const id = `${TEMPLATE_PEEK_PREFIX}shared:abc`;
    expect(scopeOf(id, false)).toEqual({ panels: false, diagrams: false });
    expect(scopeOf(id, true)).toEqual({ panels: true, diagrams: true });
    expect(scopeOf(id)).toEqual({ panels: true, diagrams: true });
  });
});
