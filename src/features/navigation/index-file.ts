// .graphium-index.json の型定義と Drive 読み書き
// 全ノートのメタデータを1ファイルに集約し、一覧・検索・被参照計算を高速化する

import type {
  AtomRelation,
  AtomType,
  BackingEntry,
  ClaimRole,
  EpistemicStatus,
  GraphiumDocument,
  GraphiumFile,
  HypothesisStatus,
  ModalQualifier,
  SynthesisMode,
  WikiKind,
} from "../../lib/document-types";
import { getActiveProvider } from "../../lib/storage/registry";
import { normalizeLabel } from "../context-label/labels";
import { normalizeNoteContexts } from "../note-context/context-tags";
import { resolveNoteKind } from "../note-context/reserved-folders";
import { collectOcrAltText, collectOcrText } from "../media-ocr/collect";
import { collectAnnotationText } from "../image-annotations/collect-text";
import { inlineContentToText } from "../markdown-export/inline-text";
import { allSettledWithLimit, FILE_LOAD_CONCURRENCY } from "../../lib/async-pool";
import { normalizeSourceDateKind, normalizeStoredSourceDate } from "../../lib/source-date";
import { isHumanActivityType } from "../document-provenance/tracker";
import { extractNoteRelations } from "../relations/extract-note-relations";
import { hasWellFormedIndexLinkFields, INDEX_LINK_SITES, outgoingLinksFromRelations } from "./index-links-from-relations";
import { calcIndexValuesOf } from "../../blocks/calc/provenance";
import { shapeIndex, shapeIndexEntry } from "./index-entry-shape";
import { isPrototypeKey, ownGet } from "../../lib/own-table";
import { urlBasename } from "../../lib/media-block-name";
import { parseParameterTableRows, parseStructuredTable } from "../prov-generator/generator";

// ── 型定義 ──

// インデックスのスキーマバージョン
// extractBlockText の改善等、インデックス構築ロジックが変わった場合にインクリメントする
// v4: source, wikiKind フィールドを追加（Wiki ドキュメント対応）
// v5: author, model フィールドを追加（誰が / どのモデルが書いたかを一覧で表示）
// v6: ラベルを内部キー（procedure/material/tool/attribute/result）に正規化
// v8: inlineLabelTypes フィールド追加（Phase D-3-α 初版）
//     インラインハイライト + メディアインラインラベルを集計し、左ナビ ラベルフィルタで
//     material/tool/attribute/output を絞り込めるようにする
// v9: inlineLabels フィールド追加（Phase D-3-α）
//     ハイライトされたテキスト本体（"NaCl" 等）と blockId / entityId を保持し、
//     LabelGalleryView で「インプット → たまねぎ 12件 …」のような referent 単位の
//     集計を可能にする。inlineLabelTypes は派生情報なので廃止し、
//     必要時に inlineLabels から導出する。
// v10: deletedAt / trashedAt フィールド追加（ゴミ箱機能）
//      ノートを「ゴミ箱に送る」と deletedAt が ISO 文字列で入る。
//      ファイル本体は削除せず、メイン一覧・検索・picker・グラフからは除外し、
//      ゴミ箱ビューでのみ表示・復元・完全削除できる。
// v11: WikiKind に "atom" を追加（実験的レイヤ）
//      Concept をさらに抽象化した "1 アイデア" 単位の Wiki。
//      experimental.atomLayer 設定で生成可否を制御する。
//      既存インデックスは自動再構築される。
// v12: archivedAt フィールド追加（アーカイブ機能）
//      Concept merge で吸収された Wiki 等を「参照保護目的の退避」として archive する。
//      ノート一覧・検索・最近からは除外し、引用・regenerate・グラフは透過解決する。
//      ユーザーの削除意思 (deletedAt) と区別するため別フィールド。
//      アーカイブからは「復元」のみ。完全削除はゴミ箱経由のみ。
// v13: claimRole / atomType / synthesisMode / hypothesisStatus フィールド追加
//      （提案 v4 Phase 1 の意味的な型）
//      AI Wiki ノートに対する直交した型情報を一覧 UI でフィルタするため
//      wikiMeta から mirror する。すべて optional。
// v14: WikiKind "concept" → "claim" リネーム（提案 v4 で命名を見直したため）。
//      旧 kind / 旧フィールド名 (derivedFromConcepts / conceptRole) は
//      document-migration.ts の migrateConceptKindToClaim で読み込み時に
//      自動移行されるが、index 側のキャッシュは bump で再構築する。
// v15: epistemicStatus フィールド（Phase η, 提案 v4 Phase 5）。
//      wikiMeta.epistemicStatus を mirror して一覧 UI のフィルタに使う。
//      既存エントリは undefined のままで動く（読み込み側で interpretation 扱い）が、
//      bump によりインデックスを再構築させ、Ingester / Atomizer 由来の epistemic が
//      mirror に反映されるようにする。
// v16: Toulmin extension（Phase γ）。
//      rebuttalConditions（Claim/Atom）/ backing（Claim のみ）/ modalQualifier（Claim のみ）
//      の 3 フィールドを wikiMeta から mirror する。バッジ表示・フィルタ・将来の
//      dialectic 候補抽出（rebuttal 持ち Atom が 2+）で参照する。
//      既存 Phase γ 以前のエントリは undefined / 空配列で動く（後方互換）。
// v17: Phase δ — relatedAtoms（Atom 間 dimensional 関係, axial coding 補完）。
//      AtomRelation[] を mirror する。一覧 UI での「関係つき Atom」のバッジ表示、
//      Synthesizer の analogical / dialectic 発火判定（applies-to-different-domain
//      関係を持つ Atom ペアの優先化）で参照する。
//      既存 Phase δ 以前のエントリは undefined のまま読める（後方互換）。
//      bump を必ず実地確認する: Graphium 起動時に v16 インデックスが v17 として
//      再構築される（index-file.ts の ensureIndex 内 `existing.version !==
//      INDEX_SCHEMA_VERSION` フォールバックで full rebuild）。
// v18: Phase ε — meta-atom 層（KJ 中グループ + 表札）。撤退済み（v19）。
// v19: meta-atom 層を撤退。WikiKind から "meta-atom" を外し、derivedFromAtoms の
//      mirror も削除。撤退理由は document-types.ts のコメント参照。
// v20: Synthesis に theme フィールド（人間指定の lens）を mirror。
//      wikiMeta.theme をそのまま index に流して一覧 UI のテーマ別グルーピング・
//      フィルタリングに使う。旧 synthesis は theme=undefined のまま残し、UI 側で
//      「テーマなし」バケットとして扱う（後方互換）。
//      bump を必ず実地確認する: Graphium 起動時に v19 インデックスが v20 として
//      再構築される（ensureIndex 内の version mismatch full rebuild 経路）。
// v21: ユーザーが手で付ける「文脈ラベル」（noteContexts）を mirror。
//      doc.noteContexts（GraphiumDocument 直下・ノート単位の自由分類）をそのまま index に
//      流して、ノート一覧の「文脈」列表示・列ヘッダフィルタ・文脈別集計に使う。
//      wikiMeta.theme（Synthesis 専用 lens）とは別軸・非流用。旧ノートは noteContexts=undefined
//      のまま「未分類」として読める（後方互換）。
//      bump を必ず実地確認する: Graphium 起動時に v20 インデックスが v21 として
//      再構築される（ensureIndex 内の version mismatch full rebuild 経路）。
// v22: ocrText フィールド追加（画像 OCR）。
//      page.mediaOcr（標準 image ブロックに対して端末内 Tesseract.js で抽出した
//      テキストのサイドストア）を集約し、ノート横断のテキスト検索（searchNotes）の
//      対象に含める。画像しか無いノートも中身の文字で引けるようにする。
//      既存エントリは ocrText=undefined のまま読める（後方互換）。
// v23: step コンテナ（手順ブロック）のタイトルを steps として収集。
//      見出し + procedure ラベルに代わる新しい手順の書き方で、children を持つ
//      ブロックとして工程を表す。headings は level:2|3 型で step を入れられないため
//      別フィールドにした。step を使わない旧ノートは steps=undefined のまま読める
//      （後方互換）。
//      bump を必ず実地確認する: Graphium 起動時に v22 インデックスが v23 として
//      再構築される（ensureIndex 内の version mismatch full rebuild 経路）。
// v24: マルチカラム（columnList / column）をアウトライン収集で透過する。
//      カラムはレイアウト用のラッパーなので、カラムの中に置かれた見出し・step も
//      「トップレベル相当」としてアウトライン・検索に載せる。カラムを使わない
//      既存ノートの収集結果は変わらない（後方互換）。
//      bump を必ず実地確認する: Graphium 起動時に v23 インデックスが v24 として
//      再構築される（ensureIndex 内の version mismatch full rebuild 経路）。
// 25: sharedCitation ブロックのタイトル・ファイル名を検索テキストに含める
// v26: importSource.contentHash を importSourceHash として mirror。
//      投入口（note-dedupe）の重複判定を「タイトル一致で絞ってから doc を読んで
//      ハッシュを見る」2 段構えから、index だけを見るハッシュ直接照合に変更した
//      （リネームされたファイルでも中身が同じなら重複と判定できるように）。
//      旧ノートは importSourceHash=undefined のまま読める（後方互換）。
//      bump を必ず実地確認する: Graphium 起動時に v25 インデックスが v26 として
//      再構築される（ensureIndex 内の version mismatch full rebuild 経路）。
// v27: wikiKind が取りうる値に "answer"（AI チャットの回答をナレッジ層に書き戻したページ）
//      を追加。既存インデックスは wikiKind の値そのものを再検証しないため互換上は問題ない
//      が、schema bump の慣例（フィールドの意味が増えたら version を上げる）に合わせる。
//      bump を必ず実地確認する: Graphium 起動時に v26 インデックスが v27 として
//      再構築される（ensureIndex 内の version mismatch full rebuild 経路）。
// v28: 見出し・step のタイトル・ラベルのプレビュー（extractBlockText）の inline の文字列化を
//      markdown-export/inline-text.ts の inlineContentToText（平文）に揃えた。リンクが
//      "[object Object]"、インライン数式が空文字になっていたのを、リンクは中身の文字、
//      数式は $…$ にする。NoteIndexEntry のフィールドは変わらない。リンク・数式を含む
//      見出し等を持つ既存ノートを作り直すための bump（Wiki のエントリは起動のたびに
//      buildIndexEntry で作り直されるので、版に関係なく直る）。
//      bump を必ず実地確認する: Graphium 起動時に v27 インデックスが v28 として
//      再構築される（ensureIndex 内の version mismatch full rebuild 経路）。
// v29: createdAt をファイルの作成時刻ではなくノートに書かれた作成日（doc.createdAt）から
//      取る。ファイルの作成時刻はコピー・同期・復元でその時刻に変わるため、作り直した
//      索引では一覧の作成日がずれ、保存のたびに doc の値へ戻って並びが動いていた。
//      NoteIndexEntry のフィールドは変わらない。ずれた作成日を持つ既存索引を直すための bump。
//      bump を必ず実地確認する: Graphium 起動時に v28 インデックスが v29 として
//      再構築される（ensureIndex 内の version mismatch full rebuild 経路）。
// v30: modifiedAt をファイルの更新時刻ではなくノートに書かれた更新日時（doc.modifiedAt）から
//      取る。ファイルの更新時刻は「これまでのノートをまとめて A4 にする」のような幅だけの
//      書き換え・コピー・同期・復元でその時刻に変わるため、作り直した索引では一覧の更新日時と
//      並びが崩れていた。doc に無い・日時として読めないときだけファイルの時刻で補う。
//      古さ（ファイルが外で変わったか）の判定は、ファイルの更新時刻を別項目
//      fileModifiedAt に持ち、それと比べる。NoteIndexEntry に fileModifiedAt を足した。
//      bump を必ず実地確認する: Graphium 起動時に v29 インデックスが v30 として
//      再構築される（ensureIndex 内の version mismatch full rebuild 経路）。
// v31: derivedFromClaims（話題・洞察のメンバー知見の ID 配列）を NoteIndexEntry に写す。
//      全体グラフは索引だけから辺を作るが、知見↔話題の関係は wikiMeta.derivedFromClaims /
//      topicIds にしか無く outgoingLinks には出ないため、知見と話題を結ぶ辺が 1 本も
//      描けず、話題を中心に島を組む配置が成り立たなかった。
//      bump を必ず実地確認する: Graphium 起動時に v30 インデックスが v31 として
//      再構築される（ensureIndex 内の version mismatch full rebuild 経路）。
// v32: checklist（チェックリスト項目の一覧）を NoteIndexEntry に足す。ブロック木の全体
//      （step・カラム・入れ子の項目の中も）から checkListItem を文書順に集め、本文・
//      チェック済みか・文中のリンク先を写す。MCP の list_todos が「まだチェックしていない
//      項目」をノート横断で、ノート本体を読まずに返すための索引。期限・優先度・担当の
//      ような管理の状態は持たない（やることはノートの中に書き、ここは眺めるだけ）。
//      チェックリストを使わないノートでは undefined のまま読める（後方互換）。
//      bump を必ず実地確認する: Graphium 起動時に v31 インデックスが v32 として
//      再構築される（ensureIndex 内の version mismatch full rebuild 経路）。
// v33: 本文の @ リンクを「向きの無いつながり」として読み分けるための 2 項目を足す。
//      - derivedFromNoteId（このノートを「派生」で作った元のノート）を NoteIndexEntry に写す
//      - outgoingLinks のうち doc.noteLinks から来た線に via: "noteLink" を付ける
//      noteLinks の X→Y は、Y の derivedFromNoteId が X のときだけ派生（親 → 子）で、それ以外は
//      本文の @ などでつないだだけの線（lib/note-link-kind.ts）。全体グラフ・MCP の来歴が
//      ノート本体を読まずに見分けられるよう索引に持つ。保存されたノートは書き換えない。
//      v32 以前の索引（項目が無い）は、来歴の読み手が本体を読んで補う。
//      bump を必ず実地確認する: Graphium 起動時に v32 インデックスが v33 として
//      再構築される（ensureIndex 内の version mismatch full rebuild 経路）。
// v34: テンプレートの一覧で「このテンプレートから作ったノート」を数えて辿るため、
//      ノートの templateFrom（どのテンプレートから作ったか）を NoteIndexEntry.templateFrom に写す。
//      sharedId → shared、userTemplateId → user、officialTemplateId → official の 3 種類で、
//      テンプレートの id だけを持つ（題名・日時は持たない）。保存されたノートは書き換えない。
//      v33 以前の索引（項目が無い）は、起動時の全件作り直しで埋まる。
//      bump を必ず実地確認する: Graphium 起動時に v33 インデックスが v34 として
//      再構築される（ensureIndex 内の version mismatch full rebuild 経路）。
// v35: 録音・文字起こしを持つノートの印。
//      本文のどこかに、録音済みの文字起こしブロック（meetingTranscript で fileId か recordingId を持つ）
//      があれば NoteIndexEntry.hasRecording を true にする。記録の画面が「録音から」の札を出すのに使う
//      （素材の usedIn はブロックの種類を持たないので、索引だけでは見分けられなかった）。
//      保存されたノートは書き換えない。v34 以前の索引（項目が無い）は、起動時の全件作り直しで埋まる。
//      bump を必ず実地確認する: Graphium 起動時に v34 インデックスが v35 として
//      再構築される（ensureIndex 内の version mismatch full rebuild 経路）。
// v36: ocrAltText フィールド追加（macOS の Vision による検索用の別の読み）。
//      page.mediaOcr[*].altText を改行区切りで集約し、ノート一覧の検索（searchNotes）の
//      対象に含める。表示・AI への本文には使わない。既存エントリは ocrAltText=undefined のまま
//      読める（後方互換）。プロジェクトの決まり（NoteIndexEntry を変えたら bump）に従う。
//      bump を必ず実地確認する: Graphium 起動時に v35 インデックスが v36 として
//      再構築される（ensureIndex 内の version mismatch full rebuild 経路）。
// v37: ノートの種類（kind: "plan" / "note"）を NoteIndexEntry.kind に写す。
//      計画かどうかをフォルダ（旧予約フォルダ「計画」）ではなくノート自身の印で決めるようにしたため、
//      工程グラフ・計画の PROV 書き出し・MCP の export_prov が本体を読まずに計画を見分けられるよう
//      索引に持つ。kind の無い旧ノートは resolveNoteKind（旧予約フォルダでの読み替え）の結果を写す。
//      ナレッジ・スキルのページは undefined。保存されたノートは書き換えない。
//      v36 以前の索引（項目が無い）を読む側は、noteContexts で読み替える（isPlanNote が同じ規則）。
//      bump を必ず実地確認する: Graphium 起動時に v36 インデックスが v37 として
//      再構築される（ensureIndex 内の version mismatch full rebuild 経路）。
// v38: 資料の日付（sourceDate）とその種類（sourceDateKind）を NoteIndexEntry に写す。
//      ノートの作成日時（createdAt）とは別に「その資料がいつのものか」を持たせ、一覧の
//      「資料の日付」の列と並べ替えに使う。保存形（YYYY / YYYY-MM / YYYY-MM-DD）でない値は写さない。
//      保存されたノートは書き換えない。v37 以前の索引（項目が無い）は、起動時の全件作り直しで埋まる。
//      bump を必ず実地確認する: Graphium 起動時に v37 インデックスが v38 として
//      再構築される（ensureIndex 内の version mismatch full rebuild 経路）。
// v39: 共有の状態（sharedEntryId）を NoteIndexEntry に写す。doc.sharedRef の id（共有エントリの id）で、
//      ノート・ナレッジを共有フォルダに共有しているときだけ持つ。提案として共有しているノート
//      （sharedRef.type === "proposal"）は持たない（そのノート自身が共有されているわけではない）。
//      一覧の行と左ナビのフォルダに「共有済み」を出すのに使う。保存されたノートは書き換えない。
//      v38 以前の索引（項目が無い）は、起動時の全件作り直しで埋まる。
//      bump を必ず実地確認する: Graphium 起動時に v38 インデックスが v39 として
//      再構築される（ensureIndex 内の version mismatch full rebuild 経路）。
// v40: 人が書き換えた日ごとの最後の保存時刻（editedAt）を NoteIndexEntry に写す。
//      来歴の版（documentProvenance.revisions）のうち人の操作で残った版の savedAt を、端末の
//      暦日でまとめる。ホームは今まで最後の更新日（modifiedAt）の 1 日にしか「更新」の行を
//      出せず、続けて書き換えると前の日の行が消えていた。日ごとに行を出すため、本体を
//      読まずに書き換えた日が分かるよう索引に持つ。ナレッジのページは持たない。
//      保存されたノートは書き換えない。v39 以前の索引（項目が無い）は、起動時の全件作り直しで埋まる。
//      bump を必ず実地確認する: Graphium 起動時に v39 インデックスが v40 として
//      再構築される（ensureIndex 内の version mismatch full rebuild 経路）。
// v41: annotationText フィールド追加（画像・チャートの注釈の文字）。
//      page.imageAnnotations の文字の注釈と、chart ブロックの config.annotations の文字の注釈を
//      改行区切りで集約し、ノート一覧の検索（searchNotes）の対象に含める（OCR の ocrText と同じ扱い）。
//      画像・チャートの注釈が印刷・Word に載るようになったのと同時に、注釈の文字でノートを引けるようにした。
//      既存エントリは annotationText=undefined のまま読める（後方互換）。保存されたノートは書き換えない。
//      bump を必ず実地確認する: Graphium 起動時に v40 インデックスが v41 として
//      再構築される（ensureIndex 内の version mismatch full rebuild 経路）。
// v42: calcValues フィールド追加（計算ブロックで出した値）。
//      計算ブロックの来歴（PROV）で Entity になる値（そのブロックの結果・下の計算が借りた値・
//      表へ書き戻した値・チャートが読んだ値）を、変数名・注釈・Entity の id で載せる。
//      MCP の find_notes_using / list_entities（チャットの同名の道具も）が種別 calculated で引く。
//      既存エントリは calcValues=undefined のまま読める（後方互換）。保存されたノートは書き換えない。
//      bump を必ず実地確認する: Graphium 起動時に v41 インデックスが v42 として
//      再構築される（ensureIndex 内の version mismatch full rebuild 経路）。
// v43: ラベル付きの表（ステップの欄が使う表）を、行・項目ごとに inlineLabels へ載せる。
//      今までは表全体を labels の 1 件（全セルをつないだ文字）としか持たず、欄に書いた材料・
//      条件が、名前の一覧・手順抽出の名寄せ・AI の道具（find_notes_using など）から引けなかった。
//      型は変えていない（既存の形の件数が増えるだけ）。保存されたノートは書き換えない。
//      bump を必ず実地確認する: Graphium 起動時に v42 インデックスが v43 として
//      再構築される（ensureIndex 内の version mismatch full rebuild 経路）。
export const INDEX_SCHEMA_VERSION = 43;

export type GraphiumIndex = {
  version: number;
  updatedAt: string;
  notes: NoteIndexEntry[];
};

export type NoteIndexEntry = {
  noteId: string;
  title: string;
  /**
   * 一覧に出す・並べる更新日時。ノートに記録された doc.modifiedAt（v30）。
   * 無い・日時として読めないときだけファイルの更新時刻で補う。
   */
  modifiedAt: string;
  /**
   * 索引を作った時点のストレージファイルの更新時刻（v30）。索引が古くなったか
   * （ファイルが外で変わったか）の判定だけに使い、表示・並べ替えには使わない。
   * 保存で索引を更新した箇所は、ファイルの時刻が取れないので更新した時刻を入れる。
   * 無いエントリ（Wiki など別管理で引き継いだもの）は modifiedAt で代用する。
   */
  fileModifiedAt?: string;
  createdAt: string;
  /**
   * 人がこのノートを書き換えた日ごとの、その日の最後の保存時刻（v40・古い順）。
   * 来歴（documentProvenance）の版のうち、人の操作（isHumanActivityType）で残った版の
   * savedAt を端末の暦日でまとめた。日の区切りは索引を作った端末の時刻帯。
   * ホームの「更新」の行を、書き換えた日ごとに出すのに使う。
   * ナレッジ（source === "ai"）のページと、人の版が 1 つも無いノートは持たない。
   */
  editedAt?: string[];
  headings: {
    blockId: string;
    text: string;
    level: 2 | 3;
  }[];
  /**
   * step コンテナ（手順ブロック）のタイトル一覧。
   * 見出しと違いレベルを持たない（工程は並びであって階層ではない）ため
   * headings とは別フィールドにする。step を使わないノートでは undefined。
   */
  steps?: {
    blockId: string;
    text: string;
  }[];
  /**
   * チェックリスト項目（checkListItem）の一覧（v32）。ブロック木の全体から文書順に集める。
   * - text: 項目の本文（平文。リンクは中身の文字）
   * - checked: チェック済みか
   * - links: 本文中のリンク先 URL（無ければ省く）。外部のタスク管理ツールの項目と
   *   突き合わせる鍵に使う（Graphium 側は URL を解釈しない）
   * チェックリストを使わないノートでは undefined。
   */
  checklist?: {
    blockId: string;
    text: string;
    checked: boolean;
    links?: string[];
  }[];
  labels: {
    blockId: string;
    label: string;
    preview: string;
  }[];
  outgoingLinks: {
    targetNoteId: string;
    targetBlockId?: string;
    layer: "prov" | "knowledge";
    /**
     * doc.noteLinks から来た線なら "noteLink"（v33）。noteLinks は派生（相手の
     * derivedFromNoteId がこのノート）と、本文の @ などの向きの無いつながりが混ざるので、
     * 読み手は lib/note-link-kind.ts で見分ける。それ以外の線（provLinks・derivedFromNoteId・
     * knowledgeLinks・表の行）は未設定
     */
    via?: "noteLink";
  }[];
  /**
   * このノートを「派生」で作った元のノート（doc.derivedFromNoteId の写し。v33）。
   * noteLinks の線が派生かつながりかを、相手の本体を読まずに見分けるために持つ
   */
  derivedFromNoteId?: string;
  /**
   * このノートを作ったテンプレート（doc.templateFrom の写し。v34）。
   * テンプレート一覧の「使ったノート」の件数と辿りに使う。id は種類ごとに
   * 共有 = SharedEntry.id / user = UserTemplateRecord.id / official = TemplateDef.id
   */
  templateFrom?: { kind: "official" | "user" | "shared"; id: string };
  /**
   * 録音・文字起こしを持つノートか（v35）。録音済みの文字起こしブロックが本文にあれば true。
   * 無いノートは undefined。記録の画面の「録音から」の札に使う。
   */
  hasRecording?: true;
  /** ドキュメントソース: "human" or "ai"（Wiki）or "skill" */
  source?: "human" | "ai" | "skill";
  /** Wiki ドキュメントの種類（source === "ai" の場合のみ） */
  wikiKind?: WikiKind;
  /** 作者 (username)。Claude Code Skill 等で書かれたノートは指示者の OS ユーザー名が入る */
  author?: string;
  /** 書記役の LLM モデル ID (例: claude-opus-4-7)。人間が直接書いたノートでは未設定 */
  model?: string;
  /**
   * source === "ai" の wiki エントリのみ設定される。
   * このエントリが派生元として参照する通常ノートの ID 配列（wikiMeta.derivedFromNotes）。
   * 通常ノート → 派生 wiki エントリの逆引き lookup を実装するために保存する。
   */
  derivedFromNotes?: string[];
  /**
   * wikiKind が topic / atom のエントリのみ設定される（v31）。
   * メンバー知見（話題が束ねている Claim / 洞察の元になった Claim）の ID 配列
   * （wikiMeta.derivedFromClaims）。全体グラフの知見→話題・知見→洞察の派生辺に使う。
   */
  derivedFromClaims?: string[];
  /**
   * インラインラベル（Phase D-3-α）。
   * ノート本文の inline style ハイライト（material / tool / attribute / output）と
   * メディアブロックのサイドストア (`page.mediaInlineLabels`) を集約したエントリ群。
   *
   * - blockId: ハイライトが属するブロック ID（メディアブロックの場合はそのメディアの ID）
   * - label: コアラベル種別
   * - text: ハイライトされたテキスト（メディアの場合は `block.props.name` など）。
   *   referent 単位 (entityId) で同一ブロック内の text を結合する
   * - entityId: PROV Entity の同一性キー（同じ referent の重複ハイライトをまとめるため）
   *
   * LabelGalleryView では `text` をキーにグルーピングして「インプット → NaCl 5件」
   * のような referent ベースの一覧表示を行う。
   */
  inlineLabels?: {
    blockId: string;
    label: "material" | "tool" | "attribute" | "output";
    text: string;
    entityId: string;
  }[];
  /**
   * 計算ブロックで出した値（v42）。来歴（PROV）で Entity になるもの
   * （そのブロックの結果・下の計算が借りた値・表へ書き戻した値・チャートが読んだ値）だけを載せ、
   * 途中の値・関数の定義は載せない。entityId は書き出しの Entity の id（calcvalue_…）と同じ。
   * 計算ブロックが無いノートでは undefined。
   */
  calcValues?: {
    blockId: string;
    name: string;
    label?: string;
    entityId: string;
  }[];
  /**
   * ゴミ箱に入れた日時（ISO 文字列）。
   * セットされていればこのノートはゴミ箱内とみなし、メイン一覧・検索・picker・グラフから除外する。
   * 復元すると undefined に戻る。完全削除でエントリ自体が除去される。
   */
  deletedAt?: string;
  /**
   * アーカイブした日時（ISO 文字列）。
   * セットされていればこのノートはアーカイブ済みとみなし、ノート一覧・検索・最近から除外する。
   * ただし引用・regenerate・グラフ探索など参照解決系では透過的に取得できる
   * （loadDoc が archived/ プレフィックスにフォールバックする）。
   *
   * deletedAt とは別フィールド: deletedAt はユーザーの削除意思、archivedAt はシステム都合の退避
   * （主に Concept merge 吸収時の参照保護）。アーカイブからは「復元」のみで、
   * 完全削除はゴミ箱に戻してから行う。
   */
  archivedAt?: string;
  /**
   * 投入口（intake）で取り込んだ元ファイルの中身の SHA-256（v26）。
   * doc.importSource.contentHash を mirror する。投入口の重複判定
   * （note-dedupe）が doc を読まずに index だけで「中身が同じファイルの
   * 再取り込みか」を判定できるようにするためのフィールド。
   * 投入口以外で作ったノート・importSource を持たない旧ノートは undefined。
   */
  importSourceHash?: string;
  /**
   * Concept の研究プロセス役割（提案 v4 Phase 1.1）。
   * wikiMeta.claimRole を mirror する。複数値可。
   * 一覧 UI でロール単位のフィルタや色分け表示に使う。
   */
  claimRole?: ClaimRole[];
  /** Atom の推論的役割（提案 v4 Phase 1.2）。wikiMeta.atomType を mirror。 */
  atomType?: AtomType;
  /** Synthesis の推論モード（提案 v4 Phase 1.3）。wikiMeta.synthesisMode を mirror。 */
  synthesisMode?: SynthesisMode;
  /** Synthesis の検証状態。wikiMeta.hypothesisStatus を mirror。 */
  hypothesisStatus?: HypothesisStatus;
  /**
   * Synthesis のテーマ（v20）。wikiMeta.theme を mirror。
   * 一覧 UI でテーマ別グルーピング / フィルタリングに使う。
   * 旧 synthesis（v20 以前生成）は undefined のまま。
   */
  theme?: string;
  /**
   * ユーザーが手で付ける「文脈ラベル」（v21）。doc.noteContexts を mirror。
   * ノート単位の自由な分類軸で、一覧の「文脈」列表示・列ヘッダフィルタ・文脈別集計に使う。
   * PROV ラベル（labels / inlineLabels）や theme（Synthesis lens）とは別軸・非流用。
   * 未付与ノートは undefined（「未分類」として扱う）。
   */
  noteContexts?: string[];
  /**
   * ノートの種類（v37）。doc.kind を写す（無い旧ノートは resolveNoteKind の読み替え結果）。
   * 計画を見分けるときは直接比べず isPlanNote(entry) を通す（v36 以前の索引の読み替えも兼ねる）。
   * ナレッジ・スキルのページは undefined。
   */
  kind?: "plan" | "note";
  /**
   * 資料の日付（v38）。doc.sourceDate を写す（"YYYY" / "YYYY-MM" / "YYYY-MM-DD"）。
   * 一覧の「資料の日付」の列と並べ替えに使う。無いノート・保存形でない値は undefined。
   * createdAt（Graphium で作った日時）とは別物。
   */
  sourceDate?: string;
  /** 資料の日付の種類（v38）。doc.sourceDateKind を写す。sourceDate が無ければ持たない */
  sourceDateKind?: "published" | "presented" | "recorded" | "other";
  /**
   * 共有エントリの id（v39）。doc.sharedRef.id を写す。ノート・ナレッジを共有フォルダに
   * 共有しているときだけ持つ。提案として共有しているノートは持たない。
   * 共有フォルダにまだあるかは、ここからは分からない（共有を解除すれば doc.sharedRef ごと消える）。
   */
  sharedEntryId?: string;
  /**
   * Claim / Atom の認識論的ステータス（Phase η, v15）。
   * wikiMeta.epistemicStatus を mirror する。一覧 UI で status filter に使う。
   * Phase η 以前に書かれた既存エントリでは undefined（読み込み側で interpretation 扱い）。
   */
  epistemicStatus?: EpistemicStatus;
  /**
   * Toulmin Rebuttal（Phase γ, v16）。Claim / Atom の wikiMeta.rebuttalConditions を mirror。
   * 一覧 UI で「rebuttal 付き Claim/Atom」のフィルタ・バッジ表示に使う。
   * Atom 側は「共通 rebuttal が伝播した」ことを意味する（spec §9, γ-6）。
   */
  rebuttalConditions?: string[];
  /**
   * Toulmin Backing（Phase γ, v16）。Claim のみ。wikiMeta.backing を mirror。
   * 教科書裏付け / 外部論文裏付け / 内部 Claim 裏付け の有無を一覧から把握するため
   * 配列をそのまま mirror する。
   */
  backing?: BackingEntry[];
  /**
   * Toulmin Modal qualifier（Phase γ, v16）。Claim のみ。
   * wikiMeta.modalQualifier を mirror。一覧 UI で「necessarily / probably / possibly / rarely」
   * のバッジ表示に使う。
   */
  modalQualifier?: ModalQualifier;
  /**
   * Phase δ (v17): Atom 間の dimensional 関係。wikiMeta.relatedAtoms を mirror する。
   * 一覧 UI で「関係つき Atom」のバッジ表示、Synthesizer の analogical / dialectic
   * 発火判定（applies-to-different-domain ペアの優先化）で参照する。
   * 0-3 件想定なので配列をそのまま mirror する（軽量）。
   */
  relatedAtoms?: AtomRelation[];
  /** OCR 画像ブロックから抽出したテキスト（横断検索用・改行区切り） */
  ocrText?: string;
  /**
   * 検索用の「別の読み」（macOS の Vision。画像ブロックの mediaOcr.altText を改行区切りで集約）。
   * ノート一覧の検索にだけ使い、表示・AI への本文・書き出しには出さない。optional（既存は undefined）
   */
  ocrAltText?: string;
  /**
   * 画像・チャートの注釈の文字（page.imageAnnotations と chart ブロックの config.annotations の文字の注釈を
   * 改行区切りで集約）。ノート一覧の検索にだけ使い、表示・AI への本文・書き出しには出さない。
   * optional（既存は undefined）
   */
  annotationText?: string;
};

// ── Drive API ──

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const INDEX_FILE_NAME = ".graphium-index.json";

// ストレージプロバイダー経由の認証付き fetch
function authedFetch(url: string, options: RequestInit = {}): Promise<Response> {
  return getActiveProvider().authedFetch(url, options);
}

// Graphium フォルダ ID を取得（google-drive.ts の getOrCreateFolder を再利用したいが、
// 循環 import を避けるため、ファイル検索で取得する）
let cachedFolderId: string | null = null;
async function getFolderId(): Promise<string> {
  if (cachedFolderId) return cachedFolderId;
  const query = `name='Graphium' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const res = await authedFetch(
    `${DRIVE_API}/files?q=${encodeURIComponent(query)}&fields=files(id)&spaces=drive`
  );
  const data = await res.json();
  if (data.files?.[0]?.id) {
    cachedFolderId = data.files[0].id;
    return cachedFolderId!;
  }
  throw new Error("Graphium フォルダが見つかりません");
}

// インデックスファイル ID のキャッシュ
let cachedIndexFileId: string | null = null;

/** モジュールキャッシュをクリア（サインアウト時に呼ぶ） */
export function clearIndexCache(): void {
  cachedFolderId = null;
  cachedIndexFileId = null;
}

async function findIndexFileId(): Promise<string | null> {
  if (cachedIndexFileId) return cachedIndexFileId;
  const folderId = await getFolderId();
  const query = `name='${INDEX_FILE_NAME}' and '${folderId}' in parents and trashed=false`;
  const res = await authedFetch(
    `${DRIVE_API}/files?q=${encodeURIComponent(query)}&fields=files(id)&spaces=drive`
  );
  const data = await res.json();
  if (data.files?.[0]?.id) {
    cachedIndexFileId = data.files[0].id;
    return cachedIndexFileId;
  }
  return null;
}

// インデックスファイルを読み込み
export async function readIndexFile(): Promise<GraphiumIndex | null> {
  // プロバイダーが readAppData をサポートしていればそちらを使う
  const provider = getActiveProvider();
  if (provider.readAppData) {
    // 控えは型どおりに整えて渡す（型の合わない欄が画面を落とさないように）
    return shapeIndex(await provider.readAppData("note-index"));
  }
  // Drive API 経由（Google Drive プロバイダー）
  const fileId = await findIndexFileId();
  if (!fileId) return null;
  const res = await authedFetch(`${DRIVE_API}/files/${fileId}?alt=media`);
  return shapeIndex(await res.json());
}

// 起動時に索引を読めなかった間は true。索引はゴミ箱・アーカイブの印の唯一の置き場所なので、
// 読めないまま作り直した索引（印が無い）で上書きすると、捨てたページが一覧へ戻ったきりになる
let indexWriteBlocked = false;

/** 索引を書いてよいか（読めるまで止める・読めたら再開する） */
export function setIndexWriteBlocked(blocked: boolean): void {
  indexWriteBlocked = blocked;
}

/** 起動時に読み直す間隔（ミリ秒）。一瞬の失敗なら、印の無い一覧を見せずに済む */
const STARTUP_READ_RETRY_MS = [300, 1000, 2000];

/**
 * 索引を読む。「無い」は index が null、「あるはずだが読めない」は unreadable が true。
 * 中身が壊れている（JSON として読めない）ものは、待っても直らないので「無い」と同じに扱い、作り直させる
 */
export async function readIndexFileOrUnreadable(
  retryMs: readonly number[] = STARTUP_READ_RETRY_MS,
): Promise<{ index: GraphiumIndex | null; unreadable: boolean }> {
  const provider = getActiveProvider();
  for (let attempt = 0; ; attempt++) {
    try {
      const index = provider.readAppDataStrict
        ? shapeIndex(await provider.readAppDataStrict("note-index"))
        : await readIndexFile();
      return { index, unreadable: false };
    } catch (err) {
      const wait = retryMs[attempt];
      if (wait === undefined) {
        // 書き込みの途中を読んだだけかもしれないので、壊れた中身も読み直してから決める
        if (err instanceof SyntaxError) return { index: null, unreadable: false };
        console.warn("インデックスを読めません:", err);
        return { index: null, unreadable: true };
      }
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

/** ゴミ箱・アーカイブの印が無い行に、保存してあった索引の印を付けた索引を返す（元は変えない） */
export function withStoredFlags(index: GraphiumIndex, stored: GraphiumIndex): GraphiumIndex {
  const flagged = new Map(stored.notes.filter((n) => n.archivedAt || n.deletedAt).map((n) => [n.noteId, n]));
  if (flagged.size === 0) return index;
  return {
    ...index,
    notes: index.notes.map((n) => {
      const prior = flagged.get(n.noteId);
      // 読めない間に付けた印は、そちらが新しい
      if (!prior || n.archivedAt || n.deletedAt) return n;
      return {
        ...n,
        ...(prior.archivedAt ? { archivedAt: prior.archivedAt } : {}),
        ...(prior.deletedAt ? { deletedAt: prior.deletedAt } : {}),
      };
    }),
  };
}

// インデックスファイルを保存（新規作成 or 上書き）
export async function saveIndexFile(index: GraphiumIndex): Promise<void> {
  if (indexWriteBlocked) return;
  // プロバイダーが writeAppData をサポートしていればそちらを使う
  const provider = getActiveProvider();
  if (provider.writeAppData) {
    await provider.writeAppData("note-index", index);
    return;
  }
  // Drive API 経由（Google Drive プロバイダー）
  const fileId = await findIndexFileId();
  const body = JSON.stringify(index);

  if (fileId) {
    // 上書き
    await authedFetch(`${UPLOAD_API}/files/${fileId}?uploadType=media`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body,
    });
  } else {
    // 新規作成
    const folderId = await getFolderId();
    const boundary = "graphium_index_boundary";
    const metadata = JSON.stringify({ name: INDEX_FILE_NAME, parents: [folderId] });
    const multipart =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
      `--${boundary}\r\nContent-Type: application/json\r\n\r\n${body}\r\n` +
      `--${boundary}--`;

    const res = await authedFetch(`${UPLOAD_API}/files?uploadType=multipart&fields=id`, {
      method: "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body: multipart,
    });
    const data = await res.json();
    cachedIndexFileId = data.id;
  }
}

// ── インデックスエントリ構築 ──

/** 日時として読める文字列か（doc.modifiedAt が無い・壊れているときの判定） */
function isReadableDate(value: unknown): value is string {
  return typeof value === "string" && value !== "" && !Number.isNaN(new Date(value).getTime());
}

/** 端末の時刻帯での暦日（YYYY-MM-DD）。読めない日時は null */
function localDayKey(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * 人が書き換えた日ごとの、その日の最後の保存時刻を古い順に返す（v40）。
 * 来歴の版のうち、人の操作（isHumanActivityType）で残った版だけを見る。
 * AI の書き足し・既定への同期・資料の日付の付け替えは数えない。1 つも無ければ undefined。
 */
export function collectHumanEditDays(doc: GraphiumDocument): string[] | undefined {
  const prov = doc.documentProvenance;
  if (!prov?.revisions?.length) return undefined;
  const activityType = new Map(prov.activities?.map((a) => [a.id, a.type]) ?? []);
  const lastByDay = new Map<string, { iso: string; ms: number }>();
  for (const rev of prov.revisions) {
    const type = activityType.get(rev.wasGeneratedBy);
    if (!type || !isHumanActivityType(type)) continue;
    const day = localDayKey(rev.savedAt);
    if (!day) continue;
    const ms = new Date(rev.savedAt).getTime();
    const prev = lastByDay.get(day);
    if (!prev || ms > prev.ms) lastByDay.set(day, { iso: rev.savedAt, ms });
  }
  if (lastByDay.size === 0) return undefined;
  return [...lastByDay.values()].sort((a, b) => a.ms - b.ms).map((v) => v.iso);
}

/** 索引エントリのファイル更新時刻（古さの判定用）。無ければ modifiedAt で代用 */
function entryFileModifiedAt(entry: Pick<NoteIndexEntry, "fileModifiedAt" | "modifiedAt">): string {
  return entry.fileModifiedAt ?? entry.modifiedAt;
}

// GraphiumDocument からインデックスエントリを構築
/** doc.templateFrom を索引の形（種類 + id）にする。共有 > 個人 > 公式の順で最初に見つかったものを採る */
export function indexTemplateFrom(
  from: GraphiumDocument["templateFrom"],
): NoteIndexEntry["templateFrom"] {
  if (!from) return undefined;
  if (from.sharedId) return { kind: "shared", id: from.sharedId };
  if (from.userTemplateId) return { kind: "user", id: from.userTemplateId };
  if (from.officialTemplateId) return { kind: "official", id: from.officialTemplateId };
  return undefined;
}

/**
 * 録音済みの文字起こしブロックがあるか（置かれた深さを問わない）。
 * 録音前のブロック（fileId も recordingId も空）は数えない。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function hasRecordedTranscript(blocks: readonly any[]): boolean {
  for (const b of blocks) {
    if (b?.type === "meetingTranscript" && (b.props?.fileId || b.props?.recordingId)) return true;
    if (Array.isArray(b?.children) && b.children.length > 0 && hasRecordedTranscript(b.children)) return true;
  }
  return false;
}

/**
 * 前の読み方の outgoingLinks（保存されたノートを自前で読む）。
 * provLinks → knowledgeLinks → 表の行（tableMeta があればそれだけ、無ければ indexTables）→ derivedFromNoteId → noteLinks。
 * 形が整っていない文書の読み方として残す（buildIndexEntry が回す）。テストの比べる相手でもある
 */
export function legacyOutgoingLinks(doc: GraphiumDocument): NoteIndexEntry["outgoingLinks"] {
  const page = doc.pages[0];
  const outgoingLinks: NoteIndexEntry["outgoingLinks"] = [];
  if (page) {
    // provLinks からの出力リンク
    for (const link of page.provLinks || []) {
      if (link.targetNoteId) {
        outgoingLinks.push({
          targetNoteId: link.targetNoteId,
          targetBlockId: link.targetBlockId || undefined,
          layer: "prov",
        });
      }
    }

    // knowledgeLinks からの出力リンク
    for (const link of page.knowledgeLinks || []) {
      if (link.targetNoteId) {
        outgoingLinks.push({
          targetNoteId: link.targetNoteId,
          targetBlockId: link.targetBlockId || undefined,
          layer: "knowledge",
        });
      }
    }

    // テーブルの行 → ノート紐付けからの出力リンク。
    // tableMeta（新形式）を持つノートはそれだけを見る — 旧 indexTables は読み込み時に
    // 変換されるので、両方が同時に有効になることはない
    const rowNoteLinks = page.tableMeta
      ? Object.values(page.tableMeta).map((meta) => meta.noteLinks ?? {})
      : Object.values(page.indexTables || {});
    for (const linkedNotes of rowNoteLinks) {
      for (const targetNoteId of Object.values(linkedNotes as Record<string, string>)) {
        outgoingLinks.push({ targetNoteId, layer: "knowledge" });
      }
    }
  }

  // derivedFromNoteId
  if (doc.derivedFromNoteId) {
    outgoingLinks.push({ targetNoteId: doc.derivedFromNoteId, layer: "prov" });
  }
  // noteLinks
  if (doc.noteLinks) {
    for (const link of doc.noteLinks) {
      outgoingLinks.push({
        targetNoteId: link.targetNoteId,
        targetBlockId: link.sourceBlockId || undefined,
        layer: "prov",
        via: "noteLink",
      });
    }
  }
  return outgoingLinks;
}

/** 本番の outgoingLinks。形が整っていれば関係の抽出から、そうでなければ前の読み方 */
function outgoingLinksOf(noteId: string, doc: GraphiumDocument): NoteIndexEntry["outgoingLinks"] {
  if (!hasWellFormedIndexLinkFields(doc)) return legacyOutgoingLinks(doc);
  return outgoingLinksFromRelations(extractNoteRelations(noteId, doc, { blockContents: false, sites: INDEX_LINK_SITES }), !!doc.pages[0]?.tableMeta);
}

export function buildIndexEntry(
  noteId: string,
  doc: GraphiumDocument,
  file?: GraphiumFile,
): NoteIndexEntry {
  // ノートの欄を写すだけなので、型の合わない値はここで落とす
  const shaped = shapeIndexEntry(buildIndexEntryWith(noteId, doc, file, outgoingLinksOf));
  if (!shaped) throw new Error("索引化できないノートです（ノートの ID がありません）");
  return shaped;
}

/**
 * buildIndexEntry の本体（型の整えをかける前）。outgoingLinks の作り方だけ差し替えられる（新旧の突き合わせテスト用。
 * 線以外の欄・例外の出方は、どの作り方でも同じ）
 */
export function buildIndexEntryWith(
  noteId: string,
  doc: GraphiumDocument,
  file: GraphiumFile | undefined,
  linksOf: (noteId: string, doc: GraphiumDocument) => NoteIndexEntry["outgoingLinks"],
): NoteIndexEntry {
  const page = doc.pages[0];
  const headings: NoteIndexEntry["headings"] = [];
  const steps: NonNullable<NoteIndexEntry["steps"]> = [];
  const labels: NoteIndexEntry["labels"] = [];
  const inlineLabels: NonNullable<NoteIndexEntry["inlineLabels"]> = [];
  const checklist: NonNullable<NoteIndexEntry["checklist"]> = [];
  // 計算ブロックで出した値（v42）。来歴の Entity と同じ判定
  const calcValues = page ? calcIndexValuesOf(page.blocks || []) : [];

  if (page) {
    // チェックリスト項目を文書順に集める（v32）。見出しと違い、置かれた深さを問わず拾う
    // （step の中・カラムの中・入れ子の項目の子も）。本文が空の項目は載せない。
    collectChecklist(page.blocks || [], checklist);

    // 見出しと step コンテナを文書順に収集する。
    // 見出しは従来どおりトップレベルのみを対象にするが、step の中に置かれた
    // 見出しは outline から消えてしまうので step の内側だけは再帰して拾う
    // （step は新ブロック型なので、既存ノートの収集結果は変わらない）。
    const collectOutline = (blocks: any[], insideStep: boolean) => {
      for (const block of blocks || []) {
        if (block?.type === "step") {
          const text = extractInlineText(block.content);
          if (text) steps.push({ blockId: block.id, text });
          // step の子（入れ子の step・中の見出し）も拾う
          if (block.children?.length) collectOutline(block.children, true);
          continue;
        }
        // マルチカラムはレイアウト用ラッパーなので透過する（v24）。
        // カラム内の見出し・step は「トップレベル相当」として扱う
        // （insideStep を引き継ぎ、カラム自体は outline に出さない）。
        if (block?.type === "columnList" || block?.type === "column") {
          if (block.children?.length) collectOutline(block.children, insideStep);
          continue;
        }
        if (
          block?.type === "heading" &&
          (block.props?.level === 2 || block.props?.level === 3)
        ) {
          const text = extractInlineText(block.content);
          if (text) {
            headings.push({ blockId: block.id, text, level: block.props.level });
          }
        }
        // step の内側だけ、さらに下も辿る（トップレベルの従来挙動は変えない）
        if (insideStep && block?.children?.length) {
          collectOutline(block.children, true);
        }
      }
    };
    collectOutline(page.blocks || [], false);

    // インラインハイライトを集計（Phase D-3-α）
    // BlockNote の inline style として保存されている material/tool/attribute/output を
    // ブロックツリー全体から拾い、(blockId, label, entityId) 単位で text を連結する。
    collectInlineLabels(page.blocks || [], inlineLabels);

    // ラベル付きの表（ステップの欄）は行ごとに 1 件（v43）
    collectTableRowLabels(page.blocks || [], page.labels, inlineLabels);

    // メディアブロックのインラインラベル（Phase D-3-β サイドストア）
    if (page.mediaInlineLabels) {
      const blockById = new Map<string, any>();
      const collectBlocks = (bs: any[]) => {
        for (const b of bs) {
          if (b?.id) blockById.set(b.id, b);
          if (b?.children?.length) collectBlocks(b.children);
        }
      };
      collectBlocks(page.blocks || []);
      for (const [blockId, entry] of Object.entries(page.mediaInlineLabels)) {
        if (!entry?.label) continue;
        const block = blockById.get(blockId);
        const url: string | undefined =
          typeof block?.props?.url === "string" ? block.props.url : undefined;
        const name: string | undefined =
          typeof block?.props?.name === "string" ? block.props.name : undefined;
        const text =
          name ||
          // 復号できない % を含む url（"50%off.png" など）で、ノートごと索引から落とさない
          (url ? urlBasename(url) : "") ||
          blockId.slice(0, 8);
        inlineLabels.push({
          blockId,
          label: entry.label,
          text,
          entityId: entry.entityId,
        });
      }
    }

    // ラベルを収集（子ブロックも再帰的に検索、テーブル・子要素のテキストも取得）
    // ブロックが削除済みでラベルだけ残っている場合はスキップ（ゴーストラベル除去）
    // v2 以前の旧データが混入してもインデックスは内部キーで統一するため normalize する。
    const labelEntries = Object.entries(page.labels || {});
    // ラベルごとに木を頭から探すと 2 乗になるので、1 回たどって引く
    const labelTargets = labelEntries.length > 0 ? firstBlockById(page.blocks || []) : undefined;
    for (const [blockId, label] of labelEntries) {
      const block = labelTargets?.get(blockId);
      if (!block) continue;
      // props.text が文字列でないブロックで、ノートごと索引から落とさない
      const rawPreview = extractBlockText(block);
      const preview = typeof rawPreview === "string" ? rawPreview.slice(0, 80) : "";
      labels.push({ blockId, label: normalizeLabel(label as string), preview });
    }
  }

  // 出力リンク。形が整っていれば関係の抽出から、そうでなければ前の読み方（legacyOutgoingLinks）で作る。
  // 位置は前の読み方と同じ（チェックリスト・見出し・ラベルの収集のあと）。例外の出方・順は変えない
  const outgoingLinks = linksOf(noteId, doc);

  // 作者 / モデルの抽出
  // - 通常ノート (source !== "ai"): generatedBy.user.username と generatedBy.model を使う
  // - Wiki (source === "ai"): wikiMeta.generatedBy.model を使う。作者は LLM 自身なので username は無し
  const author = doc.generatedBy?.user?.username;
  const model = doc.generatedBy?.model ?? doc.wikiMeta?.generatedBy?.model;

  return {
    noteId,
    title: doc.title,
    // 更新日時はノートに書かれた更新日時を正とする（作成日と同じ理由。ファイルの更新時刻は
    // 幅だけの一括書き換え・コピー・同期で動く）。読めないときだけファイルの時刻で補う
    modifiedAt: isReadableDate(doc.modifiedAt) ? doc.modifiedAt : (file?.modifiedTime ?? doc.modifiedAt),
    // 古さの判定用。file が無い（保存直後のメモリ上の更新）ときは今の時刻
    fileModifiedAt: file?.modifiedTime ?? new Date().toISOString(),
    // 作成日はノートに書かれた作成日を正とする。ファイルの作成時刻はコピー・同期・
    // バックアップからの復元のたびにその時刻へ変わるので、それを優先すると、索引を
    // 作り直したときに一覧の作成日がずれ、保存した瞬間（doc の値で作り直される）に
    // 並びが動く。doc に無いときだけファイルの時刻で補う
    createdAt: doc.createdAt || file?.createdTime || "",
    // 人が書き換えた日ごとの最後の保存時刻（v40）。ナレッジのページは持たない
    editedAt: doc.source === "ai" ? undefined : collectHumanEditDays(doc),
    headings,
    // step を使わないノートでは undefined のまま（既存インデックスと同じ形）
    steps: steps.length ? steps : undefined,
    // チェックリストを使わないノートでは undefined（v32）
    checklist: checklist.length ? checklist : undefined,
    labels,
    outgoingLinks,
    derivedFromNoteId: doc.derivedFromNoteId || undefined,
    templateFrom: indexTemplateFrom(doc.templateFrom),
    hasRecording: page && hasRecordedTranscript(page.blocks || []) ? true : undefined,
    source: doc.source,
    wikiKind: doc.wikiMeta?.kind,
    author,
    model,
    derivedFromNotes: doc.wikiMeta?.derivedFromNotes,
    derivedFromClaims: doc.wikiMeta?.derivedFromClaims,
    importSourceHash: doc.importSource?.contentHash,
    inlineLabels: inlineLabels.length > 0 ? inlineLabels : undefined,
    calcValues: calcValues.length > 0 ? calcValues : undefined,
    claimRole: doc.wikiMeta?.claimRole,
    atomType: doc.wikiMeta?.atomType,
    synthesisMode: doc.wikiMeta?.synthesisMode,
    hypothesisStatus: doc.wikiMeta?.hypothesisStatus,
    theme:
      doc.wikiMeta?.kind === "synthesis" && typeof doc.wikiMeta?.theme === "string" && doc.wikiMeta.theme.trim()
        ? doc.wikiMeta.theme.trim()
        : undefined,
    // ユーザーが手で付ける文脈ラベル（v21）。trim + 空除去 + 重複除去してから mirror。
    // 1 つも無ければ undefined（「未分類」）にして一覧側の分岐を単純化する。
    noteContexts: normalizeNoteContexts(doc.noteContexts),
    // ノートの種類（v37）。ナレッジ・スキルのページは持たない
    kind: doc.wikiMeta || doc.skillMeta ? undefined : resolveNoteKind(doc),
    // 資料の日付（v38）。保存形でない値は写さない
    sourceDate: normalizeStoredSourceDate(doc.sourceDate),
    sourceDateKind: normalizeStoredSourceDate(doc.sourceDate) ? normalizeSourceDateKind(doc.sourceDateKind) : undefined,
    // 共有の状態（v39）。提案として共有しているノートは「共有済み」に数えない
    sharedEntryId:
      doc.sharedRef?.id && doc.sharedRef.type !== "proposal" ? doc.sharedRef.id : undefined,
    epistemicStatus: doc.wikiMeta?.epistemicStatus,
    rebuttalConditions:
      doc.wikiMeta?.rebuttalConditions && doc.wikiMeta.rebuttalConditions.length > 0
        ? doc.wikiMeta.rebuttalConditions
        : undefined,
    backing:
      doc.wikiMeta?.backing && doc.wikiMeta.backing.length > 0
        ? doc.wikiMeta.backing
        : undefined,
    modalQualifier: doc.wikiMeta?.modalQualifier,
    relatedAtoms:
      doc.wikiMeta?.relatedAtoms && doc.wikiMeta.relatedAtoms.length > 0
        ? doc.wikiMeta.relatedAtoms
        : undefined,
    // 画像 OCR テキスト（page.mediaOcr サイドストア。画像を中身の文字で引けるようにする）
    ocrText: collectOcrText(page?.mediaOcr),
    // 検索用の別の読み（探す経路だけで使う）
    ocrAltText: collectOcrAltText(page?.mediaOcr),
    // 画像・チャートの注釈の文字（探す経路だけで使う）
    annotationText: collectAnnotationText(page),
  };
}

/**
 * ブロックツリーを再帰的にたどり、inline style 経由のラベルエントリを集める。
 * Phase D-3-α 用ヘルパー。BlockNote の content[].styles を走査し、
 * (blockId, label, entityId) が同じ連続 text 片を 1 つの referent として連結する。
 *
 * 例: "[NaCl][水溶液] を作る" のように 2 連続のハイライトが同 entityId で付いていれば
 *     "NaCl水溶液" のテキストを持つ 1 エントリにまとめる。entityId が違えば別エントリ。
 */
function collectInlineLabels(
  blocks: any[],
  out: NonNullable<NoteIndexEntry["inlineLabels"]>,
): void {
  const STYLE_TO_LABEL: Record<string, "material" | "tool" | "attribute" | "output"> = {
    inlineMaterial: "material",
    inlineTool: "tool",
    inlineAttribute: "attribute",
    inlineOutput: "output",
  };
  const visit = (b: any): void => {
    if (!b || typeof b !== "object") return;
    const content = b.content;
    if (Array.isArray(content)) {
      // 同 (label, entityId) ハイライトをブロック内で連結する
      const aggregated = new Map<string, { label: "material" | "tool" | "attribute" | "output"; text: string; entityId: string }>();
      const collect = (text: string, styles: Record<string, any> | undefined) => {
        if (!styles) return;
        for (const styleKey of Object.keys(STYLE_TO_LABEL)) {
          const entityId = ownGet<any>(styles, styleKey);
          if (typeof entityId !== "string" || !entityId) continue;
          const label = STYLE_TO_LABEL[styleKey];
          const key = `${label}::${entityId}`;
          const existing = aggregated.get(key);
          if (existing) existing.text += text;
          else aggregated.set(key, { label, text, entityId });
        }
      };
      for (const c of content) {
        if (c?.type === "text") {
          collect(typeof c.text === "string" ? c.text : "", c.styles);
        } else if (c?.type === "link" && Array.isArray(c.content)) {
          for (const lc of c.content) {
            if (lc?.type === "text") {
              collect(typeof lc.text === "string" ? lc.text : "", lc.styles);
            }
          }
        }
      }
      for (const agg of aggregated.values()) {
        out.push({
          blockId: b.id,
          label: agg.label,
          text: agg.text,
          entityId: agg.entityId,
        });
      }
    }
    if (Array.isArray(b.children)) {
      for (const child of b.children) visit(child);
    }
  };
  for (const b of blocks) visit(b);
}

/**
 * ラベル付きの表を、来歴グラフと同じ読み方で 1 件ずつに分けて集める（v43）。
 * - 材料・道具・できたものの表: 1 行 = 1 つの物。2 列目以降の値は "項目名: 値" の条件
 * - 条件の表: 値の入ったセルごとに "項目名: 値"（段階のある表は行ごとに）
 * 表を 1 つのラベルとして扱うと、見出しと全セルをつないだ長い名前になり、
 * 欄に書いた材料が一覧・名寄せ・AI の道具から引けない。
 * 行が多い表（測定データにラベルを付けたもの）は索引が膨らむので分けず、今までどおり labels の 1 件にする。
 */
const MAX_INDEXED_TABLE_ROWS = 200;

function collectTableRowLabels(
  blocks: any[],
  labels: Record<string, string> | undefined,
  out: NonNullable<NoteIndexEntry["inlineLabels"]>,
): void {
  if (!labels) return;
  for (const b of blocks) {
    if (!b || typeof b !== "object") continue;
    const rows = b.type === "table" ? b.content?.rows : undefined;
    // 行の形が崩れた表で、ノートごと索引から落とさない
    const readable =
      Array.isArray(rows) && rows.length <= MAX_INDEXED_TABLE_ROWS + 1 && rows.every((r: any) => Array.isArray(r?.cells));
    const raw = readable && typeof b.id === "string" ? ownGet(labels, b.id) : undefined;
    const label = raw ? normalizeLabel(raw) : undefined;
    const attribute = (key: string, value: string, owner: string) =>
      out.push({ blockId: b.id, label: "attribute", text: `${key}: ${value}`, entityId: `${owner}:${key}` });
    if (label === "material" || label === "tool" || label === "output") {
      for (const row of parseStructuredTable(b)?.rows ?? []) {
        const entityId = row.rowIdentity ?? `${b.id}:${row.name}`;
        out.push({ blockId: b.id, label, text: row.name, entityId });
        for (const [key, value] of Object.entries(row.attrs)) if (key) attribute(key, value, entityId);
      }
    } else if (label === "attribute") {
      (parseParameterTableRows(b) ?? []).forEach((row, i) => {
        for (const [key, value] of Object.entries(row.params)) attribute(key, value, row.rowIdentity ?? `${b.id}:${i}`);
      });
    }
    if (Array.isArray(b.children)) collectTableRowLabels(b.children, labels, out);
  }
}

/**
 * ブロック単位のラベルのうち、行ごとに数えた表（inlineLabels に同じ blockId・種類がある）を除いたもの。
 * 名前で数える・並べる画面は、表の全セルをつないだ文字を 1 つの名前として出さないためにこれを使う。
 */
export function blockLabelsForNames(note: Pick<NoteIndexEntry, "labels" | "inlineLabels">): NoteIndexEntry["labels"] {
  const counted = new Set((note.inlineLabels ?? []).map((il) => `${il.blockId}|${il.label}`));
  return note.labels.filter((l) => !counted.has(`${l.blockId}|${l.label}`));
}

/**
 * ブロック木の全体から checkListItem を文書順に集める（v32）。
 * 深さは問わない（step・カラム・入れ子の項目の子も辿る）。本文が空の項目は載せない。
 * 本文中のリンク（type: "link" の href）は links に別途持つ。平文化ではリンクが中身の
 * 文字になり URL が落ちるため、外部のタスク管理ツールの項目と突き合わせる鍵として残す。
 */
function collectChecklist(blocks: any[], out: NonNullable<NoteIndexEntry["checklist"]>): void {
  const visit = (block: any) => {
    if (!block) return;
    if (block.type === "checkListItem") {
      const text = extractInlineText(block.content).trim();
      if (text) {
        const links = collectInlineLinks(block.content);
        out.push({
          blockId: block.id,
          text,
          checked: block.props?.checked === true,
          ...(links.length ? { links } : {}),
        });
      }
    }
    if (Array.isArray(block.children)) {
      for (const child of block.children) visit(child);
    }
  };
  for (const b of blocks || []) visit(b);
}

/**
 * ノートのチェックリスト項目を数える（全体の件数と、印の付いた件数）。
 * 索引の checklist（＝ MCP の list_todos が返す一覧）と同じ決まりで数える:
 * 最初のページのブロック木を深さを問わず辿り、本文が空の項目は数えない。
 * 共有の封筒に添える件数（sharing/checklist-count.ts）が、一覧と食い違わないようにここに置く。
 */
export function countChecklist(doc: { pages?: { blocks?: unknown[] }[] } | null | undefined): {
  checked: number;
  total: number;
} {
  const items: NonNullable<NoteIndexEntry["checklist"]> = [];
  const blocks = doc?.pages?.[0]?.blocks;
  if (Array.isArray(blocks)) collectChecklist(blocks, items);
  return { checked: items.filter((item) => item.checked).length, total: items.length };
}

/** inline content の中のリンク先 URL を順に集める（重複は 1 つにまとめる） */
function collectInlineLinks(content: any): string[] {
  if (!Array.isArray(content)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of content) {
    if (item?.type === "link" && typeof item.href === "string" && item.href && !seen.has(item.href)) {
      seen.add(item.href);
      out.push(item.href);
    }
  }
  return out;
}

/**
 * 通常ノート ID → そのノートを派生元として参照する wiki エントリ配列の Map を構築する。
 * Knowledge 化済みかの判定や、ソースノートから対応 wiki への逆引き表示に使う。
 */
export function buildKnowledgeMap(index: GraphiumIndex | null): Map<string, NoteIndexEntry[]> {
  const map = new Map<string, NoteIndexEntry[]>();
  if (!index) return map;
  for (const entry of index.notes) {
    if (entry.source !== "ai") continue;
    if (!entry.derivedFromNotes || entry.derivedFromNotes.length === 0) continue;
    for (const sourceNoteId of entry.derivedFromNotes) {
      const list = map.get(sourceNoteId);
      if (list) list.push(entry);
      else map.set(sourceNoteId, [entry]);
    }
  }
  return map;
}

// ブロックの木の「id → 最初に現れたブロック」（文書の順。子は親の直後）
function firstBlockById(blocks: any[], out = new Map<string, any>()): Map<string, any> {
  for (const block of blocks) {
    // null の混じった木でも、ノートごと索引から落とさない
    if (!block) continue;
    if (!out.has(block.id)) out.set(block.id, block);
    if (Array.isArray(block.children)) firstBlockById(block.children, out);
  }
  return out;
}

// BlockNote のインラインコンテンツからテキストを抽出
// 目次・プレビュー・検索のキーなので平文（上付き・下付きのタグは入れない。リンクは中身の文字、
// 数式は $…$）。inline の文字列化は markdown-export/inline-text.ts に寄せてある
function extractInlineText(content: any): string {
  if (!content) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return inlineContentToText(content);
  // テーブルコンテンツ: { type: "tableContent", rows: [{ cells: [[...]] }] }
  if (content.type === "tableContent" && Array.isArray(content.rows)) {
    // 行が null・cells が配列でない表でも索引づくりは止めない
    return content.rows
      .map((row: any) =>
        (Array.isArray(row?.cells) ? row.cells : [])
          .map((cell: any) => extractInlineText(cell))
          .join(" ")
      )
      .join(" ")
      .trim();
  }
  return "";
}

// ブロックとその子ブロックからテキストを抽出
// （ブロック紐付きメモの blockText スナップショット等、外部からも使う。
//   挙動を変えた場合は INDEX_SCHEMA_VERSION のインクリメントを検討すること）
export function extractBlockText(block: any): string {
  // 1. インラインコンテンツから直接取得
  let text = extractInlineText(block.content);
  if (text) return text;

  // 2. props.text (一部のブロック型)
  if (block.props?.text) return block.props.text;

  // 2b. shared:// 引用カード: 引用先タイトル・ファイル名で検索できるようにする
  if (block.type === "sharedCitation") {
    const parts = [block.props?.cachedTitle, block.props?.fileName].filter(Boolean);
    if (parts.length > 0) return parts.join(" ");
  }

  // 3. 子ブロックからテキストを再帰的に収集
  if (block.children?.length) {
    text = block.children
      .map((child: any) => extractBlockText(child))
      .filter(Boolean)
      .join(", ");
    if (text) return text;
  }

  // 4. content が文字列でない構造（フォールバック: JSON を文字列化して中身を探す）
  if (block.content) {
    try {
      const json = JSON.stringify(block.content);
      const texts = [...json.matchAll(/"text"\s*:\s*"([^"]+)"/g)].map(m => m[1]);
      if (texts.length > 0) return texts.join(" ");
    } catch {}
  }

  return "";
}

// ── インデックスの初期構築・差分更新 ──

// 起動時: インデックスを読み込み、古ければ差分更新
// prefetchedIndex が渡された場合は readIndexFile をスキップ（並列読み込み用）
export async function ensureIndex(
  files: GraphiumFile[],
  docCache: Map<string, GraphiumDocument>,
  prefetchedIndex?: GraphiumIndex | null,
): Promise<GraphiumIndex> {
  // "constructor" などの id は、id で引く控えから別物が返るので索引に入れない（ファイルは消さない）
  files = files.filter((file) => !isPrototypeKey(file.id));
  const existing = prefetchedIndex !== undefined ? prefetchedIndex : await readIndexFile();

  // 既存インデックスが最新かチェック（バージョン一致 + ファイル数一致 + 更新日が全て含まれている）
  if (existing && existing.version === INDEX_SCHEMA_VERSION && isIndexFresh(existing, files)) {
    return existing;
  }

  // スキーマバージョンが異なる → 全件再構築が必要
  if (!existing || existing.version !== INDEX_SCHEMA_VERSION) {
    const rebuilt = await fullRebuild(files, docCache);
    if (existing) {
      // 通常ノートの archivedAt / deletedAt を引き継ぐ。fullRebuild は doc から
      // 作り直すため、index にしか無いこれらのフラグが落ちる。schema bump を跨いで
      // もアーカイブ/ゴミ箱の状態を失わないようにする。
      const priorMap = new Map(existing.notes.map((n) => [n.noteId, n]));
      for (const entry of rebuilt.notes) {
        const prior = priorMap.get(entry.noteId);
        if (prior?.archivedAt) entry.archivedAt = prior.archivedAt;
        if (prior?.deletedAt) entry.deletedAt = prior.deletedAt;
      }
      // 既存の Wiki エントリを保持（Wiki は別管理のため再構築対象外）
      // 古い版の形の行なので、ファイルの更新時刻は外す。付けたままだと、この索引は今の版として
      // 保存されるので、Wiki の読み直しが終わる前にアプリが終わると、次の起動で
      // partitionWikiFilesForIndex が古い形の行を「変わっていない」として使い回してしまう
      const wikiEntries = existing.notes
        .filter((n) => n.source === "ai")
        .map(({ fileModifiedAt: _fileModifiedAt, ...rest }) => rest);
      rebuilt.notes.push(...wikiEntries);
    }
    // 保存はフラグと Wiki エントリを引き継いだあとの 1 回だけ。組み立ての途中で保存すると、
    // ノートだけ・フラグ無しの索引がディスクに残り、その間に読んだ MCP はアーカイブ/ゴミ箱の
    // ページを見分けられない（アプリがそこで終わると、次の起動でフラグが失われる）
    saveIndexFile(rebuilt).catch((err) => console.warn("インデックス保存失敗:", err));
    return rebuilt;
  }

  // 差分更新: 変更があったノートだけ再読み込み
  const indexMap = new Map(existing.notes.map((n) => [n.noteId, n]));
  const fileIds = new Set(files.map((f) => f.id));
  const staleFiles: GraphiumFile[] = [];

  for (const file of files) {
    const entry = indexMap.get(file.id);
    if (!entry || new Date(file.modifiedTime).getTime() > new Date(entryFileModifiedAt(entry)).getTime() + 1000) {
      staleFiles.push(file);
    }
  }

  // 削除されたノートを除去（Wiki エントリは別管理なので除外）
  const deletedIds = existing.notes
    .filter((n) => n.source !== "ai" && !fileIds.has(n.noteId))
    .map((n) => n.noteId);

  // 変更も削除もなければ既存インデックスを返す
  if (staleFiles.length === 0 && deletedIds.length === 0) {
    return existing;
  }

  // 変更があったノートだけ並列読み込み
  const toLoad = staleFiles.filter((f) => !docCache.has(f.id));
  if (toLoad.length > 0) {
    const results = await allSettledWithLimit(toLoad, FILE_LOAD_CONCURRENCY, async (file) => {
      const doc = await getActiveProvider().loadFile(file.id);
      docCache.set(file.id, doc);
    });
    // エラーは無視（削除済みファイルなど）
    results.forEach((r, i) => {
      if (r.status === "rejected") {
        console.warn(`[index] スキップ: ${toLoad[i].name}`);
      }
    });
  }

  // 既存エントリをベースに差分適用（Wiki エントリは保持）
  let notes = existing.notes.filter((n) => n.source === "ai" || fileIds.has(n.noteId));
  for (const file of staleFiles) {
    const doc = docCache.get(file.id);
    if (doc) {
      const prior = indexMap.get(file.id);
      // 壊れたノート 1 件（型が崩れた本文など）で索引全体の構築を止めない。
      // 飛ばしたノートは索引に入らないので、次回以降も stale 扱いで再試行される
      let entry: NoteIndexEntry;
      try {
        entry = buildIndexEntry(file.id, doc, file);
      } catch (err) {
        console.warn(`[index] 索引化できないノートをスキップ: ${file.name}`, err);
        continue;
      }
      notes = notes.filter((n) => n.noteId !== file.id);
      // archivedAt / deletedAt は doc に乗らず index にしか無い。stale 判定で
      // buildIndexEntry から作り直すと落ちるため、既存エントリから引き継ぐ。
      // （これが無いと保存後の再構築でアーカイブ/ゴミ箱のノートが一覧へ復活する）
      if (prior?.archivedAt) entry.archivedAt = prior.archivedAt;
      if (prior?.deletedAt) entry.deletedAt = prior.deletedAt;
      notes.push(entry);
    }
  }

  const index: GraphiumIndex = {
    version: INDEX_SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    notes,
  };

  // バックグラウンドで保存（UI をブロックしない）
  saveIndexFile(index).catch((err) => console.warn("インデックス保存失敗:", err));

  return index;
}

// 全件再構築（スキーマバージョン変更時やインデックスが存在しない場合）
// 通常ノートのエントリを作るだけで保存はしない（保存は呼び出し側の ensureIndex が引き継ぎのあとで行う）
async function fullRebuild(
  files: GraphiumFile[],
  docCache: Map<string, GraphiumDocument>,
): Promise<GraphiumIndex> {
  const toLoad = files.filter((f) => !docCache.has(f.id));
  if (toLoad.length > 0) {
    await allSettledWithLimit(toLoad, FILE_LOAD_CONCURRENCY, async (file) => {
      const doc = await getActiveProvider().loadFile(file.id);
      docCache.set(file.id, doc);
    });
  }

  const entries: NoteIndexEntry[] = [];
  for (const file of files) {
    const doc = docCache.get(file.id);
    if (doc) {
      // 壊れたノート 1 件で全体の構築を止めない（飛ばしてログに残す）
      try {
        entries.push(buildIndexEntry(file.id, doc, file));
      } catch (err) {
        console.warn(`[index] 索引化できないノートをスキップ: ${file.name}`, err);
      }
    }
  }

  return {
    version: INDEX_SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    notes: entries,
  };
}

// インデックスがファイル一覧に対して最新かチェック
// Wiki エントリ（source === "ai"）はノートとは別管理なので除外して比較する
function isIndexFresh(index: GraphiumIndex, files: GraphiumFile[]): boolean {
  // ノートエントリのみ抽出（Wiki を除外）
  const noteEntries = index.notes.filter((n) => n.source !== "ai");
  // ファイル数が一致しない → 古い
  if (noteEntries.length !== files.length) return false;

  const indexMap = new Map(noteEntries.map((n) => [n.noteId, entryFileModifiedAt(n)]));
  for (const file of files) {
    const indexModified = indexMap.get(file.id);
    // インデックスに含まれていない or 更新日が古い → 再構築
    if (!indexModified) return false;
    if (new Date(file.modifiedTime).getTime() > new Date(indexModified).getTime() + 1000) {
      return false;
    }
  }
  return true;
}

/**
 * 索引エントリを作る。壊れたノート（型が崩れた本文など）は例外にせず null を返し、ログに残す。
 * 呼び出し側は null のノートだけ飛ばして残りの索引を作る。
 */
export function tryBuildIndexEntry(
  noteId: string,
  doc: GraphiumDocument,
  file?: GraphiumFile,
): NoteIndexEntry | null {
  try {
    return buildIndexEntry(noteId, doc, file);
  } catch (err) {
    console.warn(`[index] 索引化できないノートをスキップ: ${file?.name ?? noteId}`, err);
    return null;
  }
}

// ノート保存時: 該当エントリだけ差分更新
// archivedAt / deletedAt は doc には乗らないため、既存エントリから引き継ぐ
// （これが無いと archive 済みノートを保存した瞬間にフラグが剥がれる）。
export function updateIndexEntry(
  index: GraphiumIndex,
  noteId: string,
  doc: GraphiumDocument,
  file?: GraphiumFile,
): GraphiumIndex {
  const existing = index.notes.find((n) => n.noteId === noteId);
  const entry = tryBuildIndexEntry(noteId, doc, file);
  // 壊れたノートは索引を触らない（保存・取り込みの本体は止めない）
  if (!entry) return index;
  if (existing?.archivedAt) entry.archivedAt = existing.archivedAt;
  if (existing?.deletedAt) entry.deletedAt = existing.deletedAt;
  const notes = index.notes.filter((n) => n.noteId !== noteId);
  notes.push(entry);
  return { ...index, updatedAt: new Date().toISOString(), notes };
}

// ノート削除時: エントリを除去（完全削除）
export function removeIndexEntry(
  index: GraphiumIndex,
  noteId: string,
): GraphiumIndex {
  return {
    ...index,
    updatedAt: new Date().toISOString(),
    notes: index.notes.filter((n) => n.noteId !== noteId),
  };
}

// ゴミ箱に送る: deletedAt をセットする（エントリは残す）
export function softDeleteIndexEntry(
  index: GraphiumIndex,
  noteId: string,
): GraphiumIndex {
  const now = new Date().toISOString();
  return {
    ...index,
    updatedAt: now,
    notes: index.notes.map((n) =>
      n.noteId === noteId ? { ...n, deletedAt: now } : n
    ),
  };
}

// ゴミ箱から復元: deletedAt を消す
export function restoreIndexEntry(
  index: GraphiumIndex,
  noteId: string,
): GraphiumIndex {
  return {
    ...index,
    updatedAt: new Date().toISOString(),
    notes: index.notes.map((n) => {
      if (n.noteId !== noteId) return n;
      const { deletedAt: _omit, ...rest } = n;
      return rest;
    }),
  };
}

// 通常表示用: ゴミ箱・アーカイブ内エントリを除外
export function getActiveNotes(index: GraphiumIndex | null): NoteIndexEntry[] {
  if (!index) return [];
  return index.notes.filter((n) => !n.deletedAt && !n.archivedAt);
}

// ゴミ箱表示用: ゴミ箱内エントリのみ（アーカイブは含めない）
export function getTrashedNotes(index: GraphiumIndex | null): NoteIndexEntry[] {
  if (!index) return [];
  return index.notes.filter((n) => n.deletedAt && !n.archivedAt);
}

// アーカイブ表示用: アーカイブ内エントリのみ（ゴミ箱は含めない）
export function getArchivedNotes(index: GraphiumIndex | null): NoteIndexEntry[] {
  if (!index) return [];
  return index.notes.filter((n) => n.archivedAt && !n.deletedAt);
}

// アーカイブする: archivedAt をセットする（エントリは残す）
export function archiveIndexEntry(
  index: GraphiumIndex,
  noteId: string,
): GraphiumIndex {
  const now = new Date().toISOString();
  return {
    ...index,
    updatedAt: now,
    notes: index.notes.map((n) =>
      n.noteId === noteId ? { ...n, archivedAt: now } : n
    ),
  };
}

// アーカイブから復元: archivedAt を消す
export function restoreFromArchive(
  index: GraphiumIndex,
  noteId: string,
): GraphiumIndex {
  return {
    ...index,
    updatedAt: new Date().toISOString(),
    notes: index.notes.map((n) => {
      if (n.noteId !== noteId) return n;
      const { archivedAt: _omit, ...rest } = n;
      return rest;
    }),
  };
}

/**
 * Wiki ファイルを「前の索引の行をそのまま使えるもの」と「読み直すもの」に分ける。
 *
 * 索引の組み直しはノートを 1 件保存するたびに走る。そのたびに Wiki を全件読み直すと、
 * 数千ページの書庫では保存 1 回が数十 MB の読み込みになり、続けて保存すると重なって
 * 画面が止まる（実機: 約 4,800 ページ・86 MB で発生）。ノート側（ensureIndex）と同じく、
 * ファイルの更新時刻が索引の行より新しいものだけを読み直す。
 *
 * - 使い回すのは、索引の版が今の版と同じで、行がファイルの更新時刻（fileModifiedAt）を
 *   持っているときだけ。版が違う索引の行は形が古いので、全件読み直す
 * - 返す行は写し。ゴミ箱・アーカイブのフラグは外してある（呼び出し側が付け直す）
 */
export function partitionWikiFilesForIndex(
  wikiFiles: GraphiumFile[],
  base: GraphiumIndex | null | undefined,
): { reusable: Map<string, NoteIndexEntry>; toLoad: GraphiumFile[] } {
  const reusable = new Map<string, NoteIndexEntry>();
  if (!base || base.version !== INDEX_SCHEMA_VERSION) {
    return { reusable, toLoad: [...wikiFiles] };
  }
  const prior = new Map<string, NoteIndexEntry>();
  for (const n of base.notes) {
    if (n.source === "ai" && n.fileModifiedAt) prior.set(n.noteId, n);
  }
  const toLoad: GraphiumFile[] = [];
  for (const file of wikiFiles) {
    const entry = prior.get(file.id);
    const fileMs = new Date(file.modifiedTime).getTime();
    const entryMs = entry ? new Date(entry.fileModifiedAt as string).getTime() : NaN;
    // 時刻が読めないものは読み直す側に倒す。1 秒の幅は ensureIndex と同じ
    if (!entry || !Number.isFinite(fileMs) || !Number.isFinite(entryMs) || fileMs > entryMs + 1000) {
      toLoad.push(file);
      continue;
    }
    const { archivedAt: _archivedAt, deletedAt: _deletedAt, ...rest } = entry;
    reusable.set(file.id, rest);
  }
  return { reusable, toLoad };
}

/**
 * 通常ノート（Wiki 以外）のゴミ箱・アーカイブのフラグを、セッション中の索引に合わせる。
 * 索引の組み直しは開始時点の写しを元にするので、待っているあいだに付け外しされたフラグを
 * 知らない。`liveNotes` が知っているノートは、フラグが無いこと（＝復元した）も含めてそれに従う。
 * 知らないノート（起動直後など）は変えない。変わるものが無ければ同じ配列を返す。
 */
export function applyLiveNoteFlags(
  notes: NoteIndexEntry[],
  liveNotes: NoteIndexEntry[],
): NoteIndexEntry[] {
  const live = new Map<string, NoteIndexEntry>();
  for (const n of liveNotes) if (n.source !== "ai") live.set(n.noteId, n);
  let changed = false;
  const next = notes.map((n) => {
    if (n.source === "ai") return n;
    const l = live.get(n.noteId);
    if (!l || (l.deletedAt === n.deletedAt && l.archivedAt === n.archivedAt)) return n;
    changed = true;
    const { deletedAt: _d, archivedAt: _a, ...rest } = n;
    return {
      ...rest,
      ...(l.deletedAt ? { deletedAt: l.deletedAt } : {}),
      ...(l.archivedAt ? { archivedAt: l.archivedAt } : {}),
    };
  });
  return changed ? next : notes;
}

/**
 * 複数ノートの参照元をまとめて引く（findIncomingReferences の一括版）。
 * 1 件ずつ引くと「件数 × 全ノート」を走査するので、索引を 1 回だけ走査する。
 */
export function findIncomingReferencesMap(
  index: GraphiumIndex | null,
  noteIds: string[],
): Map<string, NoteIndexEntry[]> {
  const map = new Map<string, NoteIndexEntry[]>();
  for (const id of noteIds) map.set(id, []);
  if (!index) return map;
  for (const n of index.notes) {
    if (n.deletedAt) continue;
    for (const target of new Set(n.outgoingLinks.map((link) => link.targetNoteId))) {
      if (target !== n.noteId) map.get(target)?.push(n);
    }
  }
  return map;
}

/**
 * 指定ノートを参照しているノートを列挙する（参照警告・参照数カラム用）。
 * outgoingLinks が `targetNoteId === noteId` を含むエントリを返す。
 * ゴミ箱内ノートからの参照は除外する（ゴミ箱内同士の循環は考慮しない）。
 */
export function findIncomingReferences(
  index: GraphiumIndex | null,
  noteId: string,
): NoteIndexEntry[] {
  if (!index) return [];
  return index.notes.filter((n) => {
    if (n.noteId === noteId) return false;
    if (n.deletedAt) return false;
    return n.outgoingLinks.some((link) => link.targetNoteId === noteId);
  });
}
