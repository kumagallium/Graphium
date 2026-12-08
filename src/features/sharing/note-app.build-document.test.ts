// buildDocument が「出どころの記録」を保存のたびに落としていないかの回帰ガード。
//
// buildDocument はエディタの state からスクラッチで doc を組み直すので、そこに
// 書かれていないトップレベルのフィールドは保存のたびに黙って消える。実際に
// forkedFrom / templateFrom / sourceDocument* / partOfPlanNoteId が消えており、
// 「派生版」「テンプレート由来」の逆引き、文書ノートの判定、計画ノートとの
// 結び付きが、ノートを一度編集した時点で失われていた。
//
// note-app.tsx は巨大で jsdom で丸ごと描けないため、既存の回帰ガード
// （no-remote-hero.test.ts 等）と同じくソースを読んで形を固定する。
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const source = readFileSync(resolve(__dirname, "../../note-app.tsx"), "utf8");

/**
 * doc を組み立てる本体を切り出す。buildDocument は「今の状態から組む」captureDocument
 * （アンマウント時の書き出しも同じものを使う）と「来歴を刻む」finishDocument に分かれている
 */
function buildDocumentBody(): string {
  const start = source.indexOf("const captureDocument = useCallback");
  expect(start).toBeGreaterThan(-1);
  const end = source.indexOf("const finishDocument = useCallback", start);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

describe("buildDocument が保存で落としてはいけないもの", () => {
  const body = buildDocumentBody();

  // sharedRef は例外。handleSave / handleShare で再注入する作りになっている
  it.each([
    ["templateFrom", "どのテンプレートから作ったか"],
    ["partOfPlanNoteId", "計画ノートとの結び付き"],
    ["sourceTextFileId", "取り込み元のテキスト"],
    ["sourceDocumentFileId", "取り込み元の文書（文書ノートの判定に使う）"],
    ["sourceDocumentName", "取り込み元の文書名"],
    ["importSource", "投入口からの取り込み元（重複判定に使う）"],
  ])("%s を initialDoc から引き継ぐ（%s）", (field) => {
    expect(body).toContain(`${field}: initialDoc?.${field},`);
  });

  // forkedFrom は「共有に反映」で hash が新しくなるので、initialDoc 固定ではなく ref の最新値を使う
  it("forkedFrom を最新の ref から引き継ぐ（共有に反映したあとも古い hash で保存しない）", () => {
    expect(body).toContain("forkedFrom: forkedFromRef.current,");
    expect(body).not.toContain("forkedFrom: initialDoc?.forkedFrom,");
  });

  it("sharedRef だけは buildDocument では組まない（保存・共有の経路で再注入する）", () => {
    expect(body).not.toContain("sharedRef:");
    expect(source).toContain("sharedRef: sharedRefState");
  });

  // 上の一覧は「この版のアプリが知っている欄」の書き忘れを防ぐ。この版が知らない欄
  // （新しい版のアプリやほかの道具が足したもの）と 2 ページ目以降は、組み立ての最後に
  // 読み込んだノートから写す（lib/document-unknown-fields）。写さないと、開いただけで
  // 「保存された形と違う」と判定され、自動保存がそれらを消して書き込む
  it("組み立てた doc は、知らない欄と 2 ページ目以降を initialDoc から写してから返す", () => {
    expect(body).toContain("return stampDocumentVersion(carryUnknownFields(doc, initialDoc));");
    // 写さずに返す出口を作らない
    expect(body).not.toMatch(/return doc;/);
  });
});

describe("SidePeek の組み立て（captureCurrentDoc）", () => {
  const peekSource = readFileSync(resolve(__dirname, "../index-table/side-peek.tsx"), "utf8");

  it("先頭ページだけを組み直したあと、2 ページ目以降を読み込んだノートから写して返す", () => {
    const start = peekSource.indexOf("const captureCurrentDoc = useCallback");
    expect(start).toBeGreaterThan(-1);
    const end = peekSource.indexOf("const doSave = useCallback", start);
    expect(end).toBeGreaterThan(start);
    const peekBody = peekSource.slice(start, end);
    // ノートとページの直下の知らない欄は、読み込んだノートを広げて残す
    expect(peekBody).toContain("...base,");
    expect(peekBody).toContain("...base.pages[0],");
    expect(peekBody).toContain("return stampDocumentVersion(carryUnknownFields(captured, base));");
  });
});
