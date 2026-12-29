// @vitest-environment jsdom
// 改訂案を本文に重ねて決めるときの、版と案の後始末
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const surface = vi.hoisted(() => ({ props: null as any, changed: () => {} }));
vi.mock("../ai-assistant/edit-proposal/review/ReviewSurface", () => ({
  ReviewSurface: (props: any) => ((surface.props = props), null),
  onBodyChange: (_editor: any, changed: () => void) => ((surface.changed = changed), () => {}),
  viewOf: (editor: any) => editor.view,
}));
vi.mock("../../i18n", async (original) => {
  const t = (key: string) => key;
  return { ...(await original<typeof import("../../i18n")>()), useT: () => t };
});

import { RevisionReview } from "./RevisionReview";

const block = (id: string, text: string) => ({ id, type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] });
let n = 0;
function setup(over: Record<string, unknown> = {}, edit?: (offer: any) => void) {
  const base = [block("a", "28 ℃"), block("b", "あとで")];
  const editor: any = { document: base, view: { state: { doc: {} }, composing: false, dom: document.createElement("div") } };
  const offer: any = { version: 1, id: `offer-${(n += 1)}`, noteId: "n", client: "c", offeredAt: "2026-12-27T00:00:00Z", base: { title: "題", blocks: base }, proposed: { title: "題", blocks: [block("a", "30 ℃")] }, summary: {} };
  edit?.(offer);
  const source: any = {
    offers: [offer],
    title: "題",
    resolveMine: async () => ({ version: 5, title: "題", pages: [{ id: "p", title: "題", blocks: editor.document, labels: {}, provLinks: [], knowledgeLinks: [] }] }),
    keepVersion: vi.fn(async () => true),
    onAdopt: vi.fn(async ({ selected }: any) => {
      if (selected.has("block:a")) editor.document = editor.document.map((b: any) => (b.id === "a" ? block("a", "30 ℃") : b));
      if (selected.has("block:b")) editor.document = editor.document.filter((b: any) => b.id !== "b");
      return { applied: selected.size, skipped: [] };
    }),
    onSettle: vi.fn(),
    onReopen: vi.fn(),
    onClose: vi.fn(),
    ...over,
  };
  const view = render(<RevisionReview editor={editor} paneEl={null} source={source} offer={offer} turn={1} />);
  const accept = (ids: string[]) => act(async () => { surface.props.accept(ids); await new Promise((r) => setTimeout(r, 0)); });
  /** 本文を書き換えて、手が止まるまで待つ */
  const write = (blocks: any[]) => act(async () => { editor.document = blocks; surface.changed(); await new Promise((r) => setTimeout(r, 200)); });
  return { source, offer, editor, view, accept, write };
}
afterEach(cleanup);

describe("RevisionReview", () => {
  it("版を残せなかったら取り込まず、次に押したときにまた版を残そうとする", async () => {
    const keepVersion = vi.fn(async () => false);
    const { source, accept } = setup({ keepVersion });
    await accept(["block:a"]);
    expect(source.onAdopt).not.toHaveBeenCalled();
    expect(surface.props.notes).toEqual(["editReview.versionFailed"]);
    await accept(["block:a"]);
    expect(keepVersion).toHaveBeenCalledTimes(2);
  });

  it("版は最初の 1 回だけ残し、全部決めた時点で、バーを閉じなくても案を消す", async () => {
    const { source, offer, view, accept } = setup();
    await accept(["block:a"]);
    expect(source.onSettle).not.toHaveBeenCalled();
    await accept(["block:b"]);
    expect(source.keepVersion).toHaveBeenCalledTimes(1);
    expect(source.onAdopt).toHaveBeenCalledTimes(2);
    expect(surface.props.doneText).toBe("editReview.doneWithVersion");
    expect(source.onSettle).toHaveBeenCalledTimes(1);
    expect(source.onSettle).toHaveBeenCalledWith(offer);
    view.unmount();
    expect(source.onClose).toHaveBeenCalledWith(offer.id);
    expect(source.onReopen).not.toHaveBeenCalled();
  });

  it("全部やめたときも案を消す", async () => {
    const { source } = setup();
    act(() => surface.props.decline(["block:a", "block:b"]));
    expect(source.onSettle).toHaveBeenCalledTimes(1);
    expect(source.onAdopt).not.toHaveBeenCalled();
  });

  it("取り込みを元に戻したら案を戻し、もう一度取り込んだらまた消す", async () => {
    const { source, offer, editor, accept, write } = setup();
    const before = editor.document;
    await accept(["block:a", "block:b"]);
    await write(before);
    expect(surface.props.rows).toHaveLength(2);
    expect(source.onReopen).toHaveBeenCalledWith(offer);
    await accept(["block:a", "block:b"]);
    expect(source.onSettle).toHaveBeenCalledTimes(2);
  });

  it("取り込んだ所を自分で書き足しても、もう一度は聞かず、案も戻さない", async () => {
    const { source, accept, write } = setup();
    await accept(["block:a", "block:b"]);
    await write([block("a", "30 ℃ にした")]);
    expect(surface.props.rows).toEqual([]);
    expect(source.onReopen).not.toHaveBeenCalled();
  });

  it("取り込みを元に戻してから自分で直した所は、どちらを残すか聞く", async () => {
    const { editor, accept, write } = setup();
    const before = editor.document;
    await accept(["block:a", "block:b"]);
    await write(before);
    await write([block("a", "29 ℃"), before[1]]);
    expect(surface.props.rows.find((r: any) => r.id === "block:a")?.mode).toBe("conflict");
  });

  it("番号のある文を取り込むと、参考文献の行と見出しも一緒に入る。やめると一緒にやめる", async () => {
    const refs = (offer: any) => {
      offer.proposed.blocks = [
        block("a", "30 ℃[1]"), block("b", "あとで"), block("c", "別の文[2]"),
        { ...block("h", "References"), type: "heading", props: { level: 2 } }, block("r1", "[1] 甲"), block("r2", "[2] 乙"),
      ];
    };
    const picks: string[][] = [];
    const onAdopt = vi.fn(async ({ selected, theirs }: any) => {
      picks.push([...selected].sort());
      env.editor.document = theirs.pages[0].blocks.filter((b: any) => b.id === "b" || selected.has(`block:${b.id}`));
      return { applied: selected.size, skipped: [] };
    });
    const env = setup({ onAdopt }, refs);
    await env.accept(["block:a"]);
    expect(picks).toEqual([["block:a", "block:h", "block:r1"]]);
    expect(surface.props.rows.map((r: any) => r.id)).toEqual(["block:c", "block:r2"]);
    act(() => surface.props.decline(["block:c"]));
    expect(surface.props.rows).toEqual([]);
    expect(env.source.onSettle).toHaveBeenCalledTimes(1);
  });

  it("途中で閉じたら案を残す", async () => {
    const { source, view, accept } = setup();
    await accept(["block:a"]);
    act(() => surface.props.decline([]));
    view.unmount();
    expect(source.onSettle).not.toHaveBeenCalled();
  });
});
