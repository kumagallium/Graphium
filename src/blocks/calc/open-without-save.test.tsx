// @vitest-environment jsdom
// ノートを開いただけで、計算ブロックが本文を書き換えない。
// データ表の中身は後から届く。届く前に評価すると「表が見つかりません」を答えとして保存し、
// 届いたあとに正しい答えでもう一度保存していた（利用者は何も編集していないのに版が 2 つ増える）

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, configure, render, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { LocaleProvider } from "../../i18n";
import { SandboxEditor } from "../../base/editor";
import { AiAssistantProvider } from "../../features/ai-assistant/store";
import { LabelStoreProvider } from "../../features/context-label/store";
import { LinkStoreProvider } from "../../features/block-link/store";
import { TableMetaStoreProvider, useTableMetaStore } from "../../features/table-meta/store";
import { primeAssetText, clearAssetTextCache } from "../../features/data-import/asset-text";
import type { TableSource } from "../../lib/document-types";
import { DiagramAutoLoadContext } from "../diagram/auto-load";
import { dataTableBlock } from "../data-table";
import { clearDataTableCache } from "../data-table/data";
import * as storageRegistry from "../../lib/storage/registry";
import { serializeDataTableSource } from "../data-table/source";
import { calcBlock } from "./index";
import { publishTableColumns } from "./table-scope";
import { __resetCalcEvalForTest } from "./eval-client";
import { toWireView, type CalcEvalRequest } from "./eval-wire";
import { loadMathJs } from "./mathjs-loader";
import { buildCalcView } from "./table-view";
import { pendingDataTableNames, shouldWaitForTables } from "./stale-results";

vi.setConfig({ testTimeout: 30_000 });
configure({ asyncUtilTimeout: 15_000 });
beforeAll(() => loadMathJs(), 60_000);

class FakeWorker {
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  terminated = false;
  constructor() {
    setTimeout(() => this.send({ type: "ready" }), 0);
  }
  send(data: unknown) {
    if (!this.terminated) this.onmessage?.({ data: structuredClone(data) });
  }
  postMessage(request: CalcEvalRequest) {
    const req = structuredClone(request);
    void buildCalcView(req.source, req.tables, req.rowNames, req.options).then((v) => this.send({ type: "result", id: req.id, view: toWireView(v) }));
  }
  terminate() {
    this.terminated = true;
  }
}

const dtSource: TableSource = {
  kind: "delimited-file",
  fileName: "oven-log.csv",
  fileId: "asset-1",
  importedAt: "2026-09-05T00:00:00.000Z",
  options: { headerRow: 1, endRow: 4, delimiter: "comma", collapseConsecutive: false },
};
const CSV = "time,temp_c\n00:00,180.0\n00:01,181.5\n00:02,183.0";
const dataTable = () => ({ id: "dt", type: "dataTable", props: { caption: "oven-log", source: serializeDataTableSource(dtSource) } });
const calc = (source: string, props: Record<string, string> = {}) => ({ id: "c", type: "calc", props: { source, scope: "note", ...props } });
const SOURCE = 'peak = max(col("oven-log", "temp_c"))';

let editor: any;
let store: ReturnType<typeof useTableMetaStore>;
let changes = 0;
// 素材の読み込みは、テストが決めるまで終わらせない（arrive で届く・failLoad で失敗する）
let rejectLoads: Array<(err: Error) => void> = [];
const failLoad = () =>
  act(async () => {
    for (const reject of rejectLoads.splice(0)) reject(new Error("unreadable"));
    await new Promise((r) => setTimeout(r, 50));
  });
function Host({ blocks }: { blocks: any[] }) {
  const s = useTableMetaStore();
  store = s;
  useEffect(() => {
    publishTableColumns(editor, s);
    return editor?.onEditorContentChange?.(() => {
      changes += 1;
      publishTableColumns(editor, s);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <SandboxEditor blocks={[calcBlock, dataTableBlock]} initialContent={blocks} onEditorReady={(e: any) => (editor = e)} />;
}
const mount = (blocks: any[]) =>
  render(
    <LocaleProvider>
      <AiAssistantProvider>
        <LabelStoreProvider>
          <LinkStoreProvider>
            <TableMetaStoreProvider>
              <DiagramAutoLoadContext.Provider value={true}>
                <Host blocks={blocks} />
              </DiagramAutoLoadContext.Provider>
            </TableMetaStoreProvider>
          </LinkStoreProvider>
        </LabelStoreProvider>
      </AiAssistantProvider>
    </LocaleProvider>,
  );
const results = (): string => editor.getBlock("c").props.results;
/** 計算ブロックが描かれてから、評価（200ms 後）と書き戻しが済むだけ待つ。初回の描画は 1 秒を超えることがある */
const settle = async () => {
  await waitFor(() => expect(document.querySelector('[data-test="calc-block"]')).toBeTruthy());
  await act(() => new Promise((r) => setTimeout(r, 1200)));
};
/** データ表の中身が届いたことにして、配り直す（ホストは到着の知らせで同じことをする） */
const arrive = () =>
  act(() => {
    primeAssetText("asset-1", CSV);
    publishTableColumns(editor, store);
  });

beforeEach(() => {
  clearAssetTextCache();
  clearDataTableCache();
  changes = 0;
  rejectLoads = [];
  vi.spyOn(storageRegistry, "getActiveProvider").mockReturnValue({
    getMediaBlobUrl: () => new Promise<string>((_, reject) => rejectLoads.push(reject)),
  } as never);
  vi.stubGlobal("Worker", FakeWorker);
});
afterEach(() => {
  cleanup();
  __resetCalcEvalForTest();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** 表が届いている状態で評価させて、保存される答えを得る */
async function savedAnswer(): Promise<string> {
  primeAssetText("asset-1", CSV);
  mount([dataTable(), calc(SOURCE)]);
  await waitFor(() => expect(results()).toContain("183"));
  const saved = results();
  cleanup();
  __resetCalcEvalForTest();
  clearAssetTextCache();
  clearDataTableCache();
  changes = 0;
  return saved;
}

describe("開いただけのノート", () => {
  it("データ表が届く前も届いたあとも、本文を書き換えない", async () => {
    const saved = await savedAnswer();
    mount([dataTable(), calc(SOURCE, { results: saved })]);
    await settle();
    // 届く前: 記録してある答えのまま（「表が見つかりません」を保存しない）
    expect(results()).toBe(saved);
    expect(changes).toBe(0);

    await arrive();
    await settle();
    // 届いたあと: 計算し直した答えは同じなので、書かない
    expect(results()).toBe(saved);
    expect(changes).toBe(0);
  });

  it("表が届いて答えが変わっていたら、新しい答えを書く", async () => {
    const saved = await savedAnswer();
    const older = saved.replace("183", "170");
    expect(older).not.toBe(saved);
    mount([dataTable(), calc(SOURCE, { results: older })]);
    await settle();
    expect(results()).toBe(older);
    await arrive();
    await waitFor(() => expect(results()).toBe(saved));
  });

  it("届く前に式を直したら、待たずに評価する", async () => {
    const saved = await savedAnswer();
    mount([dataTable(), calc(SOURCE, { results: saved })]);
    await settle();
    // 直した式も同じ表を読む。前の式の答えを、新しい式の答えのように見せ続けない
    act(() => void editor.updateBlock("c", { props: { source: 'low = min(col("oven-log", "temp_c"))' } }));
    await waitFor(() => expect(results()).toContain("error"));
    await arrive();
    await waitFor(() => expect(results()).toContain("180"));
  });

  it("素材が読めなかったら、待ち続けずに評価する", async () => {
    const saved = await savedAnswer();
    mount([dataTable(), calc(SOURCE, { results: saved })]);
    await settle();
    expect(results()).toBe(saved);
    await failLoad();
    await waitFor(() => expect(results()).toContain("error"));
  });

  it("記録してある答えが無ければ、待たずに評価する", async () => {
    mount([dataTable(), calc(SOURCE)]);
    await waitFor(() => expect(results()).toContain("error"));
    await arrive();
    await waitFor(() => expect(results()).toContain("183"));
  });
});

describe("待つかどうかの判定", () => {
  const tables = { 表1: { a: { values: [1] } } } as never;

  it("名前はあるのに中身が無いデータ表だけを、読み込み中とみなす", () => {
    const ids = { 表1: "t1", 記録: "d1", 別のデータ: "d2" };
    expect(pendingDataTableNames(ids, ["d1", "d2"], tables)).toEqual(["記録", "別のデータ"]);
    expect(pendingDataTableNames(ids, ["d1"], { ...(tables as object), 記録: {} } as never)).toEqual([]);
    // ふつうの表は、中身が無くても読み込み中ではない
    expect(pendingDataTableNames({ 表2: "t2" }, [], tables)).toEqual([]);
    // 一覧がまだ配られていないときは分からない
    expect(pendingDataTableNames(null, ["d1"], tables)).toEqual([]);
    expect(pendingDataTableNames(ids, null, tables)).toEqual([]);
    expect(pendingDataTableNames(ids, ["d1"], null)).toEqual([]);
  });

  it("式が読んでいる表が読み込み中で、開いたままのときだけ待つ", () => {
    const base = { untouched: true, hasSavedResults: true, manualRun: false, fullSource: 'col("記録","a")', pendingTables: ["記録"] };
    expect(shouldWaitForTables(base)).toBe(true);
    expect(shouldWaitForTables({ ...base, untouched: false })).toBe(false);
    expect(shouldWaitForTables({ ...base, hasSavedResults: false })).toBe(false);
    expect(shouldWaitForTables({ ...base, manualRun: true })).toBe(false);
    expect(shouldWaitForTables({ ...base, pendingTables: [] })).toBe(false);
    expect(shouldWaitForTables({ ...base, fullSource: "1 + 1" })).toBe(false);
  });
});
