// @vitest-environment jsdom
// 確かめる一覧の「入れる場所」: memoTargets で、メモの付け先をどのステップ・どの矢印にも選び直せる
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { PaperNotesDialogView } from "./PaperNotesDialogView";
import { LocaleProvider } from "../../i18n";
import type { PaperRecord } from "./types";

afterEach(cleanup);

const rec = (id: string, over: Partial<PaperRecord> = {}): PaperRecord => ({
  id,
  read: `read-${id}`,
  text: `text-${id}`,
  initialText: `text-${id}`,
  step: 1,
  place: 0,
  cell: null,
  edge: null,
  readEdge: null,
  stepMemo: null,
  readStepMemo: null,
  boxMemo: null,
  readBoxMemo: null,
  kind: "add",
  replaces: null,
  unsure: [],
  box: null,
  ...over,
});

const steps = [
  { blockId: "s1", title: "計量" },
  { blockId: "s2", title: "こねる" },
  { blockId: "s3", title: "焼成" },
];
const edges = [
  { from: 1, to: 2 },
  { from: 2, to: 3 },
];

const records = [
  rec("box", { place: null, stepMemo: 2, readStepMemo: 2 }),
  rec("arrow", { place: null, edge: { from: 1, to: 2 }, readEdge: { from: 1, to: 2 } }),
  rec("body", { place: 0 }),
];

function setup(props: Record<string, unknown> = {}) {
  const onStepMemoChange = vi.fn();
  const onEdgeChange = vi.fn();
  const onPlaceChange = vi.fn();
  render(
    <LocaleProvider>
      <PaperNotesDialogView
        stage="review"
        onClose={() => {}}
        photoName="p.jpg"
        records={records}
        outline={[]}
        steps={steps}
        onStepMemoChange={onStepMemoChange}
        onEdgeChange={onEdgeChange}
        onPlaceChange={onPlaceChange}
        {...props}
      />
    </LocaleProvider>,
  );
  const selects = screen.getAllByRole("combobox").filter((s) => (s as HTMLSelectElement).options.length > 0);
  return { selects: selects as HTMLSelectElement[], onStepMemoChange, onEdgeChange, onPlaceChange };
}

describe("PaperNotesDialogView memoTargets", () => {
  it("全行に 2 つの optgroup が出て、単独の選択肢は出ない", () => {
    const { selects } = setup({ memoTargets: { steps: true, edges } });
    expect(selects).toHaveLength(3);
    for (const s of selects) {
      expect(s.querySelectorAll("optgroup[label]").length).toBe(2);
      expect(s.querySelector('option[value="edge"]')).toBeNull();
      expect(s.querySelector('option[value="stepmemo"]')).toBeNull();
      expect(s.querySelectorAll('option[value^="stepmemo:"]').length).toBe(3);
      expect(s.querySelectorAll('option[value^="edge:"]').length).toBe(2);
    }
  });

  it("選ばれているメモが optgroup の中の選択肢になる", () => {
    const { selects } = setup({ memoTargets: { steps: true, edges } });
    expect(selects[0].value).toBe("stepmemo:2");
    expect(selects[1].value).toBe("edge:1-2");
  });

  it("別のステップを選ぶと onStepMemoChange(id, n)", () => {
    const { selects, onStepMemoChange } = setup({ memoTargets: { steps: true, edges } });
    fireEvent.change(selects[2], { target: { value: "stepmemo:3" } });
    expect(onStepMemoChange).toHaveBeenCalledWith("body", 3);
  });

  it("別の矢印を選ぶと onEdgeChange(id, {from,to})", () => {
    const { selects, onEdgeChange } = setup({ memoTargets: { steps: true, edges } });
    fireEvent.change(selects[1], { target: { value: "edge:2-3" } });
    expect(onEdgeChange).toHaveBeenCalledWith("arrow", { from: 2, to: 3 });
  });

  it("AI の読みの選択肢だけに「（読み取り）」が付く", () => {
    const { selects } = setup({ memoTargets: { steps: true, edges } });
    const marked = Array.from(selects[2].options).filter((o) => /読み取り|as read/.test(o.text));
    expect(marked).toHaveLength(0);
    const own = Array.from(selects[0].options).filter((o) => /読み取り|as read/.test(o.text));
    expect(own.map((o) => o.value)).toEqual(["stepmemo:2"]);
    const arrow = Array.from(selects[1].options).filter((o) => /読み取り|as read/.test(o.text));
    expect(arrow.map((o) => o.value)).toEqual(["edge:1-2"]);
  });

  it("steps が false なら 1 つ目、edges が空なら 2 つ目を出さない", () => {
    const { selects } = setup({ memoTargets: { steps: false, edges: [] } });
    expect(selects[2].querySelectorAll("optgroup[label]").length).toBe(0);
    expect(selects[2].querySelector('option[value^="stepmemo:"]')).toBeNull();
  });

  it("memoTargets なしは今のまま（読んだ 1 つだけ）", () => {
    const { selects } = setup();
    expect(selects[0].querySelector('option[value="stepmemo"]')).not.toBeNull();
    expect(selects[1].querySelector('option[value="edge"]')).not.toBeNull();
    expect(selects[2].querySelector('option[value="edge"]')).toBeNull();
    expect(selects[2].querySelector('option[value^="stepmemo:"]')).toBeNull();
  });
});

describe("PaperNotesDialogView 工程の図（memoTargets.boxes）", () => {
  const boxes = ["混合", "焼成", "測定"];
  const boxRecords = [
    rec("op", { place: null, boxMemo: 2, readBoxMemo: 2 }),
    rec("arrow", { place: null, edge: { from: 1, to: 2 }, readEdge: { from: 1, to: 2 } }),
    rec("body", { place: 0 }),
  ];
  const render1 = (targets: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
    const onBoxMemoChange = vi.fn();
    render(
      <LocaleProvider>
        <PaperNotesDialogView
          stage="review"
          onClose={() => {}}
          photoName="p.jpg"
          records={boxRecords}
          outline={[]}
          steps={[]}
          onBoxMemoChange={onBoxMemoChange}
          memoTargets={targets as never}
          {...extra}
        />
      </LocaleProvider>,
    );
    const selects = screen.getAllByRole("combobox").filter((s) => (s as HTMLSelectElement).options.length > 0) as HTMLSelectElement[];
    return { selects, onBoxMemoChange };
  };

  it("全行に工程のメモの optgroup が出て、ステップのメモは出ない", () => {
    const { selects } = render1({ steps: false, edges: [{ from: 1, to: 2 }], boxes });
    for (const s of selects) {
      expect(s.querySelectorAll('option[value^="boxmemo:"]').length).toBe(3);
      expect(s.querySelectorAll('option[value^="stepmemo:"]').length).toBe(0);
      expect(s.querySelectorAll('option[value^="edge:"]').length).toBe(1);
    }
    expect(selects[0].value).toBe("boxmemo:2");
    const marked = Array.from(selects[0].options).filter((o) => /読み取り|as read/.test(o.text));
    expect(marked.map((o) => o.value)).toEqual(["boxmemo:2"]);
  });

  it("別の箱を選ぶと onBoxMemoChange(id, n)", () => {
    const { selects, onBoxMemoChange } = render1({ steps: false, edges: [], boxes });
    fireEvent.change(selects[2], { target: { value: "boxmemo:3" } });
    expect(onBoxMemoChange).toHaveBeenCalledWith("body", 3);
  });

  it("矢印の題は箱の題で出る（ステップの題ではない）", () => {
    const { selects } = render1({ steps: false, edges: [{ from: 1, to: 2 }], boxes }, { steps: [{ blockId: "x", title: "本文のステップ" }] });
    const arrow = selects[1].querySelector('option[value="edge:1-2"]')!;
    expect(arrow.textContent).toContain("混合");
    expect(arrow.textContent).toContain("焼成");
    expect(arrow.textContent).not.toContain("本文のステップ");
  });

  it("同じ題・空の題の箱は番号を添える", () => {
    const { selects } = render1({ steps: false, edges: [], boxes: ["洗う", "", "洗う"] });
    const texts = Array.from(selects[2].querySelectorAll('option[value^="boxmemo:"]')).map((o) => o.textContent);
    expect(texts[0]).toContain("1 洗う");
    expect(texts[1]).toContain("2 ");
    expect(texts[2]).toContain("3 洗う");
  });

  it("boxMemos が false なら工程のメモの選択肢は出さない", () => {
    const { selects } = render1({ steps: false, edges: [{ from: 1, to: 2 }], boxes, boxMemos: false });
    expect(selects[2].querySelector('option[value^="boxmemo:"]')).toBeNull();
    expect(selects[2].querySelectorAll('option[value^="edge:"]').length).toBe(1);
  });

  it("memoTargets なしは、読んだ 1 つだけ（boxmemo）", () => {
    const { selects } = render1(undefined as never);
    expect(selects[0].querySelector('option[value="boxmemo"]')).not.toBeNull();
    expect(selects[0].value).toBe("boxmemo");
  });
});

describe("写真を選ぶ段: 素材の写真を縮小表示で並べる", () => {
  const img = (fileId: string, name: string) => ({
    fileId,
    name,
    type: "image" as const,
    mimeType: "image/jpeg",
    url: `https://example.com/${fileId}.jpg`,
    thumbnailUrl: `https://example.com/${fileId}.jpg`,
    uploadedAt: "2026-12-01T00:00:00Z",
    usedIn: [],
  });
  const images = [img("f1", "IMG_2041.jpg"), img("f2", "パン作りの記録.png"), img("f3", "IMG_2038.jpg")];

  it("画像ブロックの素材ピッカーと同じ 1 枚（名前つき）で並び、押すとその素材を読みに行く", () => {
    const onPickMaterial = vi.fn();
    render(
      <LocaleProvider>
        <PaperNotesDialogView stage="pick" onClose={() => {}} images={images} onPickMaterial={onPickMaterial} />
      </LocaleProvider>,
    );
    const gallery = screen.getByTestId("paper-notes-gallery");
    expect(gallery.className).toContain("grid-cols-4");
    expect(gallery.querySelectorAll("button")).toHaveLength(3);
    fireEvent.click(screen.getByTitle("パン作りの記録.png"));
    expect(onPickMaterial).toHaveBeenCalledWith("f2");
  });

  it("名前で絞れる。当たらなければ空の案内を出す", () => {
    render(
      <LocaleProvider>
        <PaperNotesDialogView stage="pick" onClose={() => {}} images={images} />
      </LocaleProvider>,
    );
    const search = screen.getByRole("textbox");
    fireEvent.change(search, { target: { value: "img_20" } });
    expect(screen.getByTestId("paper-notes-gallery").querySelectorAll("button")).toHaveLength(2);
    fireEvent.change(search, { target: { value: "zzz" } });
    expect(screen.queryByTestId("paper-notes-gallery")).toBeNull();
  });
});

describe("確かめる段: 画像を読めるモデルへ回したとき", () => {
  it("回した元と先のモデル名を出す。回していなければ出さない", () => {
    setup({ fellBack: { from: "gpt-oss-120b", to: "Gemma 4" } });
    const line = screen.getByTestId("paper-notes-fell-back");
    expect(line.textContent).toContain("gpt-oss-120b");
    expect(line.textContent).toContain("Gemma 4");
  });

  it("回していなければ出さない", () => {
    setup();
    expect(screen.queryByTestId("paper-notes-fell-back")).toBeNull();
  });
});

describe("紙の種類を選ぶ段（kind）", () => {
  it("選択肢が 2 つ出て、押したほうが onPickKind に渡る", () => {
    const onPickKind = vi.fn();
    render(
      <LocaleProvider>
        <PaperNotesDialogView stage="kind" onClose={() => {}} onPickKind={onPickKind} />
      </LocaleProvider>,
    );
    fireEvent.click(screen.getByTestId("paper-notes-kind-printed"));
    expect(onPickKind).toHaveBeenLastCalledWith("printed");
    fireEvent.click(screen.getByTestId("paper-notes-kind-page"));
    expect(onPickKind).toHaveBeenLastCalledWith("page");
  });

  it("暗幕の押下では閉じる", () => {
    const onClose = vi.fn();
    const { container } = render(
      <LocaleProvider>
        <PaperNotesDialogView stage="kind" onClose={onClose} />
      </LocaleProvider>,
    );
    fireEvent.click(container.firstElementChild as Element);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("書き起こしを確かめる段（pageReview）", () => {
  const view = (props: Record<string, unknown> = {}) => {
    const onPageTextChange = vi.fn();
    const onApply = vi.fn();
    const onClose = vi.fn();
    const r = render(
      <LocaleProvider>
        <PaperNotesDialogView
          stage="pageReview"
          onClose={onClose}
          photoName="p.jpg"
          pageText="## 題\n- 塩 [?] g"
          onPageTextChange={onPageTextChange}
          onApply={onApply}
          {...props}
        />
      </LocaleProvider>,
    );
    return { ...r, onPageTextChange, onApply, onClose };
  };

  it("書き起こしを textarea に出し、直すと onPageTextChange に渡る", () => {
    const { onPageTextChange } = view();
    const box = screen.getByRole("textbox") as HTMLTextAreaElement;
    expect(box.value).toContain("[?]");
    fireEvent.change(box, { target: { value: "直した" } });
    expect(onPageTextChange).toHaveBeenCalledWith("直した");
  });

  it("「ノートに入れる」は書き起こしがあれば押せて、空・入れている最中は押せない", () => {
    const { onApply } = view();
    const apply = screen.getAllByRole("button").find((b) => /ノートに入れる|Add to note/.test(b.textContent ?? "")) as HTMLButtonElement;
    expect(apply.disabled).toBe(false);
    fireEvent.click(apply);
    expect(onApply).toHaveBeenCalledTimes(1);
    cleanup();
    view({ pageText: "  \n" });
    const empty = screen.getAllByRole("button").find((b) => /ノートに入れる|Add to note/.test(b.textContent ?? "")) as HTMLButtonElement;
    expect(empty.disabled).toBe(true);
    cleanup();
    view({ applying: true });
    const busy = screen.getAllByRole("button").find((b) => /ノートに入れる|Add to note/.test(b.textContent ?? "")) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
  });

  it("暗幕の押下では閉じない（直した内容が消えないように）", () => {
    const { container, onClose } = view();
    fireEvent.click(container.firstElementChild as Element);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("回した元と先のモデル名を出す", () => {
    view({ fellBack: { from: "gpt-oss-120b", to: "Gemma 4" } });
    expect(screen.getByTestId("paper-notes-fell-back").textContent).toContain("Gemma 4");
  });

  const located = { photoUrl: "blob:x", pageText: "a\nb [?] c\nd\n[?]", locating: "done", lineBoxes: [[0, 0.1, 0.5, 0.05], [0, 0.2, 0.5, 0.05], null, [0, 0.4, 0.5, 0.05]] };
  const next = () => fireEvent.click(screen.getAllByRole("button").find((b) => /^(次へ|Next)$/.test(b.textContent ?? "")) as Element);

  it("「次へ」で [?] を順に選び、写真のその行に枠を出す。最後の次は最初に戻る", () => {
    view(located);
    const area = screen.getByRole("textbox") as HTMLTextAreaElement;
    expect(screen.queryByTestId("paper-notes-box")).toBeNull();
    next();
    expect(area.value.slice(area.selectionStart, area.selectionEnd)).toBe("[?]");
    expect(screen.getByTestId("paper-notes-box").style.top).toBe("20%");
    next();
    expect(screen.getByTestId("paper-notes-box").style.top).toBe("40%");
    next();
    expect(screen.getByTestId("paper-notes-box").style.top).toBe("20%");
  });

  it("傾きの分かる行では枠を回し、分からない行では水平のまま出す", () => {
    view({ ...located, lineBoxes: [null, [0, 0.2, 0.5, 0.05, 0.1], null, [0, 0.4, 0.5, 0.05]] });
    next();
    expect(screen.getByTestId("paper-notes-box").style.transform).toMatch(/^rotate\(0\.0996/);
    next();
    expect(screen.getByTestId("paper-notes-box").style.transform).toBe("");
  });

  it("[?] の無い行でも、カーソルを置けば枠が出る。位置の分からない行では出さない", () => {
    view(located);
    const area = screen.getByRole("textbox") as HTMLTextAreaElement;
    area.setSelectionRange(1, 1);
    fireEvent.select(area);
    expect(screen.getByTestId("paper-notes-box").style.top).toBe("10%");
    area.setSelectionRange(10, 10);
    fireEvent.select(area);
    expect(screen.queryByTestId("paper-notes-box")).toBeNull();
  });

  it("位置が取れなくても [?] への移動と「ノートに入れる」は使える", () => {
    const { onApply } = view({ ...located, locating: "failed", lineBoxes: [] });
    next();
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).selectionStart).toBe(4);
    expect(screen.queryByTestId("paper-notes-box")).toBeNull();
    fireEvent.click(screen.getAllByRole("button").find((b) => /ノートに入れる|Add to note/.test(b.textContent ?? "")) as Element);
    expect(onApply).toHaveBeenCalledTimes(1);
  });
});
