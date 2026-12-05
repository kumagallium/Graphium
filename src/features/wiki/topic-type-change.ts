// トピックの種類を、人が直す（ナレッジのバナーの選択）ときの保存。
//
// 土台にするのは「最後に保存した文書」（use-file-manager の doc キャッシュ。無ければ保存先から読む）。
// 開いている文書の写し（fm.activeDoc）を土台にしてはいけない。ナレッジのページでは、保存のあと
// activeDoc に追従するのは wikiMeta だけで、本文・更新日時・来歴は開いた時点のまま残る
// （use-file-manager の handleSaveWikiFile）。それを丸ごと保存すると、開いたあとに編集して保存した
// 本文が、開いた時点のものへ黙って戻る。以前のバナーがこの形で、画面には編集後の本文が出たまま
// なので、そのあと編集せずに閉じると編集が失われていた。
//
// handleSaveWikiFile は、ほかの保存の最中だと書かずに false を返す。saveWikiWithRetry で待って
// やり直し、やり直すたびに最新の文書から作り直す（待つあいだのエディタの保存を巻き戻さない）。

import type { GraphiumDocument, TopicType } from "../../lib/document-types";
import { saveWikiWithRetry } from "./claim-topic-link";
import { isNewerDocumentVersion } from "../../lib/document-version-gate";

/**
 * 種類（wikiMeta.topicType）だけを差し替えた文書を返す。null は未分類に戻す（欄ごと外す）。
 * 本文・ほかの欄には触れない（渡された文書を広げるだけ。doc は書き換えない）。
 * ナレッジのトピックでなければ null（書かない）。新しい版のアプリが保存したページも null。
 */
export function withTopicType(doc: GraphiumDocument, type: TopicType | null): GraphiumDocument | null {
  if (doc.wikiMeta?.kind !== "topic") return null;
  // 新しい版のアプリが保存したページは書かない（書かないので、種類も変えない）
  if (isNewerDocumentVersion(doc)) return null;
  const { topicType: _omit, ...rest } = doc.wikiMeta;
  return { ...doc, wikiMeta: { ...rest, ...(type ? { topicType: type } : {}) } };
}

export type TopicTypeChangeDeps = {
  /**
   * 最後に保存した文書を返す（キーは "wiki:<id>"。キャッシュ優先、無ければ保存先から読む）。
   * 読めなければ null。開いている文書の写し（fm.activeDoc）を返してはいけない
   */
  loadLatestDoc: (key: string) => Promise<GraphiumDocument | null | undefined> | GraphiumDocument | null | undefined;
  /**
   * fm.handleSaveWikiFile 相当（人の編集として記録する options は、呼ぶ側が包んで付ける）。
   * ほかの保存の最中は書かずに false を返す（その場合は待ってやり直す）
   */
  saveWikiFile: (wikiId: string, doc: GraphiumDocument) => Promise<boolean | void>;
  /** 断られたときに待つ間隔の基準（ミリ秒）。テスト用 */
  retryDelayMs?: number;
};

export type TopicTypeChangeOutcome = "saved" | "skipped" | "failed";

/**
 * ページごとの、書き込みの順番待ち。続けて選び直したとき（A → B）に、あとの選択が必ず最後に
 * 書かれるようにする。やり直しの待ち時間は呼び出しごとに別なので、並べないと、ほかの保存の
 * 最中に選び直したときに、先の選択があとから書かれて勝つことがある
 */
const pendingByPage = new Map<string, Promise<unknown>>();

/**
 * トピックの種類を差し替えて保存する。同じページへの呼び出しは、呼んだ順に 1 つずつ書く。
 * 戻り値: "saved"（書いた）／"skipped"（文書を読めない・トピックでないので書かなかった）／
 * "failed"（ほかの保存が続いて、最後まで書けなかった）。保存が例外を投げたら、そのまま投げる
 */
export function saveTopicTypeChange(
  wikiId: string,
  type: TopicType | null,
  deps: TopicTypeChangeDeps,
): Promise<TopicTypeChangeOutcome> {
  const run = () =>
    saveWikiWithRetry(
      deps.saveWikiFile,
      wikiId,
      async () => {
        const doc = await deps.loadLatestDoc(`wiki:${wikiId}`);
        return doc ? withTopicType(doc, type) : null;
      },
      deps.retryDelayMs,
    );
  // 前の書き込みが失敗していても、次の選択は書く
  const next = (pendingByPage.get(wikiId) ?? Promise.resolve()).then(run, run);
  pendingByPage.set(wikiId, next);
  const release = () => {
    if (pendingByPage.get(wikiId) === next) pendingByPage.delete(wikiId);
  };
  next.then(release, release);
  return next;
}
