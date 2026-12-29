// no-write-on-open: メインエディタが「変わっていなければ書き込まない」を守っているかの
// 回帰ガード。
//
// note-app.tsx は巨大で jsdom で丸ごと描けないため、既存の回帰ガード
// （note-app.build-document.test.ts 等）と同じくソースを読んで形を固定する。
//
// 守るべき不変条件（決定済みの直し方。docs/ARCHITECTURE.md §3.4 "Unsaved edits" 参照）:
//   A. handleSave / flushPending は、保存先へ書き込む直前に buildSavedForm で
//      「これから書く形」と lastSavedFormRef（最後に保存先にあった形）を比べ、
//      同じなら実際の書き込み（saveDoc / onSave）を呼ばない
//   B. ラベル・リンク・テーブル注釈・配置・OCR のストアの参照が変わっただけの effect は、
//      markDirty の前に同じ比較を行う（開いただけで「未保存」を出さない）
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const source = readFileSync(resolve(__dirname, "../../note-app.tsx"), "utf8");

function bodyBetween(startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker);
  expect(start).toBeGreaterThan(-1);
  const end = source.indexOf(endMarker, start);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

describe("no-write-on-open: メインエディタ", () => {
  it("lastSavedFormRef を initialDoc から buildSavedForm で作る（最初は開いたときの形）", () => {
    expect(source).toContain("const lastSavedFormRef = useRef<string | null>(");
    // 本文の幅の 2 項目は保存する形へ揃えてから比べる（開いただけで書き込まないため）
    expect(source).toContain("initialDoc ? buildSavedForm(withNormalizedBodyWidth(initialDoc)) : null,");
  });

  it("設定「新しいノートを A4 の幅で始める」は、ファイルの無い白紙（initialDoc が null）にだけ効く", () => {
    // 開いたノート・テンプレート・取り込みは initialDoc を持つので resolveBodyWidth（保存された値）に従う。
    // 設定が書き込むのは新しいノートの最初の保存だけで、既存のノートは開いても変わらない
    expect(source).toContain(
      "const initialBodyWidth = initialDoc ? resolveBodyWidth(initialDoc) : newNoteBodyWidth(isNewNotesOnA4());",
    );
  });

  it("白紙の新規ノートの幅は ref を経て保存する形（buildDocument）の paperSize に入る", () => {
    // 初期値 → ref → bodyWidthToDocFields(currentBodyWidth()) の鎖。どこかが切れると設定がオンでも
    // 最初の保存に paperSize: "a4" が入らない（変数名の付け替えでは落ちないよう、鎖の両端だけ見る）
    expect(source).toMatch(/useRef<PaperSize \| undefined>\(\s*initialBodyWidth\.paperSize\s*\)/);
    expect(source).toMatch(/\.\.\.bodyWidthToDocFields\(currentBodyWidth\(\)\)/);
    expect(source).toMatch(/paperSize:\s*paperSizeRef\.current/);
  });

  it("基準の本文は、エディタが読み込んだ直後のものに差し替える（アプリの外で作られた表入りのノートを開いただけで書かない）", () => {
    const body = bodyBetween("const settleOpenedBaseline = () => {", "const settleOpenedBaselineRef");
    // 本文を読むのは最初の 1 回だけ（あとから読むと、保存に渡していない編集が基準に混ざる）
    expect(body).toContain("let blocks = openedEditorBlocksRef.current;");
    expect(body).toContain("if (blocks === null) {");
    expect(body).toContain("blocks = syncTableRowIdentitiesToEditor(editor);");
    expect(body).toContain("openedEditorBlocksRef.current = blocks;");
    expect(body).toContain("const form = buildOpenedForm(opened, blocks);");
    expect(body).toContain("lastSavedFormRef.current = form;");
    // 読めなかったら、あとから読み直さない
    expect(body).toContain("if (openedEditorBlocksRef.current === false) return;");
    expect(body).toContain("openedEditorBlocksRef.current = false;");
    // 基準がもう進んでいる（保存した）・エディタが別の本文から作られているときは触らない
    expect(body).toContain("if (lastSavedFormRef.current !== buildSavedForm(opened)) return;");
    expect(body).toContain("if (editorMountBlocksRef.current !== (initialDoc.pages?.[0]?.blocks ?? null)) return;");
    // エディタの用意ができたときと、initialDoc の差し替えで基準を作り直したときの両方で呼ぶ
    const ready = bodyBetween("const handleEditorReady = useCallback((editor: any) => {", "labelAutoRef.current = setupLabelAutoAssign");
    expect(ready).toContain("settleOpenedBaselineRef.current();");
    const reset = bodyBetween("// 別のノートを開いた（initialDoc が変わった）ときは新しい基準に追従する", "}, [initialDoc]);");
    expect(reset).toContain("settleOpenedBaselineRef.current();");
  });

  it("基準の取り直しが行の identity を揃える間に届く変更通知では、未保存にしない", () => {
    // BlockNote は updateBlock で onChange を同期的に呼ぶ。取り直しの最中の通知を編集と
    // 取り違えると、開いただけで「未保存」が 3 秒出て消えていた
    const settle = bodyBetween("const settleOpenedBaseline = () => {", "const settleOpenedBaselineRef");
    const syncAt = settle.indexOf("blocks = syncTableRowIdentitiesToEditor(editor);");
    expect(settle.lastIndexOf("settlingOpenedRef.current = true;", syncAt)).toBeGreaterThan(-1);
    // 例外でも旗を下ろす（下ろし忘れると、以後の編集がすべて未保存にならない）
    expect(settle.indexOf("} finally {", syncAt)).toBeGreaterThan(syncAt);
    expect(settle.indexOf("settlingOpenedRef.current = false;", syncAt)).toBeGreaterThan(syncAt);
    const change = bodyBetween("const handleContentChange = useCallback(() => {", "labelAutoRef.current?.();");
    const guardAt = change.indexOf("if (settlingOpenedRef.current) {");
    expect(guardAt).toBeGreaterThan(-1);
    expect(guardAt).toBeLessThan(change.indexOf("markDirty();"));
    // 取り込みと自動 OCR は最初の呼び出しで「開いた時点の画像」を記録するので、この通知でも呼ぶ
    const guard = change.slice(guardAt, change.indexOf("markDirty();"));
    expect(guard).toContain("remoteImportRef.current?.();");
    expect(guard).toContain("autoOcrRef.current?.();");
    expect(guard).toContain("return;");
  });

  it("handleSave: 保存の直前に buildSavedForm で比べ、同じなら saveDoc を呼ばない", () => {
    const body = bodyBetween("const handleSave = useCallback", "const flushPending = useCallback");
    // 関所を通すのは、保存前の新しいノートで id の要る操作が保存を頼んだときだけ（forceFirstWriteRef。ensureFileId が立てる）
    const compareAt = body.indexOf(
      "if (!forceFirstWriteRef.current && buildSavedForm(unprunedDoc) === lastSavedFormRef.current) return true;",
    );
    const pruneAt = body.indexOf("pruneNoteLinksForWrite(unprunedDoc)");
    const saveAt = body.indexOf("saveDoc(doc)");
    expect(compareAt).toBeGreaterThan(-1);
    expect(saveAt).toBeGreaterThan(-1);
    // 比較 → 早期 return → saveDoc、の順であること（比較が保存より後ろにあると、
    // 書いてから比べる = 書き込みを止められていない）
    expect(compareAt).toBeLessThan(saveAt);
    // noteLinks の片付け（つながりの線を外す）は書くと決まった後だけ。比較より前に置くと、
    // 古い線が残ったノートを開いただけで書き込みが起きる
    expect(pruneAt).toBeGreaterThan(compareAt);
    expect(pruneAt).toBeLessThan(saveAt);
  });

  it("handleSave: 書き込みに成功したら lastSavedFormRef を進める", () => {
    const body = bodyBetween("const handleSave = useCallback", "const flushPending = useCallback");
    // 書けなかったときに声の記録を溜め直す処理が入ったので、if の中身までは見ない（順序だけ守る）
    const saveAt = body.indexOf("if (!(await saveDoc(doc)))");
    const updateAt = body.indexOf("lastSavedFormRef.current = form;");
    expect(saveAt).toBeGreaterThan(-1);
    expect(updateAt).toBeGreaterThan(saveAt);
  });

  it("flushPending: 書かないと決まった枝は、最後に書けた文書（sharedRef・片付け済み）を列の結果にする", () => {
    // 取り置いた素の文書（captureDocument の結果。sharedRef も noteLinks の片付けも無く、時刻は
    // 新しい）を「保存済み」として列に載せると、同じノートを開く側がそれを採り、次の保存で
    // 保存先から sharedRef を落としうる
    const flush = bodyBetween("const flushPending = useCallback", "// ── オートセーブ ──");
    // 何を載せるかは skippedFlushResult が決める（挙動のテストは skipped-flush-result.test.ts）
    const skipAt = flush.indexOf("if (!(await ready)) {");
    const resultAt = flush.indexOf("return skippedFlushResult({", skipAt);
    expect(skipAt).toBeGreaterThan(-1);
    expect(resultAt).toBeGreaterThan(skipAt);
    expect(resultAt).toBeLessThan(flush.indexOf("finishDocument("));
    const resultArgs = flush.slice(resultAt, flush.indexOf("});", resultAt));
    // 取り置いた文書は、書けた保存の来歴へ差し替えてから渡す（古い来歴のまま列に載せない）
    expect(resultArgs).toContain("captured: withSavedProvenance(captured),");
    expect(resultArgs).toContain("sharedRef,");
    expect(resultArgs).toContain("lastWritten: lastWrittenDocRef.current,");
    expect(resultArgs).toContain("lastSavedForm: lastSavedFormRef.current,");
    expect(flush).not.toContain("return captured;");
    expect(flush).not.toContain("return withSavedProvenance(captured);");
    // handleSave が控えるのは、sharedRef を足して片付けたあとの、書いたそのままの doc
    const save = bodyBetween("const handleSave = useCallback", "const flushPending = useCallback");
    const pruneAt = save.indexOf("const doc = keepModifiedAt(pruneNoteLinksForWrite(unprunedDoc));");
    const writeAt = save.indexOf("if (!(await saveDoc(doc)))");
    const keepAt = save.indexOf("lastWrittenDocRef.current = doc;");
    // 書けなかった枝（return false）より後ろ、「最後に保存先にあった形」を進めるのと同じ枝で控える
    const failReturnAt = save.indexOf("return false;", writeAt);
    expect(failReturnAt).toBeGreaterThan(writeAt);
    expect(keepAt).toBeGreaterThan(failReturnAt);
    expect(keepAt).toBeLessThan(save.indexOf("lastSavedFormRef.current = form;"));
    expect(save).toContain("? { ...baseDoc, sharedRef: sharedRefState }");
    expect(pruneAt).toBeGreaterThan(-1);
    expect(writeAt).toBeGreaterThan(pruneAt);
    expect(keepAt).toBeGreaterThan(writeAt);
    // 書き出しが書けたときも同じく控える
    const flushWriteAt = flush.indexOf("onSave(target, doc, { unmounting: true })");
    // 書けなかった枝（throw）より後ろ
    const flushFailAt = flush.indexOf('throw new Error("アンマウント時の書き出しに失敗");', flushWriteAt);
    expect(flushFailAt).toBeGreaterThan(flushWriteAt);
    expect(flush.indexOf("lastWrittenDocRef.current = doc;")).toBeGreaterThan(flushFailAt);
    // 共有・提案の保存（saveDocTracked）も、書けたときだけ控える
    const tracked = bodyBetween("const saveDocTracked = useCallback", "const pruneNoteLinksForWrite = useCallback");
    expect(tracked).toContain("if (ok) lastWrittenDocRef.current = doc;");
  });

  it("flushPending: 開いたまま・アンマウント時の書き出しでも、同じなら（書くと頼まれた分が残っていなければ）onSave を呼ばない", () => {
    const body = bodyBetween("const flushPending = useCallback", "// ── オートセーブ ──");
    const compareAt = body.indexOf("if (!forceFirstWriteRef.current && buildSavedForm(unprunedDoc) === lastSavedFormRef.current) return unprunedDoc;");
    const pruneAt = body.indexOf("pruneNoteLinksForWrite(unprunedDoc)");
    const onSaveAt = body.indexOf("onSave(target, doc, { unmounting: true })");
    expect(compareAt).toBeGreaterThan(-1);
    expect(onSaveAt).toBeGreaterThan(-1);
    expect(compareAt).toBeLessThan(onSaveAt);
    expect(pruneAt).toBeGreaterThan(compareAt);
    expect(pruneAt).toBeLessThan(onSaveAt);
  });

  it("ストアの参照が変わっただけの effect は、markDirty の前に buildSavedForm で比べる", () => {
    const body = bodyBetween(
      "// ラベル・リンク・テーブル注釈・配置変更時に自動保存トリガー",
      "// AI チャットパネル用ハンドラー",
    );
    const compareAt = body.indexOf("buildSavedForm(comparableDoc)");
    const markDirtyAt = body.indexOf("markDirty();");
    expect(compareAt).toBeGreaterThan(-1);
    expect(markDirtyAt).toBeGreaterThan(compareAt);
  });

  it("saved-form の比較に使う doc は sharedRef を含む（共有情報も比較対象）", () => {
    const handleSaveBody = bodyBetween("const handleSave = useCallback", "const flushPending = useCallback");
    expect(handleSaveBody).toContain("sharedRefState\n      ? { ...baseDoc, sharedRef: sharedRefState }");
    const effectBody = bodyBetween(
      "// ラベル・リンク・テーブル注釈・配置変更時に自動保存トリガー",
      "// AI チャットパネル用ハンドラー",
    );
    expect(effectBody).toContain("sharedRefState\n        ? { ...captured, sharedRef: sharedRefState }");
  });

  it("saveDocTracked（共有・提案・取り下げの保存経路）: 書けたら lastSavedFormRef を進める", () => {
    // handleShare / handleProposalShared / handleWithdrawProposal はいずれも saveDocTracked
    // 経由でディスクへ直接書く。ここで lastSavedFormRef を進めないと、次にストアの参照が
    // 変わっただけで「変わった」と誤判定され、開いただけの保存が起きてしまう
    const body = bodyBetween("const saveDocTracked = useCallback", "const handleSave = useCallback");
    const saveAt = body.indexOf("saveDoc(doc)");
    const updateAt = body.indexOf("lastSavedFormRef.current = buildSavedForm(doc);");
    expect(saveAt).toBeGreaterThan(-1);
    expect(updateAt).toBeGreaterThan(saveAt);
  });
});

describe("本文の幅が外から変わった（設定のまとめて変える操作）: メインエディタ", () => {
  // 設定の「これまでのノートも A4 にする」は、ファイルを直接書き換えたあと、開いているエディタへ
  // registerLivePeek の applyBodyWidth で知らせる。ref・state を新しい幅へ合わせ、最後に保存先に
  // あった形も合わせるが、markDirty はしない（書き込みも版の記録もしない）。合わせないと次の自動保存が
  // 古い幅（paperSizeRef / fullWidthRef）で書き戻して元に戻る
  const handler = () =>
    bodyBetween(
      "const applyExternalBodyWidth = (next: BodyWidth, savedDoc: GraphiumDocument) => {",
      "const applyExternalBodyWidthRef",
    );

  it("幅の ref と state を新しい幅へ合わせ、最後に保存先にあった形も書いた doc に合わせる", () => {
    const body = handler();
    expect(body).toContain("fullWidthRef.current = next.fullWidth;");
    expect(body).toContain("paperSizeRef.current = next.paperSize;");
    expect(body).toContain("setFullWidth(next.fullWidth);");
    expect(body).toContain("setPaperSize(next.paperSize);");
    // 開いてからまだ保存していなければ、基準の本文はエディタが読み込んだ直後のもの（開いたときと同じ）
    expect(body).toContain("const saved = withNormalizedBodyWidth(savedDoc);");
    expect(body).toContain("const form = untouched && blocks ? buildOpenedForm(saved, blocks) : buildSavedForm(saved);");
    expect(body).toContain("lastSavedFormRef.current = form;");
  });

  it("未保存にしない（markDirty を呼ばない）", () => {
    expect(handler()).not.toContain("markDirty");
  });

  it("registerLivePeek の口から呼ぶ（メイン・サイドピークどちらで開いていても知らせが届く）", () => {
    const body = bodyBetween("return registerLivePeek(key, {", "applyMentionRename: (rawRenamedId");
    expect(body).toContain("applyBodyWidth: (width, savedDoc) => applyExternalBodyWidthRef.current(width, savedDoc),");
  });
});
