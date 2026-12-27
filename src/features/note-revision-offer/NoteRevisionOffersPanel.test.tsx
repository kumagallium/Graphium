// @vitest-environment jsdom
// ノート編集画面の「AI の改訂案」パネルと、案の読み取り（offer-file）のテスト。
//
// 対象の不変条件:
// - 比べる相手は、いま開いているノートの最新本文（resolveMine）。案を出した後にこのノートで
//   書き足したところは「このノート」の変更で、取り込みの候補に出さない
// - 既定で選ばれるのは AI だけが変えた項目
// - 「選んだ変更を取り込む」は案と選択をそのまま呼び出し側へ渡す（適用は note-app の仕事）
// - 「見送る」は案の id を呼び出し側へ渡す
// - 壊れた・先の日時の・形の違う案は読まない

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import type { GraphiumDocument } from "../../lib/document-types";
import { NoteRevisionOffersPanel } from "./NoteRevisionOffersPanel";
import { type AdoptRevisionOfferRequest } from "./offer-docs";
import { parseNoteRevisionOffer, revisionOfferIdsFromKeys, type NoteRevisionOffer } from "./offer-file";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function para(id: string, text: string) {
  return { id, type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] };
}

function doc(blocks: any[], title = "発酵の記録"): GraphiumDocument {
  return {
    version: 5,
    title,
    pages: [{ id: "main", title, blocks, labels: {}, provLinks: [], knowledgeLinks: [] }],
    createdAt: "2026-12-01T00:00:00Z",
    modifiedAt: "2026-12-01T00:00:00Z",
  } as unknown as GraphiumDocument;
}

const BASE = [para("a", "一次発酵は 2 時間。"), para("b", "成形は丸め。")];

function offer(over: Partial<NoteRevisionOffer> = {}): NoteRevisionOffer {
  return {
    version: 1,
    id: "rev-1",
    noteId: "n1",
    client: "Claude",
    model: "claude-opus-5-5",
    reason: "発酵の時間を温度つきで書き直した",
    offeredAt: "2026-12-08T09:00:00Z",
    base: { title: "発酵の記録", blocks: BASE },
    proposed: { title: "発酵の記録", blocks: [para("a", "一次発酵は 28℃で 2 時間。"), para("b", "成形は丸め。"), para("c", "焼成は 220℃。")] },
    summary: { replaced: 1, inserted: 1, deleted: 0, titleChanged: false },
    ...over,
  };
}

function renderPanel(props: Partial<Parameters<typeof NoteRevisionOffersPanel>[0]> = {}) {
  const onAdopt = vi.fn(async (_req: AdoptRevisionOfferRequest) => ({ applied: 1, skipped: [] }));
  const onDismiss = vi.fn();
  // 案を出した後に、このノートの末尾に 1 段落書き足した
  const mine = doc([...BASE, para("m", "あとから書いた観察。")]);
  render(
    <LocaleProvider>
      <NoteRevisionOffersPanel
        offers={[offer()]}
        resolveMine={async () => mine}
        onAdopt={onAdopt}
        onDismiss={onDismiss}
        {...props}
      />
    </LocaleProvider>,
  );
  return { onAdopt, onDismiss };
}

describe("NoteRevisionOffersPanel", () => {
  afterEach(() => cleanup());

  it("1 件なら差分を開き、AI だけが変えた項目を既定で選んで取り込みに渡す", async () => {
    const { onAdopt } = renderPanel();
    const adopt = await screen.findByTestId("note-ai-revision-adopt");
    await waitFor(() => expect((adopt as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByText("発酵の時間を温度つきで書き直した")).toBeTruthy();
    fireEvent.click(adopt);
    await waitFor(() => expect(onAdopt).toHaveBeenCalledTimes(1));
    const req = onAdopt.mock.calls[0][0];
    expect(req.offer.id).toBe("rev-1");
    const chosen = req.diff.blocks.filter((c) => req.selected.has(c.id)).map((c) => `${c.kind}:${c.by}`).sort();
    expect(chosen).toEqual(["added:theirs", "modified:theirs"]);
    // 手元で書き足した段落は「このノート」の変更で、選ばれていない
    const mineChange = req.diff.blocks.find((c) => c.by === "mine");
    expect(mineChange).toBeTruthy();
    expect(req.selected.has(mineChange!.id)).toBe(false);
  });

  it("差分を見ている間にノートが変わったら、取り込まずに差分を作り直す", async () => {
    let current = doc(BASE);
    const onAdopt = vi.fn(async (_req: AdoptRevisionOfferRequest) => ({ applied: 1, skipped: [] }));
    render(
      <LocaleProvider>
        <NoteRevisionOffersPanel offers={[offer()]} resolveMine={async () => current} onAdopt={onAdopt} onDismiss={vi.fn()} />
      </LocaleProvider>,
    );
    const adopt = await screen.findByTestId("note-ai-revision-adopt");
    await waitFor(() => expect((adopt as HTMLButtonElement).disabled).toBe(false));
    current = doc([...BASE, para("late", "押す直前に書いた。")]);
    fireEvent.click(adopt);
    expect(await screen.findByTestId("note-ai-revision-refreshed")).toBeTruthy();
    expect(onAdopt).not.toHaveBeenCalled();
    // 作り直した差分で、もう一度押せば取り込む（書き足した段落は「このノート」の変更のまま）
    await waitFor(() => expect((screen.getByTestId("note-ai-revision-adopt") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId("note-ai-revision-adopt"));
    await waitFor(() => expect(onAdopt).toHaveBeenCalledTimes(1));
    expect(onAdopt.mock.calls[0][0].mine.pages[0].blocks.map((b: any) => b.id)).toContain("late");
  });

  it("見送るは案の id を渡す", async () => {
    const { onDismiss } = renderPanel();
    fireEvent.click(await screen.findByTestId("note-ai-revision-dismiss"));
    expect(onDismiss).toHaveBeenCalledWith("rev-1");
  });

  it("2 件以上なら一覧から選ぶ", async () => {
    renderPanel({ offers: [offer(), offer({ id: "rev-2", reason: "題を直した" })] });
    expect(screen.getByTestId("note-ai-revisions-panel")).toBeTruthy();
    fireEvent.click(screen.getByText("題を直した"));
    expect(await screen.findByTestId("note-ai-revision-detail")).toBeTruthy();
  });
});

describe("parseNoteRevisionOffer", () => {
  const now = Date.parse("2026-12-08T10:00:00Z");

  it("正しい形を読み、表示する文から書式文字を落とす", () => {
    const parsed = parseNoteRevisionOffer({ ...offer(), reason: "直した\u202e理由" }, now);
    expect(parsed?.reason).toBe("直した理由");
  });

  it("CSS に入れられない形の id・深すぎる入れ子の案は読まない", () => {
    const evil = { ...para("a", "x"), id: 'x"]{background:url(https://attacker.example/)}[a="' };
    expect(parseNoteRevisionOffer({ ...offer(), proposed: { title: "x", blocks: [evil] } }, now)).toBeNull();
    let deep: any = para("d0", "x");
    for (let i = 1; i < 60; i++) deep = { ...para(`d${i}`, "x"), children: [deep] };
    expect(parseNoteRevisionOffer({ ...offer(), proposed: { title: "x", blocks: [deep] } }, now)).toBeNull();
  });

  it("形の違う・先の日時の・id の無いブロックの案は読まない", () => {
    expect(parseNoteRevisionOffer({ ...offer(), version: 2 }, now)).toBeNull();
    expect(parseNoteRevisionOffer({ ...offer(), offeredAt: "2026-12-20T00:00:00Z" }, now)).toBeNull();
    expect(parseNoteRevisionOffer({ ...offer(), id: "../x" }, now)).toBeNull();
    expect(parseNoteRevisionOffer({ ...offer(), proposed: { title: "x", blocks: [{ type: "paragraph" }] } }, now)).toBeNull();
    expect(parseNoteRevisionOffer({ ...offer(), summary: { replaced: -1, inserted: 0, deleted: 0, titleChanged: false } }, now)).toBeNull();
  });

  it("一覧のキーから id だけを取り出す", () => {
    expect(revisionOfferIdsFromKeys(["note-revision-offer-abc-1", "material-offer-x", "note-revision-offer-../x"])).toEqual(["abc-1"]);
  });
});
