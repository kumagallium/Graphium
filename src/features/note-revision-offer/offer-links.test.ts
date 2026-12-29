import { describe, expect, it } from "vitest";
import { applyAnswerSession, createAnswerSession } from "../ai-assistant/source-mentions";
import { parseNoteRevisionOffer } from "./offer-file";
import { adoptedOfferLinks } from "./offer-links";

const row = (id: string, title: string) => ({
  id, type: "paragraph", props: {}, children: [],
  content: [{ type: "text", text: "[1] ", styles: {} }, { type: "text", text: `@${title}`, styles: { textColor: "blue" } }],
});
const notes = [{ noteId: "n2", title: "発酵の記録" }, { noteId: "n3", title: "別のノート" }];
const offer = { links: [{ blockId: "r1", noteId: "n2" }] };

describe("改訂案のつながり", () => {
  it("取り込んだ行のぶんだけ記録し、元に戻したら外れ、やり直したら戻る", () => {
    const after = [row("r1", "発酵の記録")];
    const added = adoptedOfferLinks({ links: [...offer.links, ...offer.links] }, [], after, notes);
    expect(added.map((a) => a.link)).toMatchObject([{ sourceBlockId: "r1", targetNoteId: "n2", layer: "knowledge", createdBy: "ai" }]);
    const session = createAnswerSession([]);
    session.added.push(...added);
    const links = added.map((a) => a.link);
    expect(applyAnswerSession(session, links, after, []).links).toEqual(links);
    expect(applyAnswerSession(session, links, [], []).links).toEqual([]);
    expect(applyAnswerSession(session, links, after, []).links).toHaveLength(1);
  });

  it("取り込まなかった行、前からある行、見えている題と違うノートは記録しない", () => {
    expect(adoptedOfferLinks(offer, [], [], notes)).toEqual([]);
    expect(adoptedOfferLinks(offer, [row("r1", "発酵の記録")], [row("r1", "発酵の記録")], notes)).toEqual([]);
    expect(adoptedOfferLinks({ links: [{ blockId: "r1", noteId: "n3" }] }, [], [row("r1", "発酵の記録")], notes)).toEqual([]);
    expect(adoptedOfferLinks(offer, [], [row("r1", "発酵の記録")], [])).toEqual([]);
  });

  it("案のファイルの、形の合わないつながりだけを捨てる", () => {
    const page = { title: "t", blocks: [] };
    const raw = {
      version: 1, id: "o1", noteId: "n1", client: "c", offeredAt: "2026-12-29T00:00:00Z", base: page, proposed: page,
      summary: { replaced: 0, inserted: 0, deleted: 0, titleChanged: false },
      links: [{ blockId: "r1", noteId: "n2" }, { blockId: "r\"]", noteId: "n2" }, { blockId: "r1" }, null],
    };
    const now = Date.parse("2026-12-29T01:00:00Z");
    expect(parseNoteRevisionOffer(raw, now)?.links).toEqual(offer.links);
    expect(parseNoteRevisionOffer({ ...raw, links: "x" }, now)).not.toHaveProperty("links");
  });
});
