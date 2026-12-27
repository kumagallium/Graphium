// @vitest-environment jsdom
// トピックの一覧（索引の形）: 題・定義・もとの名前、種類ごとの節、並べ替え、選択、開く動き

import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import { WikiListView } from "./WikiListView";
import { groupTopicsByType } from "./TopicIndexList";
import { LocaleProvider, t } from "../../i18n";
import type { WikiMetaSummary } from "../../lib/document-types";
import type { GraphiumIndex } from "../navigation/index-file";
import type { MediaIndex } from "../asset-browser/media-index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);

const METAS: [string, Partial<WikiMetaSummary>][] = [
  ["m1", { title: "差し水", topicType: "method", lead: "少量の水を足す操作。", derivedFromNotes: ["n1", "n2", "n3", "pdf:p1"] }],
  ["c1", { title: "過加熱", topicType: "concept", lead: "火を入れすぎた状態。", derivedFromNotes: ["pdf:p1"] }],
  ["c2", { title: "飴色化", topicType: "concept", derivedFromClaims: ["k1"] }],
  ["u1", { title: "未分類の話", derivedFromNotes: ["gone"] }],
];
const INDEX = {
  notes: [
    { noteId: "n1", title: "試作1" },
    { noteId: "n2", title: "試作2" },
    { noteId: "n3", title: "試作3" },
  ],
} as unknown as GraphiumIndex;
const MEDIA = { media: [{ fileId: "p1", type: "pdf", name: "炒め方の論文.pdf" }] } as unknown as MediaIndex;

function renderTopics(props: Partial<React.ComponentProps<typeof WikiListView>> = {}) {
  const metas = new Map<string, WikiMetaSummary>(METAS.map(([id, m]) => [id, { kind: "topic", ...m } as WikiMetaSummary]));
  metas.set("k1", { title: "知見", kind: "claim", derivedFromNotes: ["n1"] });
  return render(
    <LocaleProvider>
      <WikiListView
        noteIndex={INDEX}
        mediaIndex={MEDIA}
        wikiKind="topic"
        wikiFiles={METAS.map(([id], i) => ({
          id,
          name: id,
          createdTime: `2026-01-0${i + 1}T12:00:00Z`,
          modifiedTime: `2026-02-0${i + 1}T12:00:00Z`,
        }))}
        wikiMetas={metas}
        onOpenWiki={() => {}}
        onBack={() => {}}
        onDeleteWikis={async () => {}}
        {...props}
      />
    </LocaleProvider>,
  );
}

const rows = () => screen.getAllByTestId("topic-index-row");
const titles = () => rows().map((r) => within(r).getAllByRole("button")[0].textContent);
const row = (title: string) => rows().find((r) => within(r).queryByText(title))!;
const sortBy = (key: "wikiList.colSources" | "wikiList.colTitle") => {
  fireEvent.click(document.querySelector('button[aria-haspopup="menu"]')!);
  fireEvent.click(screen.getByRole("menuitemradio", { name: new RegExp(`^${t(key)}`) }));
};

describe("トピックの一覧（索引の形）", () => {
  it("種類ごとの節に分け、節の中は並べ替えの順。未分類は最後", () => {
    renderTopics();
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
      `${t("wikiTypes.topicType.concept")}2`,
      `${t("wikiTypes.topicType.method")}1`,
      `${t("wikiTypes.topicType.unset")}1`,
    ]);
    expect(titles()).toEqual(["飴色化", "過加熱", "差し水", "未分類の話"]);
    sortBy("wikiList.colTitle");
    sortBy("wikiList.colTitle"); // もう一度選ぶと向きが変わる
    const once = titles();
    sortBy("wikiList.colTitle");
    expect(titles().slice(0, 2)).toEqual(once.slice(0, 2).reverse());
  });

  it("定義の 1 文と、もとのノート・素材の名前を出す。残りは件数にまとめる", () => {
    renderTopics();
    expect(within(row("差し水")).getByText("少量の水を足す操作。")).toBeTruthy();
    expect(within(row("差し水")).getByTestId("topic-index-sources").textContent).toContain("試作1 · 試作2");
    expect(within(row("差し水")).getByText(t("topicIndex.moreSources", { count: "2" }))).toBeTruthy();
    expect(within(row("過加熱")).getByTestId("topic-index-sources").textContent).toContain("炒め方の論文.pdf");
    // 古い形式（知見を束ねたもの）は、その知見のもとのノートを出す
    expect(within(row("飴色化")).getByTestId("topic-index-sources").textContent).toContain("試作1");
    // 名前を引けないものは件数だけ。内部の id は出さない
    expect(within(row("未分類の話")).getByText(t("topicIndex.sourceCount", { count: "1" }))).toBeTruthy();
    expect(row("未分類の話").textContent).not.toContain("gone");
  });

  it("定義の言葉でも検索できる", () => {
    renderTopics();
    fireEvent.change(screen.getByPlaceholderText(t("topicIndex.search")), { target: { value: "火を入れ" } });
    expect(titles()).toEqual(["過加熱"]);
  });

  it("全部が未分類なら、節の見出しを出さない", () => {
    renderTopics({ wikiMetas: new Map([["u1", { title: "未分類の話", kind: "topic" }]]) });
    expect(screen.queryByRole("heading", { level: 3 })).toBeNull();
    expect(titles()).toEqual(["未分類の話"]);
  });

  it("行・題のどちらを押しても 1 回だけ開く。ゴミ箱のボタンでは開かない", () => {
    const onOpenWiki = vi.fn();
    const onDeleteWikis = vi.fn(async () => {});
    renderTopics({ onOpenWiki, onDeleteWikis });
    fireEvent.click(row("過加熱"));
    fireEvent.click(within(row("過加熱")).getByText("過加熱"));
    expect(onOpenWiki.mock.calls).toEqual([["c1"], ["c1"]]);
    fireEvent.click(within(row("過加熱")).getByLabelText(t("wikiList.deleteRowTitle")));
    expect(onDeleteWikis).toHaveBeenCalledWith(["c1"]);
    expect(onOpenWiki).toHaveBeenCalledTimes(2);
  });

  it("Shift での範囲選択は、節をまたいで画面の並びどおりに選ぶ", () => {
    renderTopics();
    const box = (title: string) => within(row(title)).getByRole("checkbox");
    fireEvent.mouseDown(box("過加熱").parentElement!, { button: 0 });
    fireEvent.mouseUp(window);
    fireEvent.mouseDown(box("未分類の話").parentElement!, { button: 0, shiftKey: true });
    fireEvent.mouseUp(window);
    const checked = rows().filter((r) => (within(r).getByRole("checkbox") as HTMLInputElement).checked);
    expect(checked.map((r) => within(r).getAllByRole("button")[0].textContent)).toEqual(["過加熱", "差し水", "未分類の話"]);
  });
});

describe("トピックの一覧: 題の操作と並び順", () => {
  it("題の上の Shift+クリックでも範囲を選べ、Enter では開く", async () => {
    const onOpenWiki = vi.fn();
    renderTopics({ onOpenWiki });
    fireEvent.mouseDown(within(row("過加熱")).getByRole("checkbox").parentElement!, { button: 0 });
    fireEvent.mouseUp(window);
    fireEvent.mouseDown(screen.getByText("未分類の話"), { button: 0, shiftKey: true });
    fireEvent.mouseUp(window);
    expect(rows().filter((r) => (within(r).getByRole("checkbox") as HTMLInputElement).checked)).toHaveLength(3);
    // 範囲選択の直後 1 フレームは、続く click で開かないよう止めている
    await new Promise((r) => requestAnimationFrame(r));
    fireEvent.keyDown(screen.getByText("差し水"), { key: "Enter" });
    expect(onOpenWiki).toHaveBeenCalledWith("m1");
  });
});

describe("groupTopicsByType", () => {
  it("知らない種類は未分類に入れる（保存データに想定外の値があっても消えない）", () => {
    const groups = groupTopicsByType([{ topicType: "other" as never }, { topicType: "place" as const }, {}]);
    expect(groups.map((g) => [g.type, g.entries.length])).toEqual([["place", 1], ["unset", 2]]);
  });
});
