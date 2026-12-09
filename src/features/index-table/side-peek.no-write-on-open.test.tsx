// @vitest-environment jsdom
// no-write-on-open: ノートを開いただけで書き込まない・「未保存」を出さない
// （StrictMode で描画する。main.tsx と同じ）。
//
// 対象の不変条件:
// - 開いて何もしなければ、付加情報（ラベル・リンク・表の注釈・配置）の有無に関わらず、
//   保存先への書き込みが 0 回。ヘッダーは「未保存」にならない
// - 開いたあと本文を変えれば、通常どおり書き込む（更新日時が進む）
// - 変えて保存したあと、何もしないでもう一度保存を呼んでも 2 回目は書かない
// - 変えて、元に戻してから保存すると書かない（「保存される形」が同じ）

import { StrictMode, type ReactNode } from "react";
import { describe, it, expect, afterEach, vi } from "vitest";

// pdf ビューアは jsdom に無い API（DOMMatrix）を要求するので、他のテストと同じく差し替える
vi.mock("react-pdf", () => ({
  Document: () => null,
  Page: () => null,
  pdfjs: { GlobalWorkerOptions: {} },
}));
vi.mock("../../lib/pdfjs-config", () => ({}));

// BlockNote 実体は jsdom で描けないので、本文（document）と変更通知だけを持つ偽エディタに
// 差し替える（side-peek.unmount-save.test.tsx と同じ）
type FakeEditorEntry = { editor: { document: any[] }; onChange?: () => void; initialContent: any[] };
// normalize: エディタが読み込んだ本文を自分の形に直す動き（BlockNote は表を完全な形に直す）を真似る
const editors = vi.hoisted(() => ({
  list: [] as FakeEditorEntry[],
  normalize: null as ((blocks: any[]) => any[]) | null,
  // updateBlock がその場で変更通知を出す（実物の BlockNote は、表の行の identity を揃える
  // 書き換えでも onChange を同期的に呼ぶ。実機で確認）
  updateBlockNotifies: false,
}));
vi.mock("../../base/editor", async () => {
  const { useEffect, useRef, useState } = await import("react");
  return {
    SandboxEditor: ({
      initialContent,
      onEditorReady,
      onChange,
    }: {
      initialContent?: any[];
      onEditorReady?: (editor: any) => void;
      onChange?: () => void;
    }) => {
      // 実物と同じく、エディタは 1 回の表示につき 1 つ（StrictMode で effect が 2 回走っても
      // 同じものを渡す）
      const onChangeRef = useRef(onChange);
      onChangeRef.current = onChange;
      const [editor] = useState(() => {
        const e = {
          document: editors.normalize ? editors.normalize(initialContent ?? []) : (initialContent ?? []),
          domElement: document.createElement("div"),
          getBlock: (id: string) => e.document.find((b: any) => b.id === id) ?? null,
          updateBlock: (id: string, patch: any) => {
            e.document = e.document.map((b: any) => (b.id === id ? { ...b, ...patch } : b));
            if (editors.updateBlockNotifies) onChangeRef.current?.();
          },
        };
        return e;
      });
      useEffect(() => {
        editors.list.push({ editor, onChange, initialContent: initialContent ?? [] });
        onEditorReady?.(editor);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return <div data-testid="fake-editor" />;
    },
  };
});

// 保存先（provider）はメモリ上の偽物。saveFile が呼ばれた回数と中身を記録する
const storage = vi.hoisted(() => ({
  files: new Map<string, any>(),
  saves: [] as any[],
}));
vi.mock("../../lib/storage/registry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/storage/registry")>();
  return {
    ...actual,
    getActiveProvider: () => ({
      loadFile: async (id: string) => structuredClone(storage.files.get(id)),
      saveFile: async (id: string, doc: any) => {
        storage.saves.push(structuredClone(doc));
        storage.files.set(id, structuredClone(doc));
      },
    }),
  };
});

import { render, cleanup, act, fireEvent, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { SidePeek } from "./side-peek";
import { pendingPeekSave } from "../../lib/peek-save-queue";
import type { GraphiumDocument } from "../../lib/document-types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class NoopResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= NoopResizeObserver;
// AlignmentStyleLayer が center/right の配置がある時に CSS.escape を使う（jsdom に無い）
(globalThis as { CSS?: { escape?: (s: string) => string } }).CSS ??= {} as any;
(globalThis.CSS as { escape?: (s: string) => string }).escape ??= (s: string) => s;
window.matchMedia ??= ((query: string) => ({
  matches: true,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
})) as typeof window.matchMedia;

function paragraph(text: string) {
  return {
    id: "b1",
    type: "paragraph",
    props: {},
    content: [{ type: "text", text, styles: {} }],
    children: [],
  };
}

/** 付加情報（ラベル・リンク・表の注釈・配置）を持つノート */
function docWithAnnotations(): GraphiumDocument {
  return {
    version: 6,
    title: "ノート",
    pages: [
      {
        id: "p1",
        title: "ノート",
        blocks: [paragraph("本文")],
        labels: { b1: "procedure" },
        provLinks: [
          {
            id: "l1",
            sourceBlockId: "b1",
            targetBlockId: "b1",
            type: "derived_from",
            layer: "prov",
            createdBy: "human",
          },
        ],
        knowledgeLinks: [],
        tableMeta: { b1: { columnTypes: {} } } as any,
        blockAlignments: { b1: "center" },
      },
    ],
    createdAt: "2026-09-25T00:00:00.000Z",
    modifiedAt: "2026-09-25T00:00:00.000Z",
  } as unknown as GraphiumDocument;
}

/** 付加情報を 1 つも持たないノート */
function docWithoutAnnotations(): GraphiumDocument {
  return {
    version: 6,
    title: "ノート",
    pages: [
      { id: "p1", title: "ノート", blocks: [paragraph("本文")], labels: {}, provLinks: [], knowledgeLinks: [] },
    ],
    createdAt: "2026-09-25T00:00:00.000Z",
    modifiedAt: "2026-09-25T00:00:00.000Z",
  } as unknown as GraphiumDocument;
}

/**
 * この版より新しい版のアプリが書いた形: ノートとページの直下に、この版が知らない欄。
 * さらに、エディタが読み書きしない 2 ページ目
 */
function docFromNewerApp(): GraphiumDocument {
  return {
    version: 6,
    title: "ノート",
    relations: [{ type: "derivedFrom", to: { note: "n2" } }],
    pages: [
      {
        id: "p1",
        title: "ノート",
        blocks: [paragraph("本文")],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
        rowNotes: { row_1: "n2" },
      },
      {
        id: "p2",
        title: "2 枚目",
        blocks: [{ ...paragraph("2 枚目の本文"), id: "b2" }],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
        futurePageField: true,
      },
    ],
    createdAt: "2026-09-25T00:00:00.000Z",
    modifiedAt: "2026-09-25T00:00:00.000Z",
  } as unknown as GraphiumDocument;
}

/**
 * アプリの外（MCP など）で作られたノート。表は短い形（props なし・列幅なし・セルは素の配列）で、
 * 行の identity もまだ無い
 */
function docWithShortFormTable(): GraphiumDocument {
  const cell = (text: string) => [{ type: "text", text, styles: {} }];
  return {
    version: 6,
    title: "ノート",
    pages: [
      {
        id: "p1",
        title: "ノート",
        blocks: [
          paragraph("本文"),
          {
            id: "t1",
            type: "table",
            content: {
              type: "tableContent",
              rows: [{ cells: [cell("モデル"), cell("結果")] }, { cells: [cell("A"), cell("9/9")] }],
            },
            children: [],
          },
        ],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    createdAt: "2026-12-05T00:00:00.000Z",
    modifiedAt: "2026-12-05T00:00:00.000Z",
  } as unknown as GraphiumDocument;
}

/** BlockNote が表を読み込むときの直し方（props・列幅・tableCell）を真似る */
function normalizeTablesLikeBlockNote(blocks: any[]): any[] {
  const cellProps = { colspan: 1, rowspan: 1, backgroundColor: "default", textColor: "default", textAlignment: "left" };
  return blocks.map((b) =>
    b.type !== "table"
      ? b
      : {
          ...b,
          props: { textColor: "default" },
          content: {
            type: "tableContent",
            columnWidths: b.content.rows[0].cells.map(() => null),
            rows: b.content.rows.map((row: any) => ({
              cells: row.cells.map((c: any) =>
                Array.isArray(c) ? { type: "tableCell", content: c, props: cellProps } : c,
              ),
            })),
          },
        },
  );
}

function Wrap({ children }: { children: ReactNode }) {
  return (
    <StrictMode>
      <LocaleProvider>{children}</LocaleProvider>
    </StrictMode>
  );
}

/** ピーク内の最新の偽エディタで「入力」する */
async function typeInPeek(text: string) {
  const entry = editors.list[editors.list.length - 1];
  entry.editor.document = [paragraph(text)];
  await act(async () => {
    entry.onChange?.();
  });
}

/** ⌘S で即時保存を試みる（自動保存の 3 秒を待たない） */
async function pressSave(container: HTMLElement) {
  const titleBox = container.querySelector("textarea") as HTMLTextAreaElement;
  titleBox.focus();
  await act(async () => {
    fireEvent.keyDown(document, { key: "s", metaKey: true });
    // doSave は async。書き込み・スキップのどちらでも、内部の await が解決するまで進める
    await Promise.resolve();
    await Promise.resolve();
  });
}

afterEach(async () => {
  cleanup();
  await waitFor(() => expect(pendingPeekSave("n1")).toBeNull());
  editors.list = [];
  editors.normalize = null;
  editors.updateBlockNotifies = false;
  storage.files.clear();
  storage.saves = [];
});

describe("SidePeek: no-write-on-open", () => {
  it("付加情報を持つノートを開いて何もしない → 書き込みが 0 回。未保存にならない", async () => {
    const doc = docWithAnnotations();
    storage.files.set("n1", doc);
    const { container } = render(
      <SidePeek noteId="n1" cachedDoc={doc} onClose={() => {}} onNavigate={() => {}} inline />,
      { wrapper: Wrap },
    );
    await waitFor(() => expect(editors.list.length).toBeGreaterThan(0));
    // ラベル・リンク・表の注釈・配置の復元 effect が一巡するのを待つ
    await act(async () => {
      await Promise.resolve();
    });

    expect(container.textContent).not.toContain("Unsaved");

    await pressSave(container);
    expect(storage.saves).toEqual([]);
  });

  it("付加情報を持たないノートを開いて何もしない → 書き込みが 0 回。未保存にならない", async () => {
    const doc = docWithoutAnnotations();
    storage.files.set("n1", doc);
    const { container } = render(
      <SidePeek noteId="n1" cachedDoc={doc} onClose={() => {}} onNavigate={() => {}} inline />,
      { wrapper: Wrap },
    );
    await waitFor(() => expect(editors.list.length).toBeGreaterThan(0));
    await act(async () => {
      await Promise.resolve();
    });

    expect(container.textContent).not.toContain("Unsaved");

    await pressSave(container);
    expect(storage.saves).toEqual([]);
  });

  it("アプリの外で作られた表入りのノートを開いて何もしない → 書き込みが 0 回。未保存にならない", async () => {
    // エディタが表を完全な形に直し、行の identity も振る。ファイルの形とは違うが、
    // 利用者は何も変えていないので書かない（書くと更新日時が進み、ホームに「更新」の行が出る）
    editors.normalize = normalizeTablesLikeBlockNote;
    const doc = docWithShortFormTable();
    storage.files.set("n1", doc);
    const { container } = render(
      <SidePeek noteId="n1" cachedDoc={doc} onClose={() => {}} onNavigate={() => {}} inline />,
      { wrapper: Wrap },
    );
    await waitFor(() => expect(editors.list.length).toBeGreaterThan(0));
    await act(async () => {
      await Promise.resolve();
    });

    expect(container.textContent).not.toContain("Unsaved");

    await pressSave(container);
    expect(storage.saves).toEqual([]);
  });

  it("表の行の identity を揃える書き換えが変更通知を出しても、開いただけでは未保存にならない", async () => {
    // 実物の BlockNote は、基準を取り直すときの行の identity の書き換えで onChange を同期的に
    // 呼ぶ。これを編集と取り違えると「未保存」が 3 秒出て消えていた（書き込みはしない）
    editors.normalize = normalizeTablesLikeBlockNote;
    editors.updateBlockNotifies = true;
    const doc = docWithShortFormTable();
    storage.files.set("n1", doc);
    const { container } = render(
      <SidePeek noteId="n1" cachedDoc={doc} onClose={() => {}} onNavigate={() => {}} inline />,
      { wrapper: Wrap },
    );
    await waitFor(() => expect(editors.list.length).toBeGreaterThan(0));
    await act(async () => {
      await Promise.resolve();
    });

    expect(container.textContent).not.toContain("Unsaved");

    // 開いたあとの編集は、これまでどおり未保存になり書き込む
    await typeInPeek("changed");
    expect(container.textContent).toContain("Unsaved");
    await pressSave(container);
    // 書き込みは版を刻む（crypto.subtle.digest で本文のハッシュを取る）のを待ってから行う。
    // digest はマイクロタスクでなく本物の非同期なので、負荷しだいで pressSave の待ちより遅れる。
    // 書き込みが来るまで待つ（他のテストと同じ）
    await waitFor(() => expect(storage.saves).toHaveLength(1));
  });

  it("アプリの外で作られた表入りのノートも、本文を変えれば書き込む。表は直した形で入る", async () => {
    editors.normalize = normalizeTablesLikeBlockNote;
    const doc = docWithShortFormTable();
    storage.files.set("n1", doc);
    const { container } = render(
      <SidePeek noteId="n1" cachedDoc={doc} onClose={() => {}} onNavigate={() => {}} inline />,
      { wrapper: Wrap },
    );
    await waitFor(() => expect(editors.list.length).toBeGreaterThan(0));
    const entry = editors.list[editors.list.length - 1];
    entry.editor.document = [paragraph("変えた"), ...entry.editor.document.slice(1)];
    await act(async () => {
      entry.onChange?.();
    });

    await pressSave(container);
    await waitFor(() => expect(storage.saves).toHaveLength(1));
    const table = storage.saves[0].pages[0].blocks[1];
    expect(table.content.columnWidths).toEqual([null, null]);
    expect(table.content.rows[1].cells[0].type).toBe("tableCell");
    // 行の identity も一緒に書かれる（見出しの行は除く）
    expect(table.content.rows[1].cells[0].content[0].styles.tableRowIdentity).toMatch(/^row_/);
  });

  it("開いたあと本文を 1 文字変えると書き込む。更新日時が進む", async () => {
    const doc = docWithoutAnnotations();
    storage.files.set("n1", doc);
    const { container } = render(
      <SidePeek noteId="n1" cachedDoc={doc} onClose={() => {}} onNavigate={() => {}} inline />,
      { wrapper: Wrap },
    );
    await waitFor(() => expect(editors.list.length).toBeGreaterThan(0));
    await typeInPeek("変えた");

    await pressSave(container);
    await waitFor(() => expect(storage.saves).toHaveLength(1));
    expect(storage.saves[0].modifiedAt).not.toBe(doc.modifiedAt);
  });

  it("変えて保存したあと、何もしないでもう一度保存を呼んでも 2 回目は書かない", async () => {
    const doc = docWithoutAnnotations();
    storage.files.set("n1", doc);
    const { container } = render(
      <SidePeek noteId="n1" cachedDoc={doc} onClose={() => {}} onNavigate={() => {}} inline />,
      { wrapper: Wrap },
    );
    await waitFor(() => expect(editors.list.length).toBeGreaterThan(0));
    await typeInPeek("変えた");
    await pressSave(container);
    await waitFor(() => expect(storage.saves).toHaveLength(1));

    await pressSave(container);
    await act(async () => {
      await Promise.resolve();
    });
    expect(storage.saves).toHaveLength(1);
  });

  it("変えて、元に戻してから保存すると書かない（保存される形が同じ）", async () => {
    const doc = docWithoutAnnotations();
    storage.files.set("n1", doc);
    const { container } = render(
      <SidePeek noteId="n1" cachedDoc={doc} onClose={() => {}} onNavigate={() => {}} inline />,
      { wrapper: Wrap },
    );
    await waitFor(() => expect(editors.list.length).toBeGreaterThan(0));
    await typeInPeek("変えた");
    await typeInPeek("本文"); // 元のテキストへ戻す

    await pressSave(container);
    await act(async () => {
      await Promise.resolve();
    });
    expect(storage.saves).toEqual([]);
  });

  it("この版が知らない欄と 2 ページ目を持つノートを開いて何もしない → 書き込みが 0 回。未保存にならない", async () => {
    const doc = docFromNewerApp();
    storage.files.set("n1", doc);
    const { container } = render(
      <SidePeek noteId="n1" cachedDoc={doc} onClose={() => {}} onNavigate={() => {}} inline />,
      { wrapper: Wrap },
    );
    await waitFor(() => expect(editors.list.length).toBeGreaterThan(0));
    await act(async () => {
      await Promise.resolve();
    });

    expect(container.textContent).not.toContain("Unsaved");

    await pressSave(container);
    expect(storage.saves).toEqual([]);
  });

  it("本文を変えて保存しても、この版が知らない欄と 2 ページ目は残る", async () => {
    const doc = docFromNewerApp();
    const original = structuredClone(doc) as unknown as Record<string, any>;
    storage.files.set("n1", doc);
    const { container } = render(
      <SidePeek noteId="n1" cachedDoc={doc} onClose={() => {}} onNavigate={() => {}} inline />,
      { wrapper: Wrap },
    );
    await waitFor(() => expect(editors.list.length).toBeGreaterThan(0));
    await typeInPeek("変えた");

    await pressSave(container);
    await waitFor(() => expect(storage.saves).toHaveLength(1));
    const saved = storage.saves[0];
    // 編集は保存されている
    expect(saved.pages[0].blocks[0].content[0].text).toBe("変えた");
    expect(saved.modifiedAt).not.toBe(original.modifiedAt);
    // 知らない欄と 2 ページ目は、読み込んだときのまま
    expect(saved.relations).toEqual(original.relations);
    expect(saved.pages[0].rowNotes).toEqual(original.pages[0].rowNotes);
    expect(saved.pages).toHaveLength(2);
    expect(saved.pages[1]).toEqual(original.pages[1]);

    // もう一度保存を呼んでも、2 回目は書かない（保存した形と同じ）
    await pressSave(container);
    await act(async () => {
      await Promise.resolve();
    });
    expect(storage.saves).toHaveLength(1);
  });
});

// ピークの保存もメインエディタと同じく版（リビジョン）を刻む。編集の履歴と、ホームの「更新」
// （人が書き換えた日。索引の editedAt は版から作る）にピークでの編集も載せるため
describe("SidePeek: ピークの保存も版を刻む", () => {
  it("本文を変えて保存すると人の編集の版が 1 件付く。続けて変えて保存すると前の版を消さずに 2 件目が付く", async () => {
    const doc = docWithoutAnnotations();
    storage.files.set("n1", doc);
    const { container } = render(
      <SidePeek noteId="n1" cachedDoc={doc} onClose={() => {}} onNavigate={() => {}} inline />,
      { wrapper: Wrap },
    );
    await waitFor(() => expect(editors.list.length).toBeGreaterThan(0));

    await typeInPeek("1 回目");
    await pressSave(container);
    await waitFor(() => expect(storage.saves).toHaveLength(1));
    const first = storage.saves[0].documentProvenance;
    expect(first.revisions).toHaveLength(1);
    const firstActivity = first.activities.find((a: any) => a.id === first.revisions[0].wasGeneratedBy);
    expect(firstActivity.type).toBe("human_edit");

    await typeInPeek("2 回目");
    await pressSave(container);
    await waitFor(() => expect(storage.saves).toHaveLength(2));
    const second = storage.saves[1].documentProvenance;
    expect(second.revisions).toHaveLength(2);
    expect(second.revisions[1].wasDerivedFrom).toBe(second.revisions[0].id);
    expect(second.revisions[0].id).toBe(first.revisions[0].id);
  });

  it("版を刻んで保存したあと、何もしないで保存を呼んでも書かない（刻んだ版で基準がずれない）", async () => {
    const doc = docWithoutAnnotations();
    storage.files.set("n1", doc);
    const { container } = render(
      <SidePeek noteId="n1" cachedDoc={doc} onClose={() => {}} onNavigate={() => {}} inline />,
      { wrapper: Wrap },
    );
    await waitFor(() => expect(editors.list.length).toBeGreaterThan(0));
    await typeInPeek("変えた");
    await pressSave(container);
    await waitFor(() => expect(storage.saves).toHaveLength(1));
    expect(storage.saves[0].documentProvenance.revisions).toHaveLength(1);

    await pressSave(container);
    await act(async () => {
      await Promise.resolve();
    });
    expect(storage.saves).toHaveLength(1);
    expect(container.textContent).not.toContain("Unsaved");
  });
});
