// 「保存される形」を比べるための正規化関数（no-write-on-open の土台）。
//
// ノートを開くと、保存されていた付加情報（ラベル・リンク・表の注釈・画像のラベル・
// 配置・OCR）をストアへ戻す。この復元はストアの参照を作り直すだけなので、内容は
// 変わっていない。しかし「ストアの参照が変わったら編集があった」とみなす effect
// （note-app.tsx / side-peek.tsx）がこれを編集と取り違え、markDirty/handleChange を
// 呼び、3 秒後に無条件で書き込む・更新日時を進めてしまう。
//
// これを防ぐため、保存の直前に「これから書く形」と「最後に保存先にあった形」を
// 突き合わせ、同じなら書き込まない（handleSave / flushPending / doSave）。
// 未保存表示も同様に、参照が変わっただけで出さないよう、このハッシュ関数で確かめる
// （note-app.tsx の 3728 行の effect / side-peek.tsx の alignments・links・labels・
// tableMetas を見る 4 つの effect）。
//
// 除く項目は「保存したという事実だけで変わる」もの。**これ以外はすべて比べる**
// （「比べる項目を選ぶ」のではなく「除く項目を選ぶ」設計にする。項目が増えても
// 比べ忘れが起きないため）:
//   - modifiedAt: 保存のたびに必ず進める（呼び出し側の不変条件。書き込むときに
//     進めない、という経路は作らない）
//   - documentProvenance.revisions[].driveRevisionId: 保存成功後に非同期で
//     Drive Revision ID を取得して書き込む（note-app.tsx handleSave）。内容は
//     変わっていないのにこのフィールドだけ後から埋まると、次回の比較で
//     「変わった」と誤判定し、書かなくていい保存が走ってしまう

import type { GraphiumDocument } from "../../lib/document-types";
import { stampDocumentVersion } from "../../lib/document-version";
import { ownSet } from "../../lib/own-table";
import { resolveNoteKind } from "../note-context/reserved-folders";

/**
 * キー順序・undefined キーの有無に依らない正規化を行う。
 * 配列の順序は意味を持つ（例: chats・blocks の並び）ので、そのまま保つ。
 */
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      const v = obj[key];
      if (v === undefined) continue;
      ownSet(sorted, key, canonicalize(v));
    }
    return sorted;
  }
  return value;
}

/**
 * 保存される形の比較用文字列を作る。
 *
 * `doc` そのものではなく、保存のたびに必ず変わる項目（modifiedAt・
 * driveRevisionId）を除いた正規化 JSON 文字列を返す。呼び出し側は、これから
 * 書く doc の形と、最後に保存先にあった形（同じ関数で作った文字列）を
 * `===` で突き合わせる。
 */
export function buildSavedForm(doc: GraphiumDocument): string {
  // 書くときは番号を本文から付け直す（stampDocumentVersion）ので、比べる形も同じ番号にそろえる。
  // ファイルが 6 のまま 版 7 の形（document-required-level.ts）を含むノートを、開いただけで書かないため。
  // ふつうのノートは同じ文書がそのまま返るので、文字列は変わらない
  const { modifiedAt: _modifiedAt, ...rest } = stampDocumentVersion(doc);
  // 来歴の版の配列が無い・配列でない（外で作られた形）ときは、そのまま比べる。
  // ここはノートを開いた時点と保存のたびに呼ばれるので、投げると開けない・保存できない。
  // 版の要素がオブジェクトでないときも、その要素はそのまま比べる
  const provenance = rest.documentProvenance as unknown;
  const revisions =
    provenance && typeof provenance === "object" && !Array.isArray(provenance)
      ? (provenance as { revisions?: unknown }).revisions
      : undefined;
  const withoutMechanicalFields = {
    ...rest,
    documentProvenance: Array.isArray(revisions)
      ? {
          ...rest.documentProvenance,
          revisions: revisions.map((revision: unknown) => {
            if (!revision || typeof revision !== "object" || Array.isArray(revision)) return revision;
            const { driveRevisionId: _driveRevisionId, ...restOfRevision } = revision as Record<string, unknown>;
            return restOfRevision;
          }),
        }
      : rest.documentProvenance,
  };
  return JSON.stringify(canonicalize(withoutMechanicalFields));
}

/**
 * 開いた doc の「最後に保存先にあった形」を、エディタが読み込んだ直後の本文で作る。
 *
 * エディタは読み込んだ本文を自分の形に直す（例: アプリの外で作られたノートの表は、
 * セルが素の配列で列幅も無い短い形で書かれていて、エディタが完全な形に直す。行の
 * identity もまだ無いので、本文を読み取るときに振られる）。ファイルの形のままを基準に
 * すると、開いただけで「変わった」と判定して書き込み、更新日時が進む。
 *
 * そこで、本文だけはエディタが読み込んだ直後のもの（editorBlocks）に差し替えて基準を作る。
 * 本文以外（ラベル・リンク・題など）は開いた doc のまま比べる。直した形は、利用者が
 * 次に書き換えたときの保存で一緒に書かれる。
 */
export function buildOpenedForm(doc: GraphiumDocument, editorBlocks: unknown[]): string {
  // 番号の付け直しは buildSavedForm の中で行う（本文を差し替えたあとの形で計算される）
  const [first, ...rest] = doc.pages ?? [];
  if (!first) return buildSavedForm(doc);
  return buildSavedForm({
    ...doc,
    pages: [{ ...first, blocks: editorBlocks as typeof first.blocks }, ...rest],
  });
}

/** 中身の無い配列・オブジェクトは、欄が無いのと同じに扱う（正規化済みの値に対して使う） */
function withoutEmpty(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.length === 0 ? undefined : value.map(withoutEmpty);
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value)
      .map(([key, v]) => [key, withoutEmpty(v)] as const)
      .filter(([, v]) => v !== undefined);
    return entries.length === 0 ? undefined : Object.fromEntries(entries);
  }
  return value;
}

/** フォルダを除いた中身。kind の無い旧ノートは、フォルダから読み替えた種類でそろえる */
function formWithoutFolders(doc: GraphiumDocument): string {
  const { noteContexts: _noteContexts, ...rest } = doc;
  const kind = doc.wikiMeta || doc.skillMeta ? doc.kind : resolveNoteKind(doc);
  // kind を足すとキーの並びが変わるので、並べ直してから比べる
  return JSON.stringify(canonicalize(withoutEmpty({ ...rest, kind })));
}

/**
 * これから書く doc が、最後に保存先にあった形とフォルダ（noteContexts）だけ違うか。
 * フォルダは置き場なので、それだけの保存では更新日時を進めない。
 */
export function isFolderOnlyChange(doc: GraphiumDocument, lastSavedForm: string | null): boolean {
  if (!lastSavedForm) return false;
  const before = JSON.parse(lastSavedForm) as GraphiumDocument;
  const after = JSON.parse(buildSavedForm(doc)) as GraphiumDocument;
  if (JSON.stringify(before.noteContexts ?? []) === JSON.stringify(after.noteContexts ?? [])) return false;
  return formWithoutFolders(before) === formWithoutFolders(after);
}
