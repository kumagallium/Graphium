// @vitest-environment jsdom
// 回答の反映の印（fromAnswer）が、コピー・切り取りと貼り直しで落ちないことのテスト。

import { describe, expect, it, vi } from "vitest";
import {
  buildClipboardPayload,
  extractPayloadFromHtml,
  GRAPHIUM_CLIPBOARD_MIME,
  parseClipboardPayload,
} from "../block-lifecycle/clipboard";
import type { BlockLink } from "../../lib/block-link-types";
import { applyPastedMentionLinks, createCutListener } from "./mention-paste";

const link: BlockLink = {
  id: "l1",
  sourceBlockId: "b1",
  targetBlockId: "",
  targetNoteId: "note-1",
  type: "reference",
  layer: "knowledge",
  createdBy: "ai",
  fromAnswer: "record",
};

const build = () =>
  buildClipboardPayload({
    blockIds: ["b1"],
    getLabel: () => undefined,
    getAttributes: () => undefined,
    allLinks: [link],
  });

describe("回答の印を運ぶ", () => {
  it("切り取りは消す前に組み立て、ProseMirror が書いた後で載せる。貼り直すと印が付く", () => {
    const data = new Map<string, string>([["text/html", "<p>@焼成条件</p>"]]);
    const event = {
      clipboardData: {
        getData: (type: string) => data.get(type) ?? "",
        setData: (type: string, value: string) => void data.set(type, value),
      },
    } as unknown as ClipboardEvent;
    let removed = false;
    const listener = createCutListener(() => (removed ? null : build()));
    const onDocument = vi.spyOn(document, "addEventListener");
    listener(event);
    removed = true;
    (onDocument.mock.calls[0][1] as (e: ClipboardEvent) => void)(event);
    onDocument.mockRestore();

    const payload = parseClipboardPayload(data.get(GRAPHIUM_CLIPBOARD_MIME))!;
    expect(extractPayloadFromHtml(data.get("text/html"))).toEqual(payload);

    const addLink = vi.fn();
    const pasted = {
      id: "b2",
      type: "paragraph",
      content: [{ type: "text", text: "@焼成条件", styles: { textColor: "blue" } }],
    };
    applyPastedMentionLinks({ getBlock: () => pasted }, payload, new Map([["b1", "b2"]]), {
      addLink,
      getAllLinks: () => [],
      labelOfTarget: () => "焼成条件",
      citeAsset: () => {},
      updateNoteLinks: () => {},
    });
    expect(addLink).toHaveBeenCalledWith(
      expect.objectContaining({ sourceBlockId: "b2", targetNoteId: "note-1", fromAnswer: "record" }),
    );
  });

  it("形の違う印は読まない", () => {
    const payload = build()!;
    const broken = { ...payload, mentionLinks: [{ ...payload.mentionLinks![0], fromAnswer: "x" }] };
    expect(parseClipboardPayload(JSON.stringify(broken))?.mentionLinks).toBeUndefined();
  });
});
