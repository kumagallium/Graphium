// @vitest-environment jsdom
// 改訂案を本文に重ねて決めるときの、版と案の後始末
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const surface = vi.hoisted(() => ({ props: null as any }));
vi.mock("../ai-assistant/edit-proposal/review/ReviewSurface", () => ({
  ReviewSurface: (props: any) => ((surface.props = props), null),
  onBodyChange: () => () => {},
  viewOf: (editor: any) => editor.view,
}));
vi.mock("../../i18n", async (original) => {
  const t = (key: string) => key;
  return { ...(await original<typeof import("../../i18n")>()), useT: () => t };
});

import { RevisionReview } from "./RevisionReview";

const block = (id: string, text: string) => ({ id, type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] });
let n = 0;
function setup(over: Record<string, unknown> = {}) {
  const base = [block("a", "28 ℃"), block("b", "あとで")];
  const editor: any = { document: base, view: { state: { doc: {} }, composing: false, dom: document.createElement("div") } };
  const offer: any = { version: 1, id: `offer-${(n += 1)}`, noteId: "n", client: "c", offeredAt: "2026-12-27T00:00:00Z", base: { title: "題", blocks: base }, proposed: { title: "題", blocks: [block("a", "30 ℃")] }, summary: {} };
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
    onFinish: vi.fn(),
    ...over,
  };
  const view = render(<RevisionReview editor={editor} paneEl={null} source={source} offer={offer} turn={1} />);
  const accept = (ids: string[]) => act(async () => { surface.props.accept(ids); await new Promise((r) => setTimeout(r, 0)); });
  return { source, view, accept };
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

  it("版は最初の 1 回だけ残し、全部決めて閉じたときに案を消す", async () => {
    const { source, view, accept } = setup();
    await accept(["block:a"]);
    await accept(["block:b"]);
    expect(source.keepVersion).toHaveBeenCalledTimes(1);
    expect(source.onAdopt).toHaveBeenCalledTimes(2);
    expect(surface.props.doneText).toBe("editReview.doneWithVersion");
    expect(source.onFinish).not.toHaveBeenCalled();
    view.unmount();
    expect(source.onFinish).toHaveBeenCalledTimes(1);
  });

  it("途中で閉じたら案を残す", async () => {
    const { source, view, accept } = setup();
    await accept(["block:a"]);
    act(() => surface.props.decline([]));
    view.unmount();
    expect(source.onFinish).not.toHaveBeenCalled();
  });
});
