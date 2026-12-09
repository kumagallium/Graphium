import { BASE_DOCUMENT_VERSION, MAX_DOCUMENT_VERSION } from "../../lib/document-version";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import { beginMaintenanceRun } from "./recorder";
import { deriveOperationStates, makeCopyKey, makeRunKey, operationKey } from "./run-format";
import { loadPageCopy, loadRecentRuns, saveRunMeta, writePageCopy } from "./run-store";
import { describeUndoImpact, undoMaintenanceOperation, type UndoExtras } from "./undo";
import { makeDoc, makeHost, makeOp, makeRun, UUID_A } from "./test-helpers";
import type { MaintenanceRunHandle } from "./recorder";
import { asMaintenanceStorage } from "./types";

type H = ReturnType<typeof makeHost>;

const textOf = (d: GraphiumDocument | undefined) =>
  (d?.pages[0].blocks[0] as unknown as { content: { text: string }[] }).content[0].text;

function makeExtras(over: Partial<UndoExtras> = {}) {
  return {
    getAuthor: vi.fn(async () => ({ email: "u@example.com" })),
    afterRestore: vi.fn(async () => {}),
    logUndone: vi.fn(async () => {}),
    ...over,
  };
}

/** 統合 1 件を記録つきで行う（target に本文を書き、sources をゴミ箱（merge_atoms はアーカイブ）へ） */
async function doMerge(
  h: H,
  targetId: string,
  sources: string[],
  next: GraphiumDocument,
  kind: "merge_topics" | "merge_atoms" = "merge_topics",
) {
  const run = await beginMaintenanceRun(h.host, { trigger: kind, actor: { via: "app" } });
  const op = await run.beginOperation({
    kind,
    subject: { wikiId: targetId, title: next.title },
    related: sources.map((id) => ({ wikiId: id, title: id, role: "absorbed" as const })),
  });
  try {
    await op.save(targetId, next);
    for (const s of sources) {
      if (kind === "merge_atoms") await op.archive(s);
      else await op.trash(s);
    }
  } finally {
    await op.end();
    await run.end();
  }
  return { runId: run.id, operationId: op.id };
}

const storageOf = (h: H) => asMaintenanceStorage(h.storage)!;
const allRuns = async (h: H) => (await loadRecentRuns(storageOf(h), { limit: 100 })).runs;
const stateOf = async (h: H, t: { runId: string; operationId: string }) =>
  deriveOperationStates(await allRuns(h), new Set()).get(operationKey(t.runId, t.operationId))?.state;

function setupMerge() {
  const h = makeHost();
  h.addPage("w1", makeDoc("統合先", "旧"));
  h.addPage("w2", makeDoc("吸収される", "x"));
  return h;
}

const openRuns: MaintenanceRunHandle[] = [];
afterEach(async () => {
  for (const r of openRuns.splice(0)) await r.end();
  vi.restoreAllMocks();
});

describe("話題の統合の取り消し", () => {
  it("残す側の内容と、吸収側のフラグが戻る。編集の記録は maintenance_undo", async () => {
    const h = setupMerge();
    const t = await doMerge(h, "w1", ["w2"], makeDoc("統合先", "新"));
    expect(textOf(h.pages.get("w1"))).toBe("新");
    expect(h.flags.get("w2")?.deletedAt).toBeTruthy();

    const extras = makeExtras();
    const out = await undoMaintenanceOperation(h.host, extras, t);

    expect(out.status).toBe("done");
    if (out.status !== "done") return;
    expect(out.restoredPages.map((p) => p.wikiId)).toEqual(["w1"]);
    expect(out.restoredFlags).toEqual([{ wikiId: "w2", flag: "deletedAt" }]);
    expect(out.failedPages).toEqual([]);
    expect(out.failedFlags).toEqual([]);
    expect(textOf(h.pages.get("w1"))).toBe("旧");
    expect(h.flags.get("w2")?.deletedAt).toBeNull();

    // 編集の記録: 人の操作 maintenance_undo が 1 件
    const prov = h.pages.get("w1")!.documentProvenance!;
    expect(prov.activities[prov.activities.length - 1]?.type).toBe("maintenance_undo");
    expect(extras.getAuthor).toHaveBeenCalledTimes(1);
    // 検索の取り直し・エディタの差し替えは戻したページごと
    expect(extras.afterRestore).toHaveBeenCalledTimes(1);
    expect(extras.afterRestore).toHaveBeenCalledWith("w1", expect.objectContaining({ title: "統合先" }));
    expect(extras.logUndone).toHaveBeenCalledWith(
      expect.objectContaining({ target: t, restoredPageCount: 1, failedCount: 0 }),
    );
    // 取り消し自身も 1 操作として記録され、元の操作は「取り消し済み」と導かれる
    const runs = await allRuns(h);
    expect(runs).toHaveLength(2);
    const undoRun = runs.find((r) => r.id === out.undoRunId)!;
    expect(undoRun.trigger).toBe("undo");
    expect(undoRun.operations[0]).toMatchObject({
      kind: "undo",
      status: "applied",
      undoOf: t,
      related: [{ wikiId: "w2", role: "absorbed" }],
    });
    expect(undoRun.operations[0].undoResult?.pages).toEqual([{ wikiId: "w1", ok: true }]);
    expect(undoRun.operations[0].pages).toHaveLength(1); // 取り消す前の内容も写しに残る
    expect(await stateOf(h, t)).toBe("undone");
  });

  it("merge_atoms のアーカイブも戻る", async () => {
    const h = setupMerge();
    const t = await doMerge(h, "w1", ["w2"], makeDoc("統合先", "新"), "merge_atoms");
    expect(h.flags.get("w2")?.archivedAt).toBeTruthy();
    const out = await undoMaintenanceOperation(h.host, makeExtras(), t);
    expect(out.status).toBe("done");
    expect(h.flags.get("w2")?.archivedAt).toBeNull();
  });

  it("洞察の統合: 本文が同じでも title と wikiMeta が戻る", async () => {
    const h = makeHost();
    const before = makeDoc("旧タイトル", "同じ本文", {
      wikiMeta: { kind: "atom", theme: "旧" } as never,
    });
    h.addPage("w1", before);
    h.addPage("w2", makeDoc("吸収", "x"));
    const next = makeDoc("新タイトル", "同じ本文", { wikiMeta: { kind: "atom", theme: "新" } as never });
    const t = await doMerge(h, "w1", ["w2"], next, "merge_atoms");
    expect(h.pages.get("w1")?.title).toBe("新タイトル");

    const out = await undoMaintenanceOperation(h.host, makeExtras(), t);

    expect(out.status).toBe("done");
    expect(h.pages.get("w1")?.title).toBe("旧タイトル");
    expect((h.pages.get("w1")?.wikiMeta as unknown as { theme: string }).theme).toBe("旧");
  });
});

describe("一部が戻せないとき", () => {
  it("吸収側が完全削除済みなら、その分だけ失敗を書き、状態は一部だけ取り消し済み", async () => {
    const h = setupMerge();
    h.addPage("w3", makeDoc("吸収 2", "x"));
    const t = await doMerge(h, "w1", ["w2", "w3"], makeDoc("統合先", "新"));
    h.flags.delete("w3"); // 完全削除（索引から消える）
    h.pages.delete("w3");

    const out = await undoMaintenanceOperation(h.host, makeExtras(), t);

    expect(out.status).toBe("done");
    if (out.status !== "done") return;
    expect(out.restoredFlags).toEqual([{ wikiId: "w2", flag: "deletedAt" }]);
    expect(out.failedFlags).toEqual([{ wikiId: "w3", flag: "deletedAt", reason: "not_in_index" }]);
    expect(textOf(h.pages.get("w1"))).toBe("旧");
    expect(await stateOf(h, t)).toBe("undo_partial");
  });

  it("残す側のページが完全削除されていれば、そのページは失敗にして先へ進む", async () => {
    const h = setupMerge();
    const t = await doMerge(h, "w1", ["w2"], makeDoc("統合先", "新"));
    h.pages.delete("w1");

    const out = await undoMaintenanceOperation(h.host, makeExtras(), t);

    if (out.status !== "done") throw new Error("done のはず");
    expect(out.failedPages).toEqual([{ wikiId: "w1", title: "統合先", reason: "missing" }]);
    expect(out.restoredFlags).toHaveLength(1); // フラグは戻る
    expect(await stateOf(h, t)).toBe("undo_partial");
  });

  it("現在のページが新しい版の番号なら、そのページは戻さず失敗にする（関所）", async () => {
    const h = setupMerge();
    const t = await doMerge(h, "w1", ["w2"], makeDoc("統合先", "新"));
    const newer = { ...h.pages.get("w1")!, version: MAX_DOCUMENT_VERSION + 1 } as unknown as GraphiumDocument;
    h.pages.set("w1", newer);

    const out = await undoMaintenanceOperation(h.host, makeExtras(), t);

    if (out.status !== "done") throw new Error("done のはず");
    expect(out.failedPages).toEqual([{ wikiId: "w1", title: "統合先", reason: "newer_version" }]);
    expect(h.pages.get("w1")).toBe(newer);
  });

  it("控えが新しい版の番号なら、そのページは戻さず失敗にする（関所）", async () => {
    const h = setupMerge();
    const t = await doMerge(h, "w1", ["w2"], makeDoc("統合先", "新"));
    // 控えを、新しい版のアプリが残したものに差し替える
    const copyKey = (await allRuns(h)).flatMap((r) => r.operations).find((o) => o.id === t.operationId)!.pages[0].copyKey;
    const copy = (await loadPageCopy(storageOf(h), copyKey))!;
    await writePageCopy(storageOf(h), copyKey, {
      ...copy,
      doc: { ...copy.doc, version: MAX_DOCUMENT_VERSION + 1 } as unknown as typeof copy.doc,
    });
    const before = h.pages.get("w1");
    vi.mocked(h.host.saveWikiFile).mockClear();

    const out = await undoMaintenanceOperation(h.host, makeExtras(), t);

    if (out.status !== "done") throw new Error("done のはず");
    expect(out.failedPages).toEqual([{ wikiId: "w1", title: "統合先", reason: "newer_version" }]);
    expect(h.pages.get("w1")).toBe(before);
    expect(h.host.saveWikiFile).not.toHaveBeenCalled();
  });

  it("人がすでに手で戻していたフラグは触らない（失敗にもしない）", async () => {
    const h = setupMerge();
    const t = await doMerge(h, "w1", ["w2"], makeDoc("統合先", "新"));
    h.flags.get("w2")!.deletedAt = null; // 人がゴミ箱から戻した

    const out = await undoMaintenanceOperation(h.host, makeExtras(), t);

    if (out.status !== "done") throw new Error("done のはず");
    expect(h.host.restoreWikiFlag).not.toHaveBeenCalled();
    expect(out.failedFlags).toEqual([]);
    expect(await stateOf(h, t)).toBe("undone");
  });

  it("フラグが別の値に変わっていたら触らず失敗にする", async () => {
    const h = setupMerge();
    const t = await doMerge(h, "w1", ["w2"], makeDoc("統合先", "新"));
    h.flags.get("w2")!.deletedAt = "2099-01-01T00:00:00.000Z"; // 人があとからもう一度ゴミ箱へ

    const out = await undoMaintenanceOperation(h.host, makeExtras(), t);

    if (out.status !== "done") throw new Error("done のはず");
    expect(h.host.restoreWikiFlag).not.toHaveBeenCalled();
    expect(out.failedFlags).toEqual([{ wikiId: "w2", flag: "deletedAt", reason: "flag_changed" }]);
  });

  it("途中で保存が失敗しても例外にせず、そのページを失敗にして結果に書く", async () => {
    const h = makeHost();
    h.addPage("w1", makeDoc("A", "旧A"));
    const run = await beginMaintenanceRun(h.host, { trigger: "rebuild_topics", actor: { via: "app" } });
    const o1 = await run.beginOperation({ kind: "regenerate", subject: { wikiId: "w1", title: "A" } });
    await o1.save("w1", makeDoc("A", "新A"));
    await o1.end();
    await run.end();

    // 取り消し中、保存は常に false
    h.host.saveWikiFile.mockImplementation(async () => false);
    const out = await undoMaintenanceOperation(h.host, makeExtras(), {
      runId: run.id,
      operationId: o1.id,
    });
    if (out.status !== "done") throw new Error("done のはず");
    expect(out.failedPages.map((p) => p.wikiId)).toEqual(["w1"]);
    expect(out.failedPages[0].reason).toContain("error");
    expect(textOf(h.pages.get("w1"))).toBe("新A");
    expect(await stateOf(h, { runId: run.id, operationId: o1.id })).toBe("undo_partial");
  });
});

describe("取り消しの取り消し", () => {
  it("ページとフラグが再び戻り、そのあとにもう一度元の操作を取り消せる", async () => {
    const h = setupMerge();
    const t = await doMerge(h, "w1", ["w2"], makeDoc("統合先", "新"));

    const u1 = await undoMaintenanceOperation(h.host, makeExtras(), t);
    if (u1.status !== "done") throw new Error("u1");
    expect(textOf(h.pages.get("w1"))).toBe("旧");
    expect(h.flags.get("w2")?.deletedAt).toBeNull();

    // 取り消しを取り消す: 統合後の内容とゴミ箱が戻る
    const uu = await undoMaintenanceOperation(h.host, makeExtras(), {
      runId: u1.undoRunId,
      operationId: u1.undoOperationId,
    });
    expect(uu.status).toBe("done");
    expect(textOf(h.pages.get("w1"))).toBe("新");
    expect(h.flags.get("w2")?.deletedAt).toBeTruthy();
    expect(await stateOf(h, t)).toBe("applied");

    // そのあとの再取り消し（ゴミ箱の時刻は作り直されているが、鎖から導いて動かす）
    const again = await undoMaintenanceOperation(h.host, makeExtras(), t);
    if (again.status !== "done") throw new Error(`again: ${JSON.stringify(again)}`);
    expect(again.failedFlags).toEqual([]);
    expect(textOf(h.pages.get("w1"))).toBe("旧");
    expect(h.flags.get("w2")?.deletedAt).toBeNull();
    expect(await stateOf(h, t)).toBe("undone");
  });

  it("取り消し済みの操作は断る", async () => {
    const h = setupMerge();
    const t = await doMerge(h, "w1", ["w2"], makeDoc("統合先", "新"));
    await undoMaintenanceOperation(h.host, makeExtras(), t);
    const again = await undoMaintenanceOperation(h.host, makeExtras(), t);
    expect(again).toEqual({ status: "refused", refusal: { code: "already_undone" } });
  });
});

describe("取り消せない場合", () => {
  it("より新しい有効な操作が同じページに関わっていれば断り、妨げる操作を返す", async () => {
    const h = setupMerge();
    h.addPage("w3", makeDoc("吸収 3", "x"));
    const t1 = await doMerge(h, "w1", ["w2"], makeDoc("統合先", "一"));
    const t2 = await doMerge(h, "w1", ["w3"], makeDoc("統合先", "二"));

    const out = await undoMaintenanceOperation(h.host, makeExtras(), t1);

    expect(out.status).toBe("refused");
    if (out.status !== "refused" || out.refusal.code !== "blocked") throw new Error("blocked のはず");
    expect(out.refusal.blockers.map((b) => b.operationId)).toEqual([t2.operationId]);
    expect(textOf(h.pages.get("w1"))).toBe("二"); // 何も変えていない
    // 見積もりも同じ判定
    const impact = await describeUndoImpact(h.host, await allRuns(h), t1);
    expect(impact.canUndo).toBe(false);
    expect(impact.refusal?.code).toBe("blocked");
    // 新しいほうは取り消せる
    expect((await undoMaintenanceOperation(h.host, makeExtras(), t2)).status).toBe("done");
    // 新しい順に巻き戻せば、古いほうも取り消せる
    expect((await undoMaintenanceOperation(h.host, makeExtras(), t1)).status).toBe("done");
  });

  it("対象の操作が無い（期限切れ）・写しが読めない", async () => {
    const h = setupMerge();
    const t = await doMerge(h, "w1", ["w2"], makeDoc("統合先", "新"));
    expect(
      await undoMaintenanceOperation(h.host, makeExtras(), { runId: t.runId, operationId: "nope" }),
    ).toEqual({ status: "refused", refusal: { code: "not_found" } });

    const [copyKey] = [...h.storage.store.keys()].filter((k) => k.startsWith("maint-copy-"));
    h.storage.store.delete(copyKey);
    const out = await undoMaintenanceOperation(h.host, makeExtras(), t);
    expect(out).toEqual({
      status: "refused",
      refusal: { code: "copy_unreadable", copyKeys: [copyKey] },
    });
    expect(textOf(h.pages.get("w1"))).toBe("新");
  });

  it("いま動いている実行の操作は断る", async () => {
    const h = setupMerge();
    const run = await beginMaintenanceRun(h.host, { trigger: "merge_topics", actor: { via: "app" } });
    openRuns.push(run);
    const op = await run.beginOperation({ kind: "merge_topics", subject: { wikiId: "w1", title: "x" } });
    await op.save("w1", makeDoc("統合先", "新"));

    const out = await undoMaintenanceOperation(h.host, makeExtras(), { runId: run.id, operationId: op.id });
    expect(out).toEqual({ status: "refused", refusal: { code: "in_progress" } });
    await op.end();
  });

  it("同じ操作の取り消しが同時に 2 つ走らない", async () => {
    const h = setupMerge();
    const t = await doMerge(h, "w1", ["w2"], makeDoc("統合先", "新"));
    const extras = makeExtras({
      getAuthor: vi.fn(async () => {
        await new Promise((r) => setTimeout(r, 10));
        return {};
      }),
    });

    const results = await Promise.all([
      undoMaintenanceOperation(h.host, extras, t),
      undoMaintenanceOperation(h.host, extras, t),
    ]);

    const statuses = results.map((x) => (x.status === "done" ? "done" : x.refusal.code));
    expect(statuses.sort()).toEqual(["done", "in_progress"]);
    expect((await allRuns(h)).filter((r) => r.trigger === "undo")).toHaveLength(1);
  });

  it("取り消し自身の記録が書けないなら、ページにもフラグにも触らず断る", async () => {
    const h = setupMerge();
    const t = await doMerge(h, "w1", ["w2"], makeDoc("統合先", "新"));
    const writeSpy = vi
      .spyOn(h.storage as { writeAppData: (k: string, v: string) => Promise<void> }, "writeAppData")
      .mockRejectedValue(new Error("disk"));
    const out = await undoMaintenanceOperation(h.host, makeExtras(), t);
    writeSpy.mockRestore();
    expect(out.status).toBe("refused");
    expect(textOf(h.pages.get("w1"))).toBe("新");
    expect(h.flags.get("w2")?.deletedAt).toBeTruthy();
  });

  it("ストレージが非対応なら断る", async () => {
    const h = setupMerge();
    h.host.provider = () => ({}) as never;
    const out = await undoMaintenanceOperation(h.host, makeExtras(), { runId: "x", operationId: "y" });
    expect(out).toEqual({ status: "refused", refusal: { code: "unsupported" } });
  });
});

describe("中断された操作", () => {
  /** 落ちた実行を直接組み立てる（フラグの記録は欠けている） */
  async function setupInterrupted(h: H) {
    const startedAt = new Date(Date.UTC(2026, 9, 1, 0, 0, 0));
    const runKey = makeRunKey(startedAt, UUID_A);
    const copyKey = makeCopyKey(runKey, 0);
    const st = storageOf(h);
    const { documentProvenance: _p, ...copyDoc } = makeDoc("統合先", "旧");
    void _p;
    await writePageCopy(st, copyKey, {
      formatVersion: 1,
      runId: runKey,
      operationId: "o1",
      wikiId: "w1",
      capturedAt: startedAt.toISOString(),
      doc: copyDoc,
    });
    await saveRunMeta(
      st,
      makeRun(runKey, [
        makeOp({
          id: "o1",
          status: "running",
          startedAt: startedAt.toISOString(),
          subject: { wikiId: "w1", title: "統合先" },
          related: [
            { wikiId: "w2", title: "吸収された", role: "absorbed" },
            { wikiId: "w3", title: "前から捨てていた", role: "absorbed" },
          ],
          pages: [{ wikiId: "w1", title: "統合先", copyKey }],
        }),
      ]),
    );
    return { runId: runKey, operationId: "o1" };
  }

  it("導出上は interrupted。開始以降に立ったフラグだけを補って戻す", async () => {
    const h = makeHost();
    h.addPage("w1", makeDoc("統合先", "新"));
    h.addPage("w2", makeDoc("吸収された", "x"), { deletedAt: "2026-10-01T00:05:00.000Z" });
    h.addPage("w3", makeDoc("前から捨てていた", "x"), { deletedAt: "2026-09-01T00:00:00.000Z" });
    const t = await setupInterrupted(h);
    expect(await stateOf(h, t)).toBe("interrupted");

    const impact = await describeUndoImpact(h.host, await allRuns(h), t);
    expect(impact.canUndo).toBe(true);
    expect(impact.flags.map((f) => f.wikiId)).toEqual(["w2"]);

    const out = await undoMaintenanceOperation(h.host, makeExtras(), t);

    if (out.status !== "done") throw new Error(JSON.stringify(out));
    expect(textOf(h.pages.get("w1"))).toBe("旧");
    expect(h.flags.get("w2")?.deletedAt).toBeNull();
    expect(h.flags.get("w3")?.deletedAt).toBe("2026-09-01T00:00:00.000Z"); // 開始より前のものは触らない
    expect(await stateOf(h, t)).toBe("undone");
  });
});

describe("やり直し", () => {
  it("すでに写しと同じ内容のページは書かない（二重に書かない）", async () => {
    const h = setupMerge();
    h.addPage("w3", makeDoc("吸収 2", "x"));
    const t = await doMerge(h, "w1", ["w2", "w3"], makeDoc("統合先", "新"));
    h.flags.delete("w3");
    h.pages.delete("w3");

    const first = await undoMaintenanceOperation(h.host, makeExtras(), t);
    expect(first.status).toBe("done");
    expect(await stateOf(h, t)).toBe("undo_partial");
    const savesAfterFirst = h.host.saveWikiFile.mock.calls.length;
    const extras = makeExtras();

    const second = await undoMaintenanceOperation(h.host, extras, t);

    if (second.status !== "done") throw new Error(JSON.stringify(second));
    expect(h.host.saveWikiFile.mock.calls.length).toBe(savesAfterFirst); // 保存は増えない
    expect(second.restoredPages).toEqual([]);
    expect(second.unchangedPages.map((p) => p.wikiId)).toEqual(["w1"]);
    expect(extras.afterRestore).not.toHaveBeenCalled();
    expect(textOf(h.pages.get("w1"))).toBe("旧");
  });
});

describe("フラグを戻したはずが、あとから上書きされて効かなかったとき", () => {
  // 実機で起きた形: 取り消しがゴミ箱から戻した直後は戻って見えるが、別の処理（索引の組み直し）が
  // 古いフラグを付け直した。取り消しは終わりに索引を読み直して「戻せなかった」と記録する。
  // その記録を信用してしまうと、やり直しが「フラグが変わっている」で通らなくなる
  it("戻せなかったと記録されたフラグは、やり直しでもう一度戻せる", async () => {
    const h = setupMerge();
    const t = await doMerge(h, "w1", ["w2"], makeDoc("統合先", "新"));
    const trashedAt = h.host.getIndexFlags("w2")!.deletedAt;
    expect(trashedAt).toBeTruthy();

    // 1 回目: 戻す処理は効き、取り消しは「変わった」と記録する。その記録を書いている最中に、
    // 別の処理が古いフラグを付け直す（記録には「戻した」が残り、実際は戻っていない）
    const realRestore = h.host.restoreWikiFlag.getMockImplementation()!;
    let armed = false;
    h.host.restoreWikiFlag.mockImplementationOnce(async (id, flag) => {
      await realRestore(id, flag);
      armed = true;
    });
    const realWrite = h.storage.writeAppData.bind(h.storage);
    vi.spyOn(h.storage, "writeAppData").mockImplementation(async (key: string, data: unknown) => {
      await realWrite(key, data);
      if (armed) {
        armed = false;
        h.flags.set("w2", { deletedAt: trashedAt, archivedAt: null });
      }
    });
    const first = await undoMaintenanceOperation(h.host, makeExtras(), t);
    // 記録には「戻した」という変化が残っている（これを信用するとやり直しが通らない）
    const undoOps = (await allRuns(h)).flatMap((r) => r.operations).filter((o) => o.kind === "undo");
    expect(undoOps[0].flags).toEqual([
      { wikiId: "w2", flag: "deletedAt", before: trashedAt, after: null },
    ]);
    if (first.status !== "done") throw new Error(JSON.stringify(first));
    expect(h.host.getIndexFlags("w2")?.deletedAt).toBe(trashedAt); // 効いていない
    expect(first.failedFlags.map((f) => f.wikiId)).toEqual(["w2"]);
    expect(await stateOf(h, t)).toBe("undo_partial");

    // 2 回目（やり直し）: 今度は戻る
    const second = await undoMaintenanceOperation(h.host, makeExtras(), t);
    if (second.status !== "done") throw new Error(JSON.stringify(second));
    expect(second.failedFlags).toEqual([]);
    expect(h.host.getIndexFlags("w2")?.deletedAt).toBeNull();
    expect(await stateOf(h, t)).toBe("undone");
  });
});

describe("describeUndoImpact", () => {
  it("操作のあとの編集の回数・記録に残らない変更・照合の結果・完全削除を返す", async () => {
    const h = makeHost();
    h.addPage("w1", makeDoc("A", "旧", { wikiMeta: { kind: "atom" } as never }));
    h.addPage("w2", makeDoc("B", "旧"));
    h.addPage("w3", makeDoc("C", "旧"));
    const run = await beginMaintenanceRun(h.host, { trigger: "rebuild_topics", actor: { via: "app" } });
    const op = await run.beginOperation({ kind: "regenerate" });
    for (const id of ["w1", "w2", "w3"]) await op.save(id, makeDoc(id, "新"));
    await op.end();
    await run.end();
    const t = { runId: run.id, operationId: op.id };

    const later = "2099-01-01T00:00:00.000Z";
    const rev = (n: number) => ({
      id: `rev-${n}`,
      savedAt: later,
      summary: {},
      contentHash: "h",
      wasGeneratedBy: "e",
    });
    // w1: 2 回編集され、照合の結果もついた
    h.pages.set(
      "w1",
      makeDoc("w1", "新", {
        modifiedAt: later,
        wikiMeta: { kind: "atom", sourceCheck: { checkedAt: later } } as never,
        documentProvenance: { revisions: [rev(1), rev(2)], activities: [], agents: [] } as never,
      }),
    );
    // w2: 記録に残らない変更（modifiedAt だけ進んでいる）
    h.pages.set("w2", makeDoc("w2", "新", { modifiedAt: later }));
    // w3: 完全削除
    h.pages.delete("w3");

    const impact = await describeUndoImpact(h.host, await allRuns(h), t);

    expect(impact.canUndo).toBe(true);
    const by = Object.fromEntries(impact.pages.map((p) => [p.wikiId, p]));
    expect(by.w1).toMatchObject({ editsAfter: 2, untrackedChange: false, checksAlsoRevert: true, deleted: false });
    expect(by.w2).toMatchObject({ editsAfter: 0, untrackedChange: true, checksAlsoRevert: false });
    expect(by.w3).toMatchObject({ deleted: true });
  });

  it("取り消しと取り消しの取り消しを繰り返しただけでは「編集された」と数えない", async () => {
    // 実機で、統合 → 取り消し → 取り消しの取り消しのあと、もう一度取り消そうとすると
    // 「この操作のあとに 3 回編集されています」と出た。数えていたのは取り消し自身が刻んだ版だった
    const h = setupMerge();
    // 版の時刻（recordRevision は実時計）と操作の時刻を同じ時計にそろえる。本番はどちらも実時計
    h.host.now.mockImplementation(() => new Date());
    const pause = () => new Promise((r) => setTimeout(r, 5));
    const t = await doMerge(h, "w1", ["w2"], makeDoc("統合先", "新"));
    await pause();
    const undo1 = await undoMaintenanceOperation(h.host, makeExtras(), t);
    if (undo1.status !== "done") throw new Error(JSON.stringify(undo1));
    await pause();
    const redo = await undoMaintenanceOperation(h.host, makeExtras(), {
      runId: undo1.undoRunId,
      operationId: undo1.undoOperationId,
    });
    if (redo.status !== "done") throw new Error(JSON.stringify(redo));
    await pause();
    expect(await stateOf(h, t)).toBe("applied");
    // 取り消しが刻んだ版（maintenance_undo）がページに残っていること（数えられる候補がある）
    expect((h.pages.get("w1")!.documentProvenance?.revisions ?? []).length).toBeGreaterThanOrEqual(2);

    const impact = await describeUndoImpact(h.host, await allRuns(h), t);

    expect(impact.canUndo).toBe(true);
    expect(impact.pages[0]).toMatchObject({ wikiId: "w1", editsAfter: 0, untrackedChange: false });
  });

  it("フラグの対象が索引に無いと restorable: false", async () => {
    const h = setupMerge();
    const t = await doMerge(h, "w1", ["w2"], makeDoc("統合先", "新"));
    h.flags.delete("w2");
    const impact = await describeUndoImpact(h.host, await allRuns(h), t);
    expect(impact.canUndo).toBe(true);
    expect(impact.flags).toEqual([{ wikiId: "w2", flag: "deletedAt", title: "w2", restorable: false }]);
  });

  it("書き込みをしない（見積もりは読むだけ）", async () => {
    const h = setupMerge();
    const t = await doMerge(h, "w1", ["w2"], makeDoc("統合先", "新"));
    const runs = await allRuns(h);
    const keysBefore = [...h.storage.store.keys()].sort();
    const saves = h.host.saveWikiFile.mock.calls.length;
    await describeUndoImpact(h.host, runs, t);
    expect([...h.storage.store.keys()].sort()).toEqual(keysBefore);
    expect(h.host.saveWikiFile.mock.calls.length).toBe(saves);
  });
});

describe("describeUndoImpact: 未保存の編集の書き出し", () => {
  it("ページを読む前に flushEditors を待つ（排他は取らない）", async () => {
    const h = setupMerge();
    const t = await doMerge(h, "w1", ["w2"], makeDoc("統合先", "新"));
    const runs = await allRuns(h);
    h.host.flushEditors.mockClear();
    h.host.loadWikiDocFresh.mockClear();
    const order: string[] = [];
    h.host.flushEditors.mockImplementation(async (id: string) => {
      order.push(`flush:${id}`);
    });
    const load = h.host.loadWikiDocFresh.getMockImplementation()!;
    h.host.loadWikiDocFresh.mockImplementation(async (id: string) => {
      order.push(`load:${id}`);
      return load(id);
    });
    await describeUndoImpact(h.host, runs, t);
    expect(order).toEqual(["flush:w1", "load:w1"]);
  });
});

describe("壊れた記録が混ざっていても", () => {
  it("壊れた要素を持つ実行が 1 件あっても、他の実行の一覧・妨げの判定・取り消しが動く", async () => {
    const h = setupMerge();
    const t = await doMerge(h, "w1", ["w2"], makeDoc("統合先", "新"));
    // 壊れた実行（related に null・pages の copyKey が無い）を、新しい時刻のキーで足す
    const badKey = makeRunKey(new Date(Date.UTC(2099, 0, 1)), "99999999-2222-3333-4444-555555555555");
    h.storage.store.set(
      badKey,
      makeRun(badKey, [
        makeOp({ id: "bad1", related: [null as never], pages: [{ wikiId: "w1", title: "", copyKey: "x" }] }),
      ]),
    );

    // 一覧: 壊れた実行は飛ばされ、元の実行は出る
    const { runs, unreadable } = await loadRecentRuns(storageOf(h), { limit: 100 });
    expect(unreadable).toEqual([badKey]);
    expect(runs.map((r) => r.id)).toContain(t.runId);

    // 妨げの判定・見積もり・取り消しは壊れた実行に邪魔されない
    const impact = await describeUndoImpact(h.host, runs, t);
    expect(impact.canUndo).toBe(true);
    const out = await undoMaintenanceOperation(h.host, makeExtras(), t);
    expect(out.status).toBe("done");
    expect(textOf(h.pages.get("w1"))).toBe("旧");
    expect(h.flags.get("w2")?.deletedAt).toBeNull();
  });
});

describe("新しく作ったページ（mcp_generate の created）", () => {
  /** 作成を記録つきで行う（ページを新規に保存して recordCreated） */
  async function doCreate(h: H, ids: string[]) {
    const run = await beginMaintenanceRun(h.host, { trigger: "mcp_generate", actor: { via: "mcp", client: "c" } });
    const op = await run.beginOperation({ kind: "mcp_generate" });
    for (const id of ids) {
      h.flags.set(id, { deletedAt: null, archivedAt: null });
      await op.save(id, makeDoc(`知見${id}`, "本文"));
      await op.recordCreated(id, `知見${id}`);
    }
    await op.end();
    await run.end();
    return { runId: run.id, operationId: op.id };
  }

  it("作成だけの操作も記録に残り、見積もりに出る。取り消しは作ったページをゴミ箱へ移す", async () => {
    const h = makeHost();
    const t = await doCreate(h, ["n1", "n2"]);
    const runs = await allRuns(h);
    expect(runs[0].operations[0].created).toEqual([
      { wikiId: "n1", title: "知見n1" },
      { wikiId: "n2", title: "知見n2" },
    ]);
    expect(runs[0].operations[0].pages).toEqual([]); // 新規なので写しは無い

    const impact = await describeUndoImpact(h.host, runs, t);
    expect(impact.created?.map((c) => [c.wikiId, c.title, c.alreadyTrashed, c.gone])).toEqual([
      ["n1", "知見n1", false, false],
      ["n2", "知見n2", false, false],
    ]);

    const out = await undoMaintenanceOperation(h.host, makeExtras(), t);
    expect(out.status).toBe("done");
    if (out.status !== "done") return;
    expect((out.trashedCreated ?? []).map((c) => c.wikiId)).toEqual(["n1", "n2"]);
    expect(out.failedFlags).toEqual([]);
    expect(h.flags.get("n1")?.deletedAt).toBeTruthy();
    expect(h.flags.get("n2")?.deletedAt).toBeTruthy();
    expect(h.pages.has("n1")).toBe(true); // ファイルは消さない
    expect(await stateOf(h, t)).toBe("undone");

    // 取り消しの取り消しでゴミ箱から戻り、もう一度取り消せる
    const redo = await undoMaintenanceOperation(h.host, makeExtras(), { runId: out.undoRunId, operationId: out.undoOperationId });
    expect(redo.status).toBe("done");
    expect(h.flags.get("n1")?.deletedAt).toBeNull();
    expect(await stateOf(h, t)).toBe("applied");
    const again = await undoMaintenanceOperation(h.host, makeExtras(), t);
    expect(again.status).toBe("done");
    expect(h.flags.get("n1")?.deletedAt).toBeTruthy();
  });

  it("作成後の編集・変更・由来の追加を見積もりで検知し、logUndone に作ったページが渡る", async () => {
    const h = makeHost();
    const run = await beginMaintenanceRun(h.host, { trigger: "mcp_generate", actor: { via: "mcp" } });
    const op = await run.beginOperation({ kind: "mcp_generate" });
    h.flags.set("n1", { deletedAt: null, archivedAt: null });
    const doc = makeDoc("知見n1", "本文", { wikiMeta: { kind: "claim", derivedFromNotes: ["a"] } as never });
    await op.recordCreated("n1", "知見n1");
    await op.save("n1", doc);
    await op.recordCreated("n1", "知見n1", { derivedCount: 1 });
    await op.end();
    await run.end();
    const t = { runId: run.id, operationId: op.id };
    expect((await allRuns(h))[0].operations[0].created?.[0].baseline).toBeTruthy();

    const clean = await describeUndoImpact(h.host, await allRuns(h), t);
    expect(clean.created?.[0]).toMatchObject({ editsAfter: 0, untrackedChange: false, derivedAdded: false });

    const changed = structuredClone(h.pages.get("n1")!);
    changed.wikiMeta!.derivedFromNotes = ["a", "b"];
    changed.modifiedAt = "2027-01-01T00:00:00.000Z";
    h.pages.set("n1", changed);
    const impact = await describeUndoImpact(h.host, await allRuns(h), t);
    expect(impact.created?.[0]).toMatchObject({ derivedAdded: true, untrackedChange: true });

    const extras = makeExtras();
    await undoMaintenanceOperation(h.host, extras, t);
    expect(extras.logUndone).toHaveBeenCalledWith(
      expect.objectContaining({ trashedCreated: [{ wikiId: "n1", title: "知見n1" }] }),
    );
  });

  it("すでにゴミ箱なら成功。ページが無ければ戻す対象が無いので成功", async () => {
    const h = makeHost();
    const t = await doCreate(h, ["n1", "n2"]);
    h.flags.get("n1")!.deletedAt = "2026-10-01T00:00:00.000Z";
    h.pages.delete("n2");
    const impact = await describeUndoImpact(h.host, await allRuns(h), t);
    expect(impact.created?.map((c) => [c.alreadyTrashed, c.gone])).toEqual([
      [true, false],
      [false, true],
    ]);
    const out = await undoMaintenanceOperation(h.host, makeExtras(), t);
    expect(out.status).toBe("done");
    if (out.status !== "done") return;
    expect(out.failedFlags).toEqual([]);
    expect(out.trashedCreated).toEqual([]);
    expect(h.flags.get("n1")?.deletedAt).toBe("2026-10-01T00:00:00.000Z"); // 触らない
  });

  it("あとの操作が作ったページに触れていれば、先にそちらを取り消すよう断る", async () => {
    const h = makeHost();
    const t = await doCreate(h, ["n1"]);
    await doMerge(h, "n1", [], makeDoc("知見n1", "書き足した"));
    const out = await undoMaintenanceOperation(h.host, makeExtras(), t);
    expect(out.status).toBe("refused");
  });
});
