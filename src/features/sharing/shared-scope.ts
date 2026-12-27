// 手元のノートから、共有フォルダに置いてよい範囲だけを残した写しを作る。
//
// ノート・ナレッジ・提案を共有するときの本体（<id>.json）と、読める写しの来歴（.prov.jsonld）は、どちらもここを
// 通して作る。相手はファイルの中身をそのまま読めるので、載せるのは「共有したページに見えているもの」。手元の
// ノートは変えない。以前のバージョンに戻すときの本体だけは、共有したときの中身のまま書く（update-shared-note.ts）。
//
// ページや文書に欄を足すときは、画面に出ない中身が相手に渡らないかを確かめ、渡るならここで落とす。

import type { GraphiumDocument, GraphiumPage } from "../../lib/document-types";
import { withoutUnknownFields } from "../../lib/document-unknown-fields";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import { withoutOrphanAnnotations } from "../block-lifecycle/orphan-annotations";
import { withoutOutdatedReadings } from "../media-ocr/replaced-images";
import { migrateTableMeta } from "../table-meta/migration";
import { withCurrentNames } from "./current-names";
import { findGoneLinks, knownMedia, withoutGoneLinks, type KnownTargets } from "./gone-links";
import { isMemoSource, stripMemoTraces, stripUnsharedSources } from "./strip-memo-traces";
import type { HideSourcesChoice } from "./unshared-sources";
import { withVisibleTopicMarkdown } from "./visible-topic-markdown";

/**
 * AI チャット（`chats`）と編集来歴（`documentProvenance`）を落とした浅いコピーを返す。
 * 元の doc は変更しない。
 *
 * 浅いコピーで足りるのは、剥がす 2 つがどちらもトップレベルの独立したフィールドで、
 * pages / labels などの他の枝から参照されていないため。
 */
export function stripPrivateHistory(doc: GraphiumDocument): GraphiumDocument {
  if (doc.chats === undefined && doc.documentProvenance === undefined) return doc;
  const stripped = { ...doc };
  delete stripped.chats;
  delete stripped.documentProvenance;
  return stripped;
}

/**
 * 手元だけで使う控えを落とす。どれも画面に出ず、受け取った側では使わない。
 * - 使ったスキルの題・取り込み元のファイルのパス・自分用のひな形の題（所属やフォルダの名前が入りうる）
 * - 引用した一節の、すぐ前と後ろの文（passageContexts。元ノートの、引用していない文）
 * - 回答の引用の控え（messages の citations。共有していないノートの文が入る）
 * AI チャットと編集来歴を含めて共有するときも落とす。落とすものが無ければ同じ参照を返す。
 */
export function stripLocalRecords(doc: GraphiumDocument): GraphiumDocument {
  const next = { ...doc };
  let changed = false;
  if (doc.generatedBy?.skills !== undefined) {
    const { skills: _skills, ...generatedBy } = doc.generatedBy;
    next.generatedBy = generatedBy;
    changed = true;
  }
  if (doc.wikiMeta && ("skillsUsed" in doc.wikiMeta || "passageContexts" in doc.wikiMeta)) {
    const { skillsUsed: _skillsUsed, passageContexts: _passageContexts, ...wikiMeta } = doc.wikiMeta;
    next.wikiMeta = wikiMeta;
    changed = true;
  }
  if (doc.chats?.some((chat) => chat.messages?.some((m) => m && "citations" in m))) {
    next.chats = doc.chats.map((chat) => ({
      ...chat,
      messages: chat.messages?.map((m) => {
        if (!m || !("citations" in m)) return m;
        const { citations: _citations, ...rest } = m;
        return rest;
      }),
    }));
    changed = true;
  }
  // 同じファイルかを見分ける指紋（contentHash）は残す
  if (doc.importSource?.path) {
    next.importSource = { ...doc.importSource, path: "" };
    changed = true;
  }
  // 共有・公式のひな形は残す（共有ライブラリが、そこから作ったノートを数える）
  if (doc.templateFrom && !doc.templateFrom.sharedId && !doc.templateFrom.officialTemplateId) {
    delete next.templateFrom;
    changed = true;
  }
  return changed ? next : doc;
}

/**
 * 表の記録を、古い形（indexTables・logTables）からいまの形に直す。エディタで開くときと同じ変換で、
 * 開かずに共有するノート（フォルダごとの共有）のために要る。直すものが無ければ同じ参照を返す。
 */
function withCurrentTableMeta(doc: GraphiumDocument): GraphiumDocument {
  const isOld = (page: GraphiumPage | undefined) => !!page && !!(page.indexTables || page.logTables);
  if (!doc.pages?.some(isOld)) return doc;
  const pages = doc.pages.map((page) => {
    if (!isOld(page)) return page;
    const { indexTables: _indexTables, logTables: _logTables, tableMeta: _tableMeta, ...rest } = page;
    const tableMeta = migrateTableMeta(page);
    return tableMeta ? { ...rest, tableMeta } : rest;
  });
  return { ...doc, pages };
}

/** 差し替える前の画像から読んだ文字を落とす。落とすものが無ければ同じ参照を返す */
function withoutReplacedImageText(doc: GraphiumDocument, known: KnownTargets): GraphiumDocument {
  if (!doc.pages?.some((page) => page?.mediaOcr)) return doc;
  // 複製したノートは、画像と文字を元のノートから組のまま写している。日時を比べてよいのは、複製したあとに入った画像だけ
  const isOwn = (m: MediaIndexEntry) => !doc.derivedFromNoteId || Date.parse(m.uploadedAt) > Date.parse(doc.createdAt);
  // 共有ノートを写したノートの画像は、写したときに素材へ入るので、どれも読んだ日時のほうが古くて正しい
  const media = doc.forkedFrom ? [] : knownMedia(known).filter(isOwn);
  let changed = false;
  const pages = doc.pages.map((page) => {
    const mediaOcr = withoutOutdatedReadings(page?.mediaOcr, page?.blocks, media);
    if (mediaOcr === page?.mediaOcr) return page;
    changed = true;
    return { ...page, mediaOcr };
  });
  return changed ? { ...doc, pages } : doc;
}

export type SharedScope = {
  /** 共有先に無い資料の扱い */
  hideSourceIds: HideSourcesChoice;
  /** AI チャットと編集来歴も載せるか（共有の本体だけ。読める写しには載せない） */
  includePrivateHistory?: boolean;
  /** 本文の `@…` がだれを指すかを確かめる材料 */
  known?: KnownTargets;
};

/**
 * 共有してよい範囲だけを残したノートを返す。落とすものが無ければ同じ参照。doc は書き換えない。
 * 落とすもの:
 * - この版のアプリが知らない欄と、エディタに出ない 2 ページ目以降（出してよいかを、この版は判断できない）
 * - 本文から消したブロックの分として残っている情報（表の名前・画像から読み取った文字など）と、
 *   差し替える前の画像から読んだ文字
 * - 本文から `@…` を消した相手の記録（id・一節）と、AI が書いたあとに手で消した・直した文
 * - 直す前の題や名前の控えと、ブロックの設定のうち画面に出なくなった分
 * - AI チャットと編集来歴、メモをたどれる値、手元だけで使う控え
 * - 「外して共有」を選んだ資料
 */
export function sharedScopeOf(doc: GraphiumDocument, scope: SharedScope): GraphiumDocument {
  const { hideSourceIds, known = {} } = scope;
  const isHidden = (id: string) => isMemoSource(id) || (hideSourceIds !== "keep" && hideSourceIds.has(id));
  const current = withCurrentTableMeta(withoutUnknownFields(doc));
  // メモと資料を外すと、本文の `@…` が固定の語に替わる。`@…` を手がかりにするものは、その前に済ませる
  const visible = withVisibleTopicMarkdown(withoutReplacedImageText(withoutOrphanAnnotations(current), known), known, isHidden);
  // ページの題は、正本を直すときの手がかり（書いたときの題）にもなるので、そのあとにそろえる
  const own = withCurrentNames(visible, known);
  // 見つけるのは先、落とすのは最後（外し方は、本文から離れたリンクの記録も手がかりにしている）
  const gone = findGoneLinks(own, known);
  let scoped = stripMemoTraces(scope.includePrivateHistory ? own : stripPrivateHistory(own));
  if (hideSourceIds !== "keep") scoped = stripUnsharedSources(scoped, hideSourceIds);
  return withoutGoneLinks(stripLocalRecords(scoped), gone);
}
